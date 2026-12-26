PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'primary', 'subuser')),
  parent_id TEXT REFERENCES users(id),
  locale TEXT NOT NULL DEFAULT 'ro' CHECK (locale IN ('ro', 'en')),
  created_at INTEGER NOT NULL,
  disabled_at INTEGER,
  CHECK (
    (role IN ('admin', 'primary') AND parent_id IS NULL)
    OR (role = 'subuser' AND parent_id IS NOT NULL)
  )
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE INDEX users_parent ON users(parent_id);

CREATE TABLE login_attempts (
  attempt_key TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX login_attempts_window ON login_attempts(attempt_key, attempted_at);
CREATE INDEX login_attempts_expiry ON login_attempts(attempted_at);
