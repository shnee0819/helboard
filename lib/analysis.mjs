// 서버 전용: 분석 화면 데이터 — 쌓인 관측으로 과거 시점 판정을 다시 계산한다
import Database from 'better-sqlite3';
import path from 'path';
import { stations, islands, hospitalList, collectStats } from './snapshot.mjs';
import { judgeIsland, CONFIG } from './judge.mjs';
import { fitTrend, tmToMin, changeBand } from './trend.mjs';

// 정렬된 pts(t 오름차순)에서 |t − target| ≤ tol 인 첫 점 — 기존 pts.find(...) 와 같은 결과를 이분 탐색으로
function firstNear(pts, target, tol = 5) {
  let lo = 0;
  let hi = pts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t < target - tol) lo = mid + 1; else hi = mid;
  }
  return lo < pts.length && pts[lo].t <= target + tol ? pts[lo] : undefined;
}

// 30분 예측 검증(백테스트). 지상 AWS, 바람 = 풍속·순간최대 중 큰 값.
// ① 추세 연장(최근 60분 직선) vs 기준선("지금 값 유지") 평균 오차 비교
// ② 채택한 경고 규칙: "지금 + 실측 30분 변동폭(90%)"이 다음 기준을 넘으면 경고 → 실제로 30분 뒤 넘었는지
export function backtestTrend(obsBy, cfg = CONFIG) {
  const H = cfg.trend.horizonMin;
  const lists = [];
  for (const [key, rows] of obsBy) {
    if (!key.startsWith('aws:')) continue;
    // 풍속·순간최대가 모두 없는 행(null)은 0 이 아니라 "값 없음"이므로 뺀다 — 상황판 변동폭(snapshot.mjs)과 같은 규칙
    lists.push(rows.filter((r) => r.ws !== null || r.gust !== null).map((r) => ({ tm: r.tm, t: tmToMin(r.tm), v: Math.max(r.ws ?? 0, r.gust ?? 0) })).filter((p) => Number.isFinite(p.v)));
  }
  const bandInfo = changeBand(lists, { horizonMin: H, q: 0.9 });
  const band = bandInfo?.value ?? cfg.trend.defaultBand;
  const lv = (v) => (v >= cfg.wind.nogo ? 2 : v >= cfg.wind.caution ? 1 : 0);

  let n = 0;
  let errTrend = 0;
  let errPersist = 0;
  // 오차 분포(히스토그램): 같은 표본에서 두 방식의 |예측 − 실제| 를 구간별로 센다
  const BINS = [0.5, 1, 1.5, 2, 3, 4, Infinity];
  const binLabel = (i) => (BINS[i] === Infinity ? `${BINS[i - 1]} 이상` : `${i ? BINS[i - 1] : 0}~${BINS[i]}`);
  const hist = BINS.map((_, i) => ({ bin: binLabel(i), trend: 0, persist: 0 }));
  const binOf = (e) => BINS.findIndex((b) => e < b);
  const warn = { tp: 0, fp: 0, fn: 0, tn: 0 }; // 경고 맞음 / 헛경고 / 놓침 / 조용히 맞음
  for (const pts of lists) {
    let lo = 0; // 추세 창(최근 windowMin분) 시작
    let hi = 0; // t ≤ 지금 인 점의 끝(제외)
    for (const p of pts) {
      const actual = firstNear(pts, p.t + H);
      if (!actual) continue;
      while (hi < pts.length && pts[hi].t <= p.t) hi++;
      while (lo < hi && pts[lo].t < p.t - cfg.trend.windowMin) lo++;
      // fitTrend 는 어차피 최근 windowMin분만 쓰므로 그 구간만 넘긴다 (결과 동일, 계산량 감소)
      const fit = fitTrend(pts.slice(lo, hi), p.t, { windowMin: cfg.trend.windowMin, horizonMin: H });
      if (fit) {
        n++;
        errTrend += Math.abs(fit.predicted - actual.v);
        errPersist += Math.abs(p.v - actual.v);
        hist[binOf(Math.abs(fit.predicted - actual.v))].trend++;
        hist[binOf(Math.abs(p.v - actual.v))].persist++;
      }
      const now = lv(p.v);
      const warned = lv(p.v + band) > now;
      const happened = lv(actual.v) > now;
      if (warned && happened) warn.tp++;
      else if (warned) warn.fp++;
      else if (happened) warn.fn++;
      else warn.tn++;
    }
  }
  return {
    horizonMin: H,
    n,
    maeTrend: n ? Math.round((errTrend / n) * 100) / 100 : null,
    maePersist: n ? Math.round((errPersist / n) * 100) / 100 : null,
    band, bandN: bandInfo?.n ?? 0,
    warn,
    errHist: hist,
    horizons: backtestHorizons(lists, cfg),
  };
}

// 임무 시간 길이별(30·60·90·120분) 변동폭 경고 규칙 검증: "지금 + H분 변동폭"이 다음 기준을 넘으면 경고 → H분 뒤 실제로 넘었나
function backtestHorizons(lists, cfg) {
  const lv = (v) => (v >= cfg.wind.nogo ? 2 : v >= cfg.wind.caution ? 1 : 0);
  return [30, 60, 90, 120].map((H) => {
    const b = changeBand(lists, { horizonMin: H, q: 0.9 });
    if (!b) return { horizon: H, band: null, n: 0 };
    const w = { tp: 0, fp: 0, fn: 0, tn: 0 };
    for (const pts of lists) {
      for (const p of pts) {
        const actual = firstNear(pts, p.t + H);
        if (!actual) continue;
        const now = lv(p.v);
        const warned = lv(p.v + b.value) > now;
        const happened = lv(actual.v) > now;
        w[warned && happened ? 'tp' : warned ? 'fp' : happened ? 'fn' : 'tn']++;
      }
    }
    return { horizon: H, band: b.value, n: w.tp + w.fp + w.fn + w.tn, ...w };
  });
}

const DATA = path.join(process.cwd(), 'data');
let db;
const getDb = () => (db ??= new Database(process.env.HELBOARD_DB || path.join(DATA, 'helboard.db'), { readonly: true, fileMustExist: true }));

const kstStamp = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-T:]/g, '');
const REGIONAL = hospitalList.filter((h) => h.level === '권역응급의료센터');

// key 별 시계열에서 t 이하의 마지막 값 (rows 는 tm 오름차순)
function latestAt(rows, tm) {
  let lo = 0;
  let hi = rows.length - 1;
  let ans = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].tm <= tm) { ans = rows[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function buildAnalysis(hours = 48, now = new Date()) {
  const d = getDb();
  const since = kstStamp(new Date(now.getTime() - (hours + 6) * 3600e3));

  const obs = d.prepare('SELECT source, stn, tm, ws, gust, wd, ta, rn60, wave, vis, ceiling FROM obs WHERE tm >= ? ORDER BY tm').all(since);
  const obsBy = new Map();
  for (const r of obs) {
    const k = `${r.source}:${r.stn}`;
    if (!obsBy.has(k)) obsBy.set(k, []);
    obsBy.get(k).push(r);
  }
  const beds = d.prepare('SELECT hpid, tm, er FROM beds WHERE tm >= ? ORDER BY tm').all(since);
  const bedsBy = new Map();
  for (const b of beds) {
    if (!bedsBy.has(b.hpid)) bedsBy.set(b.hpid, []);
    bedsBy.get(b.hpid).push(b);
  }
  const sun = d.prepare('SELECT * FROM sun WHERE location = ?').all('인천');
  const firstObs = obs[0]?.tm ?? null;

  // 1시간 간격 시점 목록 (첫 관측 이후만)
  const points = [];
  const start = new Date(now.getTime() - hours * 3600e3);
  start.setMinutes(0, 0, 0);
  for (let t = new Date(start); t <= now; t = new Date(t.getTime() + 3600e3)) {
    if (firstObs && kstStamp(t) >= firstObs) points.push(t);
  }

  const timeline = [];
  const perIsland = new Map(islands.map((i) => [i.id, { n: 0, windCaution: 0, windNogo: 0, observed: 0, weatherNogo: 0, unknown: 0 }]));
  // 섬 × 시간 판정 히트맵 칸: go · caution · nogo(기상 원인) · sun(운항 시간 제한) · unknown — timeline 과 같은 순서
  const grid = new Map(islands.map((i) => [i.id, []]));
  // 섬마다 마지막 시점에 지상 바람 판정에 쓴 관측소 (바람 시계열 그래프용)
  const windStation = new Map();
  for (const t of points) {
    const tm = kstStamp(t);
    const snapshot = {
      now: t.toISOString(),
      nodes: stations.map((s) => {
        const r = latestAt(obsBy.get(`${s.source}:${s.stn}`) ?? [], tm);
        return { ...s, obs: r };
      }),
      sun,
      hospitals: hospitalList.map((h) => ({ ...h, beds: latestAt(bedsBy.get(h.hpid) ?? [], tm) })),
    };
    const row = { t: tm, label: `${tm.slice(6, 8)}일 ${tm.slice(8, 10)}시`, go: 0, caution: 0, nogo: 0, unknown: 0, weather: 0, sun: 0, both: 0 };
    for (const i of islands) {
      const r = judgeIsland(i, snapshot);
      row[r.status]++;
      if (r.cause) row[r.cause]++;
      const acc = perIsland.get(i.id);
      acc.n++;
      const w = r.factors.find((f) => f.key === 'wind');
      if (w?.status === 'caution') acc.windCaution++;
      if (w?.status === 'nogo') acc.windNogo++;
      if (w?.station?.label === '관측' && w.station.state === 'ok') acc.observed++;
      if (r.status === 'nogo' && (r.cause === 'weather' || r.cause === 'both')) acc.weatherNogo++;
      if (r.status === 'unknown') acc.unknown++;
      grid.get(i.id).push(r.status === 'nogo' && r.cause === 'sun' ? 'sun' : r.status);
      if (w?.station?.id) windStation.set(i.id, w.station);
    }
    timeline.push(row);
  }

  const islandsCompare = islands.map((i) => {
    const a = perIsland.get(i.id);
    const pct = (x) => (a.n ? Math.round((100 * x) / a.n) : null);
    return {
      id: i.id, name: i.name, group: i.group, bridge: i.bridge, hours: a.n,
      windExceedPct: pct(a.windCaution + a.windNogo), windNogoPct: pct(a.windNogo),
      weatherNogoPct: pct(a.weatherNogo), coveragePct: pct(a.observed), unknownPct: pct(a.unknown),
    };
  });

  // 권역응급의료센터 병상 추이
  const bedsTrend = REGIONAL.map((h) => ({
    hpid: h.hpid,
    name: h.name,
    points: (bedsBy.get(h.hpid) ?? []).filter((b) => b.tm >= kstStamp(start)).map((b) => ({ t: b.tm, er: b.er })),
  }));

  // 수집 지연: (받은 시각 - 관측 시각) 분 — 최근 24시간, 출처별 중앙값·90%
  const lagRows = d.prepare(`
    SELECT source, tm, collected_at FROM obs WHERE collected_at >= ?
  `).all(new Date(now.getTime() - 24 * 3600e3).toISOString());
  const lags = {};
  for (const r of lagRows) {
    const obsAt = new Date(`${r.tm.slice(0, 4)}-${r.tm.slice(4, 6)}-${r.tm.slice(6, 8)}T${r.tm.slice(8, 10)}:${r.tm.slice(10, 12)}:00+09:00`);
    const m = (new Date(r.collected_at) - obsAt) / 60000;
    (lags[r.source] ??= []).push(m);
  }
  const quant = (arr, q) => {
    const s = [...arr].sort((a, b) => a - b);
    return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null;
  };
  const lag = Object.entries(lags).map(([source, arr]) => ({ source, n: arr.length, median: quant(arr, 0.5), p90: quant(arr, 0.9), stale: CONFIG.stale[source] }));

  // 섬별 바람 시계열: 그 섬 판정에 쓴 지상 AWS 의 실측 [관측 시각, 풍속, 순간최대] (같은 관측소는 한 번만)
  const sinceTm = kstStamp(start);
  const windSeries = {};
  for (const st of windStation.values()) {
    if (windSeries[st.id]) continue;
    windSeries[st.id] = (obsBy.get(st.id) ?? []).filter((r) => r.tm >= sinceTm).map((r) => [r.tm, r.ws, r.gust]);
  }
  const wind = {
    islands: islands.filter((i) => windStation.has(i.id)).map((i) => {
      const st = windStation.get(i.id);
      return { id: i.id, name: i.name, group: i.group, station: st.id, stationName: st.name, km: st.km };
    }),
    series: windSeries,
  };

  // 백테스트·변동폭은 표본이 클수록 안정적이라 최근 hours 가 아닌 "수집 시작부터 전체" 지상 AWS 기록으로 계산 (12/13)
  const awsAll = d.prepare("SELECT source, stn, tm, ws, gust FROM obs WHERE source = 'aws' ORDER BY tm").all();
  const awsBy = new Map();
  for (const r of awsAll) {
    const k = `aws:${r.stn}`;
    if (!awsBy.has(k)) awsBy.set(k, []);
    awsBy.get(k).push(r);
  }
  const backtest = backtestTrend(awsBy);
  backtest.from = awsAll[0]?.tm ?? null; // 백테스트에 쓴 첫 관측 시각
  backtest.to = awsAll.at(-1)?.tm ?? null;

  return {
    generatedAt: now.toISOString(),
    backtest,
    firstObs,
    hoursCovered: timeline.length,
    timeline,
    islands: islandsCompare,
    bedsTrend,
    stats: collectStats(now),
    lag,
    // 12/09 추가 항목 (기존 항목은 그대로): 판정 히트맵 · 섬별 바람 시계열
    grid: islands.map((i) => ({ id: i.id, name: i.name, group: i.group, cells: grid.get(i.id) })),
    wind,
  };
}
