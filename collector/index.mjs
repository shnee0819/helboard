// 수집기: 10분마다 기상청 데이터를 받아 SQLite 에 저장
// 실행: node collector/index.mjs          (계속 돌기)
//       node collector/index.mjs --once   (한 번만)
import fs from 'fs';
import cron from 'node-cron';
import { fetchAws, fetchSea, fetchMetar } from '../lib/kma.mjs';
import { openDb, saveObs, logRun } from '../lib/db.mjs';

const stations = JSON.parse(fs.readFileSync('data/stations.json', 'utf8'));
const want = (source) => new Set(stations.filter((s) => s.source === source).map((s) => s.stn));
const AWS = want('aws');
const SEA = want('sea');
const AIRPORTS = [...want('metar')];

const db = openDb();

// 출처 하나를 받아서 저장 + 기록. 실패해도 다른 출처는 계속.
async function job(source, fetcher) {
  const started = Date.now();
  const started_at = new Date(started).toISOString();
  try {
    const list = await fetcher();
    const saved = saveObs(db, list);
    logRun(db, { started_at, source, ok: 1, saved, ms: Date.now() - started });
    return `${source} ${list.length}개 받음/${saved}개 새로 저장`;
  } catch (e) {
    logRun(db, { started_at, source, ok: 0, ms: Date.now() - started, error: e.message });
    return `${source} 실패: ${e.message}`;
  }
}

async function collectOnce() {
  const results = await Promise.all([
    job('aws', async () => (await fetchAws()).filter((o) => AWS.has(o.stn))),
    job('sea', async () => (await fetchSea()).filter((o) => SEA.has(o.stn))),
    ...AIRPORTS.map((icao) => job(`metar:${icao}`, async () => [await fetchMetar(icao)])),
  ]);
  console.log(new Date().toLocaleString('ko-KR'), '|', results.join(' | '));
}

await collectOnce();

if (process.argv.includes('--once')) {
  db.close();
} else {
  // 매 10분 (00, 10, 20 ... 분) + 2분 늦게: 기상청 자료가 올라올 시간을 준다
  cron.schedule('2-59/10 * * * *', collectOnce, { timezone: 'Asia/Seoul' });
  console.log('수집기 시작: 10분마다 저장합니다 (Ctrl+C 로 종료)');
}
