CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_subject ON sessions(subject);
CREATE INDEX IF NOT EXISTS sessions_by_expiration ON sessions(expires);

CREATE TABLE IF NOT EXISTS guest_usage (id TEXT PRIMARY KEY, uses INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS oauth_challenges (state_hash TEXT PRIMARY KEY, verifier_hash TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS oauth_challenges_expiry ON oauth_challenges(expires);
CREATE TABLE IF NOT EXISTS legal_acceptance (subject_hash TEXT NOT NULL, version TEXT NOT NULL, accepted_at INTEGER NOT NULL, PRIMARY KEY(subject_hash,version));
