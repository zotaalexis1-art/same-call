CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  email TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_subject ON sessions(subject);
CREATE INDEX IF NOT EXISTS sessions_by_expiration ON sessions(expires);

CREATE TABLE IF NOT EXISTS guest_usage (id TEXT PRIMARY KEY, uses INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS access_grants (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  feature TEXT NOT NULL,
  source TEXT NOT NULL,
  plan TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  event_occurred_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS access_grants_by_subject_feature ON access_grants(subject, feature, active);
CREATE INDEX IF NOT EXISTS access_grants_by_expiration ON access_grants(expires_at);

CREATE TABLE IF NOT EXISTS webhook_events (
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS webhook_events_by_received_at ON webhook_events(received_at);

CREATE TABLE IF NOT EXISTS saved_templates (
  subject TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (subject, id)
);
CREATE INDEX IF NOT EXISTS saved_templates_by_subject_updated ON saved_templates(subject, updated_at DESC);
