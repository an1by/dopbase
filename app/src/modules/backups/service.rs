use crate::utils::time::Stamp;
use std::{fs, path::PathBuf, sync::LazyLock};

use chrono::Utc;
use regex::Regex;

use super::model::*;
use crate::{
  extractors::{require_capability, require_recent_auth},
  http::HttpError,
  models::AuthIdentity,
  modules::common,
  services::authx::Capability,
  state::AppState,
  utils::private_file,
};

const BACKUP_DIR_NAME: &str = "backups";
const BACKUP_EXTENSION: &str = ".dop";
pub use super::snapshot::PreservedAdmin;
use super::{snapshot, upgrade::UpgradeReport};

/// Where backups live. [`write_backup`] creates the folder on first use.
pub fn backup_dir(state: &AppState) -> PathBuf {
  state.config.data_dir.join(BACKUP_DIR_NAME)
}

/// Writes a new backup file, creating the folder (owner only) on first use.
/// Runs off the async workers: the write and its fsync cover up to 250 MB.
pub(crate) async fn write_backup(
  path: PathBuf,
  bytes: Vec<u8>,
) -> Result<(), HttpError> {
  let written = tokio::task::spawn_blocking(move || -> anyhow::Result<()> {
    if let Some(dir) = path.parent().filter(|dir| !dir.exists()) {
      fs::create_dir_all(dir)?;
      #[cfg(unix)]
      {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
      }
    }
    private_file::write(&path, &bytes, false)
  })
  .await;
  match written {
    Ok(Ok(())) => Ok(()),
    Ok(Err(error)) => {
      tracing::error!(error = format!("{error:#}"), "failed to write backup file");
      Err(HttpError::internal())
    }
    Err(error) => {
      tracing::error!(%error, "the backup write task failed");
      Err(HttpError::internal())
    }
  }
}

/// Removes a backup file that a failed step left behind. A failure is only
/// logged: the caller is already answering with the error that led here.
pub(crate) fn remove_leftover(path: &std::path::Path) {
  if let Err(error) = fs::remove_file(path) {
    tracing::warn!(%error, path = %path.display(), "a leftover backup file could not be removed");
  }
}

/// `base.dop` in `dir`, or `base_1.dop` and so on when that is taken.
pub(crate) fn free_key(
  dir: &std::path::Path,
  base: &str,
) -> String {
  let mut key = format!("{base}{BACKUP_EXTENSION}");
  let mut counter = 1;
  while dir.join(&key).exists() {
    key = format!("{base}_{counter}{BACKUP_EXTENSION}");
    counter += 1;
  }
  key
}

/// The backups in `dir`, newest first. Reads the folder, so it runs on the
/// blocking pool.
fn read_backups(dir: &std::path::Path) -> Vec<BackupItem> {
  let mut items = Vec::new();
  if let Ok(entries) = fs::read_dir(dir) {
    for entry in entries.flatten() {
      let path = entry.path();
      if path.is_file()
        && path
          .extension()
          .and_then(|ext| ext.to_str())
          .is_some_and(|ext| ext == "dop")
      {
        let key = entry.file_name().to_string_lossy().to_string();
        if sanitize_key(&key).is_err() {
          continue;
        }
        if let Ok(meta) = entry.metadata() {
          let size = meta.len();
          let created_at = meta
            .modified()
            .or_else(|_| meta.created())
            .map(|t| chrono::DateTime::<Utc>::from(t).stamp())
            .unwrap_or_else(|_| Utc::now().stamp());
          items.push(BackupItem {
            key,
            size,
            created_at,
            upgrade: None,
          });
        }
      }
    }
  }
  items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
  items
}

pub fn sanitize_key(key: &str) -> Result<String, HttpError> {
  static KEY_REGEX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-zA-Z0-9_-]+\.dop$").expect("the pattern is a literal that compiles")
  });

  if !KEY_REGEX.is_match(key) || key.contains("..") || key.contains('/') || key.contains('\\') {
    return Err(HttpError::bad_request(
      "BACKUP_KEY_INVALID",
      "Backup key is invalid.",
    ));
  }
  Ok(key.to_string())
}

pub fn sanitize_name(name: &str) -> Result<String, HttpError> {
  static NAME_REGEX: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-zA-Z0-9_-]+$").expect("the pattern is a literal that compiles")
  });

  let trimmed = name.trim();
  let base = trimmed.strip_suffix(BACKUP_EXTENSION).unwrap_or(trimmed);
  if base.is_empty() || base.len() > 64 || !NAME_REGEX.is_match(base) {
    return Err(HttpError::bad_request(
      "BACKUP_NAME_INVALID",
      "Backup name must only contain alphanumeric characters, dashes, and underscores.",
    ));
  }
  Ok(base.to_string())
}

pub async fn list(
  state: &AppState,
  identity: &AuthIdentity,
) -> Result<Vec<BackupItem>, HttpError> {
  require_capability(identity, Capability::InstanceBackup)?;
  let dir = backup_dir(state);
  tokio::task::spawn_blocking(move || read_backups(&dir))
    .await
    .map_err(|error| {
      tracing::error!(%error, "listing backups failed");
      HttpError::internal()
    })
}

pub async fn create(
  state: &AppState,
  identity: &AuthIdentity,
  request: CreateBackupRequest,
) -> Result<BackupItem, HttpError> {
  let (admin_id, email) = require_capability(identity, Capability::InstanceBackup)?;
  let dir = backup_dir(state);

  let key = if let Some(raw_name) = request.name.filter(|n| !n.trim().is_empty()) {
    let base = sanitize_name(&raw_name)?;
    format!("{base}.dop")
  } else {
    let timestamp = Utc::now().format("%Y%m%d_%H%M%S");
    format!("dopbase_backup_{timestamp}.dop")
  };

  let file_path = dir.join(&key);
  if file_path.exists() {
    return Err(HttpError::conflict(
      "BACKUP_EXISTS",
      "A backup with this name already exists.",
    ));
  }

  let encrypted = snapshot::create(state, &key).await?;

  let size = encrypted.len() as u64;
  write_backup(file_path.clone(), encrypted).await?;
  let created_at = Utc::now().stamp();

  // A backup nobody can see being made doesn't stay.
  if let Err(error) = common::audit_standalone(
    state.db.pool(),
    identity.audit_actor_type(),
    Some(admin_id),
    Some(email),
    crate::services::events::Action::BackupCreated,
    None,
    None,
    Some("backup"),
    Some(&key),
    serde_json::json!({ "key": key, "size": size }),
  )
  .await
  {
    remove_leftover(&file_path);
    return Err(error.into());
  }

  Ok(BackupItem {
    key,
    size,
    created_at,
    upgrade: None,
  })
}

pub async fn read_for_download(
  state: &AppState,
  identity: &AuthIdentity,
  key: &str,
) -> Result<(PathBuf, u64), HttpError> {
  let (admin_id, email) = require_capability(identity, Capability::InstanceBackup)?;
  let safe_key = sanitize_key(key)?;
  let file_path = backup_dir(state).join(&safe_key);

  if !file_path.exists() {
    return Err(HttpError::not_found(
      "BACKUP_NOT_FOUND",
      "The requested backup was not found.",
    ));
  }

  let size = fs::metadata(&file_path)
    .map_err(|_| HttpError::internal())?
    .len();

  // Handing out a backup is refused when it can't be recorded.
  common::audit_standalone(
    state.db.pool(),
    identity.audit_actor_type(),
    Some(admin_id),
    Some(email),
    crate::services::events::Action::BackupDownloaded,
    None,
    None,
    Some("backup"),
    Some(&safe_key),
    serde_json::json!({ "key": safe_key, "size": size }),
  )
  .await?;

  Ok((file_path, size))
}

pub async fn upload(
  state: &AppState,
  identity: &AuthIdentity,
  file_name: &str,
  bytes: Vec<u8>,
  provided_master_key: Option<&crate::services::crypto::MasterKey>,
) -> Result<BackupItem, HttpError> {
  let (admin_id, email) = require_capability(identity, Capability::InstanceBackup)?;

  if bytes.len() > snapshot::MAX_BACKUP_FILE_BYTES {
    return Err(HttpError::bad_request(
      "BACKUP_FILE_TOO_LARGE",
      "Backup file exceeds the 250 MB limit.",
    ));
  }

  // 1. Try decrypting with current system master key first.
  // 1. Try decrypting with this server's master key, then the given one.
  let opened = match snapshot::open_file(state, bytes, provided_master_key).await? {
    Ok(opened) => opened,
    Err(snapshot::Unopened::WrongKey) => {
      tracing::warn!("uploaded backup verification failed with provided key");
      return Err(HttpError::bad_request(
        "BACKUP_INVALID",
        "Backup could not be decrypted or authenticated with the provided master key.",
      ));
    }
    Err(snapshot::Unopened::KeyRequired) => {
      return Err(HttpError::bad_request(
        "BACKUP_KEY_REQUIRED",
        "This backup was created on a different server or with a different master key. Please provide the master key from that server to import it.",
      ));
    }
  };
  let needs_rekey = opened.rekey_from.is_some();

  // 2. Check it the way a restore would: unpack, upgrade a 0.1.x backup,
  // migrate, check integrity, and re-key it to this server. A backup that
  // needed none of that is kept byte for byte.
  let prepared = snapshot::prepare(state, opened.archive, opened.rekey_from.as_ref()).await?;
  let upgrade = prepared.upgrade.clone();
  let final_bytes = if needs_rekey || upgrade.is_some() {
    snapshot::seal(state, &prepared, file_name).await?
  } else {
    opened.file
  };
  drop(prepared);

  let dir = backup_dir(state);
  let base_name = file_name
    .strip_suffix(BACKUP_EXTENSION)
    .unwrap_or(file_name);
  let safe_base = sanitize_name(base_name).unwrap_or_else(|_| {
    let timestamp = Utc::now().format("%Y%m%d_%H%M%S");
    format!("uploaded_backup_{timestamp}")
  });

  let target_key = free_key(&dir, &safe_base);

  let target_path = dir.join(&target_key);
  let size = final_bytes.len() as u64;
  write_backup(target_path.clone(), final_bytes).await?;
  let created_at = Utc::now().stamp();

  let recorded = common::audit_standalone(
    state.db.pool(),
    identity.audit_actor_type(),
    Some(admin_id),
    Some(email),
    crate::services::events::Action::BackupUploaded,
    None,
    None,
    Some("backup"),
    Some(&target_key),
    serde_json::json!({
      "key": target_key,
      "size": size,
      "rekeyed": needs_rekey,
      "upgradedFrom": upgrade.as_ref().map(|report| report.upgraded_from.as_str()),
    }),
  )
  .await;
  if let Err(error) = recorded {
    remove_leftover(&target_path);
    return Err(error.into());
  }

  Ok(BackupItem {
    key: target_key,
    size,
    created_at,
    upgrade,
  })
}

pub async fn restore(
  state: &AppState,
  identity: &AuthIdentity,
  key: &str,
  provided_master_key: Option<&crate::services::crypto::MasterKey>,
) -> Result<Option<UpgradeReport>, HttpError> {
  require_recent_auth(state, identity)?;
  let (admin_id, email) = require_capability(identity, Capability::InstanceBackup)?;
  let safe_key = sanitize_key(key)?;
  let file_path = backup_dir(state).join(&safe_key);

  if !file_path.exists() {
    return Err(HttpError::not_found(
      "BACKUP_NOT_FOUND",
      "The requested backup was not found.",
    ));
  }

  let encrypted = tokio::fs::read(&file_path)
    .await
    .map_err(|_| HttpError::internal())?;
  let opened = match snapshot::open_file(state, encrypted, provided_master_key).await? {
    Ok(opened) => opened,
    Err(snapshot::Unopened::WrongKey) => {
      return Err(HttpError::bad_request(
        "BACKUP_DECRYPT_FAILED",
        "Failed to decrypt backup with the provided master key.",
      ));
    }
    Err(snapshot::Unopened::KeyRequired) => {
      return Err(HttpError::bad_request(
        "BACKUP_DECRYPT_FAILED",
        "Failed to decrypt backup. Ensure you provided the correct master key for this backup.",
      ));
    }
  };

  let prepared = snapshot::prepare(state, opened.archive, opened.rekey_from.as_ref()).await?;
  let details = match &prepared.upgrade {
    Some(report) => serde_json::json!({
      "upgradedFrom": report.upgraded_from,
      "upgrade": report,
    }),
    None => serde_json::json!({}),
  };
  snapshot::apply(
    state,
    &prepared,
    Some(PreservedAdmin {
      admin_id,
      email,
      session_id: session_id_from_identity(identity),
      actor_type: identity.audit_actor_type(),
    }),
    snapshot::RestoreRecord {
      key: &safe_key,
      details,
    },
  )
  .await?;
  Ok(prepared.upgrade.clone())
}

fn session_id_from_identity(identity: &AuthIdentity) -> &str {
  match identity {
    AuthIdentity::Admin { session_id, .. } => session_id,
    AuthIdentity::Runner { .. } => "",
    AuthIdentity::Token { .. } => "",
  }
}

pub async fn delete(
  state: &AppState,
  identity: &AuthIdentity,
  key: &str,
) -> Result<(), HttpError> {
  let (admin_id, email) = require_capability(identity, Capability::InstanceBackup)?;
  let safe_key = sanitize_key(key)?;
  let file_path = backup_dir(state).join(&safe_key);

  if !file_path.exists() {
    return Err(HttpError::not_found(
      "BACKUP_NOT_FOUND",
      "The requested backup was not found.",
    ));
  }

  // Recorded first, removed second, committed last: a deletion that can't
  // be recorded leaves the file alone.
  let mut tx = crate::services::change::Change::begin(state.db.pool()).await?;
  common::audit(
    &mut tx,
    identity.audit_actor_type(),
    Some(admin_id),
    Some(email),
    crate::services::events::Action::BackupDeleted,
    None,
    None,
    Some("backup"),
    Some(&safe_key),
    serde_json::json!({ "key": safe_key }),
  )
  .await?;
  fs::remove_file(&file_path).map_err(|error| {
    tracing::error!(%error, "failed to delete backup file");
    HttpError::internal()
  })?;
  if let Err(error) = tx.commit().await {
    tracing::error!(%error, key = %safe_key, "a deleted backup could not be recorded");
    return Err(error.into());
  }

  Ok(())
}
