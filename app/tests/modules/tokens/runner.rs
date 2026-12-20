use super::grants_access::{Person, grant, instance, person, send};
use super::*;

async fn runner_token(
  router: &Router,
  root: &Person,
  environment: &str,
) -> String {
  let (status, body) = send(
    router,
    "POST",
    &format!("/api/v1/environments/{environment}/tokens"),
    root.cli(),
    Some(json!({"name":"deploy","role":"runner"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  body["data"]["token"]["id"].as_str().unwrap().to_owned()
}

async fn revoke(
  router: &Router,
  who: &Person,
  token: &str,
) -> (u16, Value) {
  send(
    router,
    "POST",
    &format!("/api/v1/tokens/{token}/revoke"),
    who.cli(),
    None,
  )
  .await
}

async fn revoked_at(
  state: &app::state::AppState,
  token: &str,
) -> Option<String> {
  sqlx::query_scalar("SELECT revoked_at FROM runner_tokens WHERE id = ?")
    .bind(token)
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

#[tokio::test]
async fn the_runner_token_endpoint_makes_runner_tokens_only() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];

  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/environments/{dev}/tokens"),
    root.cli(),
    Some(json!({"name":"deploy","role":"admin"})),
  )
  .await;
  assert_eq!(status, 422, "{body}");
  assert!(body["error"]["TOKEN_SCOPE_INVALID"].is_string(), "{body}");
  let tokens: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM runner_tokens")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(tokens, 0);
  state.db.close().await;
}

#[tokio::test]
async fn a_token_in_an_environment_out_of_sight_is_not_found() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  let token = runner_token(&router, &root, &env["payments/dev"]).await;

  let (status, body) = revoke(&router, &member, &token).await;
  assert_eq!(status, 404, "{body}");
  assert!(body["error"]["TOKEN_NOT_FOUND"].is_string(), "{body}");
  assert_eq!(revoked_at(&state, &token).await, None);
  state.db.close().await;
}

#[tokio::test]
async fn revoking_a_token_in_a_readable_environment_still_needs_manage() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  let (status, body) = grant(
    &router,
    &root,
    ("user", &member.id),
    ("project", Some("payments")),
    "read",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let token = runner_token(&router, &root, &env["payments/dev"]).await;

  let (status, body) = revoke(&router, &member, &token).await;
  assert_eq!(status, 403, "{body}");
  assert!(body["error"]["TOKEN_NOT_FOUND"].is_null(), "{body}");
  assert_eq!(revoked_at(&state, &token).await, None);
  state.db.close().await;
}
