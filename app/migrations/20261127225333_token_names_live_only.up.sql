-- A token's name only has to differ from the live tokens beside it. A
-- revoked or expired token keeps its row for history, but its name is free
-- again. "Live" depends on the clock, which an index can't read, so the
-- create paths check it inside their write transaction (BEGIN IMMEDIATE).
--
-- Dead tokens pile up over the years, so neither lookup reads them:
-- - *_live_name_idx holds only tokens that aren't revoked, ordered by
--   expiry, so the name check jumps to the ones still live.
-- - *_expiry_idx lets a token list start at a cut-off date and skip
--   tokens that expired before it.
--
-- SQLite can't drop a UNIQUE written inside CREATE TABLE, so both tables are
-- rebuilt with everything else unchanged. Nothing references either table,
-- so dropping the old copy cascades nowhere.

CREATE TABLE runner_tokens_new (
  id TEXT PRIMARY KEY,
  environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash BLOB NOT NULL UNIQUE,
  -- The person who made the token. Deleting them deletes it, and it stops
  -- working while they are disabled. NULL only for tokens brought over from
  -- 0.1.x, which didn't record a creator.
  created_by TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT
) STRICT;

INSERT INTO runner_tokens_new (id, environment_id, name, token_hash, created_by, created_at, expires_at, last_used_at, revoked_at)
  SELECT id, environment_id, name, token_hash, created_by, created_at, expires_at, last_used_at, revoked_at
  FROM runner_tokens;
DROP TABLE runner_tokens;
ALTER TABLE runner_tokens_new RENAME TO runner_tokens;

CREATE INDEX runner_tokens_created_by_idx ON runner_tokens (created_by);
CREATE INDEX runner_tokens_live_name_idx ON runner_tokens (environment_id, name, expires_at)
  WHERE revoked_at IS NULL;
CREATE INDEX runner_tokens_expiry_idx ON runner_tokens (environment_id, expires_at);

CREATE TABLE personal_tokens_new (
  id TEXT PRIMARY KEY,
  -- A person's or an AI agent's.
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash BLOB NOT NULL UNIQUE,
  -- all and audit name nothing; project names project_id; environment
  -- names both, and the pair must be a real environment of that project.
  scope TEXT NOT NULL CHECK (scope IN ('all', 'project', 'environment', 'audit')),
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  environment_id TEXT,
  level TEXT NOT NULL CHECK (level IN ('none', 'metadata', 'read', 'write')),
  created_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  -- Personal tokens always expire (tokens/personal/service.rs).
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT,
  FOREIGN KEY (environment_id, project_id)
    REFERENCES environments (id, project_id) ON DELETE CASCADE,
  CHECK ((scope IN ('project', 'environment')) = (project_id IS NOT NULL)),
  CHECK ((scope = 'environment') = (environment_id IS NOT NULL)),
  CHECK ((scope = 'audit') = (level = 'none'))
) STRICT;

INSERT INTO personal_tokens_new (id, account_id, name, token_hash, scope, project_id, environment_id, level, created_by, created_at, expires_at, last_used_at, revoked_at)
  SELECT id, account_id, name, token_hash, scope, project_id, environment_id, level, created_by, created_at, expires_at, last_used_at, revoked_at
  FROM personal_tokens;
DROP TABLE personal_tokens;
ALTER TABLE personal_tokens_new RENAME TO personal_tokens;

CREATE INDEX personal_tokens_project_idx ON personal_tokens (project_id);
CREATE INDEX personal_tokens_environment_idx ON personal_tokens (environment_id, project_id);
CREATE INDEX personal_tokens_created_by_idx ON personal_tokens (created_by);
CREATE INDEX personal_tokens_live_name_idx ON personal_tokens (account_id, name, expires_at)
  WHERE revoked_at IS NULL;
CREATE INDEX personal_tokens_expiry_idx ON personal_tokens (account_id, expires_at);
