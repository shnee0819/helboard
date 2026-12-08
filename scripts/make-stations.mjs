// 인천 센서 노드 목록 만들기 → data/stations.json
// 실행: node scripts/make-stations.mjs  (지점이 바뀔 때만 다시 실행)
import fs from 'fs';
import { fetchStationInfo, fetchSea } from '../lib/kma.mjs';

// 인천 앞바다 범위 (백령도 ~ 영흥도)
const inBox = (lat, lon) => lat > 36.9 && lat < 38.2 && lon > 124.4 && lon < 126.9;

const SEA_KIND = { B: '해양기상부이', C: '파고부이', L: '등표', N: '조위관측소', F: '연안방재', G: '파랑계' };

const aws = (await fetchStationInfo('AWS'))
  .filter((s) => s.addr.startsWith('인천광역시'))
  .map((s) => ({
    id: `aws:${s.stn}`,
    source: 'aws',
    stn: s.stn,
    name: s.name,
    kind: '지상 AWS',
    island: /옹진군|강화군 (교동|삼산|서도)/.test(s.addr),
    lat: s.lat,
    lon: s.lon,
    height: s.height,
    addr: s.addr,
  }));

const seaSeen = new Map();
for (const s of await fetchSea()) {
  if (!SEA_KIND[s.kind] || !inBox(s.lat, s.lon) || seaSeen.has(s.stn)) continue;
  seaSeen.set(s.stn, {
    id: `sea:${s.stn}`,
    source: 'sea',
    stn: s.stn,
    name: s.name,
    kind: SEA_KIND[s.kind],
    island: ['B', 'C', 'L'].includes(s.kind), // 바다 위 장비
    lat: s.lat,
    lon: s.lon,
  });
}

const airports = [
  { id: 'metar:RKSI', source: 'metar', stn: 'RKSI', name: '인천공항', kind: '공항 METAR', island: false, lat: 37.4691, lon: 126.4505 },
  { id: 'metar:RKSS', source: 'metar', stn: 'RKSS', name: '김포공항', kind: '공항 METAR', island: false, lat: 37.5583, lon: 126.7906 },
];

const all = [...aws, ...seaSeen.values(), ...airports];
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/stations.json', JSON.stringify(all, null, 2));
console.log(`AWS ${aws.length}곳, 해양 ${seaSeen.size}곳, 공항 ${airports.length}곳 → data/stations.json`);
