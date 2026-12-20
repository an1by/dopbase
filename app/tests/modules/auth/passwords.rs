use super::grants_access::{As, instance, person, send};
use super::*;

async fn login_status(
  router: &Router,
  password: &str,
) -> u16 {
  call(
    router,
    "POST",
    "/api/v1/auth/login",
    None,
    Some(json!({"email":"admin@dopbase.com","password":password,"sessionKind":"cli"})),
  )
  .await
  .0
}

#[tokio::test]
async fn a_new_password_needs_the_current_one() {
  let (_directory, state, router, token, _environment_id) = admin_environment().await;

  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/auth/change-password",
    Some(&token),
    Some(json!({"currentPassword":"wrong-password","newPassword":"battery-staple-456"})),
  )
  .await;
  assert_eq!(status, 401, "{body}");
  let message = body["error"]["AUTHENTICATION_INVALID"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("incorrect"), "{body}");
  assert_eq!(login_status(&router, "correct-horse-123").await, 200);
  assert_eq!(login_status(&router, "battery-staple-456").await, 401);
  state.db.close().await;
}

#[tokio::test]
async fn a_password_change_waits_out_the_reauthentication_budget() {
  let (_directory, state, router, token, _environment_id) = admin_environment().await;
  for _ in 0..5 {
    let (status, _, _) = call(
      &router,
      "POST",
      "/api/v1/auth/reauthenticate",
      Some(&token),
      Some(json!({"password":"wrong-password"})),
    )
    .await;
    assert_eq!(status, 401);
  }

  let (status, body, _) = call(
    &router,
    "POST",
    "/api/v1/auth/change-password",
    Some(&token),
    Some(json!({"currentPassword":"correct-horse-123","newPassword":"battery-staple-456"})),
  )
  .await;
  assert_eq!(status, 429, "{body}");
  assert!(body["error"]["RATE_LIMITED"].is_string(), "{body}");
  assert_eq!(login_status(&router, "battery-staple-456").await, 401);
  state.db.close().await;
}

#[tokio::test]
async fn a_runner_token_has_no_session() {
  let (_directory, state, router, token, environment_id) = admin_environment().await;
  let (status, body, _) = call(
    &router,
    "POST",
    &format!("/api/v1/environments/{environment_id}/tokens"),
    Some(&token),
    Some(json!({"name":"deploy","role":"runner"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let runner = body["data"]["plaintextToken"].as_str().unwrap().to_owned();

  let (status, body, _) = call(&router, "GET", "/api/v1/auth/session", Some(&runner), None).await;
  assert_eq!(status, 403, "{body}");
  let message = body["error"]["AUTHORIZATION_DENIED"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("runner token"), "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn a_personal_token_has_no_session() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/users/me/tokens",
    member.browser(),
    Some(json!({"name":"ci","level":"read"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let bearer = body["data"]["plaintextToken"].as_str().unwrap().to_owned();

  let (status, body) = send(
    &router,
    "GET",
    "/api/v1/auth/session",
    As::Token(&bearer),
    None,
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let message = body["error"]["AUTHORIZATION_DENIED"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains("personal token"), "{body}");
  state.db.close().await;
}
