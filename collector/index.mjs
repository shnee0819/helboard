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
// fetcher 는 배열 또는 { list, failed } 를 돌려준다 (failed = 일부 지점 실패 목록)
async function job(source, fetcher) {
  const started = Date.now();
  const started_at = new Date(started).toISOString();
  try {
    const got = await fetcher();
    const list = Array.isArray(got) ? got : got.list;
    const failed = Array.isArray(got) ? [] : got.failed;
    const saved = saveObs(db, list);
    const error = failed.length ? `일부 실패 ${failed.length}곳: ${failed.slice(0, 5).join(', ')}` : null;
    logRun(db, { started_at, source, ok: 1, saved, ms: Date.now() - started, error });
    return `${source} ${list.length}개 받음/${saved}개 새로 저장${failed.length ? ` (실패 ${failed.length})` : ''}`;
  } catch (e) {
    logRun(db, { started_at, source, ok: 0, ms: Date.now() - started, error: e.message });
    return `${source} 실패: ${e.message}`;
  }
}

let running = false;

async function collectOnce() {
  // API허브가 느려 수집이 10분을 넘기면 다음 회차와 겹치지 않게 건너뛴다
  if (running) {
    console.log(new Date().toLocaleString('ko-KR'), '| 이전 수집이 아직 진행 중이라 이번 회차는 건너뜀');
    return;
  }
  running = true;
  try {
    await collectAll();
  } finally {
    running = false;
  }
}

async function collectAll() {
  const results = await Promise.all([
    job('aws', () => fetchAws([...AWS])),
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
