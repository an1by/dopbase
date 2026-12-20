use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use app::config::sqlite_url;
use app::services::db::{DbClient, MIGRATOR};
use app::services::legacy_schema::{LEGACY_MIGRATOR, migrate_legacy};
use chrono::NaiveDateTime;
use regex::Regex;

/// A timestamped migration a later branch would add after the current set.
const PROBE_MIGRATION: &str = "20261024091600_upgrade_probe";
const PROBE_VERSION: i64 = 20_261_024_091_600;
/// The last version before roles and grants replaced the fixed roles.
const BEFORE_ROLES: i64 = 20_261_024_132_208;
/// The last version before service accounts became AI agent accounts.
const BEFORE_PERSONAL_TOKENS: i64 = 20_261_026_065_132;
/// The last version before token names only had to differ among live tokens.
const BEFORE_LIVE_TOKEN_NAMES: i64 = 20_261_121_002_653;
/// Highest version recorded before migrations were renamed.
const LEGACY_HEAD: i64 = 18;

fn migrations_dir() -> PathBuf {
  Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations")
}

/// The 0.1.x migrations, kept for the restore upgrade.
fn legacy_dir() -> PathBuf {
  Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations-legacy")
}

fn migration_files() -> Vec<String> {
  files_in(&migrations_dir())
}

fn files_in(directory: &Path) -> Vec<String> {
  let mut names: Vec<String> = fs::read_dir(directory)
    .unwrap()
    .map(|entry| entry.unwrap().file_name().into_string().unwrap())
    .filter(|name| name.ends_with(".sql"))
    .collect();
  names.sort();
  names
}

fn timestamped_ups() -> Vec<String> {
  let mut names: Vec<String> = files_in(&legacy_dir())
    .into_iter()
    .filter(|name| name.ends_with(".up.sql"))
    .collect();
  names.sort_by_key(|name| migration_version(name));
  names
}

fn migration_version(name: &str) -> i64 {
  name
    .split('_')
    .next()
    .and_then(|version| version.parse().ok())
    .unwrap_or_else(|| panic!("{name}: version is not a number"))
}

#[test]
fn database_migration_files_follow_the_naming_convention() {
  let timestamped = Regex::new(r"^([0-9]{14})_([a-z0-9_]+)\.(up|down)\.sql$").unwrap();

  for name in migration_files().into_iter().chain(files_in(&legacy_dir())) {
    let captures = timestamped
      .captures(&name)
      .unwrap_or_else(|| panic!("{name}: expected YYYYMMDDHHMMSS_<name>.up.sql or .down.sql"));
    let version: i64 = captures[1].parse().unwrap();
    assert!(version > 0, "{name}: version must be positive");
    NaiveDateTime::parse_from_str(&captures[1], "%Y%m%d%H%M%S")
      .unwrap_or_else(|_| panic!("{name}: version is not a valid UTC timestamp"));
  }
}

#[test]
fn every_migration_file_has_a_matching_pair() {
  for directory in [migrations_dir(), legacy_dir()] {
    assert_pairs(&directory);
  }
}

/// 0.2.0 starts from one baseline; later changes add pairs after it.
#[test]
fn the_schema_starts_from_one_baseline() {
  let ups: Vec<String> = migration_files()
    .into_iter()
    .filter(|name| name.ends_with(".up.sql"))
    .collect();
  assert_eq!(
    ups.first().map(String::as_str),
    Some("20261108090000_baseline.up.sql")
  );
  let newest_legacy = files_in(&legacy_dir())
    .iter()
    .map(|name| migration_version(name))
    .max()
    .unwrap();
  assert!(
    ups
      .iter()
      .all(|name| migration_version(name) > newest_legacy),
    "new migrations sort after every 0.1.x one"
  );
}

fn assert_pairs(directory: &Path) {
  let mut pairs = BTreeSet::new();
  for name in files_in(directory) {
    let pair = name
      .strip_suffix(".up.sql")
      .or_else(|| name.strip_suffix(".down.sql"))
      .unwrap_or_else(|| panic!("{name}: expected an .up.sql or .down.sql suffix"));
    pairs.insert(pair.to_owned());
  }

  for pair in pairs {
    for suffix in ["up", "down"] {
      let file = format!("{pair}.{suffix}.sql");
      assert!(directory.join(&file).is_file(), "{file} is missing");
    }
  }
}

#[tokio::test]
async fn applies_an_older_pending_migration_after_a_newer_one() {
  let directory = tempfile::TempDir::new().unwrap();
  let migrations = directory.path().join("migrations");
  fs::create_dir(&migrations).unwrap();
  write_migration(
    &migrations,
    "20260101000000_later",
    "CREATE TABLE later (id INTEGER PRIMARY KEY);",
    "DROP TABLE IF EXISTS later;",
  );

  let database_dir = tempfile::TempDir::new().unwrap();
  let database = database_dir.path().join("out-of-order.db");
  let db = DbClient::connect(&sqlite_url(&database)).await.unwrap();

  let later = sqlx::migrate::Migrator::new(migrations.as_path())
    .await
    .unwrap();
  later.run(db.pool()).await.unwrap();
  assert_table(&db, "later", true).await;

  // A branch written earlier merges after the newer migration was applied.
  write_migration(
    &migrations,
    "20250101000000_earlier",
    "CREATE TABLE earlier (id INTEGER PRIMARY KEY);",
    "DROP TABLE IF EXISTS earlier;",
  );

  let both = sqlx::migrate::Migrator::new(migrations.as_path())
    .await
    .unwrap();
  both.run(db.pool()).await.unwrap();

  assert_table(&db, "earlier", true).await;
  assert_table(&db, "later", true).await;
  let versions: Vec<i64> =
    sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
      .fetch_all(db.pool())
      .await
      .unwrap();
  assert_eq!(versions, [20250101000000, 20260101000000]);
  db.close().await;
}

#[tokio::test]
async fn applies_a_new_migration_to_an_existing_database() {
  let database_dir = tempfile::TempDir::new().unwrap();
  let database = database_dir.path().join("existing.db");
  let db = DbClient::connect(&sqlite_url(&database)).await.unwrap();
  MIGRATOR.run(db.pool()).await.unwrap();

  // Mirror the migrations a build with a new timestamped migration would
  // embed, then apply it to a database that already has the current versions.
  let directory = tempfile::TempDir::new().unwrap();
  let migrations = directory.path().join("migrations");
  fs::create_dir(&migrations).unwrap();
  for name in migration_files() {
    fs::copy(migrations_dir().join(&name), migrations.join(&name)).unwrap();
  }
  write_migration(
    &migrations,
    PROBE_MIGRATION,
    "CREATE TABLE upgrade_probe (id INTEGER PRIMARY KEY);",
    "DROP TABLE IF EXISTS upgrade_probe;",
  );

  let upgraded = sqlx::migrate::Migrator::new(migrations.as_path())
    .await
    .unwrap();
  upgraded.run(db.pool()).await.unwrap();
  assert_table(&db, "upgrade_probe", true).await;

  upgraded.undo(db.pool(), PROBE_VERSION - 1).await.unwrap();
  assert_table(&db, "upgrade_probe", false).await;

  // The embedded migrator still accepts the current checksums and finds
  // nothing left to apply.
  MIGRATOR.run(db.pool()).await.unwrap();
  db.close().await;
}

#[tokio::test]
async fn upgrading_to_roles_keeps_every_account_s_access() {
  let database_dir = tempfile::TempDir::new().unwrap();
  let db = DbClient::connect(&sqlite_url(&database_dir.path().join("roles.db")))
    .await
    .unwrap();
  LEGACY_MIGRATOR.run(db.pool()).await.unwrap();
  LEGACY_MIGRATOR.undo(db.pool(), BEFORE_ROLES).await.unwrap();
  assert_table(&db, "roles", false).await;
  for (id, role) in [
    ("usr_root", "root"),
    ("usr_admin", "admin"),
    ("usr_member", "member"),
  ] {
    sqlx::query("INSERT INTO admins(id,email,password_hash,role,created_at,updated_at) VALUES(?,?,'',?,'t','t')")
      .bind(id)
      .bind(format!("{id}@dopbase.com"))
      .bind(role)
      .execute(db.pool())
      .await
      .unwrap();
  }

  LEGACY_MIGRATOR.run(db.pool()).await.unwrap();

  let accounts: Vec<(String, i64, Option<String>, String)> =
    sqlx::query_as("SELECT id, is_root, role_id, status FROM admins ORDER BY id")
      .fetch_all(db.pool())
      .await
      .unwrap();
  assert_eq!(
    accounts,
    [
      (
        "usr_admin".into(),
        0,
        Some("rol_admin".into()),
        "active".into()
      ),
      (
        "usr_member".into(),
        0,
        Some("rol_member".into()),
        "active".into()
      ),
      ("usr_root".into(), 1, None, "active".into()),
    ]
  );
  let grants: Vec<(String, String, String, String)> = sqlx::query_as(
    "SELECT principal_id, scope_type, scope_id, level FROM grants ORDER BY principal_id",
  )
  .fetch_all(db.pool())
  .await
  .unwrap();
  assert_eq!(
    grants,
    [
      (
        "usr_admin".into(),
        "all".into(),
        String::new(),
        "project_manager".into()
      ),
      (
        "usr_member".into(),
        "all".into(),
        String::new(),
        "write".into()
      ),
    ]
  );
  let built_in: Vec<String> =
    sqlx::query_scalar("SELECT id FROM roles WHERE builtin = 1 ORDER BY rank")
      .fetch_all(db.pool())
      .await
      .unwrap();
  assert_eq!(
    built_in,
    ["rol_admin", "rol_member", "rol_auditor", "rol_ai_agent"]
  );
  let agent_levels: (String, String) =
    sqlx::query_as("SELECT max_level, token_max_level FROM roles WHERE id = 'rol_ai_agent'")
      .fetch_one(db.pool())
      .await
      .unwrap();
  assert_eq!(agent_levels, ("write".into(), "write".into()));
  db.close().await;
}

#[tokio::test]
async fn rewrites_versions_recorded_before_the_timestamped_rename() {
  let database_dir = tempfile::TempDir::new().unwrap();
  let database = database_dir.path().join("legacy.db");
  let db = DbClient::connect(&sqlite_url(&database)).await.unwrap();

  // Rebuild what a 0.1.9 database recorded: the same SQL under four-digit
  // versions. The migrator matches rows by checksum, so the descriptions here
  // do not matter.
  let directory = tempfile::TempDir::new().unwrap();
  let legacy = directory.path().join("legacy");
  fs::create_dir(&legacy).unwrap();
  for (index, name) in timestamped_ups()
    .iter()
    .take(LEGACY_HEAD as usize)
    .enumerate()
  {
    let version = index + 1;
    fs::copy(
      legacy_dir().join(name),
      legacy.join(format!("{version:04}_legacy.up.sql")),
    )
    .unwrap();
    fs::write(legacy.join(format!("{version:04}_legacy.down.sql")), "").unwrap();
  }
  let migrator = sqlx::migrate::Migrator::new(legacy.as_path())
    .await
    .unwrap();
  migrator.run(db.pool()).await.unwrap();
  let versions: Vec<i64> =
    sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
      .fetch_all(db.pool())
      .await
      .unwrap();
  assert_eq!(versions, (1..=LEGACY_HEAD).collect::<Vec<_>>());

  // The restore upgrade runs this pass on every 0.1.x backup; a second
  // run must be a no-op.
  migrate_legacy(db.pool()).await.unwrap();
  migrate_legacy(db.pool()).await.unwrap();

  let rows: Vec<(i64, String)> =
    sqlx::query_as("SELECT version, description FROM _sqlx_migrations ORDER BY version")
      .fetch_all(db.pool())
      .await
      .unwrap();
  assert_eq!(rows.len(), timestamped_ups().len());
  assert!(rows.iter().all(|(version, _)| *version > LEGACY_HEAD));
  assert_eq!(
    rows
      .first()
      .map(|(version, description)| (*version, description.as_str())),
    Some((20260829031127, "instance metadata"))
  );
  assert!(
    rows
      .iter()
      .any(|(version, description)| *version == 20261024010048 && description == "secret versions"),
    "the last 0.1.9 migration keeps its checksum"
  );
  db.close().await;
}

fn write_migration(
  directory: &Path,
  stem: &str,
  up: &str,
  down: &str,
) {
  fs::write(directory.join(format!("{stem}.up.sql")), up).unwrap();
  fs::write(directory.join(format!("{stem}.down.sql")), down).unwrap();
}

async fn assert_table(
  db: &DbClient,
  name: &str,
  expected: bool,
) {
  let exists: bool = sqlx::query_scalar(
    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?)",
  )
  .bind(name)
  .fetch_one(db.pool())
  .await
  .unwrap();
  assert_eq!(exists, expected, "unexpected state for table {name}");
}

#[tokio::test]
async fn service_accounts_become_ai_agent_accounts_whose_tokens_keep_working() {
  let database_dir = tempfile::TempDir::new().unwrap();
  let db = DbClient::connect(&sqlite_url(&database_dir.path().join("agents.db")))
    .await
    .unwrap();
  LEGACY_MIGRATOR.run(db.pool()).await.unwrap();
  LEGACY_MIGRATOR
    .undo(db.pool(), BEFORE_PERSONAL_TOKENS)
    .await
    .unwrap();
  assert_table(&db, "personal_tokens", false).await;
  sqlx::query("INSERT INTO admins(id,email,password_hash,role,role_id,is_root,created_at,updated_at) VALUES('usr_root','root@dopbase.com','','root',NULL,1,'t','t')")
    .execute(db.pool())
    .await
    .unwrap();
  sqlx::query("INSERT INTO service_accounts(id,name,role,created_at,updated_at) VALUES('aia_build','build-agent','ai_agent','t','t')")
    .execute(db.pool())
    .await
    .unwrap();
  let hash = app::services::token::hash("dpa_existing");
  sqlx::query("INSERT INTO agent_tokens(id,service_account_id,name,token_hash,created_at,expires_at) VALUES('ait_build','aia_build','ci',?,'t',NULL)")
    .bind(&hash)
    .execute(db.pool())
    .await
    .unwrap();

  LEGACY_MIGRATOR.run(db.pool()).await.unwrap();

  assert_table(&db, "service_accounts", false).await;
  assert_table(&db, "agent_tokens", false).await;
  let agent: (String, String, Option<String>, String) = sqlx::query_as(
    "SELECT email, role_id, owner_id, password_hash FROM admins WHERE id = 'aia_build'",
  )
  .fetch_one(db.pool())
  .await
  .unwrap();
  assert_eq!(
    agent,
    (
      "build-agent".into(),
      "rol_ai_agent".into(),
      Some("usr_root".into()),
      String::new()
    )
  );
  let grant: (String, String) = sqlx::query_as(
    "SELECT scope_type, level FROM grants WHERE principal_type = 'user' AND principal_id = 'aia_build'",
  )
  .fetch_one(db.pool())
  .await
  .unwrap();
  assert_eq!(grant, ("all".into(), "metadata".into()));
  let token: (String, String, String) =
    sqlx::query_as("SELECT user_id, scope_type, level FROM personal_tokens WHERE token_hash = ?")
      .bind(&hash)
      .fetch_one(db.pool())
      .await
      .unwrap();
  assert_eq!(token, ("aia_build".into(), "all".into(), "metadata".into()));

  // And back: the agent is a service account again with its token.
  LEGACY_MIGRATOR
    .undo(db.pool(), BEFORE_PERSONAL_TOKENS)
    .await
    .unwrap();
  let restored: i64 = sqlx::query_scalar(
    "SELECT COUNT(*) FROM agent_tokens t JOIN service_accounts s ON s.id = t.service_account_id WHERE s.name = 'build-agent'",
  )
  .fetch_one(db.pool())
  .await
  .unwrap();
  assert_eq!(restored, 1);
  db.close().await;
}

#[tokio::test]
async fn token_names_repeat_across_dead_tokens_and_part_again_on_undo() {
  let db = DbClient::connect("sqlite::memory:").await.unwrap();
  MIGRATOR.run(db.pool()).await.unwrap();
  for statement in [
    "INSERT INTO accounts (id, kind, is_root, created_at, updated_at) VALUES ('usr_root', 'user', 1, 't', 't')",
    "INSERT INTO users (id, email, password_hash) VALUES ('usr_root', 'root@dopbase.com', 'h')",
    "INSERT INTO projects (id, name, created_at, updated_at) VALUES ('prj_api', 'api', 't', 't')",
    "INSERT INTO environments (id, project_id, name, protected, created_at, updated_at) VALUES ('env_dev', 'prj_api', 'dev', 0, 't', 't')",
    // One live and two revoked tokens per table, all named deploy.
    "INSERT INTO runner_tokens (id, environment_id, name, token_hash, created_by, created_at, revoked_at) VALUES \
       ('tok_01OLDAAA', 'env_dev', 'deploy', x'01', 'usr_root', '2026-01-01', '2026-02-01'), \
       ('tok_01OLDBBB', 'env_dev', 'deploy', x'02', 'usr_root', '2026-03-01', '2026-04-01'), \
       ('tok_01LIVECC', 'env_dev', 'deploy', x'03', 'usr_root', '2026-02-15', NULL)",
    "INSERT INTO personal_tokens (id, account_id, name, token_hash, scope, level, created_at, expires_at, revoked_at) VALUES \
       ('ptk_01OLDAAA', 'usr_root', 'deploy', x'11', 'all', 'read', '2026-01-01', '2027-01-01', '2026-02-01'), \
       ('ptk_01OLDBBB', 'usr_root', 'deploy', x'12', 'all', 'read', '2026-03-01', '2027-01-01', '2026-04-01'), \
       ('ptk_01LIVECC', 'usr_root', 'deploy', x'13', 'all', 'read', '2026-02-15', '2027-01-01', NULL)",
  ] {
    sqlx::query(statement)
      .execute(db.pool())
      .await
      .unwrap_or_else(|error| panic!("{statement}: {error}"));
  }

  // The live token keeps its name; each older one gets the end of its id.
  MIGRATOR
    .undo(db.pool(), BEFORE_LIVE_TOKEN_NAMES)
    .await
    .unwrap();
  for table in ["runner_tokens", "personal_tokens"] {
    let names: Vec<(String, String)> =
      sqlx::query_as(&format!("SELECT id, name FROM {table} ORDER BY id"))
        .fetch_all(db.pool())
        .await
        .unwrap();
    let prefix = if table == "runner_tokens" {
      "tok"
    } else {
      "ptk"
    };
    assert_eq!(
      names,
      [
        (format!("{prefix}_01LIVECC"), "deploy".into()),
        (format!("{prefix}_01OLDAAA"), "deploy-oldaaa".into()),
        (format!("{prefix}_01OLDBBB"), "deploy-oldbbb".into()),
      ],
      "{table}"
    );
  }
  MIGRATOR.run(db.pool()).await.unwrap();
  db.close().await;
}
