ALTER TABLE messages ADD COLUMN status TEXT
  CHECK (status IN ('pending', 'complete', 'failed'));

CREATE INDEX IF NOT EXISTS messages_pending_chat_idx
  ON messages(chat_id, status)
  WHERE status = 'pending';
