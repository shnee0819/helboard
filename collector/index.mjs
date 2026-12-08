// 수집기: 10분마다 기상청·공공데이터포털 데이터를 받아 SQLite 에 저장
// 실행: node collector/index.mjs          (계속 돌기)
//       node collector/index.mjs --once   (한 번만)
import fs from 'fs';
import cron from 'node-cron';
import { fetchAws, fetchSea, fetchMetar, kstStamp } from '../lib/kma.mjs';
import { fetchBeds, fetchSun } from '../lib/godata.mjs';
import { openDb, saveObs, saveBeds, saveSun, hasSun, logRun } from '../lib/db.mjs';

const stations = JSON.parse(fs.readFileSync('data/stations.json', 'utf8'));
const want = (source) => new Set(stations.filter((s) => s.source === source).map((s) => s.stn));
const AWS = want('aws');
const SEA = want('sea');
const AIRPORTS = [...want('metar')];

const db = openDb();

// 출처 하나를 받아서 저장 + 기록. 실패해도 다른 출처는 계속.
// fetcher 는 { list, failed?, stats? } 를 돌려준다. save 는 list 를 저장하고 새로 저장한 수를 돌려준다.
// stats = { requests, ok, fail } — 없으면 요청 1번으로 본다.
async function job(source, fetcher, save = (list) => saveObs(db, list)) {
  const started = Date.now();
  const started_at = new Date(started).toISOString();
  try {
    const { list, failed = [], stats = { requests: 1, ok: 1, fail: 0 } } = await fetcher();
    const saved = save(list);
    const error = failed.length ? `일부 실패 ${failed.length}곳: ${failed.slice(0, 5).join(', ')}` : null;
    logRun(db, {
      started_at, source, ok: 1, saved, ms: Date.now() - started, error,
      requests: stats.requests, ok_count: stats.ok, fail_count: stats.fail,
    });
    return `${source} ${list.length}개 받음/${saved}개 새로 저장${failed.length ? ` (실패 ${failed.length})` : ''}`;
  } catch (e) {
    const s = e.stats ?? { requests: 1, ok: 0, fail: 1 };
    logRun(db, {
      started_at, source, ok: 0, ms: Date.now() - started, error: e.message,
      requests: s.requests, ok_count: s.ok, fail_count: s.fail,
    });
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

// 오늘·내일 일출·일몰이 DB 에 없으면 받아 둔다 (하루 1~2번만 호출)
async function sunJob() {
  const days = [0, 1].map((d) => kstStamp(new Date(Date.now() + d * 86400e3)).slice(0, 8));
  const missing = days.filter((d) => !hasSun(db, d));
  if (!missing.length) return null;
  return job(
    'sun',
    async () => ({
      list: await Promise.all(missing.map((d) => fetchSun(d))),
      stats: { requests: missing.length, ok: missing.length, fail: 0 },
    }),
    (list) => list.reduce((n, s) => n + saveSun(db, s), 0)
  );
}

async function collectAll() {
  const results = await Promise.all([
    job('aws', () => fetchAws([...AWS])),
    job('sea', async () => {
      const r = await fetchSea();
      return { list: r.filter((o) => SEA.has(o.stn)), stats: r.stats };
    }),
    ...AIRPORTS.map((icao) => job(`metar:${icao}`, async () => {
      const stats = { requests: 0, ok: 0, fail: 0 };
      try {
        return { list: [await fetchMetar(icao, stats)], stats };
      } catch (e) {
        e.stats = stats;
        throw e;
      }
    })),
    job('beds', async () => ({ list: await fetchBeds() }), (list) => saveBeds(db, list)),
    sunJob(),
  ]);
  console.log(new Date().toLocaleString('ko-KR'), '|', results.filter(Boolean).join(' | '));
}

await collectOnce();

if (process.argv.includes('--once')) {
  db.close();
} else {
  // 매 10분 (00, 10, 20 ... 분) + 2분 늦게: 기상청 자료가 올라올 시간을 준다
  cron.schedule('2-59/10 * * * *', collectOnce, { timezone: 'Asia/Seoul' });
  console.log('수집기 시작: 10분마다 저장합니다 (Ctrl+C 로 종료)');
}
