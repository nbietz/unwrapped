CREATE TABLE IF NOT EXISTS album_cache (
  album_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
