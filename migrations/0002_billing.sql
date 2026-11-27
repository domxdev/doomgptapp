ALTER TABLE users ADD COLUMN trial_replies_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN plan_expires_at INTEGER;

CREATE TABLE IF NOT EXISTS billing_payments (
  reference TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK (amount = 1200000),
  currency TEXT NOT NULL CHECK (currency = 'NGN'),
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'failed')) DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);

CREATE INDEX IF NOT EXISTS billing_payments_user_created_idx ON billing_payments(user_id, created_at DESC);
