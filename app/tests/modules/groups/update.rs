use super::grants_access::{Person, instance, send};
use super::*;

async fn new_group(
  router: &Router,
  root: &Person,
  name: &str,
) -> String {
  let (status, body) = send(
    router,
    "POST",
    "/api/v1/groups",
    root.browser(),
    Some(json!({"name":name,"description":"Payments team"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  body["data"]["group"]["id"].as_str().unwrap().to_owned()
}

async fn rename(
  router: &Router,
  root: &Person,
  group: &str,
  body: Value,
) -> (u16, Value) {
  send(
    router,
    "PATCH",
    &format!("/api/v1/groups/{group}"),
    root.browser(),
    Some(body),
  )
  .await
}

#[tokio::test]
async fn a_rename_keeps_the_description_it_was_not_given_and_is_audited() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let group = new_group(&router, &root, "Backend").await;

  let (status, body) = rename(&router, &root, &group, json!({"name":"  Platform  "})).await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["group"]["name"], "Platform");
  assert_eq!(body["data"]["group"]["description"], "Payments team");
  let (status, body) = send(
    &router,
    "GET",
    &format!("/api/v1/groups/{group}"),
    root.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["group"]["name"], "Platform");
  let (old, new): (String, String) = sqlx::query_as(
    "SELECT json_extract(metadata, '$.oldName'), json_extract(metadata, '$.name') FROM audit_events WHERE action = 'group.updated' AND resource_id = ?",
  )
  .bind(&group)
  .fetch_one(state.db.pool())
  .await
  .unwrap();
  assert_eq!((old.as_str(), new.as_str()), ("Backend", "Platform"));
  state.db.close().await;
}

#[tokio::test]
async fn a_new_description_alone_keeps_the_name() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let group = new_group(&router, &root, "Backend").await;

  let (status, body) = rename(&router, &root, &group, json!({"description":"Billing"})).await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["group"]["name"], "Backend");
  assert_eq!(body["data"]["group"]["description"], "Billing");
  state.db.close().await;
}

#[tokio::test]
async fn a_rename_to_another_group_s_name_is_a_conflict() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  new_group(&router, &root, "Backend").await;
  let group = new_group(&router, &root, "Frontend").await;

  let (status, body) = rename(&router, &root, &group, json!({"name":"Backend"})).await;
  assert_eq!(status, 409, "{body}");
  assert!(body["error"]["GROUP_ALREADY_EXISTS"].is_string(), "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn a_group_name_must_have_one_to_64_characters() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let group = new_group(&router, &root, "Backend").await;

  for name in ["   ".to_owned(), "g".repeat(65)] {
    let (status, body) = rename(&router, &root, &group, json!({ "name": name })).await;
    assert_eq!(status, 422, "{body}");
    assert!(body["error"]["GROUP_NAME_INVALID"].is_string(), "{body}");
  }
  let (status, body) = rename(&router, &root, &group, json!({"name":"g".repeat(64)})).await;
  assert_eq!(status, 200, "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn a_group_description_holds_at_most_256_characters() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let group = new_group(&router, &root, "Backend").await;

  let (status, body) = rename(
    &router,
    &root,
    &group,
    json!({"description":"d".repeat(257)}),
  )
  .await;
  assert_eq!(status, 422, "{body}");
  assert!(
    body["error"]["GROUP_DESCRIPTION_INVALID"].is_string(),
    "{body}"
  );
  let (status, body) = rename(
    &router,
    &root,
    &group,
    json!({"description":"d".repeat(256)}),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn changing_a_group_that_does_not_exist_is_not_found() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  let (status, body) = rename(&router, &root, "grp_missing", json!({"name":"Backend"})).await;
  assert_eq!(status, 404, "{body}");
  assert!(body["error"]["GROUP_NOT_FOUND"].is_string(), "{body}");
  state.db.close().await;
}
