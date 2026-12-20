use super::grants_access::{As, Person, instance, person, send};
use super::*;

async fn token(
  router: &Router,
  by: &Person,
  path: &str,
  body: Value,
) -> (u16, Value) {
  send(
    router,
    "POST",
    &format!("/api/v1/{path}/tokens"),
    by.browser(),
    Some(body),
  )
  .await
}

async fn agent_of(
  router: &Router,
  owner: &Person,
) -> String {
  let (status, body) = send(
    router,
    "POST",
    "/api/v1/agents",
    owner.browser(),
    Some(json!({"name":"deploy-bot"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  body["data"]["id"].as_str().unwrap().to_owned()
}

async fn personal_tokens(state: &app::state::AppState) -> i64 {
  sqlx::query_scalar("SELECT COUNT(*) FROM personal_tokens")
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

/// Asserts the request was refused with `status`, `code`, and a message
/// naming `about`, and that no token was made.
async fn refused(
  state: &app::state::AppState,
  (actual, body): (u16, Value),
  status: u16,
  code: &str,
  about: &str,
) {
  assert_eq!(actual, status, "{body}");
  let message = body["error"][code].as_str().unwrap_or_default();
  assert!(message.contains(about), "{body}");
  assert_eq!(personal_tokens(state).await, 0);
}

#[tokio::test]
async fn people_make_their_own_tokens_even_for_someone_who_manages_them() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  let response = token(
    &router,
    &root,
    &format!("users/{}", member.id),
    json!({"name":"ci","level":"read"}),
  )
  .await;
  refused(
    &state,
    response,
    403,
    "TOKEN_OWNER_INVALID",
    "AI agents only",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_disabled_ai_agent_gets_no_new_token() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let owner = person(&router, &root, "lead@dopbase.com", "admin").await;
  let agent = agent_of(&router, &owner).await;
  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/agents/{agent}/disable"),
    owner.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");

  let response = token(
    &router,
    &owner,
    &format!("agents/{agent}"),
    json!({"name":"ci","level":"read"}),
  )
  .await;
  refused(
    &state,
    response,
    403,
    "TOKENS_NOT_ALLOWED",
    "personal tokens",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn a_project_or_environment_scope_must_name_one() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  for scope_type in ["project", "environment"] {
    let response = token(
      &router,
      &member,
      "users/me",
      json!({"name":"ci","level":"read","scopeType":scope_type}),
    )
    .await;
    refused(
      &state,
      response,
      422,
      "TOKEN_SCOPE_INVALID",
      "Name a project or an environment",
    )
    .await;
  }
  state.db.close().await;
}

#[tokio::test]
async fn a_token_name_holds_at_most_64_characters() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  let response = token(
    &router,
    &member,
    "users/me",
    json!({"name":"t".repeat(65),"level":"read"}),
  )
  .await;
  refused(&state, response, 422, "TOKEN_NAME_INVALID", "64").await;
  let (status, body) = token(
    &router,
    &member,
    "users/me",
    json!({"name":"t".repeat(64),"level":"read"}),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn a_data_token_never_reads_the_audit_log() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  let response = token(
    &router,
    &member,
    "users/me",
    json!({"name":"ci","scopeType":"audit"}),
  )
  .await;
  refused(
    &state,
    response,
    422,
    "TOKEN_SCOPE_INVALID",
    "not the audit log",
  )
  .await;
  state.db.close().await;
}

#[tokio::test]
async fn agents_manage_revokes_an_agent_token_someone_else_owns() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let owner = person(&router, &root, "owner@dopbase.com", "member").await;
  let agent = agent_of(&router, &owner).await;
  let (status, body) = token(
    &router,
    &owner,
    &format!("agents/{agent}"),
    json!({"name":"ci","level":"read"}),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let id = body["data"]["token"]["id"].as_str().unwrap().to_owned();
  let bearer = body["data"]["plaintextToken"].as_str().unwrap().to_owned();
  // agents.manage without tokens.revoke_others.
  let role = custom_role(
    &router,
    &root,
    json!({"name":"Agent lead","capabilities":["tokens.personal","agents.view_all","agents.manage"],"maxLevel":"project_manager"}),
  )
  .await;
  let lead = super::audit_scope::with_role(&router, &root, "lead@dopbase.com", &role).await;

  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/agents/{agent}/tokens/{id}/revoke"),
    lead.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, _) = send(&router, "GET", "/api/v1/projects", As::Token(&bearer), None).await;
  assert_eq!(status, 401);
  state.db.close().await;
}

async fn custom_role(
  router: &Router,
  root: &Person,
  body: Value,
) -> String {
  let (status, body) = send(router, "POST", "/api/v1/roles", root.browser(), Some(body)).await;
  assert_eq!(status, 201, "{body}");
  body["data"]["id"].as_str().unwrap().to_owned()
}

async fn change_role(
  router: &Router,
  root: &Person,
  role: &str,
  body: Value,
) {
  let (status, body) = send(
    router,
    "PATCH",
    &format!("/api/v1/roles/{role}"),
    root.browser(),
    Some(body),
  )
  .await;
  assert_eq!(status, 200, "{body}");
}

/// Asserts `bearer` is refused with a message naming `about`.
async fn token_refused(
  router: &Router,
  bearer: &str,
  about: &str,
) {
  let (status, body) = send(router, "GET", "/api/v1/projects", As::Token(bearer), None).await;
  assert_eq!(status, 401, "{body}");
  let message = body["error"]["AUTHENTICATION_INVALID"]
    .as_str()
    .unwrap_or_default();
  assert!(message.contains(about), "{body}");
}

#[tokio::test]
async fn a_data_token_stops_once_its_role_gives_audit_tokens_instead() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let role = custom_role(
    &router,
    &root,
    json!({"name":"Viewer","capabilities":["tokens.personal"],"maxLevel":"read"}),
  )
  .await;
  let viewer = super::audit_scope::with_role(&router, &root, "viewer@dopbase.com", &role).await;
  let (status, body) = token(
    &router,
    &viewer,
    "users/me",
    json!({"name":"ci","level":"read"}),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let bearer = body["data"]["plaintextToken"].as_str().unwrap().to_owned();

  change_role(
    &router,
    &root,
    &role,
    json!({"capabilities":["tokens.personal","audit.read"],"tokenScope":"audit"}),
  )
  .await;
  token_refused(&router, &bearer, "kind of token").await;
  state.db.close().await;
}

#[tokio::test]
async fn an_ai_agent_stops_once_its_owner_can_no_longer_run_agents() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let role = custom_role(
    &router,
    &root,
    json!({"name":"Bot keeper","capabilities":["agents.view","tokens.personal"],"maxLevel":"write"}),
  )
  .await;
  let keeper = super::audit_scope::with_role(&router, &root, "keeper@dopbase.com", &role).await;
  let agent = agent_of(&router, &keeper).await;
  let (status, body) = token(
    &router,
    &keeper,
    &format!("agents/{agent}"),
    json!({"name":"ci","level":"read"}),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let bearer = body["data"]["plaintextToken"].as_str().unwrap().to_owned();
  let (status, _) = send(&router, "GET", "/api/v1/projects", As::Token(&bearer), None).await;
  assert_eq!(status, 200);

  change_role(
    &router,
    &root,
    &role,
    json!({"capabilities":["tokens.personal"]}),
  )
  .await;
  token_refused(&router, &bearer, "owner can no longer run agents").await;
  state.db.close().await;
}
