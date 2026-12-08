// 인천 응급의료기관 위치·등급 → data/hospitals.json
// 실행: node scripts/make-hospitals.mjs  (병원 목록이 바뀔 때만 다시 실행)
import fs from 'fs';
import { fetchHospitals } from '../lib/godata.mjs';

const list = (await fetchHospitals()).filter((h) => h.hpid && Number.isFinite(h.lat) && Number.isFinite(h.lon));
const ORDER = { 권역응급의료센터: 1, 지역응급의료센터: 2, 지역응급의료기관: 3, 응급실운영신고기관: 4 };
list.sort((a, b) => (ORDER[a.level] ?? 9) - (ORDER[b.level] ?? 9) || a.name.localeCompare(b.name, 'ko'));
for (const h of list) h.island = /옹진군/.test(h.addr || '');

fs.writeFileSync('data/hospitals.json', JSON.stringify(list, null, 2));
const count = (lv) => list.filter((h) => h.level === lv).length;
console.log(
  `응급의료기관 ${list.length}곳 → data/hospitals.json`,
  `(권역 ${count('권역응급의료센터')}, 지역센터 ${count('지역응급의료센터')}, 지역기관 ${count('지역응급의료기관')}, 신고기관 ${count('응급실운영신고기관')}, 섬 ${list.filter((h) => h.island).length})`
);
