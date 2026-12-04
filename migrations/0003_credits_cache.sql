CREATE TABLE IF NOT EXISTS credits_cache (
  isrc TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credits_cache_expires ON credits_cache(expires_at);
