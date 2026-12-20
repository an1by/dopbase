use super::audit_scope::with_role;
use super::grants_access::{grant, instance, person, send};
use super::*;

#[tokio::test]
async fn root_shapes_custom_roles_that_others_give_within_their_own() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let lead = person(&router, &root, "lead@dopbase.com", "admin").await;

  // Only root creates roles, and never with root's own powers.
  let viewer = json!({"name":"Viewer","capabilities":["tokens.personal"],"maxLevel":"read"});
  let (status, _) = send(
    &router,
    "POST",
    "/api/v1/roles",
    lead.browser(),
    Some(viewer.clone()),
  )
  .await;
  assert_eq!(status, 403);
  for (body, code) in [
    (
      json!({"name":"Bad","capabilities":["instance.reset"],"maxLevel":"read"}),
      "ROLE_CAPABILITY_INVALID",
    ),
    (
      json!({"name":"Bad","maxLevel":"read","tokenScope":"data"}),
      "ROLE_TOKENS_INVALID",
    ),
    (
      json!({"name":"Bad","capabilities":["tokens.personal"],"maxLevel":"metadata","tokenMaxLevel":"write"}),
      "ROLE_TOKENS_INVALID",
    ),
  ] {
    let (status, response) =
      send(&router, "POST", "/api/v1/roles", root.browser(), Some(body)).await;
    assert_eq!(status, 422, "{response}");
    assert!(response["error"][code].is_string(), "{response}");
  }
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(viewer),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let viewer_id = body["data"]["id"].as_str().unwrap().to_owned();
  assert_eq!(body["data"]["tokenMaxLevel"], "read");

  // The lead may give Viewer, which is within an admin, but not Auditor,
  // which reads every audit event.
  let (_, roles) = send(&router, "GET", "/api/v1/roles", lead.cli(), None).await;
  let assignable = |id: &str| {
    roles["data"]
      .as_array()
      .unwrap()
      .iter()
      .find(|role| role["id"] == id)
      .unwrap()["assignable"]
      .clone()
  };
  assert_eq!(assignable(&viewer_id), true);
  assert_eq!(assignable("rol_auditor"), false);
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/users",
    lead.browser(),
    Some(
      json!({"email":"audit@dopbase.com","password":"correct-horse-123","roleId":"rol_auditor"}),
    ),
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let reader = with_role(&router, &lead, "reader@dopbase.com", &viewer_id).await;
  let (_, user) = send(
    &router,
    "GET",
    &format!("/api/v1/users/{}", reader.id),
    root.browser(),
    None,
  )
  .await;
  assert_eq!(user["data"]["roleName"], "Viewer");
  assert_eq!(user["data"]["roleId"], viewer_id);

  // Grants stay within the role's ceiling, and the ceiling applies live.
  let (status, _) = grant(
    &router,
    &root,
    ("user", &reader.id),
    ("project", Some("payments")),
    "write",
  )
  .await;
  assert_eq!(status, 422);
  grant(
    &router,
    &root,
    ("user", &reader.id),
    ("project", Some("payments")),
    "read",
  )
  .await;
  let runtime = format!(
    "/api/v1/environments/{}/secrets/runtime",
    env["payments/dev"]
  );
  let (status, _) = send(&router, "GET", &runtime, reader.cli(), None).await;
  assert_eq!(status, 200);
  let (status, body) = send(
    &router,
    "PATCH",
    &format!("/api/v1/roles/{viewer_id}"),
    root.browser(),
    Some(json!({"maxLevel":"metadata"})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, _) = send(&router, "GET", &runtime, reader.cli(), None).await;
  assert_eq!(status, 403);

  // Built-in roles never change, and a role in use can't go.
  let (status, _) = send(
    &router,
    "PATCH",
    "/api/v1/roles/rol_member",
    root.browser(),
    Some(json!({"maxLevel":"read"})),
  )
  .await;
  assert_eq!(status, 403);
  let delete = format!("/api/v1/roles/{viewer_id}");
  let (status, _) = send(&router, "DELETE", &delete, root.browser(), None).await;
  assert_eq!(status, 409);
  let (status, _) = send(
    &router,
    "PATCH",
    &format!("/api/v1/users/{}", reader.id),
    root.browser(),
    Some(json!({"roleId":"rol_member"})),
  )
  .await;
  assert_eq!(status, 200);
  let (status, _) = send(&router, "DELETE", &delete, root.browser(), None).await;
  assert_eq!(status, 200);

  // A token-only custom role works like an AI agent: no password, an owner.
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":"CI bot","capabilities":["tokens.personal"],"maxLevel":"read","signIn":"token_only","tokenMaxTtlDays":30})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  assert_eq!(body["data"]["requiresOwner"], true);
  let bot_role = body["data"]["id"].as_str().unwrap().to_owned();
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/agents",
    lead.browser(),
    Some(json!({"name":"deploy-bot","roleId":bot_role})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  assert_eq!(body["data"]["ownerId"], lead.id);
  assert_eq!(body["data"]["roleId"], bot_role);
  let bot = body["data"]["id"].as_str().unwrap().to_owned();
  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/agents/{bot}/tokens"),
    lead.browser(),
    Some(json!({"name":"ci","level":"read","expiresIn":"31d"})),
  )
  .await;
  assert_eq!(status, 422, "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn without_custom_roles_holders_keep_theirs_but_nobody_new_gets_one() {
  use app::services::features::Features;
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let lead = person(&router, &root, "lead@dopbase.com", "admin").await;
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":"Viewer","capabilities":["tokens.personal"],"maxLevel":"read"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let viewer = body["data"]["id"].as_str().unwrap().to_owned();
  let reader = with_role(&router, &lead, "reader@dopbase.com", &viewer).await;

  let off = with_features(
    &state,
    Features {
      rbac_roles: false,
      ..Features::all()
    },
  );
  for (method, path, body) in [
    (
      "POST",
      "/api/v1/roles".to_owned(),
      Some(json!({"name":"Writer","maxLevel":"write"})),
    ),
    (
      "PATCH",
      format!("/api/v1/roles/{viewer}"),
      Some(json!({"maxLevel":"metadata"})),
    ),
    ("DELETE", format!("/api/v1/roles/{viewer}"), None),
  ] {
    let (status, response) = send(&off, method, &path, root.browser(), body).await;
    feature_disabled(status, &response, "DOPBASE_RBAC_ROLES=true");
  }
  let (status, body) = send(
    &off,
    "POST",
    "/api/v1/users",
    lead.browser(),
    Some(json!({"email":"second@dopbase.com","password":"correct-horse-123","roleId":viewer})),
  )
  .await;
  feature_disabled(status, &body, "DOPBASE_RBAC_ROLES=true");
  // Someone who may not add people hears that first, not how the server is
  // set up.
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  let (status, body) = send(
    &off,
    "POST",
    "/api/v1/users",
    member.browser(),
    Some(json!({"email":"third@dopbase.com","password":"correct-horse-123","roleId":viewer})),
  )
  .await;
  assert_eq!(status, 403, "{body}");
  assert!(body["error"]["AUTHORIZATION_DENIED"].is_string(), "{body}");
  let (status, body) = send(
    &off,
    "POST",
    "/api/v1/users",
    lead.browser(),
    Some(json!({"email":"second@dopbase.com","password":"correct-horse-123","role":"member"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let second = body["data"]["id"].as_str().unwrap().to_owned();
  let (status, body) = send(
    &off,
    "PATCH",
    &format!("/api/v1/users/{second}"),
    lead.browser(),
    Some(json!({"roleId":viewer})),
  )
  .await;
  feature_disabled(status, &body, "DOPBASE_RBAC_ROLES=true");

  // The holder keeps the role, and the rest of their account still changes.
  let (_, session) = send(&off, "GET", "/api/v1/auth/session", reader.browser(), None).await;
  assert_eq!(session["data"]["roleName"], "Viewer", "{session}");
  let (status, body) = send(
    &off,
    "PATCH",
    &format!("/api/v1/users/{}", reader.id),
    lead.browser(),
    Some(json!({"email":"reader2@dopbase.com","roleId":viewer})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, roles) = send(&off, "GET", "/api/v1/roles", lead.browser(), None).await;
  assert_eq!(status, 200, "{roles}");
  assert!(
    roles["data"]
      .as_array()
      .unwrap()
      .iter()
      .any(|role| role["id"] == viewer.as_str())
  );
  let (_, session) = send(&off, "GET", "/api/v1/auth/session", root.browser(), None).await;
  assert_eq!(
    session["data"]["features"],
    json!(["sso", "rbac", "secret_references", "secret_editor"])
  );
  assert!(
    !session["data"]["capabilities"]
      .as_array()
      .unwrap()
      .contains(&json!("roles.manage"))
  );
}

/// Creates a custom role as root and returns its id.
async fn custom_role(
  router: &Router,
  root: &super::grants_access::Person,
  name: &str,
) -> String {
  let (status, body) = send(
    router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":name,"capabilities":["tokens.personal"],"maxLevel":"read"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  body["data"]["id"].as_str().unwrap().to_owned()
}

async fn stored_capabilities(
  state: &app::state::AppState,
  role: &str,
) -> Vec<String> {
  sqlx::query_scalar(
    "SELECT capability FROM role_capabilities WHERE role_id = $1 ORDER BY capability",
  )
  .bind(role)
  .fetch_all(state.db.pool())
  .await
  .unwrap()
}

#[tokio::test]
async fn editing_a_role_keeps_capabilities_this_build_does_not_know() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let role = custom_role(&router, &root, "Contractor").await;
  // As a newer release would have stored it.
  sqlx::query("INSERT INTO role_capabilities(role_id,capability) VALUES($1,'future.capability')")
    .bind(&role)
    .execute(state.db.pool())
    .await
    .unwrap();
  let path = format!("/api/v1/roles/{role}");

  let (status, body) = send(
    &router,
    "PATCH",
    &path,
    root.browser(),
    Some(json!({"name":"Contractors","description":"Outside help"})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(
    stored_capabilities(&state, &role).await,
    ["future.capability", "tokens.personal"]
  );

  // A list that is sent replaces everything.
  let (status, body) = send(
    &router,
    "PATCH",
    &path,
    root.browser(),
    Some(json!({"capabilities":["tokens.personal"]})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(
    stored_capabilities(&state, &role).await,
    ["tokens.personal"]
  );
  state.db.close().await;
}

#[tokio::test]
async fn two_deletes_of_one_role_at_once_remove_it_once() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let role = custom_role(&router, &root, "Temporary").await;
  let path = format!("/api/v1/roles/{role}");

  let (first, second) = tokio::join!(
    send(&router, "DELETE", &path, root.browser(), None),
    send(&router, "DELETE", &path, root.browser(), None),
  );
  let mut statuses = [first.0, second.0];
  statuses.sort_unstable();
  assert_eq!(statuses, [200, 404], "{first:?} {second:?}");
  let recorded: i64 = sqlx::query_scalar(
    "SELECT COUNT(*) FROM audit_events WHERE action = 'role.deleted' AND resource_id = $1",
  )
  .bind(&role)
  .fetch_one(state.db.pool())
  .await
  .unwrap();
  assert_eq!(recorded, 1);
  state.db.close().await;
}
