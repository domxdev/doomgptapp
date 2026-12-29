CREATE TABLE IF NOT EXISTS device_push_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS device_push_tokens_user_idx
  ON device_push_tokens(user_id);
