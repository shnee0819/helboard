// 서버 전용: DB 에서 "현재 상태 묶음(snapshot)"을 만든다 → lib/judge.mjs 로 판정
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { changeBand } from './trend.mjs';

const DATA = path.join(process.cwd(), 'data');
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

export const stations = readJson('stations.json');
export const islands = readJson('islands.json');
export const hospitalList = readJson('hospitals.json');
export const handover = readJson('handover.json').filter((h) => h.valid);

let db;
function getDb() {
  if (!db) {
    db = new Database(process.env.HELBOARD_DB || path.join(DATA, 'helboard.db'), { readonly: true, fileMustExist: true });
    db.pragma('busy_timeout = 5000');
  }
  return db;
}

function kstStamp(d) {
  return new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-T:]/g, '');
}

export function buildSnapshot(now = new Date()) {
  const d = getDb();
  const since = kstStamp(new Date(now.getTime() - 6 * 3600e3)); // 최근 6시간 안의 최신값

  const latest = d.prepare(`
    SELECT o.* FROM obs o
    JOIN (SELECT source, stn, MAX(tm) tm FROM obs WHERE tm >= ? GROUP BY source, stn) m
      ON o.source = m.source AND o.stn = m.stn AND o.tm = m.tm
  `).all(since);
  const byKey = new Map(latest.map((r) => [`${r.source}:${r.stn}`, r]));

  const nodes = stations.map((s) => {
    const r = byKey.get(`${s.source}:${s.stn}`);
    return {
      id: s.id, source: s.source, stn: s.stn, name: s.name, kind: s.kind, island: s.island, lat: s.lat, lon: s.lon,
      obs: r ? { tm: r.tm, ws: r.ws, gust: r.gust, wd: r.wd, ta: r.ta, rn60: r.rn60, wave: r.wave, vis: r.vis, ceiling: r.ceiling } : null,
    };
  });

  const sun = d.prepare('SELECT * FROM sun WHERE location = ? ORDER BY locdate DESC LIMIT 3').all('인천');

  const beds = d.prepare(`
    SELECT b.* FROM beds b JOIN (SELECT hpid, MAX(tm) tm FROM beds GROUP BY hpid) m ON b.hpid = m.hpid AND b.tm = m.tm
  `).all();
  const bedsBy = new Map(beds.map((b) => [b.hpid, b]));
  const hospitals = hospitalList.map((h) => {
    const b = bedsBy.get(h.hpid);
    return { ...h, beds: b ? { tm: b.tm, er: b.er, icu: b.icu, or: b.or } : null };
  });

  // 추세 예측용: 지상 AWS 최근 70분 바람 시계열 { 'aws:102': [{tm, ws, gust}], ... }
  const trendSince = kstStamp(new Date(now.getTime() - 70 * 60e3));
  const trend = {};
  for (const r of d.prepare("SELECT stn, tm, ws, gust FROM obs WHERE source = 'aws' AND tm >= ? ORDER BY tm").all(trendSince)) {
    (trend[`aws:${r.stn}`] ??= []).push({ tm: r.tm, ws: r.ws, gust: r.gust });
  }

  const lastRun = d.prepare('SELECT MAX(started_at) t FROM runs').get()?.t ?? null;
  const bands = windBands();
  return { now: now.toISOString(), lastRun, nodes, sun, hospitals, trend, band: bands[30] ?? null, bands };
}

// 수집 시작부터 쌓인 전체 실측으로 "H분 동안 바람(풍속·순간최대 중 큰 값)이 변하는 폭"의 90% 분위수, H = 30·60·90·120 (10분 캐시)
// 12/13: 최근 48시간 → 전체 기간 (표본을 키워 날씨에 덜 흔들리게, 분석 화면 백테스트와 같은 기간)
export const BAND_HORIZONS = [30, 60, 90, 120];
let bandCache = { at: 0, value: {} };
function windBands() {
  if (Date.now() - bandCache.at < 10 * 60e3) return bandCache.value;
  const by = new Map();
  for (const r of getDb().prepare("SELECT stn, tm, ws, gust FROM obs WHERE source = 'aws' ORDER BY tm").all()) {
    if (r.ws === null && r.gust === null) continue;
    (by.get(r.stn) ?? by.set(r.stn, []).get(r.stn)).push({ tm: r.tm, v: Math.max(r.ws ?? 0, r.gust ?? 0) });
  }
  const series = [...by.values()];
  const value = {};
  for (const h of BAND_HORIZONS) {
    const b = changeBand(series, { horizonMin: h, q: 0.9 });
    if (b) value[h] = b;
  }
  bandCache = { at: Date.now(), value };
  return value;
}

// 최근 24시간 수집 성공률 (출처별)
export function collectStats(now = new Date()) {
  const since = new Date(now.getTime() - 24 * 3600e3).toISOString();
  return getDb().prepare(`
    SELECT CASE WHEN source LIKE 'metar:%' THEN 'metar' ELSE source END AS source,
           COUNT(*) runs, SUM(ok) ok_runs,
           SUM(COALESCE(requests, 1)) requests, SUM(COALESCE(fail_count, 1 - ok)) failed,
           ROUND(AVG(ms)) avg_ms
    FROM runs WHERE started_at >= ? GROUP BY 1 ORDER BY 1
  `).all(since);
}

// 소개 화면 "누적 수집" 숫자: 수집 시작 이후 전체 (10분 회차 = runs.started_at 의 10분 단위 칸)
export function collectTotals(now = new Date()) {
  const d = getDb();
  const first = d.prepare("SELECT MIN(started_at) t FROM runs WHERE source = 'aws'").get()?.t;
  if (!first) return null;
  const slots = d.prepare("SELECT COUNT(DISTINCT substr(started_at, 1, 15)) n FROM runs WHERE source = 'aws'").get().n;
  const bucket = (ms) => Math.floor(ms / 600000);
  // 지금 칸의 수집(매 10분 중 2분쯤 시작)이 아직 끝나지 않았을 수 있으니 5분 전 칸까지만 기대 회차로 센다
  const expected = bucket(now.getTime() - 5 * 60000) - bucket(new Date(first).getTime()) + 1;
  const kstDay = (ms) => Math.floor((ms + 9 * 3600e3) / 86400000);
  return {
    first,
    day: kstDay(now.getTime()) - kstDay(new Date(first).getTime()) + 1, // 수집 N일째 (한국 날짜 기준)
    obs: d.prepare('SELECT COUNT(*) n FROM obs').get().n,
    beds: d.prepare('SELECT COUNT(*) n FROM beds').get().n,
    runs: slots,
    missed: Math.max(0, expected - slots),
  };
}

// 관측소 하나의 최근 N시간 시계열 (섬 상세 패널의 "최근 1시간 변화")
export function series(source, stn, hours = 1, now = new Date()) {
  const since = kstStamp(new Date(now.getTime() - hours * 3600e3));
  return getDb()
    .prepare('SELECT tm, ws, gust, rn60, wave FROM obs WHERE source = ? AND stn = ? AND tm >= ? ORDER BY tm')
    .all(source, String(stn), since);
}

// 분석용: 권역센터 병상 추이 (최근 N시간)
export function bedsSeries(hpids, hours = 48, now = new Date()) {
  const since = kstStamp(new Date(now.getTime() - hours * 3600e3));
  const q = getDb().prepare('SELECT tm, er FROM beds WHERE hpid = ? AND tm >= ? ORDER BY tm');
  return Object.fromEntries(hpids.map((id) => [id, q.all(id, since)]));
}

// 분석용: 관측 시계열을 시간 단위로 (과거 시점 판정 재계산용)
export function obsHistory(hours = 48, now = new Date()) {
  const since = kstStamp(new Date(now.getTime() - hours * 3600e3));
  return getDb().prepare('SELECT source, stn, tm, ws, gust, wave, vis, ceiling, rn60 FROM obs WHERE tm >= ? ORDER BY tm').all(since);
}

export function sunRange(days = 4) {
  return getDb().prepare('SELECT * FROM sun WHERE location = ? ORDER BY locdate DESC LIMIT ?').all('인천', days);
}
