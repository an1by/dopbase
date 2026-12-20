use crate::utils::time::Stamp;
use std::{fs, path::Path, sync::Arc};

use anyhow::{Context, Result, bail};
use chacha20poly1305::{
  KeyInit, XChaCha20Poly1305, XNonce,
  aead::{Aead, Payload},
};
use chrono::Utc;
use sqlx::SqlitePool;
use zeroize::Zeroizing;

const VERIFICATION_TEXT: &[u8] = b"dopbase-master-key-v1";
/// Bytes XChaCha20-Poly1305 adds to every value: its authentication tag. A
/// stored ciphertext is the value's length plus this.
pub const VALUE_TAG_BYTES: i64 = 16;

/// The master key: exactly 32 bytes, wiped from memory when dropped.
/// `Debug` never prints it, and two keys compare in constant time.
#[derive(Clone)]
pub struct MasterKey(Zeroizing<[u8; 32]>);

impl MasterKey {
  pub fn from_slice(bytes: &[u8]) -> Result<Self> {
    if bytes.len() != 32 {
      bail!("master key must contain exactly 32 bytes");
    }
    let mut key = Zeroizing::new([0_u8; 32]);
    key.copy_from_slice(bytes);
    Ok(Self(key))
  }

  fn generate() -> Result<Self> {
    let mut key = Zeroizing::new([0_u8; 32]);
    getrandom::fill(key.as_mut_slice())?;
    Ok(Self(key))
  }

  pub fn as_bytes(&self) -> &[u8; 32] {
    &self.0
  }

  /// The cipher keyed with this key. The type carries the length, so
  /// building it cannot fail.
  fn cipher(&self) -> XChaCha20Poly1305 {
    XChaCha20Poly1305::new(self.as_bytes().into())
  }
}

impl PartialEq for MasterKey {
  fn eq(
    &self,
    other: &Self,
  ) -> bool {
    use subtle::ConstantTimeEq;
    bool::from(self.0.as_slice().ct_eq(other.0.as_slice()))
  }
}

impl Eq for MasterKey {}

impl std::fmt::Debug for MasterKey {
  fn fmt(
    &self,
    f: &mut std::fmt::Formatter<'_>,
  ) -> std::fmt::Result {
    f.write_str("MasterKey(..)")
  }
}

#[derive(Clone)]
pub struct CryptoService {
  // Read on every request and never replaced while the server runs, so a
  // shared pointer is enough and no lock is needed.
  master_key: Arc<MasterKey>,
}

/// How the master key file on disk compares with the key the server loaded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyFileState {
  Matches,
  Changed,
  Missing,
  Unreadable,
}

impl KeyFileState {
  /// The name the Status page uses.
  pub fn as_str(self) -> &'static str {
    match self {
      Self::Matches => "matches",
      Self::Changed => "changed",
      Self::Missing => "missing",
      Self::Unreadable => "unreadable",
    }
  }
}

#[derive(Debug, sqlx::FromRow)]
pub struct EncryptedValue {
  pub ciphertext: Vec<u8>,
  pub value_nonce: Vec<u8>,
  pub wrapped_key: Vec<u8>,
  pub key_nonce: Vec<u8>,
}

impl CryptoService {
  pub async fn initialize(
    pool: &SqlitePool,
    path: &Path,
  ) -> Result<Self> {
    let record: Option<(Vec<u8>, Vec<u8>)> = sqlx::query_as(
      "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;

    let key = if record.is_none() && !path.exists() {
      generate_key_file(path)?
    } else {
      read_key_file(path)?
    };
    let service = Self::from_key(key);

    if let Some((ciphertext, nonce)) = record {
      let clear = service
        .decrypt_master(&ciphertext, &nonce, b"instance-verification")
        .context("configured master key does not match this database")?;
      if clear.as_slice() != VERIFICATION_TEXT {
        bail!("configured master key does not match this database");
      }
    } else {
      let (ciphertext, nonce) =
        service.encrypt_master(VERIFICATION_TEXT, b"instance-verification")?;
      sqlx::query("INSERT INTO instance_metadata(id, verification_ciphertext, verification_nonce, created_at) VALUES(1, $1, $2, $3)")
                .bind(ciphertext).bind(nonce).bind(Utc::now().stamp()).execute(pool).await?;
    }
    Ok(service)
  }

  /// Load the key file at `path` and check it against an instance that
  /// already has one. Unlike `initialize`, this never creates a key file
  /// and never writes to the database.
  pub async fn open_existing(
    pool: &SqlitePool,
    path: &Path,
  ) -> Result<Self> {
    let record: Option<(Vec<u8>, Vec<u8>)> = sqlx::query_as(
      "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;
    let (ciphertext, nonce) = record.context(
      "this instance has never been started, so it has no master key yet. Start the server once first",
    )?;
    let service = Self::from_key(read_key_file(path)?);
    let clear = service
      .decrypt_master(&ciphertext, &nonce, b"instance-verification")
      .context("configured master key does not match this database")?;
    if clear.as_slice() != VERIFICATION_TEXT {
      bail!("configured master key does not match this database");
    }
    Ok(service)
  }

  /// How the key file at `path` compares with the key in use. Both copies
  /// stay in zeroized buffers and are compared in constant time.
  pub fn key_file_state(
    &self,
    path: &Path,
  ) -> KeyFileState {
    use subtle::ConstantTimeEq;
    match fs::read(path).map(Zeroizing::new) {
      Ok(bytes) => {
        if bool::from(bytes.as_slice().ct_eq(self.master_key.as_bytes())) {
          KeyFileState::Matches
        } else {
          KeyFileState::Changed
        }
      }
      Err(error) if error.kind() == std::io::ErrorKind::NotFound => KeyFileState::Missing,
      Err(_) => KeyFileState::Unreadable,
    }
  }

  /// The key this server runs with.
  pub fn master_key(&self) -> &MasterKey {
    &self.master_key
  }

  pub fn encrypt(
    &self,
    value: &[u8],
    environment_id: &str,
    key: &str,
    version: i64,
  ) -> Result<EncryptedValue> {
    let mut data_key = Zeroizing::new([0_u8; 32]);
    getrandom::fill(data_key.as_mut_slice())?;
    let aad = aad(environment_id, key, version);
    let value_nonce = random_nonce()?;
    let ciphertext = XChaCha20Poly1305::new((&*data_key).into())
      .encrypt(
        XNonce::from_slice(&value_nonce),
        Payload {
          msg: value,
          aad: &aad,
        },
      )
      .map_err(|_| anyhow::anyhow!("secret encryption failed"))?;
    let (wrapped_key, key_nonce) = self.encrypt_master(data_key.as_slice(), &aad)?;
    Ok(EncryptedValue {
      ciphertext,
      value_nonce,
      wrapped_key,
      key_nonce,
    })
  }

  pub fn decrypt(
    &self,
    encrypted: &EncryptedValue,
    environment_id: &str,
    key: &str,
    version: i64,
  ) -> Result<Zeroizing<Vec<u8>>> {
    let aad = aad(environment_id, key, version);
    let data_key = self.decrypt_master(&encrypted.wrapped_key, &encrypted.key_nonce, &aad)?;
    // Fallible on purpose: a data key's length comes from stored data.
    let cipher = XChaCha20Poly1305::new_from_slice(&data_key)
      .map_err(|_| anyhow::anyhow!("invalid data key"))?;
    let clear = cipher
      .decrypt(
        stored_nonce(&encrypted.value_nonce)?,
        Payload {
          msg: &encrypted.ciphertext,
          aad: &aad,
        },
      )
      .map_err(|_| anyhow::anyhow!("secret authentication failed"))?;
    Ok(Zeroizing::new(clear))
  }

  pub fn encrypt_master(
    &self,
    value: &[u8],
    aad: &[u8],
  ) -> Result<(Vec<u8>, Vec<u8>)> {
    let nonce = random_nonce()?;
    let ciphertext = self
      .master_key
      .cipher()
      .encrypt(XNonce::from_slice(&nonce), Payload { msg: value, aad })
      .map_err(|_| anyhow::anyhow!("key wrapping failed"))?;
    Ok((ciphertext, nonce))
  }

  pub fn decrypt_master(
    &self,
    ciphertext: &[u8],
    nonce: &[u8],
    aad: &[u8],
  ) -> Result<Zeroizing<Vec<u8>>> {
    self
      .master_key
      .cipher()
      .decrypt(
        stored_nonce(nonce)?,
        Payload {
          msg: ciphertext,
          aad,
        },
      )
      .map(Zeroizing::new)
      .map_err(|_| anyhow::anyhow!("key authentication failed"))
  }

  pub fn encrypt_backup(
    &self,
    payload: &[u8],
  ) -> Result<Vec<u8>> {
    let nonce = random_nonce()?;
    let ciphertext = self
      .master_key
      .cipher()
      .encrypt(
        XNonce::from_slice(&nonce),
        Payload {
          msg: payload,
          aad: b"dopbase-backup-v1",
        },
      )
      .map_err(|_| anyhow::anyhow!("backup encryption failed"))?;
    let mut out = Vec::with_capacity(12 + 24 + ciphertext.len());
    out.extend_from_slice(b"DOPBASE_BK1\0");
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
  }

  pub fn decrypt_backup(
    &self,
    data: &[u8],
  ) -> Result<Vec<u8>> {
    Self::decrypt_backup_payload(data, &self.master_key)
  }

  pub fn decrypt_backup_with_key(
    data: &[u8],
    key: &MasterKey,
  ) -> Result<Vec<u8>> {
    Self::decrypt_backup_payload(data, key)
  }

  fn decrypt_backup_payload(
    data: &[u8],
    key: &MasterKey,
  ) -> Result<Vec<u8>> {
    const MAGIC: &[u8] = b"DOPBASE_BK1\0";
    if data.len() < MAGIC.len() + 24 + 16 {
      bail!("invalid backup file: file too short");
    }
    if &data[..MAGIC.len()] != MAGIC {
      bail!("invalid backup file: magic header mismatch");
    }
    let nonce = &data[MAGIC.len()..MAGIC.len() + 24];
    let ciphertext = &data[MAGIC.len() + 24..];
    key
      .cipher()
      .decrypt(
        XNonce::from_slice(nonce),
        Payload {
          msg: ciphertext,
          aad: b"dopbase-backup-v1",
        },
      )
      .map_err(|_| anyhow::anyhow!("backup decryption/authentication failed"))
  }

  pub fn from_key(key: MasterKey) -> Self {
    Self {
      master_key: Arc::new(key),
    }
  }
}

pub async fn rekey_database(
  pool: &SqlitePool,
  old_master_key: &MasterKey,
  new_master_key: &MasterKey,
) -> Result<()> {
  if old_master_key == new_master_key {
    return Ok(());
  }

  let old_crypto = CryptoService::from_key(old_master_key.clone());
  let new_crypto = CryptoService::from_key(new_master_key.clone());
  // Reads every row before rewriting it, so take the write lock first.
  let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

  // 1. Re-key instance verification metadata
  let meta: Option<(Vec<u8>, Vec<u8>)> = sqlx::query_as(
    "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
  )
  .fetch_optional(&mut *tx)
  .await?;

  if let Some((ciphertext, nonce)) = meta {
    let clear = old_crypto
      .decrypt_master(&ciphertext, &nonce, b"instance-verification")
      .context("provided master key cannot decrypt instance metadata")?;
    if clear.as_slice() != VERIFICATION_TEXT {
      bail!("provided master key verification text mismatch");
    }
    let (new_cipher, new_nonce) =
      new_crypto.encrypt_master(VERIFICATION_TEXT, b"instance-verification")?;
    sqlx::query(
      "UPDATE instance_metadata SET verification_ciphertext = $1, verification_nonce = $2 WHERE id = 1",
    )
    .bind(new_cipher)
    .bind(new_nonce)
    .execute(&mut *tx)
    .await?;
  }

  // 2. Re-wrap data keys. Values live only in secret_versions; the
  // current value is the newest version. Expired versions hold no
  // ciphertext and are skipped.
  type SecretKeyRow = (String, String, i64, Vec<u8>, Vec<u8>);
  let rows: Vec<SecretKeyRow> = sqlx::query_as(
    "SELECT environment_id, key, version, wrapped_key, key_nonce FROM secret_versions WHERE wrapped_key IS NOT NULL",
  )
  .fetch_all(&mut *tx)
  .await?;

  for (env_id, secret_key, version, wrapped_key, key_nonce) in rows {
    let secret_aad = aad(&env_id, &secret_key, version);
    let data_key = old_crypto
      .decrypt_master(&wrapped_key, &key_nonce, &secret_aad)
      .with_context(|| {
        format!(
          "failed to unwrap secret {env_id}:{secret_key} version {version} with provided master key"
        )
      })?;
    let (new_wrapped, new_nonce) = new_crypto.encrypt_master(&data_key, &secret_aad)?;
    sqlx::query(
      "UPDATE secret_versions SET wrapped_key = $1, key_nonce = $2 WHERE environment_id = $3 AND key = $4 AND version = $5",
    )
    .bind(new_wrapped)
    .bind(new_nonce)
    .bind(&env_id)
    .bind(&secret_key)
    .bind(version)
    .execute(&mut *tx)
    .await?;
  }

  // 3. Re-encrypt single sign-on client secrets.
  let rows: Vec<(String, Vec<u8>, Vec<u8>)> =
    sqlx::query_as("SELECT id, client_secret_ciphertext, client_secret_nonce FROM sso_providers")
      .fetch_all(&mut *tx)
      .await?;

  for (provider_id, ciphertext, nonce) in rows {
    let provider_aad = sso_client_secret_aad(&provider_id);
    let secret = old_crypto
      .decrypt_master(&ciphertext, &nonce, &provider_aad)
      .with_context(|| {
        format!("failed to decrypt the SSO client secret of {provider_id} with provided master key")
      })?;
    let (new_ciphertext, new_nonce) = new_crypto.encrypt_master(&secret, &provider_aad)?;
    sqlx::query(
      "UPDATE sso_providers SET client_secret_ciphertext = $1, client_secret_nonce = $2 WHERE id = $3",
    )
    .bind(new_ciphertext)
    .bind(new_nonce)
    .bind(&provider_id)
    .execute(&mut *tx)
    .await?;
  }

  tx.commit().await?;
  Ok(())
}

/// Binds an encrypted client secret to its provider row.
pub fn sso_client_secret_aad(provider_id: &str) -> Vec<u8> {
  format!("sso_provider:{provider_id}:client_secret").into_bytes()
}

/// A master key given as 32 raw bytes or as 64 hex characters.
pub fn parse_master_key(input: &[u8]) -> Result<MasterKey> {
  if input.len() == 32 {
    return MasterKey::from_slice(input);
  }
  let trimmed = std::str::from_utf8(input).map(|s| s.trim()).unwrap_or("");
  if trimmed.len() == 64
    && let Ok(bytes) = hex::decode(trimmed).map(Zeroizing::new)
  {
    return MasterKey::from_slice(&bytes);
  }
  bail!("master key must contain 32 raw bytes or 64-character hex string");
}

fn aad(
  environment_id: &str,
  key: &str,
  version: i64,
) -> Vec<u8> {
  format!("dopbase:v1:{environment_id}:{key}:{version}").into_bytes()
}

fn random_nonce() -> Result<Vec<u8>> {
  let mut nonce = vec![0_u8; 24];
  getrandom::fill(&mut nonce)?;
  Ok(nonce)
}

/// A nonce read back from the database or a backup, as the cipher takes it.
/// `XNonce::from_slice` panics on any length but 24.
fn stored_nonce(bytes: &[u8]) -> Result<&XNonce> {
  if bytes.len() != 24 {
    bail!("invalid nonce");
  }
  Ok(XNonce::from_slice(bytes))
}

fn read_key_file(path: &Path) -> Result<MasterKey> {
  let bytes = fs::read(path)
    .map(Zeroizing::new)
    .with_context(|| format!("failed to read master key {}", path.display()))?;
  MasterKey::from_slice(&bytes)
}

fn generate_key_file(path: &Path) -> Result<MasterKey> {
  let key = MasterKey::generate()?;
  crate::utils::private_file::write(path, key.as_bytes(), false)
    .with_context(|| format!("failed to write master key {}", path.display()))?;
  Ok(key)
}
