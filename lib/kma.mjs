// 기상청 API허브에서 데이터를 받아 숫자로 바꾸는 함수들
import { need } from './env.mjs';

const HUB = 'https://apihub.kma.go.kr/api';

// 키가 에러 메시지에 찍히지 않게 가린다
function hide(text) {
  const k = process.env.KMA_API_KEY;
  return k ? String(text).split(k).join('***') : String(text);
}

async function getText(url) {
  const res = await fetch(`${url}&authKey=${encodeURIComponent(need('KMA_API_KEY'))}`, {
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const utf8 = buf.toString('utf8');
  // 기상청 일부 API 는 EUC-KR 로 온다
  return utf8.includes('�') ? new TextDecoder('euc-kr').decode(buf) : utf8;
}

export async function safeGet(url) {
  try {
    return await getText(url);
  } catch (e) {
    throw new Error(hide(e.message));
  }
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

// ── 지상 AWS 1분 자료 (전국 최신값) ──
// 열: TM STN WD1 WS1 WDS WSS WD10 WS10 TA RE RN-15m RN-60m RN-12H RN-DAY HM PA PS TD
export async function fetchAws() {
  const text = await safeGet(`${HUB}/typ01/cgi-bin/url/nph-aws2_min?stn=0&disp=0&help=0`);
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
  const text = await safeGet(`${HUB}/typ01/url/sea_obs.php?stn=0&help=0&disp=0`);
  // B(해양기상부이) 줄은 이 API 에서 칸이 밀려 나온다 (풍향 칸에 위도 정수) → 제외
  return rows(text).filter((l) => !l.startsWith('B,')).map((l) => {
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

export async function fetchMetar(icao) {
  const text = await safeGet(
    `${HUB}/typ02/openApi/AmmIwxxmService/getMetar?pageNo=1&numOfRows=1&dataType=JSON&icao=${icao}`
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
