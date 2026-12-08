// 공공데이터포털 API: 응급실 실시간 병상, 응급의료기관 위치, 일출·일몰
import { need } from './env.mjs';

const BASE = 'https://apis.data.go.kr';
const INCHEON = encodeURIComponent('인천광역시');

function hide(text) {
  const k = process.env.DATA_GO_KR_KEY;
  return k ? String(text).split(k).join('***').split(encodeURIComponent(k)).join('***') : String(text);
}

async function getXml(url, timeoutMs = 20000) {
  try {
    const res = await fetch(`${url}&serviceKey=${encodeURIComponent(need('DATA_GO_KR_KEY'))}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const code = tag(xml, 'resultCode');
    if (code && code !== '00') throw new Error(`resultCode ${code} ${tag(xml, 'resultMsg') ?? ''}`);
    return xml;
  } catch (e) {
    throw new Error(hide(e.message));
  }
}

const tag = (xml, t) => {
  const m = xml.match(new RegExp(`<${t}>([^<]*)</${t}>`));
  return m ? m[1].trim() : null;
};
const items = (xml) => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
const int = (s) => (s === null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s));

// ── 응급실 실시간 가용병상 (인천) ──
// hvec 응급실 일반, hvoc 수술실, hvicc 일반중환자실, hvgc 입원실. 음수 = 정원 초과(과밀).
export async function fetchBeds() {
  const xml = await getXml(
    `${BASE}/B552657/ErmctInfoInqireService/getEmrrmRltmUsefulSckbdInfoInqire?STAGE1=${INCHEON}&pageNo=1&numOfRows=100`
  );
  return items(xml)
    .map((it) => ({
      hpid: tag(it, 'hpid'),
      name: tag(it, 'dutyName'),
      tm: (tag(it, 'hvidate') || '').slice(0, 12), // YYYYMMDDHHmm (KST)
      er: int(tag(it, 'hvec')),
      or: int(tag(it, 'hvoc')),
      icu: int(tag(it, 'hvicc')),
      ward: int(tag(it, 'hvgc')),
    }))
    .filter((b) => b.hpid && b.tm.length === 12);
}

// ── 응급의료기관 위치·등급 (인천) ──
export async function fetchHospitals() {
  const xml = await getXml(
    `${BASE}/B552657/ErmctInfoInqireService/getEgytListInfoInqire?Q0=${INCHEON}&pageNo=1&numOfRows=200`
  );
  return items(xml).map((it) => ({
    hpid: tag(it, 'hpid'),
    name: tag(it, 'dutyName'),
    level: tag(it, 'dutyEmclsName'), // 권역응급의료센터 / 지역응급의료센터 / 지역응급의료기관 / 응급실운영신고기관
    lat: Number(tag(it, 'wgs84Lat')),
    lon: Number(tag(it, 'wgs84Lon')),
    addr: tag(it, 'dutyAddr'),
    tel: tag(it, 'dutyTel3'),
  }));
}

// ── 일출·일몰 (지역: 인천) ──
// 'HHmm' → 'HH:mm'
const hm = (s) => (s && /^\d{4}$/.test(s) ? `${s.slice(0, 2)}:${s.slice(2)}` : null);

export async function fetchSun(locdate, location = '인천') {
  const xml = await getXml(
    `${BASE}/B090041/openapi/service/RiseSetInfoService/getAreaRiseSetInfo?locdate=${locdate}&location=${encodeURIComponent(location)}`
  );
  const it = items(xml)[0];
  if (!it) throw new Error(`${locdate} ${location} 출몰시각 없음`);
  return {
    locdate,
    location,
    sunrise: hm(tag(it, 'sunrise')),
    sunset: hm(tag(it, 'sunset')),
    civilDawn: hm(tag(it, 'civilm')), // 시민박명 시작
    civilDusk: hm(tag(it, 'civile')), // 시민박명 끝
  };
}
