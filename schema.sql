CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_subject ON sessions(subject);
CREATE INDEX IF NOT EXISTS sessions_by_expiration ON sessions(expires);

CREATE TABLE IF NOT EXISTS guest_usage (id TEXT PRIMARY KEY, uses INTEGER NOT NULL);
