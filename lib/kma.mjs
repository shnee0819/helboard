// 기상청 API허브에서 데이터를 받아 숫자로 바꾸는 함수들
import { need } from './env.mjs';

const HUB = 'https://apihub.kma.go.kr/api';

// 키가 에러 메시지에 찍히지 않게 가린다
function hide(text) {
  const k = process.env.KMA_API_KEY;
  return k ? String(text).split(k).join('***') : String(text);
}

async function getText(url, timeoutMs = 20000) {
  const res = await fetch(`${url}&authKey=${encodeURIComponent(need('KMA_API_KEY'))}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const utf8 = buf.toString('utf8');
  // 기상청 일부 API 는 EUC-KR 로 온다
  return utf8.includes('�') ? new TextDecoder('euc-kr').decode(buf) : utf8;
}

export async function safeGet(url, timeoutMs) {
  try {
    return await getText(url, timeoutMs);
  } catch (e) {
    throw new Error(hide(e.message));
  }
}

// API허브는 일부 요청을 응답 없이 붙잡아 둔다 (2026-12-08 밤 관찰: 성공하는 요청은 1~2초, 멈춘 요청은 40초가 지나도 무응답).
// 그래서 "짧게 기다리고 빨리 다시" 시도한다. ok(text) 가 false 면(빈 응답 등) 실패로 보고 재시도.
// stats = { requests, ok, fail } 에 시도 횟수를 더한다.
export async function retryGet(url, { tries = 3, timeoutMs = 10000, stats, ok = () => true } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    if (stats) stats.requests++;
    try {
      const text = await safeGet(url, timeoutMs);
      if (!ok(text)) throw new Error('빈 응답');
      if (stats) stats.ok++;
      return text;
    } catch (e) {
      if (stats) stats.fail++;
      last = e;
    }
  }
  throw last;
}

// 기상청은 관측이 없으면 -99 같은 값을 준다 → null
const num = (s, limit = -50) => {
  if (s === null || s === undefined || String(s).trim() === '') return null;
  const v = Number(s);
  return Number.isFinite(v) && v > limit ? v : null;
};

// 'YYYYMMDDHHmm' (KST)
export function kstStamp(date = new Date()) {
  const k = new Date(date.getTime() + 9 * 3600e3);
  return k.toISOString().slice(0, 16).replace(/[-T:]/g, '');
}

// 줄 단위 텍스트에서 # 주석을 뺀 데이터 줄만
const rows = (text) =>
  text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));

// ── 지상 AWS 1분 자료 (지점별 최신값) ──
// 열: TM STN WD1 WS1 WDS WSS WD10 WS10 TA RE RN-15m RN-60m RN-12H RN-DAY HM PA PS TD
// API허브는 가끔 504·빈 응답을 주거나 요청을 응답 없이 붙잡는다 (2026-12-08 관찰: 한국·시드니 모두).
// 1) 전국(stn=0)을 10초씩 최대 3번 — 한 번만 성공해도 26곳 전부. 정상일 때 0.4~2초
// 2) 그래도 누락된 지점만 하나씩 (동시 3개, 8초, 1회 재시도)
// 일부 지점이 끝내 실패해도 나머지는 돌려주고, 실패 목록은 failed 로 알려 준다.
const AWS_URL = (stn) => `${HUB}/typ01/cgi-bin/url/nph-aws2_min?stn=${stn}&disp=0&help=0`;

export async function fetchAws(stations, { parallel = 3, timeoutMs = 8000, stopAfter = 4, bulkTries = 3 } = {}) {
  const want = new Set(stations.map(String));
  const got = new Map();
  const stats = { requests: 0, ok: 0, fail: 0 };
  let bulkNote = '';

  try {
    const text = await retryGet(AWS_URL(0), {
      tries: bulkTries,
      timeoutMs: 10000,
      stats,
      ok: (t) => parseAws(t).some((o) => want.has(o.stn)), // 11바이트짜리 빈 응답은 실패로
    });
    for (const o of parseAws(text)) if (want.has(o.stn)) got.set(o.stn, o);
  } catch (e) {
    bulkNote = `전국 요청 ${bulkTries}회 실패(${e.message})`;
  }

  const failed = [];
  const queue = [...want].filter((s) => !got.has(s)).map((stn) => ({ stn, tries: 0 }));
  // 개별 요청이 처음부터 stopAfter 번 연속 실패하면 완전 장애로 보고 이번 회차 중단 (호출 절약)
  let streak = 0;
  let anyOk = false;
  let stopped = false;
  async function worker() {
    while (queue.length && !stopped) {
      const job = queue.shift();
      stats.requests++;
      try {
        const o = parseAws(await safeGet(AWS_URL(job.stn), timeoutMs)).find((x) => x.stn === job.stn);
        stats.ok++;
        anyOk = true;
        streak = 0;
        if (o) got.set(job.stn, o);
        else failed.push(`${job.stn}(자료 없음)`);
      } catch (e) {
        stats.fail++;
        if (!anyOk && ++streak >= stopAfter) stopped = true;
        if (++job.tries < 2 && !stopped) queue.push(job);
        else failed.push(`${job.stn}(${e.message})`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, queue.length) }, worker));
  if (stopped) for (const job of queue.splice(0)) failed.push(`${job.stn}(중단: 연속 실패)`);

  const list = [...got.values()];
  if (list.length === 0) {
    const err = new Error(`AWS 전부 실패: ${[bulkNote, ...failed.slice(0, 3)].filter(Boolean).join(', ')}`);
    err.stats = stats;
    throw err;
  }
  return { list, failed, stats };
}

function parseAws(text) {
  return rows(text).map((l) => {
    const c = l.trim().split(/\s+/);
    return {
      source: 'aws',
      stn: c[1],
      tm: c[0],
      wd: num(c[6], -1),
      ws: num(c[7], -1),
      gust: num(c[5], -1),
      ta: num(c[8]),
      rn60: num(c[11], -1),
      rnDay: num(c[13], -1),
      hm: num(c[14], -1),
      pa: num(c[16], 0),
    };
  });
}

// ── 해양 관측 (부이·파고부이·등표·조위관측소, 최근 1시간) ──
// 열: TP, TM, STN_ID, STN_KO, LON, LAT, WH, WD, WS, WS_GST, TW, TA, PA, HM
export async function fetchSea() {
  const url = `${HUB}/typ01/url/sea_obs.php?stn=0&help=0&disp=0`;
  let text;
  const stats = { requests: 0, ok: 0, fail: 0 };
  try {
    text = await retryGet(url, { tries: 3, timeoutMs: 10000, stats, ok: (t) => rows(t).length > 0 });
  } catch (e) {
    e.stats = stats;
    throw e;
  }
  // B(해양기상부이) 줄은 이 API 에서 칸이 밀려 나온다 (풍향 칸에 위도 정수) → 제외
  // 배열에 stats(요청 수) 를 붙여 돌려준다
  const list = rows(text).filter((l) => !l.startsWith('B,')).map((l) => {
    const c = l.split(',').map((s) => s.trim());
    return {
      source: 'sea',
      kind: c[0],
      stn: c[2],
      name: c[3],
      lon: Number(c[4]),
      lat: Number(c[5]),
      tm: c[1],
      wave: num(c[6], -1),
      wd: num(c[7], -1),
      ws: num(c[8], -1),
      gust: num(c[9], -1),
      tw: num(c[10]),
      ta: num(c[11]),
      pa: num(c[12], 0),
      hm: num(c[13], -1),
    };
  });
  list.stats = stats;
  return list;
}

// ── 공항 METAR (시정·운고) ──
const KT = 0.514444; // knot → m/s
const pick = (xml, re) => {
  const m = xml.match(re);
  return m ? m[1] : null;
};

export function parseMetar(xml) {
  const time = pick(xml, /<iwxxm:observationTime>[\s\S]*?<gml:timePosition>([^<]+)</);
  const cavok = /cloudAndVisibilityOK="true"/.test(xml);
  const vis = cavok ? 10000 : num(pick(xml, /<iwxxm:prevailingVisibility[^>]*>([^<]+)</), -1);
  // 운고 = BKN 또는 OVC 층 중 가장 낮은 높이 (없으면 null = 제한 없음)
  let ceiling = null;
  for (const m of xml.matchAll(/CloudAmountReportedAtAerodrome\/(\w+)"\/>\s*<iwxxm:base[^>]*>(\d+)</g)) {
    if (['BKN', 'OVC'].includes(m[1])) {
      const ft = Number(m[2]);
      if (ceiling === null || ft < ceiling) ceiling = ft;
    }
  }
  if (/VerticalVisibility[^>]*>(\d+)/.test(xml)) {
    const vv = Number(xml.match(/VerticalVisibility[^>]*>(\d+)/)[1]);
    ceiling = ceiling === null ? vv : Math.min(ceiling, vv);
  }
  const wsKt = num(pick(xml, /<iwxxm:meanWindSpeed[^>]*>([^<]+)</), -1);
  const gustKt = num(pick(xml, /<iwxxm:windGustSpeed[^>]*>([^<]+)</), -1);
  return {
    tm: time ? kstStamp(new Date(time)) : null,
    vis,
    ceiling,
    wd: num(pick(xml, /<iwxxm:meanWindDirection[^>]*>([^<]+)</), -1),
    ws: wsKt === null ? null : Math.round(wsKt * KT * 10) / 10,
    gust: gustKt === null ? null : Math.round(gustKt * KT * 10) / 10,
    ta: num(pick(xml, /<iwxxm:airTemperature[^>]*>([^<]+)</)),
  };
}

export async function fetchMetar(icao, stats) {
  const text = await retryGet(
    `${HUB}/typ02/openApi/AmmIwxxmService/getMetar?pageNo=1&numOfRows=1&dataType=JSON&icao=${icao}`,
    { tries: 2, timeoutMs: 10000, stats }
  );
  const json = JSON.parse(text);
  const items = json?.response?.body?.items?.item;
  const item = Array.isArray(items) ? items[0] : items;
  if (!item?.metarMsg) throw new Error(`${icao} METAR 없음 (${json?.response?.header?.resultMsg})`);
  return { source: 'metar', stn: icao, ...parseMetar(item.metarMsg) };
}

// ── 지점 정보 (이름·위경도) ──
export async function fetchStationInfo(inf) {
  const text = await safeGet(`${HUB}/typ01/url/stn_inf.php?inf=${inf}&stn=&help=0`);
  return rows(text).map((l) => {
    const c = l.trim().split(/\s+/);
    return {
      stn: c[0],
      lon: Number(c[1]),
      lat: Number(c[2]),
      height: Number(c[4]),
      name: c[8],
      addr: c.slice(13).join(' '),
    };
  });
}
