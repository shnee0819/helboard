// 바람 추세 예측 방법 비교 (백테스트): node scripts/tune-trend.mjs  (HELBOARD_DB 로 DB 지정 가능)
// 각 관측 시점에서 그때까지 60분 데이터로 30분 뒤를 예측해 실제(±5분)와 비교한다.
import Database from 'better-sqlite3';
import { fitTrend, tmToMin } from '../lib/trend.mjs';

const db = new Database(process.env.HELBOARD_DB || 'data/helboard.db', { readonly: true });
const rows = db.prepare("SELECT stn, tm, ws, gust FROM obs WHERE source = 'aws' ORDER BY tm").all();
const by = new Map();
for (const r of rows) (by.get(r.stn) ?? by.set(r.stn, []).get(r.stn)).push(r);

const H = 30;
const value = { max: (r) => Math.max(r.ws ?? 0, r.gust ?? 0), ws: (r) => r.ws };
const results = [];
for (const [vName, vf] of Object.entries(value)) {
  for (const damp of [0, 0.25, 0.5, 0.75, 1]) {
    let n = 0;
    let err = 0;
    for (const list of by.values()) {
      const pts = list.map((r) => ({ tm: r.tm, t: tmToMin(r.tm), v: vf(r) })).filter((p) => Number.isFinite(p.v));
      for (const p of pts) {
        const actual = pts.find((q) => Math.abs(q.t - (p.t + H)) <= 5);
        if (!actual) continue;
        const fit = fitTrend(pts.filter((q) => q.t <= p.t), p.t, { windowMin: 60, horizonMin: H });
        if (!fit) continue;
        const pred = Math.max(0, p.v + damp * (fit.predicted - fit.current));
        n++;
        err += Math.abs(pred - actual.v);
      }
    }
    results.push({ value: vName, damp, n, mae: n ? +(err / n).toFixed(3) : null });
  }
}
console.table(results);
const best = results.filter((r) => r.n).sort((a, b) => a.mae - b.mae)[0];
console.log('가장 정확:', best);

// "추세가 뚜렷할 때만" 믿는 경우: r² ≥ R, |기울기| ≥ S (m/s/10분) 인 시점만 골라 추세 예측 vs 기준선 비교
const sub = [];
for (const R of [0.5, 0.7, 0.8]) {
  for (const S of [0.2, 0.4, 0.6]) {
    let n = 0;
    let eT = 0;
    let eP = 0;
    for (const list of by.values()) {
      const pts = list.map((r) => ({ tm: r.tm, t: tmToMin(r.tm), v: r.ws })).filter((p) => Number.isFinite(p.v));
      for (const p of pts) {
        const actual = pts.find((q) => Math.abs(q.t - (p.t + H)) <= 5);
        if (!actual) continue;
        const fit = fitTrend(pts.filter((q) => q.t <= p.t), p.t, { windowMin: 60, horizonMin: H });
        if (!fit || fit.r2 < R || Math.abs(fit.slopePer10) < S) continue;
        n++;
        eT += Math.abs(fit.predicted - actual.v);
        eP += Math.abs(p.v - actual.v);
      }
    }
    sub.push({ r2: R, slope: S, n, maeTrend: n ? +(eT / n).toFixed(3) : null, maePersist: n ? +(eP / n).toFixed(3) : null });
  }
}
console.log('추세가 뚜렷한 시점만 (10분 평균 풍속):');
console.table(sub);
