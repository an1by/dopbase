use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct BackupItem {
  pub key: String,
  pub size: u64,
  pub created_at: String,
  /// What upgrading a 0.1.x backup did, when this upload was one.
  #[serde(skip_serializing_if = "Option::is_none")]
  pub upgrade: Option<super::upgrade::UpgradeReport>,
}

#[derive(Clone, Debug, Default, Deserialize, ToSchema)]
pub struct CreateBackupRequest {
  pub name: Option<String>,
}

#[derive(Clone, Default, Deserialize, ToSchema)]
pub struct RestoreBackupRequest {
  pub master_key: Option<String>,
}

/// Says whether a master key was sent and never prints it.
impl std::fmt::Debug for RestoreBackupRequest {
  fn fmt(
    &self,
    formatter: &mut std::fmt::Formatter<'_>,
  ) -> std::fmt::Result {
    formatter
      .debug_struct("RestoreBackupRequest")
      .field(
        "master_key",
        &self.master_key.as_ref().map(|_| "[redacted]"),
      )
      .finish()
  }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct BackupManifest {
  pub version: String,
  pub created_at: String,
  pub backup_name: String,
  pub magic: String,
}
