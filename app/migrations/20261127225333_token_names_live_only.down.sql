-- Makes token names unique across every row again, revoked and expired ones
-- included. Where a name was reused, the newest token keeps it (a live one
-- first) and each older one gets "-" and the end of its id added, so the
-- rows still fit the old constraint.

CREATE TABLE runner_tokens_old (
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
  revoked_at TEXT,
  UNIQUE (environment_id, name)
) STRICT;

INSERT INTO runner_tokens_old (id, environment_id, name, token_hash, created_by, created_at, expires_at, last_used_at, revoked_at)
  SELECT id, environment_id,
    CASE WHEN rank = 1 THEN name ELSE name || '-' || lower(substr(id, -6)) END,
    token_hash, created_by, created_at, expires_at, last_used_at, revoked_at
  FROM (
    SELECT *, ROW_NUMBER() OVER (
      PARTITION BY environment_id, name
      ORDER BY revoked_at IS NULL DESC, created_at DESC, id DESC
    ) AS rank
    FROM runner_tokens
  );
DROP TABLE runner_tokens;
ALTER TABLE runner_tokens_old RENAME TO runner_tokens;

CREATE INDEX runner_tokens_created_by_idx ON runner_tokens (created_by);

CREATE TABLE personal_tokens_old (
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
  UNIQUE (account_id, name),
  FOREIGN KEY (environment_id, project_id)
    REFERENCES environments (id, project_id) ON DELETE CASCADE,
  CHECK ((scope IN ('project', 'environment')) = (project_id IS NOT NULL)),
  CHECK ((scope = 'environment') = (environment_id IS NOT NULL)),
  CHECK ((scope = 'audit') = (level = 'none'))
) STRICT;

INSERT INTO personal_tokens_old (id, account_id, name, token_hash, scope, project_id, environment_id, level, created_by, created_at, expires_at, last_used_at, revoked_at)
  SELECT id, account_id,
    CASE WHEN rank = 1 THEN name ELSE name || '-' || lower(substr(id, -6)) END,
    token_hash, scope, project_id, environment_id, level, created_by, created_at, expires_at, last_used_at, revoked_at
  FROM (
    SELECT *, ROW_NUMBER() OVER (
      PARTITION BY account_id, name
      ORDER BY revoked_at IS NULL DESC, created_at DESC, id DESC
    ) AS rank
    FROM personal_tokens
  );
DROP TABLE personal_tokens;
ALTER TABLE personal_tokens_old RENAME TO personal_tokens;

CREATE INDEX personal_tokens_project_idx ON personal_tokens (project_id);
CREATE INDEX personal_tokens_environment_idx ON personal_tokens (environment_id, project_id);
CREATE INDEX personal_tokens_created_by_idx ON personal_tokens (created_by);
