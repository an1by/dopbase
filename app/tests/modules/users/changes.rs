use super::grants_access::{Person, instance, person, send};
use super::*;

async fn change(
  router: &Router,
  by: &Person,
  user: &str,
  body: Value,
) -> (u16, Value) {
  send(
    router,
    "PATCH",
    &format!("/api/v1/users/{user}"),
    by.browser(),
    Some(body),
  )
  .await
}

async fn email_of(
  state: &app::state::AppState,
  id: &str,
) -> String {
  sqlx::query_scalar("SELECT email FROM users WHERE id = ?")
    .bind(id)
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

async fn role_of(
  state: &app::state::AppState,
  id: &str,
) -> String {
  sqlx::query_scalar("SELECT role_id FROM accounts WHERE id = ?")
    .bind(id)
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

/// Asserts the request was refused with `status`, `code`, and a message
/// naming `about`.
fn refused(
  (actual, body): (u16, Value),
  status: u16,
  code: &str,
  about: &str,
) {
  assert_eq!(actual, status, "{body}");
  let message = body["error"][code].as_str().unwrap_or_default();
  assert!(message.contains(about), "{body}");
}

#[tokio::test]
async fn nobody_else_changes_the_root_account() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let admin = person(&router, &root, "lead@dopbase.com", "admin").await;

  refused(
    change(
      &router,
      &admin,
      &root.id,
      json!({"email":"taken-over@dopbase.com"}),
    )
    .await,
    403,
    "ROOT_PROTECTED",
    "cannot be modified",
  );
  assert_eq!(email_of(&state, &root.id).await, "admin@dopbase.com");
  state.db.close().await;
}

#[tokio::test]
async fn nobody_changes_their_own_role() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let admin = person(&router, &root, "lead@dopbase.com", "admin").await;

  for who in [&root, &admin] {
    refused(
      change(&router, who, &who.id, json!({"role":"member"})).await,
      403,
      "SELF_ROLE_CHANGE",
      "own role",
    );
  }
  assert_eq!(role_of(&state, &admin.id).await, "rol_admin");
  state.db.close().await;
}

#[tokio::test]
async fn root_changes_its_password_through_its_own_flow_only() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  refused(
    change(
      &router,
      &root,
      &root.id,
      json!({"password":"another-horse-456"}),
    )
    .await,
    403,
    "ROOT_PROTECTED",
    "root password change flow",
  );
  let (status, _, _) = call(
    &router,
    "POST",
    "/api/v1/auth/login",
    None,
    Some(json!({"email":"admin@dopbase.com","password":"correct-horse-123","sessionKind":"cli"})),
  )
  .await;
  assert_eq!(status, 200);
  state.db.close().await;
}

#[tokio::test]
async fn nobody_new_gets_the_root_role() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  refused(
    send(
      &router,
      "POST",
      "/api/v1/users",
      root.browser(),
      Some(json!({"email":"second-root@dopbase.com","password":"correct-horse-123","role":"root"})),
    )
    .await,
    403,
    "ROOT_PROTECTED",
    "reserved",
  );
  let accounts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(accounts, 1);
  state.db.close().await;
}

#[tokio::test]
async fn a_person_never_takes_an_ai_agent_role() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  refused(
    change(&router, &root, &member.id, json!({"roleId":"rol_ai_agent"})).await,
    400,
    "ROLE_INVALID",
    "AI agent",
  );
  assert_eq!(role_of(&state, &member.id).await, "rol_member");
  state.db.close().await;
}

#[tokio::test]
async fn an_ai_agent_never_takes_a_person_s_role() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/agents",
    root.browser(),
    Some(json!({"name":"deploy-bot"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let agent = body["data"]["id"].as_str().unwrap().to_owned();

  refused(
    send(
      &router,
      "PATCH",
      &format!("/api/v1/agents/{agent}"),
      root.browser(),
      Some(json!({"roleId":"rol_member"})),
    )
    .await,
    400,
    "ROLE_INVALID",
    "AI agent",
  );
  assert_eq!(role_of(&state, &agent).await, "rol_ai_agent");
  state.db.close().await;
}

#[tokio::test]
async fn a_person_has_no_owner() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;

  let (status, body) = change(&router, &root, &member.id, json!({"ownerId":root.id})).await;
  assert_eq!(status, 400, "{body}");
  assert!(body["error"]["OWNER_INVALID"].is_string(), "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn a_new_email_that_another_person_has_is_a_conflict() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let member = person(&router, &root, "member@dopbase.com", "member").await;
  person(&router, &root, "other@dopbase.com", "member").await;

  let (status, body) = change(
    &router,
    &root,
    &member.id,
    json!({"email":"other@dopbase.com"}),
  )
  .await;
  assert_eq!(status, 409, "{body}");
  assert!(body["error"]["EMAIL_ALREADY_EXISTS"].is_string(), "{body}");
  assert_eq!(email_of(&state, &member.id).await, "member@dopbase.com");
  state.db.close().await;
}

#[tokio::test]
async fn nobody_deletes_the_root_account() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let admin = person(&router, &root, "lead@dopbase.com", "admin").await;

  refused(
    send(
      &router,
      "DELETE",
      &format!("/api/v1/users/{}", root.id),
      admin.browser(),
      None,
    )
    .await,
    403,
    "ROOT_PROTECTED",
    "cannot be deleted",
  );
  assert_eq!(email_of(&state, &root.id).await, "admin@dopbase.com");
  state.db.close().await;
}

#[tokio::test]
async fn nobody_enables_their_own_account() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let admin = person(&router, &root, "lead@dopbase.com", "admin").await;

  refused(
    send(
      &router,
      "POST",
      &format!("/api/v1/users/{}/enable", admin.id),
      admin.browser(),
      None,
    )
    .await,
    403,
    "SELF_DISABLE_FORBIDDEN",
    "enable",
  );
  state.db.close().await;
}
