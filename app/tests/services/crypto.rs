use std::fs;

use app::services::crypto::{
  CryptoService, EncryptedValue, MasterKey, parse_master_key, rekey_database, sso_client_secret_aad,
};
use app::services::db::DbClient;

fn random_key() -> Vec<u8> {
  let mut key = vec![0_u8; 32];
  getrandom::fill(&mut key).unwrap();
  key
}

fn master(key: &[u8]) -> MasterKey {
  MasterKey::from_slice(key).unwrap()
}

fn distinct_keys() -> (Vec<u8>, Vec<u8>) {
  let first = random_key();
  let mut second = random_key();
  while first == second {
    second = random_key();
  }
  (first, second)
}

#[tokio::test]
async fn round_trip_detects_tampering_and_wrong_master_key() {
  let directory = tempfile::TempDir::new().unwrap();
  let database = directory.path().join("crypto.db");
  let key = directory.path().join("master.key");
  let db = DbClient::connect(&format!("sqlite://{}", database.display()))
    .await
    .unwrap();
  db.migrate().await.unwrap();
  let crypto = CryptoService::initialize(db.pool(), &key).await.unwrap();
  let mut encrypted = crypto
    .encrypt(b"private-value", "env_01", "DATABASE_URL", 1)
    .unwrap();
  assert_eq!(
    crypto
      .decrypt(&encrypted, "env_01", "DATABASE_URL", 1)
      .unwrap()
      .as_slice(),
    b"private-value"
  );
  encrypted.ciphertext[0] ^= 1;
  assert!(
    crypto
      .decrypt(&encrypted, "env_01", "DATABASE_URL", 1)
      .is_err()
  );

  fs::write(&key, random_key()).unwrap();
  assert!(CryptoService::initialize(db.pool(), &key).await.is_err());
  db.close().await;
}

#[test]
fn a_stored_nonce_of_the_wrong_length_is_an_error_not_a_panic() {
  let crypto = CryptoService::from_key(master(&random_key()));
  let mut encrypted = crypto
    .encrypt(b"private-value", "env_01", "DATABASE_URL", 1)
    .unwrap();
  encrypted.value_nonce.pop();
  assert!(
    crypto
      .decrypt(&encrypted, "env_01", "DATABASE_URL", 1)
      .is_err()
  );

  let (wrapped, mut nonce) = crypto.encrypt_master(b"data-key", b"aad").unwrap();
  nonce.push(0);
  assert!(crypto.decrypt_master(&wrapped, &nonce, b"aad").is_err());
}

#[cfg(unix)]
#[tokio::test]
async fn generated_key_is_owner_only() {
  use std::os::unix::fs::PermissionsExt;
  let directory = tempfile::TempDir::new().unwrap();
  let database = directory.path().join("permissions.db");
  let key = directory.path().join("master.key");
  let db = DbClient::connect(&format!("sqlite://{}", database.display()))
    .await
    .unwrap();
  db.migrate().await.unwrap();
  CryptoService::initialize(db.pool(), &key).await.unwrap();
  assert_eq!(
    fs::metadata(key).unwrap().permissions().mode() & 0o777,
    0o600
  );
  db.close().await;
}

#[test]
fn parses_raw_and_hex_master_keys() {
  let raw = random_key();
  assert_eq!(parse_master_key(&raw).unwrap(), master(&raw));

  let hex = hex::encode(&raw);
  assert_eq!(parse_master_key(hex.as_bytes()).unwrap(), master(&raw));
  assert_eq!(
    parse_master_key(format!("\n  {hex}  \n").as_bytes()).unwrap(),
    master(&raw)
  );

  assert!(MasterKey::from_slice(&[7; 31]).is_err());
  assert!(MasterKey::from_slice(&[7; 33]).is_err());
  assert_eq!(format!("{:?}", master(&raw)), "MasterKey(..)");

  assert!(parse_master_key(b"too_short").is_err());
  assert!(
    parse_master_key(b"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdefg").is_err()
  );
}

#[test]
fn cross_key_backup_decryption_requires_the_source_key() {
  let (source_key, target_key) = distinct_keys();
  let target_crypto = CryptoService::from_key(master(&target_key));
  let source_crypto = CryptoService::from_key(master(&source_key));
  let payload = b"secret-dopbase-backup-payload-content";
  let encrypted = source_crypto.encrypt_backup(payload).unwrap();

  assert!(target_crypto.decrypt_backup(&encrypted).is_err());
  assert_eq!(
    CryptoService::decrypt_backup_with_key(&encrypted, &master(&source_key)).unwrap(),
    payload
  );
}

#[tokio::test]
async fn rekey_database_preserves_values_and_swaps_keys() {
  const VERIFICATION_TEXT: &[u8] = b"dopbase-master-key-v1";
  let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();

  sqlx::query(
    "CREATE TABLE instance_metadata (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      verification_ciphertext BLOB NOT NULL,
      verification_nonce BLOB NOT NULL,
      created_at TEXT NOT NULL
    );",
  )
  .execute(&pool)
  .await
  .unwrap();
  sqlx::query(
    "CREATE TABLE secret_versions (
      environment_id TEXT NOT NULL,
      key TEXT NOT NULL,
      version INTEGER NOT NULL,
      ciphertext BLOB,
      value_nonce BLOB,
      wrapped_key BLOB,
      key_nonce BLOB,
      PRIMARY KEY(environment_id, key, version)
    );",
  )
  .execute(&pool)
  .await
  .unwrap();
  sqlx::query(
    "CREATE TABLE sso_providers (
      id TEXT PRIMARY KEY,
      client_secret_ciphertext BLOB NOT NULL,
      client_secret_nonce BLOB NOT NULL
    );",
  )
  .execute(&pool)
  .await
  .unwrap();

  let (old_key, new_key) = distinct_keys();
  let old_crypto = CryptoService::from_key(master(&old_key));
  let new_crypto = CryptoService::from_key(master(&new_key));
  let (verification_ciphertext, verification_nonce) = old_crypto
    .encrypt_master(VERIFICATION_TEXT, b"instance-verification")
    .unwrap();
  sqlx::query(
    "INSERT INTO instance_metadata (id, verification_ciphertext, verification_nonce, created_at) VALUES (1, ?, ?, ?)",
  )
  .bind(verification_ciphertext)
  .bind(verification_nonce)
  .bind("2026-09-05T00:00:00Z")
  .execute(&pool)
  .await
  .unwrap();

  let cleartext = b"my-super-secret-password";
  let encrypted = old_crypto
    .encrypt(cleartext, "env_test", "DB_PASS", 1)
    .unwrap();
  // The current value lives in secret_versions only: an earlier retained
  // version, the current one, and one whose ciphertext retention removed.
  let earlier = old_crypto
    .encrypt(b"earlier-password", "env_test", "DB_PASS", 0)
    .unwrap();
  sqlx::query(
    "INSERT INTO secret_versions VALUES ('env_test','DB_PASS',0,?,?,?,?),('env_test','DB_PASS',1,?,?,?,?),('env_test','DB_PASS',-1,NULL,NULL,NULL,NULL)",
  )
  .bind(&earlier.ciphertext)
  .bind(&earlier.value_nonce)
  .bind(&earlier.wrapped_key)
  .bind(&earlier.key_nonce)
  .bind(&encrypted.ciphertext)
  .bind(&encrypted.value_nonce)
  .bind(&encrypted.wrapped_key)
  .bind(&encrypted.key_nonce)
  .execute(&pool)
  .await
  .unwrap();

  let (sso_ciphertext, sso_nonce) = old_crypto
    .encrypt_master(b"sso-client-secret", &sso_client_secret_aad("sso_test"))
    .unwrap();
  sqlx::query("INSERT INTO sso_providers VALUES ('sso_test', ?, ?)")
    .bind(sso_ciphertext)
    .bind(sso_nonce)
    .execute(&pool)
    .await
    .unwrap();

  assert!(
    new_crypto
      .decrypt(&encrypted, "env_test", "DB_PASS", 1)
      .is_err()
  );
  rekey_database(&pool, &master(&old_key), &master(&new_key))
    .await
    .unwrap();

  let (sso_ciphertext, sso_nonce): (Vec<u8>, Vec<u8>) =
    sqlx::query_as("SELECT client_secret_ciphertext, client_secret_nonce FROM sso_providers")
      .fetch_one(&pool)
      .await
      .unwrap();
  assert_eq!(
    new_crypto
      .decrypt_master(
        &sso_ciphertext,
        &sso_nonce,
        &sso_client_secret_aad("sso_test")
      )
      .unwrap()
      .as_slice(),
    b"sso-client-secret",
    "the SSO client secret was not re-encrypted"
  );

  for (version, expected) in [
    (0_i64, b"earlier-password".as_slice()),
    (1, cleartext.as_slice()),
  ] {
    let row: (Vec<u8>, Vec<u8>, Vec<u8>, Vec<u8>) = sqlx::query_as(
      "SELECT ciphertext, value_nonce, wrapped_key, key_nonce FROM secret_versions WHERE version = ?",
    )
    .bind(version)
    .fetch_one(&pool)
    .await
    .unwrap();
    let stored = EncryptedValue {
      ciphertext: row.0,
      value_nonce: row.1,
      wrapped_key: row.2,
      key_nonce: row.3,
    };
    assert_eq!(
      new_crypto
        .decrypt(&stored, "env_test", "DB_PASS", version)
        .unwrap()
        .as_slice(),
      expected,
      "version {version} was not re-wrapped"
    );
  }
  let expired: Option<Vec<u8>> =
    sqlx::query_scalar("SELECT wrapped_key FROM secret_versions WHERE version = -1")
      .fetch_one(&pool)
      .await
      .unwrap();
  assert!(
    expired.is_none(),
    "expired versions stay without ciphertext"
  );

  let metadata: (Vec<u8>, Vec<u8>) = sqlx::query_as(
    "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
  )
  .fetch_one(&pool)
  .await
  .unwrap();
  assert_eq!(
    new_crypto
      .decrypt_master(&metadata.0, &metadata.1, b"instance-verification")
      .unwrap()
      .as_slice(),
    VERIFICATION_TEXT
  );
}

/// A migrated database whose master key file is at `key`, already
/// initialized, and the service that key gives.
async fn initialized(
  directory: &tempfile::TempDir
) -> (DbClient, std::path::PathBuf, CryptoService) {
  let database = directory.path().join("verify.db");
  let key = directory.path().join("master.key");
  let db = DbClient::connect(&format!("sqlite://{}", database.display()))
    .await
    .unwrap();
  db.migrate().await.unwrap();
  let crypto = CryptoService::initialize(db.pool(), &key).await.unwrap();
  (db, key, crypto)
}

/// Replaces the stored verification with `text`, sealed by `crypto` so it
/// still decrypts.
async fn store_verification(
  db: &DbClient,
  crypto: &CryptoService,
  text: &[u8],
) {
  let (ciphertext, nonce) = crypto
    .encrypt_master(text, b"instance-verification")
    .unwrap();
  sqlx::query(
    "UPDATE instance_metadata SET verification_ciphertext = ?, verification_nonce = ? WHERE id = 1",
  )
  .bind(ciphertext)
  .bind(nonce)
  .execute(db.pool())
  .await
  .unwrap();
}

#[tokio::test]
async fn starting_refuses_a_key_whose_verification_text_is_not_ours() {
  let directory = tempfile::TempDir::new().unwrap();
  let (db, key, crypto) = initialized(&directory).await;
  store_verification(&db, &crypto, b"someone-elses-text").await;

  let error = CryptoService::initialize(db.pool(), &key)
    .await
    .err()
    .unwrap();
  assert!(error.to_string().contains("does not match"), "{error:#}");
  db.close().await;
}

#[tokio::test]
async fn opening_refuses_a_key_whose_verification_text_is_not_ours() {
  let directory = tempfile::TempDir::new().unwrap();
  let (db, key, crypto) = initialized(&directory).await;
  store_verification(&db, &crypto, b"someone-elses-text").await;

  let error = CryptoService::open_existing(db.pool(), &key)
    .await
    .err()
    .unwrap();
  assert!(error.to_string().contains("does not match"), "{error:#}");
  db.close().await;
}

#[tokio::test]
async fn opening_an_instance_that_never_started_needs_a_first_start() {
  let directory = tempfile::TempDir::new().unwrap();
  let database = directory.path().join("fresh.db");
  let key = directory.path().join("master.key");
  fs::write(&key, random_key()).unwrap();
  let db = DbClient::connect(&format!("sqlite://{}", database.display()))
    .await
    .unwrap();
  db.migrate().await.unwrap();

  let error = CryptoService::open_existing(db.pool(), &key)
    .await
    .err()
    .unwrap();
  assert!(
    error.to_string().contains("never been started"),
    "{error:#}"
  );
  db.close().await;
}

#[test]
fn a_backup_shorter_than_its_header_is_refused() {
  let crypto = CryptoService::from_key(master(&random_key()));
  let encrypted = crypto.encrypt_backup(b"payload").unwrap();

  let error = crypto.decrypt_backup(&encrypted[..51]).err().unwrap();
  assert!(error.to_string().contains("too short"), "{error:#}");
  assert_eq!(crypto.decrypt_backup(&encrypted).unwrap(), b"payload");
}

#[tokio::test]
async fn rekeying_to_the_same_key_leaves_the_database_as_it_is() {
  let directory = tempfile::TempDir::new().unwrap();
  let (db, key, _) = initialized(&directory).await;
  let current = parse_master_key(&fs::read(&key).unwrap()).unwrap();
  let before: (Vec<u8>, Vec<u8>) = sqlx::query_as(
    "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
  )
  .fetch_one(db.pool())
  .await
  .unwrap();

  rekey_database(db.pool(), &current, &current).await.unwrap();
  let after: (Vec<u8>, Vec<u8>) = sqlx::query_as(
    "SELECT verification_ciphertext, verification_nonce FROM instance_metadata WHERE id = 1",
  )
  .fetch_one(db.pool())
  .await
  .unwrap();
  assert_eq!(after, before);
  db.close().await;
}

#[tokio::test]
async fn rekeying_refuses_a_key_whose_verification_text_is_not_ours() {
  let directory = tempfile::TempDir::new().unwrap();
  let (db, key, crypto) = initialized(&directory).await;
  store_verification(&db, &crypto, b"someone-elses-text").await;
  let current = parse_master_key(&fs::read(&key).unwrap()).unwrap();

  let error = rekey_database(db.pool(), &current, &master(&random_key()))
    .await
    .err()
    .unwrap();
  assert!(
    error.to_string().contains("verification text mismatch"),
    "{error:#}"
  );
  db.close().await;
}
