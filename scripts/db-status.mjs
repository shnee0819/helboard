// DB 상태 요약: node scripts/db-status.mjs  (서버에서도 같은 명령으로 확인)
import Database from 'better-sqlite3';

const db = new Database(process.env.HELBOARD_DB || 'data/helboard.db', { readonly: true });

console.log('== 관측값');
console.table(db.prepare('SELECT source, COUNT(*) AS rows, MIN(tm) AS first, MAX(tm) AS latest FROM obs GROUP BY source').all());

console.log('== 병상');
console.table([db.prepare('SELECT COUNT(*) AS rows, COUNT(DISTINCT hpid) AS hospitals, MAX(tm) AS latest FROM beds').get()]);

console.log('== 일출·일몰');
console.table(db.prepare('SELECT * FROM sun ORDER BY locdate').all());

console.log('== 출처별 수집 성공률 (전체 기간)');
console.table(
  db.prepare(`
    SELECT CASE WHEN source LIKE 'metar:%' THEN 'metar' ELSE source END AS source,
           COUNT(*) AS runs,
           ROUND(100.0 * SUM(ok) / COUNT(*), 1) AS run_ok_pct,
           SUM(requests) AS requests,
           SUM(fail_count) AS failed_requests,
           ROUND(AVG(ms) / 1000.0, 1) AS avg_sec
    FROM runs GROUP BY 1 ORDER BY 1`).all()
);

console.log('== 최근 수집 6건');
console.table(
  db.prepare('SELECT started_at, source, ok, saved, requests, fail_count, ms, SUBSTR(error, 1, 50) AS error FROM runs ORDER BY id DESC LIMIT 6').all()
);
