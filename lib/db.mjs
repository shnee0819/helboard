// SQLite DB 열기 + 표 만들기
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const FILE = process.env.HELBOARD_DB || path.join(process.cwd(), 'data', 'helboard.db');

export function openDb() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const db = new Database(FILE);
  db.pragma('journal_mode = WAL'); // 수집기가 쓰는 동안 웹이 읽을 수 있게
  db.pragma('busy_timeout = 5000');
  db.exec(`
    -- 관측값: 출처(aws/sea/metar) + 지점 + 관측시각 이 같으면 한 번만 저장
    CREATE TABLE IF NOT EXISTS obs (
      source TEXT NOT NULL,
      stn    TEXT NOT NULL,
      tm     TEXT NOT NULL,          -- 관측시각 KST YYYYMMDDHHmm
      collected_at TEXT NOT NULL,    -- 우리가 받은 시각 (ISO)
      wd REAL, ws REAL, gust REAL,   -- 풍향(deg), 풍속(m/s), 순간최대(m/s)
      ta REAL, hm REAL, pa REAL,     -- 기온, 습도, 기압
      rn60 REAL, rn_day REAL,        -- 1시간·일 강수(mm)
      wave REAL, tw REAL,            -- 유의파고(m), 수온
      vis REAL, ceiling REAL,        -- 시정(m), 운고(ft)
      PRIMARY KEY (source, stn, tm)
    );
    CREATE INDEX IF NOT EXISTS obs_stn_time ON obs (stn, tm);

    -- 수집 기록: 성공률·지연 계산용
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      source TEXT NOT NULL,
      ok INTEGER NOT NULL,
      saved INTEGER NOT NULL DEFAULT 0,
      ms INTEGER,
      error TEXT
    );
  `);
  return db;
}

export function saveObs(db, list) {
  const now = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO obs
      (source, stn, tm, collected_at, wd, ws, gust, ta, hm, pa, rn60, rn_day, wave, tw, vis, ceiling)
    VALUES
      (@source, @stn, @tm, @now, @wd, @ws, @gust, @ta, @hm, @pa, @rn60, @rnDay, @wave, @tw, @vis, @ceiling)
  `);
  const fields = ['wd', 'ws', 'gust', 'ta', 'hm', 'pa', 'rn60', 'rnDay', 'wave', 'tw', 'vis', 'ceiling'];
  let saved = 0;
  db.transaction(() => {
    for (const o of list) {
      const row = { now, source: o.source, stn: String(o.stn), tm: o.tm };
      for (const f of fields) row[f] = o[f] ?? null;
      saved += stmt.run(row).changes;
    }
  })();
  return saved;
}

export function logRun(db, run) {
  db.prepare(
    `INSERT INTO runs (started_at, source, ok, saved, ms, error) VALUES (@started_at, @source, @ok, @saved, @ms, @error)`
  ).run({ saved: 0, ms: null, error: null, ...run });
}
