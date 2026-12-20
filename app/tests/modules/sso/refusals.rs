use super::secrets_import::browser_login;
use super::sso_login::{
  Grant, MockIdp, SsoFixture, callback, location, provider_body, save_provider, send, sso_fixture,
  start_link, start_login,
};
use super::*;

/// Asserts a provider save was refused with `code` and a message naming
/// `about`, and that no provider was stored.
async fn refused(
  state: &app::state::AppState,
  (status, body): (u16, Value),
  code: &str,
  about: &str,
) {
  assert_eq!(status, 422, "{body}");
  let message = body["error"][code].as_str().unwrap_or_default();
  assert!(message.contains(about), "{body}");
  let providers: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sso_providers")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(providers, 0);
}

/// A provider save by root from the Admin UI, with `change` applied to a
/// working body.
async fn save_with(change: impl Fn(&mut Value)) -> (TempDir, app::state::AppState, (u16, Value)) {
  let (dir, state, router) = test_app().await;
  bootstrap_admin(&state, &router).await;
  let idp = MockIdp::start().await;
  let (cookie, csrf) = browser_login(&router).await;
  let mut body = provider_body(&idp);
  change(&mut body);
  let response = save_provider(&router, &cookie, &csrf, body).await;
  (dir, state, response)
}

async fn root_cli_token(router: &Router) -> String {
  let (status, login, _) = call(
    router,
    "POST",
    "/api/v1/auth/login",
    None,
    Some(json!({"email":"admin@dopbase.com","password":"correct-horse-123","sessionKind":"cli"})),
  )
  .await;
  assert_eq!(status, 200, "{login}");
  login["data"]["token"].as_str().unwrap().to_owned()
}

async fn root_identities(fixture: &SsoFixture) -> i64 {
  sqlx::query_scalar(
    "SELECT COUNT(*) FROM user_identities WHERE user_id = (SELECT id FROM accounts WHERE is_root = 1)",
  )
  .fetch_one(fixture.state.db.pool())
  .await
  .unwrap()
}

#[tokio::test]
async fn a_provider_button_label_has_one_to_64_characters() {
  for label in [" ".to_owned(), "b".repeat(65)] {
    let (_dir, state, response) = save_with(|body| body["displayName"] = json!(label)).await;
    refused(&state, response, "SSO_NAME_INVALID", "64").await;
  }
}

#[tokio::test]
async fn a_provider_issuer_is_a_web_address() {
  for issuer in ["not a url", "ftp://idp.example.com"] {
    let (_dir, state, response) = save_with(|body| body["issuer"] = json!(issuer)).await;
    refused(&state, response, "SSO_ISSUER_INVALID", "HTTPS issuer").await;
  }
}

#[tokio::test]
async fn a_provider_needs_a_client_id() {
  let (_dir, state, response) = save_with(|body| body["clientId"] = json!("  ")).await;
  refused(&state, response, "SSO_CLIENT_INVALID", "client ID").await;
}

#[tokio::test]
async fn a_provider_client_secret_holds_at_most_4096_bytes() {
  let (_dir, state, response) =
    save_with(|body| body["clientSecret"] = json!("s".repeat(4097))).await;
  refused(&state, response, "SSO_CLIENT_INVALID", "too long").await;
}

#[tokio::test]
async fn a_cli_session_cannot_start_a_link() {
  let fixture = sso_fixture().await;
  let token = root_cli_token(&fixture.router).await;

  let (status, body, _) = call(
    &fixture.router,
    "POST",
    "/api/v1/auth/sso/link",
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let message = body["error"]["AUTHORIZATION_DENIED"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("Link single sign-on"), "{body}");
}

#[tokio::test]
async fn a_cli_session_cannot_confirm_with_single_sign_on() {
  let fixture = sso_fixture().await;
  let token = root_cli_token(&fixture.router).await;

  let (status, body, _) = call(
    &fixture.router,
    "POST",
    "/api/v1/auth/sso/reauth",
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let message = body["error"]["AUTHORIZATION_DENIED"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("Confirm with single sign-on"), "{body}");
}

#[tokio::test]
async fn a_cli_session_cannot_unlink_single_sign_on() {
  let fixture = sso_fixture().await;
  let token = root_cli_token(&fixture.router).await;

  let (status, body, _) = call(
    &fixture.router,
    "DELETE",
    "/api/v1/auth/sso/identity",
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let message = body["error"]["AUTHORIZATION_DENIED"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("Unlink single sign-on"), "{body}");
  assert_eq!(root_identities(&fixture).await, 1);
}

#[tokio::test]
async fn a_link_cancelled_by_whoever_manages_sso_returns_to_the_settings() {
  let fixture = sso_fixture().await;
  let started = start_link(&fixture.router, &fixture.root_cookie, &fixture.root_csrf).await;

  let (status, _, headers) = send(
    &fixture.router,
    "GET",
    &format!(
      "/api/v1/auth/sso/callback?error=access_denied&state={}",
      started.state
    ),
    &[&started.binding],
    None,
    None,
  )
  .await;
  assert_eq!(status, 302);
  assert_eq!(location(&headers), "/sso?sso_error=cancelled");
}

#[tokio::test]
async fn linking_the_identity_already_linked_keeps_one_link() {
  let fixture = sso_fixture().await;
  let started = start_link(&fixture.router, &fixture.root_cookie, &fixture.root_csrf).await;
  fixture.idp.grant(
    "relink",
    Grant {
      subject: "root-subject",
      email: "admin@dopbase.com",
      email_verified: Some(true),
      nonce: started.nonce.clone(),
      auth_age: None,
    },
  );

  assert_eq!(
    callback(&fixture.router, &started, "relink").await,
    "/sso?linked=1"
  );
  assert_eq!(root_identities(&fixture).await, 1);
}

#[tokio::test]
async fn a_sign_in_started_before_the_provider_was_turned_off_fails() {
  let fixture = sso_fixture().await;
  let started = start_login(&fixture.router).await;
  let (status, body, _) = send(
    &fixture.router,
    "PUT",
    "/api/v1/sso/provider/enabled",
    &[&fixture.root_cookie],
    Some(&fixture.root_csrf),
    Some(json!({"enabled":false})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  fixture.idp.grant(
    "late",
    Grant {
      subject: "root-subject",
      email: "admin@dopbase.com",
      email_verified: Some(true),
      nonce: started.nonce.clone(),
      auth_age: None,
    },
  );

  assert_eq!(
    callback(&fixture.router, &started, "late").await,
    "/login?sso_error=disabled"
  );
}

#[tokio::test]
async fn leaving_single_sign_on_optional_signs_nobody_out() {
  let fixture = sso_fixture().await;
  let (status, login, _) = call(
    &fixture.router,
    "POST",
    "/api/v1/auth/login",
    None,
    Some(json!({"email":"member@dopbase.com","password":"correct-horse-456","sessionKind":"cli"})),
  )
  .await;
  assert_eq!(status, 200, "{login}");
  let member = login["data"]["token"].as_str().unwrap().to_owned();

  let (status, body, _) = send(
    &fixture.router,
    "PUT",
    "/api/v1/sso/provider/required",
    &[&fixture.root_cookie],
    Some(&fixture.root_csrf),
    Some(json!({"required":false})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, _, _) = call(
    &fixture.router,
    "GET",
    "/api/v1/auth/session",
    Some(&member),
    None,
  )
  .await;
  assert_eq!(status, 200);
  let revoked: i64 = sqlx::query_scalar(
    "SELECT json_extract(metadata,'$.revokedSessions') FROM audit_events WHERE action='sso_provider.policy_changed'",
  )
  .fetch_one(fixture.state.db.pool())
  .await
  .unwrap();
  assert_eq!(revoked, 0);
}
