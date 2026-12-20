use super::*;

#[tokio::test]
async fn runner_token_names_follow_the_environment_name_rule() {
  let (_directory, state, router, admin, environment_id) = admin_environment().await;
  let path = format!("/api/v1/environments/{environment_id}/tokens");
  let long = "a".repeat(64);
  for name in [
    "deploy prod",
    "Deploy",
    "2-deploy",
    "deploy_prod",
    "deploy--prod",
    long.as_str(),
  ] {
    let (status, body, _) = call(
      &router,
      "POST",
      &path,
      Some(&admin),
      Some(json!({"name": name, "role": "runner"})),
    )
    .await;
    assert_eq!(status, 422, "{name:?}: {body}");
    assert!(
      body["error"]["TOKEN_NAME_INVALID"].is_string(),
      "{name:?}: {body}"
    );
  }

  // Surrounding spaces are trimmed, as before.
  let (status, body, _) = call(
    &router,
    "POST",
    &path,
    Some(&admin),
    Some(json!({"name": " deploy-prod ", "role": "runner"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  assert_eq!(body["data"]["token"]["name"], "deploy-prod");
  state.db.close().await;
}

#[tokio::test]
async fn a_runner_token_left_unnamed_gets_a_random_name() {
  let (_directory, state, router, admin, environment_id) = admin_environment().await;
  let path = format!("/api/v1/environments/{environment_id}/tokens");
  let mut names = Vec::new();
  for body in [
    json!({"role": "runner"}),
    json!({"name": null, "role": "runner"}),
    json!({"name": "", "role": "runner"}),
    json!({"name": "   ", "role": "runner"}),
  ] {
    let (status, created, _) = call(&router, "POST", &path, Some(&admin), Some(body)).await;
    assert_eq!(status, 201, "{created}");
    let name = created["data"]["token"]["name"]
      .as_str()
      .unwrap()
      .to_owned();
    assert!(name.starts_with("token-"), "{name}");
    assert!(app::utils::slug::is_valid(&name), "{name}");
    names.push(name);
  }
  // The audit record names the token as it was saved.
  let audited: Vec<String> = sqlx::query_scalar(
    "SELECT json_extract(metadata, '$.name') FROM audit_events WHERE action = 'token.created' ORDER BY seq",
  )
  .fetch_all(state.db.pool())
  .await
  .unwrap();
  assert_eq!(audited, names);
  let distinct: std::collections::BTreeSet<&String> = names.iter().collect();
  assert_eq!(distinct.len(), names.len(), "{names:?}");
  state.db.close().await;
}

#[tokio::test]
async fn a_runner_token_name_is_taken_only_while_its_token_is_live() {
  let (_directory, state, router, admin, environment_id) = admin_environment().await;
  let path = format!("/api/v1/environments/{environment_id}/tokens");
  let deploy = Some(json!({"name": "deploy", "role": "runner"}));
  let (status, first, _) = call(&router, "POST", &path, Some(&admin), deploy.clone()).await;
  assert_eq!(status, 201, "{first}");
  let first = first["data"]["token"]["id"].as_str().unwrap().to_owned();

  let (status, body, _) = call(&router, "POST", &path, Some(&admin), deploy.clone()).await;
  assert_eq!(status, 409, "{body}");
  assert!(body["error"]["TOKEN_ALREADY_EXISTS"].is_string(), "{body}");

  // Once revoked, the name is free and both rows stay in the list.
  let (status, body, _) = call(
    &router,
    "POST",
    &format!("/api/v1/tokens/{first}/revoke"),
    Some(&admin),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, second, _) = call(&router, "POST", &path, Some(&admin), deploy.clone()).await;
  assert_eq!(status, 201, "{second}");
  let second = second["data"]["token"]["id"].as_str().unwrap().to_owned();

  // An expired token leaves its name free without being revoked.
  sqlx::query("UPDATE runner_tokens SET expires_at = '2000-01-01T00:00:00+00:00' WHERE id = ?")
    .bind(&second)
    .execute(state.db.pool())
    .await
    .unwrap();
  let (status, body, _) = call(&router, "POST", &path, Some(&admin), deploy).await;
  assert_eq!(status, 201, "{body}");

  let third = body["data"]["token"]["id"].as_str().unwrap().to_owned();

  // The list keeps the token revoked just now; the one that expired long
  // ago has left it.
  let (status, list, _) = call(&router, "GET", &path, Some(&admin), None).await;
  assert_eq!(status, 200, "{list}");
  let listed: Vec<&str> = list["data"]
    .as_array()
    .unwrap()
    .iter()
    .filter(|token| token["name"] == "deploy")
    .map(|token| token["id"].as_str().unwrap())
    .collect();
  assert_eq!(listed.len(), 2, "{list}");
  assert!(
    listed.contains(&first.as_str()) && listed.contains(&third.as_str()),
    "{list}"
  );
  state.db.close().await;
}

#[tokio::test]
async fn a_runner_token_list_drops_tokens_dead_for_over_30_days() {
  use app::utils::time::Stamp;
  use chrono::{Duration, Utc};
  let (_directory, state, router, admin, environment_id) = admin_environment().await;
  let path = format!("/api/v1/environments/{environment_id}/tokens");
  let mut ids = Vec::new();
  for name in [
    "revoked-long-ago",
    "revoked-lately",
    "expired-long-ago",
    "live",
  ] {
    let (status, body, _) = call(
      &router,
      "POST",
      &path,
      Some(&admin),
      Some(json!({"name": name, "role": "runner"})),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    ids.push(body["data"]["token"]["id"].as_str().unwrap().to_owned());
  }
  let days_ago = |days: i64| (Utc::now() - Duration::days(days)).stamp();
  for (sql, when, id) in [
    (
      "UPDATE runner_tokens SET revoked_at = ? WHERE id = ?",
      days_ago(31),
      &ids[0],
    ),
    (
      "UPDATE runner_tokens SET revoked_at = ? WHERE id = ?",
      days_ago(29),
      &ids[1],
    ),
    (
      "UPDATE runner_tokens SET expires_at = ? WHERE id = ?",
      days_ago(31),
      &ids[2],
    ),
  ] {
    sqlx::query(sql)
      .bind(when)
      .bind(id)
      .execute(state.db.pool())
      .await
      .unwrap();
  }
  let (status, list, _) = call(&router, "GET", &path, Some(&admin), None).await;
  assert_eq!(status, 200, "{list}");
  let names: Vec<&str> = list["data"]
    .as_array()
    .unwrap()
    .iter()
    .map(|token| token["name"].as_str().unwrap())
    .collect();
  assert_eq!(names, ["live", "revoked-lately"], "{list}");
  state.db.close().await;
}

// Security audit N3: a runner token kept working after the person who made
// it left. Now it stops while they are turned off and goes when they're
// deleted.
#[tokio::test]
async fn a_runner_token_lasts_only_as_long_as_its_maker() {
  use super::grants_access::{As, grant, instance, person, send};
  let (_dir, state, router) = test_app().await;
  let (root, env) = instance(&state, &router).await;
  let dev = env["payments/dev"].clone();
  let lead = person(&router, &root, "lead@dopbase.com", "member").await;
  grant(
    &router,
    &root,
    ("user", &lead.id),
    ("project", Some("payments")),
    "manage",
  )
  .await;
  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/environments/{dev}/tokens"),
    lead.cli(),
    Some(json!({"name":"ci","role":"runner"})),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  let raw = body["data"]["plaintextToken"].as_str().unwrap().to_owned();
  let fetch = |raw: String| {
    let router = router.clone();
    async move {
      send(
        &router,
        "GET",
        "/api/v1/runtime/secrets",
        As::Token(&raw),
        None,
      )
      .await
      .0
    }
  };
  assert_eq!(fetch(raw.clone()).await, 200);
  let (status, body) = send(
    &router,
    "POST",
    &format!("/api/v1/users/{}/disable", lead.id),
    root.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(fetch(raw.clone()).await, 401);
  let (status, body) = send(
    &router,
    "DELETE",
    &format!("/api/v1/users/{}", lead.id),
    root.browser(),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM runner_tokens")
    .fetch_one(state.db.pool())
    .await
    .unwrap();
  assert_eq!(left, 0);
}
