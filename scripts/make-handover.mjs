// 인천 닥터헬기 인계점 CSV → data/handover.json
// 원본: 공공데이터포털 "인천광역시_응급의료 전용헬기 인계점 현황_20260610" (EUC-KR, 이용허락 제한 없음)
// 실행: node scripts/make-handover.mjs
// 원본 좌표는 표기가 제각각(도분초·도.분, 여러 따옴표)이고 일부 오류가 있다.
// 오류 값은 고쳐 쓰지 않고 valid:false + issue 로 표시한다 (가짜 데이터 금지).
import fs from 'fs';

const raw = new TextDecoder('euc-kr').decode(fs.readFileSync('data/raw/incheon-handover.csv'));

// 따옴표 안 쉼표를 고려한 간단한 CSV 파서
function parseCsv(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q;
      } else if (ch === ',' && !q) { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    rows.push(cells.map((c) => c.trim()));
  }
  return rows;
}

// "N37° 39‘ 25“" / "N37°14′01.80″" / "N37.27.242"(도.분.분소수) → { value, issue }
function parseCoord(part) {
  const nums = part.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  // 도.분 형식: "37.27.242" → 숫자 [37.27, 242] 로 잘리므로 원문으로 따로 처리
  const dm = part.match(/(\d+)\.(\d+)\.(\d+)/);
  if (dm) {
    const min = Number(`${dm[2]}.${dm[3]}`);
    if (min >= 60) return { value: null, issue: `분 ${min} ≥ 60` };
    return { value: Number(dm[1]) + min / 60, issue: null };
  }
  const [d, m = 0, s = 0] = nums;
  if (d === undefined) return { value: null, issue: '숫자 없음' };
  if (m >= 60) return { value: null, issue: `분 ${m} ≥ 60` };
  if (s >= 60) return { value: null, issue: `초 ${s} ≥ 60` };
  return { value: d + m / 60 + s / 3600, issue: null };
}

const [header, ...rows] = parseCsv(raw);
console.log('컬럼:', header.join(' | '));

const list = rows.map(([gu, name, addr, coord]) => {
  const [nPart, ePart] = coord.split(/E/i);
  const lat = parseCoord(nPart.replace(/^[^\d]*/, ''));
  const lon = parseCoord((ePart ?? '').replace(/^[^\d]*/, ''));
  const issues = [lat.issue && `위도 ${lat.issue}`, lon.issue && `경도 ${lon.issue}`].filter(Boolean);
  const island =
    gu === '옹진군' ||
    /강화군 (서도면|삼산면|교동면)/.test(addr) ||
    /무의동|무의도/.test(addr + name);
  return {
    gu,
    name,
    addr,
    lat: lat.value === null ? null : Math.round(lat.value * 1e6) / 1e6,
    lon: lon.value === null ? null : Math.round(lon.value * 1e6) / 1e6,
    island,
    coordRaw: coord,
    issues,
  };
});

// 같은 좌표가 다른 지역(구)에 또 나오면 복사 오류. 둘 중 자기 구의 다른 인계점들과 더 먼 쪽만 오류로 본다.
const distKm = (a, b) => Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 88);
const centroid = (gu, except) => {
  const pts = list.filter((x) => x.gu === gu && x !== except && x.lat !== null && x.lon !== null);
  if (!pts.length) return null;
  return { lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length, lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length };
};
for (const a of list) {
  if (a.lat === null) continue;
  const twin = list.find((b) => b !== a && b.lat === a.lat && b.lon === a.lon && b.gu !== a.gu);
  if (!twin) continue;
  const ca = centroid(a.gu, a);
  const cb = centroid(twin.gu, twin);
  if (ca && cb && distKm(a, ca) > distKm(twin, cb)) {
    a.issues.push(`좌표가 '${twin.name}'(${twin.gu})과 동일, ${a.gu}의 다른 인계점들과 ${Math.round(distKm(a, ca))}km 떨어짐 — 복사 오류`);
  }
}
// 인천 범위 밖이면 오류
for (const a of list) {
  if (a.lat !== null && !(a.lat > 36.9 && a.lat < 38.2 && a.lon > 124.4 && a.lon < 126.95)) a.issues.push('인천 범위 밖');
}
for (const a of list) a.valid = a.lat !== null && a.lon !== null && a.issues.length === 0;

fs.writeFileSync('data/handover.json', JSON.stringify(list, null, 2));
const ok = list.filter((a) => a.valid);
console.log(`인계점 ${list.length}곳 → 유효 ${ok.length}곳 (섬 ${ok.filter((a) => a.island).length}곳), 오류 ${list.length - ok.length}곳`);
for (const a of list.filter((x) => !x.valid)) console.log(`  ✗ ${a.gu} ${a.name}: ${a.issues.join('; ') || '좌표 없음'}  [원문: ${a.coordRaw}]`);
console.log('섬 인계점:', ok.filter((a) => a.island).map((a) => a.name).join(', '));
