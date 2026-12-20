use super::audit_scope::with_role;
use super::grants_access::{Person, instance, send};
use super::*;

async fn create_role(
  router: &Router,
  root: &Person,
  body: Value,
) -> (u16, Value) {
  send(router, "POST", "/api/v1/roles", root.browser(), Some(body)).await
}

async fn custom_roles(state: &app::state::AppState) -> i64 {
  sqlx::query_scalar("SELECT COUNT(*) FROM roles WHERE builtin = 0")
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

/// Asserts the role was refused with `code` and a message naming `about`,
/// and that nothing was stored.
async fn refused(
  state: &app::state::AppState,
  (status, body): (u16, Value),
  code: &str,
  about: &str,
) {
  assert_eq!(status, 422, "{body}");
  let message = body["error"][code].as_str().unwrap_or_default();
  assert!(message.contains(about), "{body}");
  assert_eq!(custom_roles(state).await, 0);
}

#[tokio::test]
async fn a_role_name_must_have_one_to_64_characters() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  for name in ["  ".to_owned(), "r".repeat(65)] {
    let response = create_role(&router, &root, json!({"name":name,"maxLevel":"read"})).await;
    refused(&state, response, "ROLE_NAME_INVALID", "64").await;
  }
  state.db.close().await;
}

#[tokio::test]
async fn a_role_description_holds_at_most_256_characters() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let response = create_role(
    &router,
    &root,
    json!({"name":"Viewer","description":"d".repeat(257),"maxLevel":"read"}),
  )
  .await;
  refused(&state, response, "ROLE_DESCRIPTION_INVALID", "256").await;
  state.db.close().await;
}

#[tokio::test]
async fn a_role_reaches_at_least_metadata() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let response = create_role(&router, &root, json!({"name":"Nobody","maxLevel":"none"})).await;
  refused(&state, response, "ROLE_LEVEL_INVALID", "metadata").await;
  state.db.close().await;
}

#[tokio::test]
async fn a_token_only_role_needs_personal_tokens() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let response = create_role(
    &router,
    &root,
    json!({"name":"Bot","maxLevel":"read","signIn":"token_only"}),
  )
  .await;
  refused(&state, response, "ROLE_TOKENS_INVALID", "tokens only").await;
  state.db.close().await;
}

#[tokio::test]
async fn audit_tokens_need_a_role_that_reads_the_audit_log() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let response = create_role(
    &router,
    &root,
    json!({"name":"Auditor bot","capabilities":["tokens.personal"],"maxLevel":"read","tokenScope":"audit"}),
  )
  .await;
  refused(&state, response, "ROLE_TOKENS_INVALID", "audit.read").await;
  let (status, body) = create_role(
    &router,
    &root,
    json!({"name":"Auditor bot","capabilities":["tokens.personal","audit.read"],"maxLevel":"read","tokenScope":"audit"}),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn token_lifetimes_stay_within_1095_days_with_the_default_inside_the_limit() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  for (default_days, max_days) in [(30, 1096), (31, 30), (0, 30)] {
    let response = create_role(
      &router,
      &root,
      json!({"name":"Viewer","capabilities":["tokens.personal"],"maxLevel":"read","tokenDefaultTtlDays":default_days,"tokenMaxTtlDays":max_days}),
    )
    .await;
    refused(&state, response, "ROLE_TOKENS_INVALID", "1095").await;
  }
  state.db.close().await;
}

#[tokio::test]
async fn a_role_rank_goes_from_1_to_10000() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  for rank in [0, 10_001] {
    let response = create_role(
      &router,
      &root,
      json!({"name":"Viewer","maxLevel":"read","rank":rank}),
    )
    .await;
    refused(&state, response, "ROLE_RANK_INVALID", "10000").await;
  }
  state.db.close().await;
}

#[tokio::test]
async fn role_names_are_unique() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let (status, body) =
    create_role(&router, &root, json!({"name":"Viewer","maxLevel":"read"})).await;
  assert_eq!(status, 201, "{body}");

  let (status, body) =
    create_role(&router, &root, json!({"name":"Viewer","maxLevel":"write"})).await;
  assert_eq!(status, 409, "{body}");
  assert!(body["error"]["ROLE_ALREADY_EXISTS"].is_string(), "{body}");
  assert_eq!(custom_roles(&state).await, 1);
  state.db.close().await;
}

#[tokio::test]
async fn a_built_in_role_cannot_be_deleted() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let (status, body) = send(
    &router,
    "DELETE",
    "/api/v1/roles/rol_auditor",
    root.browser(),
    None,
  )
  .await;
  assert_eq!(status, 403, "{body}");
  assert!(body["error"]["ROLE_BUILTIN"].is_string(), "{body}");
  let auditors: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM roles WHERE id = 'rol_auditor'")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(auditors, 1);
  state.db.close().await;
}

#[tokio::test]
async fn someone_whose_role_neither_sees_people_nor_agents_cannot_list_roles() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let (status, body) =
    create_role(&router, &root, json!({"name":"Reader","maxLevel":"read"})).await;
  assert_eq!(status, 201, "{body}");
  let reader = with_role(
    &router,
    &root,
    "reader@dopbase.com",
    body["data"]["id"].as_str().unwrap(),
  )
  .await;

  let (status, body) = send(&router, "GET", "/api/v1/roles", reader.cli(), None).await;
  assert_eq!(status, 403, "{body}");
  assert!(body["error"]["AUTHORIZATION_DENIED"].is_string(), "{body}");
  let (status, _) = send(&router, "GET", "/api/v1/roles", root.cli(), None).await;
  assert_eq!(status, 200);
  state.db.close().await;
}
