use super::grants_access::{As, Person, grant, instance, person, send, sign_in};
use super::*;
use app::services::{
  change::{Change, Event},
  events::Action,
};

/// Creates an account with a role picked by id and signs it in.
pub(super) async fn with_role(
  router: &Router,
  creator: &Person,
  email: &str,
  role_id: &str,
) -> Person {
  let (status, body) = send(
    router,
    "POST",
    "/api/v1/users",
    creator.browser(),
    Some(json!({"email":email,"password":"correct-horse-123","roleId":role_id})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  sign_in(router, email).await
}

async fn projects_seen(
  router: &Router,
  auth: As<'_>,
) -> std::collections::BTreeSet<String> {
  let (status, body) = send(router, "GET", "/api/v1/audit-events?limit=200", auth, None).await;
  assert_eq!(status, 200, "{body}");
  body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .map(|event| event["projectId"].as_str().unwrap_or("instance").to_owned())
    .collect()
}

#[tokio::test]
async fn each_reader_sees_the_audit_events_their_role_and_grants_allow() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let (_, payments) = send(
    &router,
    "GET",
    "/api/v1/projects/payments",
    root.cli(),
    None,
  )
  .await;
  let (_, search) = send(&router, "GET", "/api/v1/projects/search", root.cli(), None).await;
  let payments = payments["data"]["id"].as_str().unwrap().to_owned();
  let search = search["data"]["id"].as_str().unwrap().to_owned();

  let auditor = with_role(&router, &root, "auditor@dopbase.com", "rol_auditor").await;
  let lead = person(&router, &root, "lead@dopbase.com", "admin").await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  // The lead manages payments only.
  let (_, access) = send(
    &router,
    "GET",
    &format!("/api/v1/users/{}/access", lead.id),
    root.browser(),
    None,
  )
  .await;
  let all = access["data"]["grants"][0]["id"]
    .as_str()
    .unwrap()
    .to_owned();
  send(
    &router,
    "DELETE",
    &format!("/api/v1/grants/{all}"),
    root.browser(),
    None,
  )
  .await;
  grant(
    &router,
    &root,
    ("user", &lead.id),
    ("project", Some("payments")),
    "project_manager",
  )
  .await;

  // The auditor and root read everything.
  for auth in [auditor.cli(), root.cli()] {
    let seen = projects_seen(&router, auth).await;
    assert!(
      seen.contains(&payments) && seen.contains(&search),
      "{seen:?}"
    );
  }
  // The lead reads instance events and payments, never search.
  let seen = projects_seen(&router, lead.cli()).await;
  assert!(
    seen.contains(&payments) && seen.contains("instance"),
    "{seen:?}"
  );
  assert!(!seen.contains(&search), "{seen:?}");
  // The member reads only their own actions.
  let (_, body) = send(&router, "GET", "/api/v1/audit-events", member.cli(), None).await;
  assert!(
    body["data"]["items"]
      .as_array()
      .unwrap()
      .iter()
      .all(|event| event["actorId"] == member.id.as_str()),
    "{body}"
  );
  let (status, _) = send(
    &router,
    "GET",
    "/api/v1/audit-events/verify",
    member.cli(),
    None,
  )
  .await;
  assert_eq!(status, 403);

  // An auditor's token reads the audit log for a SIEM and no project data.
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/users/me/tokens",
    auditor.browser(),
    Some(json!({"name":"siem","scopeType":"all","level":"read"})),
  )
  .await;
  assert_eq!(status, 422, "{body}");
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/users/me/tokens",
    auditor.browser(),
    Some(json!({"name":"siem","scopeType":"audit","expiresIn":"90d"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  assert_eq!(body["data"]["token"]["scopeType"], "audit");
  let siem = body["data"]["plaintextToken"].as_str().unwrap().to_owned();
  let seen = projects_seen(&router, As::Token(&siem)).await;
  assert!(seen.contains(&search), "{seen:?}");
  let (status, _) = send(
    &router,
    "GET",
    "/api/v1/audit-events/verify",
    As::Token(&siem),
    None,
  )
  .await;
  assert_eq!(status, 200);
  let (status, body) = send(&router, "GET", "/api/v1/projects", As::Token(&siem), None).await;
  assert_eq!(status, 200);
  assert!(body["data"].as_array().unwrap().is_empty(), "{body}");
  state.db.close().await;
}

// Architecture audit B1: a reader with audit.read and a grant on one
// environment saw every event of the project, a protected environment's
// included, because the filter stopped at the project.
#[tokio::test]
async fn audit_readers_never_see_events_of_environments_they_cannot_reach() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let dev = environments["payments/dev"].clone();
  let prod = environments["payments/prod"].clone();
  let (status, body) = send(
    &router,
    "PATCH",
    &format!("/api/v1/environments/{prod}"),
    root.browser(),
    Some(json!({"protected":true})),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  for (id, value) in [(&dev, "dev-value"), (&prod, "prod-value")] {
    let (status, _) = send(
      &router,
      "PUT",
      &format!("/api/v1/environments/{id}/secrets/API_KEY"),
      root.cli(),
      Some(json!({"value":value})),
    )
    .await;
    assert_eq!(status, 200);
  }
  let (status, role) = send(
    &router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":"Reviewer","capabilities":["audit.read"],"maxLevel":"read"})),
  )
  .await;
  assert_eq!(status, 201, "{role}");
  let reviewer = with_role(
    &router,
    &root,
    "reviewer@dopbase.com",
    role["data"]["id"].as_str().unwrap(),
  )
  .await;
  let (status, body) = grant(
    &router,
    &root,
    ("user", &reviewer.id),
    ("project", Some("payments")),
    "read",
  )
  .await;
  assert_eq!(status, 200, "{body}");

  // Production is protected, so the project grant stops short of it.
  let (status, _) = send(
    &router,
    "GET",
    &format!("/api/v1/environments/{prod}"),
    reviewer.cli(),
    None,
  )
  .await;
  assert_eq!(status, 404);
  let (status, body) = send(
    &router,
    "GET",
    "/api/v1/audit-events?limit=200",
    reviewer.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let environments_seen: Vec<&str> = body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .filter_map(|event| event["environmentId"].as_str())
    .collect();
  assert!(
    environments_seen.contains(&dev.as_str()),
    "{environments_seen:?}"
  );
  assert!(
    !environments_seen.contains(&prod.as_str()),
    "events of an unreachable environment leaked: {environments_seen:?}"
  );
  // Asking for it by name doesn't help either.
  let (_, body) = send(
    &router,
    "GET",
    &format!("/api/v1/audit-events?environmentId={prod}"),
    reviewer.cli(),
    None,
  )
  .await;
  assert_eq!(body["data"]["items"].as_array().unwrap().len(), 0, "{body}");
}

/// A reader with `audit.read` on `payments` only.
async fn payments_reviewer(
  router: &Router,
  root: &Person,
) -> Person {
  let (status, role) = send(
    router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":"Reviewer","capabilities":["audit.read"],"maxLevel":"read"})),
  )
  .await;
  assert_eq!(status, 201, "{role}");
  let reviewer = with_role(
    router,
    root,
    "reviewer@dopbase.com",
    role["data"]["id"].as_str().unwrap(),
  )
  .await;
  let (status, body) = grant(
    router,
    root,
    ("user", &reviewer.id),
    ("project", Some("payments")),
    "read",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  reviewer
}

#[tokio::test]
async fn a_token_made_for_an_environment_is_filed_under_its_project() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let dev = environments["payments/dev"].clone();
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
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/users/me/tokens",
    member.browser(),
    Some(json!({"name":"laptop","scopeType":"environment","scope":dev,"level":"read","expiresIn":"7d"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let token_id = body["data"]["token"]["id"].as_str().unwrap().to_owned();
  let (status, project) = send(
    &router,
    "GET",
    "/api/v1/projects/payments",
    root.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{project}");

  // Root reads the whole log, so this is the record as stored.
  let (status, body) = send(
    &router,
    "GET",
    "/api/v1/audit-events?action=personal_token.created",
    root.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let event = body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .find(|event| event["resourceId"] == token_id.as_str())
    .unwrap_or_else(|| panic!("no event for {token_id}: {body}"));
  assert_eq!(event["environmentId"], dev.as_str(), "{event}");
  assert_eq!(event["projectId"], project["data"]["id"], "{event}");
}

#[tokio::test]
async fn events_stored_without_their_project_stay_hidden_from_scoped_readers() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let reviewer = payments_reviewer(&router, &root).await;
  // Up to 0.2.2, a token made for an environment was recorded with the
  // environment and no project. Those records stay in the chain as written.
  let mut change = Change::begin(state.db.pool()).await.unwrap();
  change
    .record(Event {
      actor_type: "admin",
      actor_id: Some(&root.id),
      actor_label: Some("admin@dopbase.com"),
      action: Action::PersonalTokenCreated,
      project_id: None,
      environment_id: Some(&environments["search/dev"]),
      resource_type: Some("personal_token"),
      resource_id: Some("ptk_written_by_0_2_2"),
      metadata: json!({"name":"search-laptop"}),
    })
    .await
    .unwrap();
  change.commit().await.unwrap();

  let (status, body) = send(
    &router,
    "GET",
    "/api/v1/audit-events?limit=200",
    reviewer.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let seen: Vec<&str> = body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .filter_map(|event| event["resourceId"].as_str())
    .collect();
  assert!(
    !seen.contains(&"ptk_written_by_0_2_2"),
    "a search event leaked to a payments reader: {seen:?}"
  );
}

/// `member@dopbase.com`, with read on `search` and a personal token for
/// `search/dev`. Returns the member and the token id.
async fn search_token_holder(
  router: &Router,
  root: &Person,
  environments: &std::collections::HashMap<String, String>,
) -> (Person, String) {
  let member = person(router, root, "member@dopbase.com", "member").await;
  let (status, body) = grant(
    router,
    root,
    ("user", &member.id),
    ("project", Some("search")),
    "read",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let token_id = search_dev_token(
    router,
    &member,
    "/api/v1/users/me/tokens",
    environments,
    json!({}),
  )
  .await;
  (member, token_id)
}

/// Makes a `read` token for `search/dev` at `path`, a holder's token list.
async fn search_dev_token(
  router: &Router,
  creator: &Person,
  path: &str,
  environments: &std::collections::HashMap<String, String>,
  extra: serde_json::Value,
) -> String {
  let mut request = json!({
    "name": "laptop",
    "scopeType": "environment",
    "scope": environments["search/dev"],
    "level": "read",
    "expiresIn": "7d",
  });
  request
    .as_object_mut()
    .unwrap()
    .extend(extra.as_object().unwrap().clone());
  let (status, body) = send(router, "POST", path, creator.browser(), Some(request)).await;
  assert_eq!(status, 201, "{body}");
  body["data"]["token"]["id"].as_str().unwrap().to_owned()
}

/// Checks that the revoke event for `token_id` is filed under `search` and
/// its `dev` environment, and that a reader of `payments` alone can't see it.
async fn assert_revoke_filed_under_search(
  router: &Router,
  root: &Person,
  environments: &std::collections::HashMap<String, String>,
  token_id: &str,
) {
  let (status, search) = send(router, "GET", "/api/v1/projects/search", root.cli(), None).await;
  assert_eq!(status, 200, "{search}");
  let (status, body) = send(
    router,
    "GET",
    "/api/v1/audit-events?action=personal_token.revoked&limit=200",
    root.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let event = body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .find(|event| event["resourceId"] == token_id)
    .unwrap_or_else(|| panic!("no revoke event for {token_id}: {body}"))
    .clone();
  assert_eq!(event["projectId"], search["data"]["id"], "{event}");
  assert_eq!(
    event["environmentId"],
    environments["search/dev"].as_str(),
    "{event}"
  );

  let reviewer = payments_reviewer(router, root).await;
  let (status, body) = send(
    router,
    "GET",
    "/api/v1/audit-events?limit=200",
    reviewer.cli(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let leaked = body["data"]["items"]
    .as_array()
    .unwrap()
    .iter()
    .any(|event| event["resourceId"] == token_id);
  assert!(
    !leaked,
    "a search token's revoke leaked to a payments reader: {body}"
  );
}

#[tokio::test]
async fn a_revoked_token_is_filed_under_its_project() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let (member, token_id) = search_token_holder(&router, &root, &environments).await;

  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/users/me/tokens/{token_id}/revoke"),
    member.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");

  assert_revoke_filed_under_search(&router, &root, &environments, &token_id).await;
}

#[tokio::test]
async fn an_agent_token_replaced_by_a_new_one_is_filed_under_its_project() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let owner = person(&router, &root, "lead@dopbase.com", "admin").await;
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/agents",
    owner.browser(),
    Some(json!({"name":"deploy-bot"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let tokens = format!(
    "/api/v1/agents/{}/tokens",
    body["data"]["id"].as_str().unwrap()
  );
  let token_id = search_dev_token(&router, &owner, &tokens, &environments, json!({})).await;

  search_dev_token(
    &router,
    &owner,
    &tokens,
    &environments,
    json!({"name":"laptop-2","replaceExisting":true}),
  )
  .await;

  assert_revoke_filed_under_search(&router, &root, &environments, &token_id).await;
}

#[tokio::test]
async fn tokens_revoked_by_a_password_change_are_filed_under_their_project() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let (member, token_id) = search_token_holder(&router, &root, &environments).await;

  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/auth/change-password",
    member.browser(),
    Some(json!({"currentPassword":"correct-horse-123","newPassword":"battery-staple-456"})),
  )
  .await;
  assert_eq!(status, 200, "{body}");

  assert_revoke_filed_under_search(&router, &root, &environments, &token_id).await;
}

#[tokio::test]
async fn tokens_revoked_by_a_password_reset_are_filed_under_their_project() {
  let (_dir, state, router) = test_app().await;
  let (root, environments) = instance(&state, &router).await;
  let (member, token_id) = search_token_holder(&router, &root, &environments).await;

  let (status, body) = send(
    &router,
    "PATCH",
    &format!("/api/v1/users/{}", member.id),
    root.browser(),
    Some(json!({"password":"battery-staple-456"})),
  )
  .await;
  assert_eq!(status, 200, "{body}");

  assert_revoke_filed_under_search(&router, &root, &environments, &token_id).await;
}
