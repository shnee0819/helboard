// 주요 유인도서 15곳 → data/islands.json
// 대표 좌표 우선순위: ① 섬 안 공식 인계점(data/handover.json) ② 섬 안 지상 AWS(data/stations.json) ③ OpenStreetMap 지명 좌표
// 실행: node scripts/make-islands.mjs  (handover.json, stations.json 이 먼저 있어야 함)
import fs from 'fs';

const handover = JSON.parse(fs.readFileSync('data/handover.json', 'utf8')).filter((h) => h.valid);
const stations = JSON.parse(fs.readFileSync('data/stations.json', 'utf8'));

// match: 인계점 이름에 들어 있는 글자(섬 안 인계점 찾기) / aws: 섬 안 AWS 지점번호 / osm: 둘 다 없을 때 좌표
// bridge: 육지(또는 큰 섬)와 다리로 연결
const ISLANDS = [
  { id: 'baengnyeong', name: '백령도', group: '서해5도', aws: '102' },
  { id: 'daecheong', name: '대청도', group: '서해5도', osm: [37.8246278, 124.6986399] },
  { id: 'socheong', name: '소청도', group: '서해5도', aws: '655' },
  { id: 'daeyeonpyeong', name: '대연평도', group: '서해5도', match: /^대연평도 축구장/ },
  { id: 'soyeonpyeong', name: '소연평도', group: '서해5도', match: /^소연평도/ },
  { id: 'deokjeok', name: '덕적도', group: '옹진 중부', match: /^덕적도/ },
  { id: 'mungap', name: '문갑도', group: '옹진 중부', match: /^문갑도/ },
  { id: 'jawol', name: '자월도', group: '옹진 중부', match: /^자월도 헬기장/ },
  { id: 'seungbong', name: '승봉도', group: '옹진 중부', match: /^승봉도/ },
  // exclude: 거리(2.5km) 안이지만 다른 섬에 속한 인계점 — 명시적으로 하나씩만 제외 (12/09: 소이작도는 별개의 섬)
  { id: 'daeijak', name: '대이작도', group: '옹진 중부', match: /^대이작도 헬기장/, exclude: ['소이작도 해군헬기장(예비)'] },
  { id: 'yeongheung', name: '영흥도', group: '옹진 중부', match: /^영흥/, bridge: true },
  { id: 'jangbong', name: '장봉도', group: '강화·북도', match: /^장봉도/ },
  { id: 'seongmo', name: '석모도', group: '강화·북도', match: /^석모도/, bridge: true },
  { id: 'bolum', name: '볼음도', group: '강화·북도', aws: '656' },
  { id: 'gyodong', name: '교동도', group: '강화·북도', aws: '502', bridge: true },
];

const out = ISLANDS.map((d) => {
  let lat;
  let lon;
  let coordSource;
  if (d.match) {
    const h = handover.find((x) => x.island && d.match.test(x.name));
    if (!h) throw new Error(`${d.name}: 인계점을 못 찾음`);
    [lat, lon, coordSource] = [h.lat, h.lon, `인계점: ${h.name}`];
  } else if (d.aws) {
    const s = stations.find((x) => x.source === 'aws' && x.stn === d.aws);
    if (!s) throw new Error(`${d.name}: AWS ${d.aws} 를 못 찾음`);
    [lat, lon, coordSource] = [s.lat, s.lon, `지상 AWS: ${s.name}`];
  } else {
    [lat, lon, coordSource] = [d.osm[0], d.osm[1], 'OpenStreetMap 지명 좌표'];
  }
  // 섬 대표점에서 2.5km 안의 공식 인계점 (5km 로 하면 이웃 섬 인계점이 섞임)
  const near = handover
    .filter((h) => h.island && !(d.exclude ?? []).includes(h.name))
    .map((h) => ({ name: h.name, km: Math.hypot((h.lat - lat) * 111, (h.lon - lon) * 88) }))
    .filter((h) => h.km <= 2.5)
    .sort((a, b) => a.km - b.km)
    .map((h) => h.name);
  return { id: d.id, name: d.name, group: d.group, bridge: !!d.bridge, lat, lon, coordSource, handover: near };
});

fs.writeFileSync('data/islands.json', JSON.stringify(out, null, 2));
console.log(`섬 ${out.length}곳 → data/islands.json`);
for (const i of out) console.log(`  ${i.name.padEnd(5)} ${i.lat.toFixed(4)}, ${i.lon.toFixed(4)} | ${i.coordSource} | 인계점 ${i.handover.length}곳${i.bridge ? ' | 다리 연결' : ''}`);
