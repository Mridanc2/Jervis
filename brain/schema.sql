-- Gabby brain — D1 schema (also created automatically on first request).
-- Apply manually with:
--   wrangler d1 execute gabby-memory --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS memories (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  category   TEXT,
  fact       TEXT NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS audit_log (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  ts     INTEGER,
  kind   TEXT,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);
