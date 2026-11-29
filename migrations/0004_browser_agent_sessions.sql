CREATE TABLE IF NOT EXISTS browser_agent_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  browser_session_id TEXT NOT NULL,
  pending_action_id TEXT,
  pending_action TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS browser_agent_sessions_expiry_idx
  ON browser_agent_sessions(expires_at);
