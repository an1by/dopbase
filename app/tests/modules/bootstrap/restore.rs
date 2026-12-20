//! Setup restores that are refused, and the setup they leave open.

use app::modules::bootstrap::{model::BootstrapAdminRequest, service as bootstrap};

use super::refusals::backup_bytes;
use super::*;

/// Sends a setup restore with a raw multipart `body`.
async fn send_restore(
  router: &Router,
  body: Vec<u8>,
) -> (u16, Value) {
  let request = Request::builder()
    .method("POST")
    .uri("/api/v1/bootstrap/restore")
    .header(
      header::CONTENT_TYPE,
      "multipart/form-data; boundary=dopbase-setup-boundary",
    )
    .body(Body::from(body))
    .unwrap();
  let response = router.clone().oneshot(request).await.unwrap();
  let status = response.status().as_u16();
  let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();
  (
    status,
    serde_json::from_slice(&bytes).unwrap_or(Value::Null),
  )
}

/// A complete multipart body of `(name, file name, bytes)` parts.
fn parts(parts: &[(&str, Option<&str>, &[u8])]) -> Vec<u8> {
  let mut body = Vec::new();
  for (name, file_name, bytes) in parts {
    body.extend_from_slice(b"--dopbase-setup-boundary\r\n");
    let disposition = match file_name {
      Some(file_name) => {
        format!("Content-Disposition: form-data; name=\"{name}\"; filename=\"{file_name}\"\r\n\r\n")
      }
      None => format!("Content-Disposition: form-data; name=\"{name}\"\r\n\r\n"),
    };
    body.extend_from_slice(disposition.as_bytes());
    body.extend_from_slice(bytes);
    body.extend_from_slice(b"\r\n");
  }
  body.extend_from_slice(b"--dopbase-setup-boundary--\r\n");
  body
}

fn error_code(body: &Value) -> String {
  body["error"]
    .as_object()
    .and_then(|errors| errors.keys().next().cloned())
    .unwrap_or_default()
}

async fn setup_token(state: &app::state::AppState) -> String {
  state.setup.read().await.token.clone().unwrap()
}

/// Setup is still open: no account exists and the token still works.
async fn assert_setup_open(
  state: &app::state::AppState,
  token: &str,
) {
  let accounts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(accounts, 0);
  assert_eq!(state.setup.read().await.token.as_deref(), Some(token));
}

#[tokio::test]
async fn a_setup_restore_without_a_file_is_refused() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    parts(&[
      ("setup_token", None, token.as_bytes()),
      ("comment", None, b"moving servers"),
    ]),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "BACKUP_FILE_MISSING");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_restore_with_a_malformed_master_key_is_refused() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    parts(&[
      ("setup_token", None, token.as_bytes()),
      ("master_key", None, b"not-a-key"),
      ("file", Some("backup.dop"), b"PK"),
    ]),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "INVALID_MASTER_KEY");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_token_that_is_not_text_is_refused() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    parts(&[
      ("setupToken", None, &[0xff, 0xfe, 0xfd]),
      ("file", Some("backup.dop"), b"PK"),
    ]),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "MULTIPART_ERROR");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

/// A body that sends the setup token, then stops partway into `rest`.
fn cut_off(
  token: &str,
  rest: &[u8],
) -> Vec<u8> {
  let mut body = parts(&[("setup_token", None, token.as_bytes())]);
  body.truncate(body.len() - b"--dopbase-setup-boundary--\r\n".len());
  body.extend_from_slice(rest);
  body
}

#[tokio::test]
async fn a_setup_restore_cut_off_inside_the_file_is_refused() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    cut_off(
      &token,
      b"--dopbase-setup-boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"backup.dop\"\r\n\r\nPK",
    ),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "MULTIPART_ERROR");
  // The file part itself was cut, not the form around it.
  let message = body["error"]["MULTIPART_ERROR"].as_str().unwrap();
  assert!(message.contains("uploaded file data"), "{message}");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_restore_cut_off_inside_a_part_header_is_refused() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    cut_off(
      &token,
      b"--dopbase-setup-boundary\r\nContent-Disposition: form-da",
    ),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "MULTIPART_ERROR");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_restore_with_the_wrong_master_key_is_refused() {
  let (_source_dir, source, source_router, source_token) = admin_setup().await;
  let backup = backup_bytes(&source_router, &source_token, "elsewhere").await;
  source.db.close().await;
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;
  let wrong = "ef".repeat(32);

  let (status, body) = send_restore(
    &router,
    parts(&[
      ("setup_token", None, token.as_bytes()),
      ("key", None, wrong.as_bytes()),
      ("file", Some("elsewhere.dop"), &backup),
    ]),
  )
  .await;

  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "BACKUP_DECRYPT_FAILED");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_restore_ignores_an_empty_master_key_part() {
  let (_source_dir, source, source_router, source_token) = admin_setup().await;
  let backup = backup_bytes(&source_router, &source_token, "elsewhere").await;
  source.db.close().await;
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;

  let (status, body) = send_restore(
    &router,
    parts(&[
      ("setup_token", None, token.as_bytes()),
      ("key", None, b""),
      ("file", Some("elsewhere.dop"), &backup),
    ]),
  )
  .await;

  // With no key to try, the other server's backup asks for one.
  assert_eq!(status, 400, "{body}");
  assert_eq!(error_code(&body), "BACKUP_KEY_REQUIRED");
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn the_admin_cannot_be_set_up_twice() {
  let (_dir, state, router) = test_app().await;
  let token = setup_token(&state).await;
  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/bootstrap/admin",
    None,
    Some(
      json!({"setupToken": token, "email": "admin@dopbase.com", "password": "correct-horse-123"}),
    ),
  )
  .await;
  assert_eq!(status, 201, "{body}");

  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/bootstrap/admin",
    None,
    Some(
      json!({"setupToken": token, "email": "other@dopbase.com", "password": "correct-horse-123"}),
    ),
  )
  .await;

  assert_eq!(status, 409, "{body}");
  assert_eq!(error_code(&body), "BOOTSTRAP_CLOSED");
  let accounts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(accounts, 1);
  state.db.close().await;
}

// The setup routes check the token before reading a body; the service checks
// again under the setup lock, because setup may close in between. These
// tests call the service straight, as a request that lost that race would.

/// The status and error code of a refused call.
fn refusal<T>(result: Result<T, app::http::HttpError>) -> (u16, String) {
  let Err(error) = result else {
    panic!("the call went through");
  };
  (
    error.status.as_u16(),
    error.errors.keys().next().cloned().unwrap_or_default(),
  )
}

async fn account_count(state: &app::state::AppState) -> i64 {
  sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

/// Root's account exists, yet the setup token is open again.
async fn root_exists_with_setup_open(
  state: &app::state::AppState,
  router: &Router,
) -> String {
  let token = setup_token(state).await;
  let (status, body, _) = call(
    router,
    "POST",
    "/api/v1/bootstrap/admin",
    None,
    Some(
      json!({"setupToken": token, "email": "admin@dopbase.com", "password": "correct-horse-123"}),
    ),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  state.setup.write().await.token = Some(token.clone());
  token
}

#[tokio::test]
async fn a_restore_that_reaches_setup_after_it_closed_is_refused() {
  let (_dir, state, _router) = test_app().await;
  let token = setup_token(&state).await;
  state.setup.write().await.token = None;

  let refused =
    refusal(bootstrap::restore_bootstrap(&state, "backup.dop", b"PK".to_vec(), &token, None).await);

  assert_eq!(refused, (409, "BOOTSTRAP_CLOSED".into()));
  state.db.close().await;
}

#[tokio::test]
async fn a_restore_checks_the_setup_token_again_under_the_setup_lock() {
  let (_dir, state, _router) = test_app().await;
  let token = setup_token(&state).await;

  let refused = refusal(
    bootstrap::restore_bootstrap(&state, "backup.dop", b"PK".to_vec(), "setup_wrong", None).await,
  );

  assert_eq!(refused, (401, "SETUP_TOKEN_INVALID".into()));
  assert_setup_open(&state, &token).await;
  state.db.close().await;
}

#[tokio::test]
async fn a_restore_never_replaces_an_instance_that_has_an_account() {
  let (_dir, state, router) = test_app().await;
  let token = root_exists_with_setup_open(&state, &router).await;

  let refused =
    refusal(bootstrap::restore_bootstrap(&state, "backup.dop", b"PK".to_vec(), &token, None).await);

  assert_eq!(refused, (409, "BOOTSTRAP_CLOSED".into()));
  assert_eq!(account_count(&state).await, 1);
  state.db.close().await;
}

#[tokio::test]
async fn root_is_never_created_twice_even_with_setup_open() {
  let (_dir, state, router) = test_app().await;
  let token = root_exists_with_setup_open(&state, &router).await;

  let result = bootstrap::create(
    &state,
    BootstrapAdminRequest {
      setup_token: token,
      email: "second@dopbase.com".into(),
      password: "correct-horse-123".into(),
    },
  )
  .await;

  assert_eq!(refusal(result), (409, "BOOTSTRAP_CLOSED".into()));
  assert_eq!(account_count(&state).await, 1);
  state.db.close().await;
}

#[tokio::test]
async fn a_setup_token_checked_after_setup_closed_is_refused() {
  let (_dir, state, _router) = test_app().await;
  let token = setup_token(&state).await;
  state.setup.write().await.token = None;

  let refused = refusal(bootstrap::verify_setup_token(&state, &token).await);

  assert_eq!(refused, (409, "BOOTSTRAP_CLOSED".into()));
  state.db.close().await;
}
