ALTER TABLE users ADD COLUMN weekly_credits_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN weekly_window_started_at INTEGER;
ALTER TABLE users ADD COLUMN bonus_credits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN referral_code TEXT;
ALTER TABLE users ADD COLUMN referred_by TEXT REFERENCES users(id);

UPDATE users
SET referral_code = lower(hex(randomblob(8)))
WHERE referral_code IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_referral_code_idx ON users(referral_code);
