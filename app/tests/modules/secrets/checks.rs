use super::grants_access::{Person, instance, send};
use super::*;

/// One secret entry per key, each holding `value`.
fn entries(
  count: usize,
  value: &str,
) -> Vec<Value> {
  (0..count)
    .map(|index| json!({ "key": format!("K{index:04}"), "value": value }))
    .collect()
}

async fn import(
  router: &Router,
  root: &Person,
  environment: &str,
  body: Value,
) -> (u16, Value) {
  send(
    router,
    "POST",
    &format!("/api/v1/environments/{environment}/secrets/import"),
    root.cli(),
    Some(body),
  )
  .await
}

async fn init(
  router: &Router,
  who: &Person,
  entries: Vec<Value>,
) -> (u16, Value) {
  send(
    router,
    "POST",
    "/api/v1/projects/init",
    who.cli(),
    Some(json!({"projectName":"billing","environmentName":"dev","entries":entries})),
  )
  .await
}

async fn stored_keys(
  state: &app::state::AppState,
  environment: &str,
) -> i64 {
  sqlx::query_scalar("SELECT COUNT(*) FROM secrets WHERE environment_id = ?")
    .bind(environment)
    .fetch_one(state.db.pool())
    .await
    .unwrap()
}

async fn projects(state: &app::state::AppState) -> Vec<String> {
  sqlx::query_scalar("SELECT name FROM projects ORDER BY name")
    .fetch_all(state.db.pool())
    .await
    .unwrap()
}

fn refused_with(
  (status, body): (u16, Value),
  code: &str,
) {
  assert_eq!(status, 422, "{body}");
  assert!(body["error"][code].is_string(), "{body}");
}

#[tokio::test]
async fn a_secret_key_must_be_a_variable_name() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];

  for key in ["1ST_KEY", "DB-URL"] {
    let (status, body) = send(
      &router,
      "PUT",
      &format!("/api/v1/environments/{dev}/secrets/{key}"),
      root.cli(),
      Some(json!({"value":"v"})),
    )
    .await;
    refused_with((status, body), "SECRET_KEY_INVALID");
  }
  assert_eq!(stored_keys(&state, dev).await, 0);
  state.db.close().await;
}

#[tokio::test]
async fn a_secret_value_holds_at_most_64_kib() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];
  let put = |value: String| {
    let router = router.clone();
    let auth = root.cli();
    async move {
      send(
        &router,
        "PUT",
        &format!("/api/v1/environments/{dev}/secrets/BLOB"),
        auth,
        Some(json!({ "value": value })),
      )
      .await
    }
  };

  refused_with(
    put("x".repeat(64 * 1024 + 1)).await,
    "SECRET_VALUE_TOO_LARGE",
  );
  assert_eq!(stored_keys(&state, dev).await, 0);
  let (status, body) = put("x".repeat(64 * 1024)).await;
  assert_eq!(status, 200, "{body}");
  state.db.close().await;
}

// A preview writes nothing, so the store's limit check never runs and only
// the import's own checks can refuse it. A real import would hit both.
#[tokio::test]
async fn an_import_preview_refuses_more_than_1000_entries() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;

  refused_with(
    import(
      &router,
      &root,
      &env["payments/dev"],
      json!({"mode":"merge","dryRun":true,"entries":entries(1001, "v")}),
    )
    .await,
    "SECRET_LIMIT_EXCEEDED",
  );
  state.db.close().await;
}

#[tokio::test]
async fn an_import_preview_refuses_more_than_2_mib_of_values() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;

  refused_with(
    import(
      &router,
      &root,
      &env["payments/dev"],
      json!({"mode":"merge","dryRun":true,"entries":entries(33, &"y".repeat(64 * 1024))}),
    )
    .await,
    "SECRET_LIMIT_EXCEEDED",
  );
  state.db.close().await;
}

#[tokio::test]
async fn an_import_names_each_key_once() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];

  refused_with(
    import(
      &router,
      &root,
      dev,
      json!({"mode":"merge","entries":[{"key":"API_KEY","value":"a"},{"key":"API_KEY","value":"b"}]}),
    )
    .await,
    "IMPORT_DUPLICATE_KEY",
  );
  assert_eq!(stored_keys(&state, dev).await, 0);
  state.db.close().await;
}

#[tokio::test]
async fn a_replace_import_needs_a_dry_run_first() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];
  let body = json!({"mode":"replace","entries":[{"key":"API_KEY","value":"a"}]});

  let (status, response) = import(&router, &root, dev, body.clone()).await;
  assert_eq!(status, 409, "{response}");
  assert!(
    response["error"]["IMPORT_PREVIEW_REQUIRED"].is_string(),
    "{response}"
  );
  assert_eq!(stored_keys(&state, dev).await, 0);

  let mut preview = body.clone();
  preview["dryRun"] = json!(true);
  let (status, response) = import(&router, &root, dev, preview).await;
  assert_eq!(status, 200, "{response}");
  let mut apply = body;
  apply["expectedRevision"] = response["data"]["revision"].clone();
  let (status, response) = import(&router, &root, dev, apply).await;
  assert_eq!(status, 200, "{response}");
  assert_eq!(stored_keys(&state, dev).await, 1);
  state.db.close().await;
}

#[tokio::test]
async fn deleting_a_secret_that_is_not_there_is_not_found() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = &env["payments/dev"];

  let (status, body) = send(
    &router,
    "DELETE",
    &format!("/api/v1/environments/{dev}/secrets/MISSING"),
    root.cli(),
    None,
  )
  .await;
  assert_eq!(status, 404, "{body}");
  assert!(body["error"]["SECRET_NOT_FOUND"].is_string(), "{body}");
  state.db.close().await;
}

#[tokio::test]
async fn copying_more_than_1000_keys_at_once_is_refused() {
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let keys: Vec<String> = (0..1001).map(|index| format!("K{index:04}")).collect();

  refused_with(
    send(
      &router,
      "POST",
      &format!("/api/v1/environments/{}/copy-secrets", env["payments/prod"]),
      root.browser(),
      Some(json!({ "from": env["payments/dev"], "keys": keys })),
    )
    .await,
    "SECRET_LIMIT_EXCEEDED",
  );
  state.db.close().await;
}

#[tokio::test]
async fn project_init_takes_at_most_1000_entries() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  refused_with(
    init(&router, &root, entries(1001, "v")).await,
    "SECRET_LIMIT_EXCEEDED",
  );
  assert_eq!(projects(&state).await, ["payments", "search"]);
  state.db.close().await;
}

#[tokio::test]
async fn project_init_takes_at_most_2_mib_of_values() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  refused_with(
    init(&router, &root, entries(33, &"y".repeat(64 * 1024))).await,
    "SECRET_LIMIT_EXCEEDED",
  );
  assert_eq!(projects(&state).await, ["payments", "search"]);
  state.db.close().await;
}

#[tokio::test]
async fn project_init_names_each_key_once() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;

  refused_with(
    init(
      &router,
      &root,
      vec![
        json!({"key":"API_KEY","value":"a"}),
        json!({"key":"API_KEY","value":"b"}),
      ],
    )
    .await,
    "IMPORT_DUPLICATE_KEY",
  );
  assert_eq!(projects(&state).await, ["payments", "search"]);
  state.db.close().await;
}

#[tokio::test]
async fn project_init_makes_a_creator_without_an_all_projects_grant_its_manager() {
  let (_dir, state, router) = test_app().await;
  let (root, _) = instance(&state, &router).await;
  let (status, body) = send(
    &router,
    "POST",
    "/api/v1/roles",
    root.browser(),
    Some(json!({"name":"Starter","capabilities":["projects.create"],"maxLevel":"project_manager"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let role = body["data"]["id"].as_str().unwrap().to_owned();
  let starter = super::audit_scope::with_role(&router, &root, "starter@dopbase.com", &role).await;

  let (status, body) = init(
    &router,
    &starter,
    vec![json!({"key":"API_KEY","value":"a"})],
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let (status, body) = send(&router, "GET", "/api/v1/projects", starter.cli(), None).await;
  assert_eq!(status, 200, "{body}");
  let seen: Vec<(&str, &str)> = body["data"]
    .as_array()
    .unwrap()
    .iter()
    .map(|project| {
      (
        project["name"].as_str().unwrap(),
        project["level"].as_str().unwrap(),
      )
    })
    .collect();
  assert_eq!(seen, [("billing", "project_manager")]);
  state.db.close().await;
}
