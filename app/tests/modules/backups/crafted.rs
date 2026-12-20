//! Backups sealed with this server's key whose contents are not a backup
//! this release can restore. Each is refused before anything is stored.

use super::refusals::{backup_bytes, upload};
use super::*;
use std::io::{Read, Write};

/// A server with a project and an environment, and a fresh backup of it
/// opened back into its zip archive.
async fn opened_backup() -> (TempDir, app::state::AppState, Router, String, Vec<u8>) {
  let (dir, state, router, token) = admin_setup().await;
  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/projects",
    Some(&token),
    Some(json!({ "name": "payments" })),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/projects/payments/environments",
    Some(&token),
    Some(json!({ "name": "dev" })),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let sealed = backup_bytes(&router, &token, "source").await;
  std::fs::remove_file(dir.path().join("backups/source.dop")).unwrap();
  let archive = state.crypto.decrypt_backup(&sealed).unwrap();
  (dir, state, router, token, archive)
}

/// The archive's entries, by name, in order.
fn entries(archive: &[u8]) -> Vec<(String, Vec<u8>)> {
  let mut source = zip::ZipArchive::new(std::io::Cursor::new(archive)).unwrap();
  (0..source.len())
    .map(|index| {
      let mut file = source.by_index(index).unwrap();
      let name = file.name().unwrap().into_owned();
      let mut bytes = Vec::new();
      file.read_to_end(&mut bytes).unwrap();
      (name, bytes)
    })
    .collect()
}

fn sealed(
  state: &app::state::AppState,
  entries: &[(String, Vec<u8>)],
) -> Vec<u8> {
  let mut buffer = std::io::Cursor::new(Vec::new());
  {
    let mut zip = zip::ZipWriter::new(&mut buffer);
    let options = zip::write::SimpleFileOptions::default();
    for (name, bytes) in entries {
      zip.start_file(name.as_str(), options).unwrap();
      zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
  }
  state.crypto.encrypt_backup(&buffer.into_inner()).unwrap()
}

fn replace(
  entries: &mut [(String, Vec<u8>)],
  name: &str,
  bytes: Vec<u8>,
) {
  let entry = entries
    .iter_mut()
    .find(|(entry, _)| entry == name)
    .unwrap_or_else(|| panic!("no {name} in the backup"));
  entry.1 = bytes;
}

fn database(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
  entries
    .iter()
    .find(|(name, _)| name == "dopbase.db")
    .unwrap()
    .1
    .clone()
}

/// `database` with `statements` run on it, foreign keys off.
async fn edited(
  database: &[u8],
  statements: &[&str],
) -> Vec<u8> {
  let dir = TempDir::new().unwrap();
  let path = dir.path().join("edit.db");
  std::fs::write(&path, database).unwrap();
  let options = sqlx::sqlite::SqliteConnectOptions::new()
    .filename(&path)
    .foreign_keys(false);
  let mut connection = sqlx::ConnectOptions::connect(&options).await.unwrap();
  for statement in statements {
    sqlx::query(statement)
      .execute(&mut connection)
      .await
      .unwrap();
  }
  sqlx::Connection::close(connection).await.unwrap();
  std::fs::read(&path).unwrap()
}

/// Uploads `file` and asserts it was refused with `code`, nothing stored.
async fn assert_refused(
  dir: &TempDir,
  router: &Router,
  token: &str,
  file: &[u8],
  code: &str,
) {
  let (status, body) = upload(router, token, &[("file", Some("crafted.dop"), file)]).await;
  assert_eq!(status, 400, "{body}");
  assert!(body["error"][code].is_string(), "{body}");
  assert!(backup_files(dir.path()).is_empty());
}

#[tokio::test]
async fn a_backup_with_an_unknown_format_label_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  let manifest = &entries
    .iter()
    .find(|(name, _)| name == "manifest.json")
    .unwrap()
    .1;
  let mut manifest: Value = serde_json::from_slice(manifest).unwrap();
  manifest["magic"] = json!("DOPBASE_BACKUP_V1");
  replace(
    &mut entries,
    "manifest.json",
    serde_json::to_vec(&manifest).unwrap(),
  );

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_VERSION_UNSUPPORTED",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_with_an_oversized_manifest_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  let manifest = entries
    .iter()
    .find(|(name, _)| name == "manifest.json")
    .unwrap()
    .1
    .clone();
  let mut padded = vec![b' '; 64 * 1024];
  padded.extend_from_slice(&manifest);
  replace(&mut entries, "manifest.json", padded);

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_CORRUPT",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_with_too_many_audit_archive_files_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  for index in 0..17 {
    entries.push((
      format!("audit-archive/audit-0.1.x-{index}-{index}.jsonl"),
      b"{}\n".to_vec(),
    ));
  }

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_CORRUPT",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_whose_database_is_empty_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  replace(&mut entries, "dopbase.db", Vec::new());

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_INVALID_DB",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_from_a_newer_release_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  let newer = edited(
    &database(&entries),
    &["INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES (99991231000000, 'from the future', 1, x'00', 0)"],
  )
  .await;
  replace(&mut entries, "dopbase.db", newer);

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_VERSION_NEWER",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_whose_schema_history_does_not_match_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  let altered = edited(
    &database(&entries),
    &["UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = (SELECT MIN(version) FROM _sqlx_migrations)"],
  )
  .await;
  replace(&mut entries, "dopbase.db", altered);

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_INVALID_DB",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_with_rows_pointing_at_missing_rows_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  let dangling = edited(
    &database(&entries),
    &["UPDATE environments SET project_id = 'prj_gone'"],
  )
  .await;
  replace(&mut entries, "dopbase.db", dangling);

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_CORRUPT",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_backup_whose_database_fails_the_integrity_check_is_refused() {
  let (dir, state, router, token, archive) = opened_backup().await;
  let mut entries = entries(&archive);
  // A NULL in a NOT NULL column, written by editing the schema behind
  // SQLite's back, is the kind of damage `PRAGMA quick_check` reports.
  let damaged = edited(
    &database(&entries),
    &[
      "CREATE TABLE damaged(value TEXT)",
      "INSERT INTO damaged VALUES (NULL)",
      "PRAGMA writable_schema = ON",
      "UPDATE sqlite_master SET sql = 'CREATE TABLE damaged(value TEXT NOT NULL)' WHERE name = 'damaged'",
    ],
  )
  .await;
  replace(&mut entries, "dopbase.db", damaged);

  assert_refused(
    &dir,
    &router,
    &token,
    &sealed(&state, &entries),
    "BACKUP_CORRUPT",
  )
  .await;
  state.db.close().await;
}
