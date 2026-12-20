use super::support::{Fixture, PASSWORD, browser_credentials, http, output, success};

#[tokio::test(flavor = "multi_thread")]
async fn access_shows_an_account_its_grants_and_a_token_its_limit() {
  let fixture = Fixture::new().await;
  fixture.environment().await;
  let root = fixture.json(&["access"]).await;
  assert_eq!(root["roleName"], "Root");
  assert_eq!(root["maxLevel"], "project_manager");

  let project = fixture.json(&["access", "--project", "fixture"]).await;
  assert_eq!(project["environments"][0]["name"], "local");

  // `--user` takes an AI agent's id as well as a person's, though agents
  // have their own endpoint.
  let agent = fixture.agent_token().await;
  let agent_id = agent["token"]["userId"].as_str().unwrap().to_owned();
  let report = fixture.json(&["access", "--user", &agent_id]).await;
  assert_eq!(report["userId"], agent_id.as_str(), "{report}");
  assert_eq!(report["email"], "metadata-agent", "{report}");
  assert_eq!(report["grants"][0]["scopeLabel"], "fixture", "{report}");
  // An id that is neither says so, instead of blaming the agent lookup.
  let missing = fixture.run(&["access", "--user", "usr_missing"]).await;
  assert!(!missing.status.success());
  let text = String::from_utf8_lossy(&missing.stderr);
  assert!(
    text.contains("no person or AI agent has the id usr_missing"),
    "{text}"
  );

  // Production review, must fix 9: an audit token read as reaching all
  // projects. It reads only the audit log.
  // Root holds no personal tokens, so an Auditor makes one.
  let (cookie, csrf) = browser_credentials(&fixture).await;
  let api = http();
  api
    .post(format!("{}/api/v1/users", fixture.url))
    .header("cookie", &cookie)
    .header("x-dopbase-csrf", &csrf)
    .json(&serde_json::json!({"email":"auditor@dopbase.com","password":PASSWORD,"roleId":"rol_auditor"}))
    .send()
    .await
    .unwrap()
    .error_for_status()
    .unwrap();
  let login: serde_json::Value = api
    .post(format!("{}/api/v1/auth/login", fixture.url))
    .json(
      &serde_json::json!({"email":"auditor@dopbase.com","password":PASSWORD,"sessionKind":"cli"}),
    )
    .send()
    .await
    .unwrap()
    .error_for_status()
    .unwrap()
    .json()
    .await
    .unwrap();
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", login["data"]["token"].as_str().unwrap())
    .args([
      "--json", "token", "personal", "create", "--name", "auditor", "--audit",
    ]);
  let audit = success(&output(command, None).await);
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", audit["plaintextToken"].as_str().unwrap())
    .arg("access");
  let result = output(command, None).await;
  let text = String::from_utf8_lossy(&result.stdout);
  assert!(
    result.status.success(),
    "{}",
    String::from_utf8_lossy(&result.stderr)
  );
  assert!(text.contains("on the audit log"), "{text}");
  assert!(!text.contains("all projects"), "{text}");

  fixture.sign_in_member().await;
  let member = fixture.json(&["access"]).await;
  assert_eq!(member["email"], "member@dopbase.com");
  assert_eq!(member["grants"][0]["scopeLabel"], "fixture");
  assert_eq!(member["grants"][0]["level"], "read");
  assert!(member["token"].is_null());
  let human = fixture.run(&["access"]).await;
  assert!(human.status.success());
  let text = String::from_utf8_lossy(&human.stdout);
  assert!(text.contains("Member (up to manage)"), "{text}");
  assert!(text.contains("direct"), "{text}");

  let created = fixture
    .json(&[
      "token",
      "personal",
      "create",
      "--name",
      "agent",
      "--level",
      "metadata",
      "--project",
      "fixture",
    ])
    .await;
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", created["plaintextToken"].as_str().unwrap())
    .args(["--json", "access"]);
  let through_token = success(&output(command, None).await);
  assert_eq!(through_token["token"]["name"], "agent");
  assert_eq!(through_token["token"]["level"], "metadata");
  assert_eq!(through_token["token"]["scopeLabel"], "fixture");
  assert!(through_token.get("ownerEmail").is_none(), "{through_token}");

  // An AI agent's report names its owner.
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", agent["plaintextToken"].as_str().unwrap())
    .arg("access");
  let text = output(command, None).await;
  assert!(text.status.success());
  let text = String::from_utf8_lossy(&text.stdout);
  assert!(text.contains("Owner:"), "{text}");
  assert!(text.contains("names only"), "{text}");
}

/// A member account made by root, left signed out. Returns its id.
async fn member(fixture: &Fixture) -> String {
  browser(
    fixture,
    reqwest::Method::POST,
    "/api/v1/users",
    serde_json::json!({"email":"member@dopbase.com","password":PASSWORD,"role":"member"}),
  )
  .await["id"]
    .as_str()
    .unwrap()
    .to_owned()
}

/// Sends a request as root through a browser session, which account
/// changes need.
async fn browser(
  fixture: &Fixture,
  method: reqwest::Method,
  path: &str,
  body: serde_json::Value,
) -> serde_json::Value {
  let (cookie, csrf) = browser_credentials(fixture).await;
  let response: serde_json::Value = http()
    .request(method, format!("{}{path}", fixture.url))
    .header("cookie", cookie)
    .header("x-dopbase-csrf", csrf)
    .json(&body)
    .send()
    .await
    .unwrap()
    .error_for_status()
    .unwrap()
    .json()
    .await
    .unwrap();
  response["data"].clone()
}

async fn grant(
  fixture: &Fixture,
  principal_type: &str,
  principal_id: &str,
  level: &str,
) {
  browser(
    fixture,
    reqwest::Method::PUT,
    "/api/v1/grants",
    serde_json::json!({"principalType":principal_type,"principalId":principal_id,"scopeType":"project","scope":"fixture","level":level}),
  )
  .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn project_access_lists_its_environments_protection_and_grants() {
  use super::support::row;
  let fixture = Fixture::new().await;
  let local = fixture.environment().await;
  fixture.json(&["env", "create", "fixture/staging"]).await;
  fixture
    .request(
      reqwest::Method::PATCH,
      &format!("/api/v1/environments/{local}"),
      Some(serde_json::json!({"protected":true})),
    )
    .await;
  fixture.agent_token().await;

  let report = fixture.run(&["access", "--project", "fixture"]).await;
  assert!(report.status.success());
  assert_eq!(row(&report.stdout, "local")[2], "protected");
  assert_eq!(row(&report.stdout, "staging")[2], "-");
  let agent = row(&report.stdout, "metadata-agent");
  assert_eq!(agent[2], "fixture");
  assert_eq!(agent[3], "names only");
}

#[tokio::test(flavor = "multi_thread")]
async fn user_access_names_the_groups_that_give_a_grant() {
  use super::support::{field, row};
  let fixture = Fixture::new().await;
  fixture.environment().await;
  let id = member(&fixture).await;
  let group = browser(
    &fixture,
    reqwest::Method::POST,
    "/api/v1/groups",
    serde_json::json!({"name":"Backend"}),
  )
  .await["group"]["id"]
    .as_str()
    .unwrap()
    .to_owned();
  browser(
    &fixture,
    reqwest::Method::PUT,
    &format!("/api/v1/groups/{group}/members/{id}"),
    serde_json::json!({}),
  )
  .await;
  grant(&fixture, "group", &group, "read").await;

  let report = fixture.run(&["access", "--user", &id]).await;
  assert!(report.status.success());
  assert_eq!(field(&report.stdout, "Groups:"), "Backend");
  assert_eq!(row(&report.stdout, "fixture")[2], "group Backend");
}

#[tokio::test(flavor = "multi_thread")]
async fn agent_access_shows_the_level_its_owner_caps_it_to() {
  use super::support::row;
  let fixture = Fixture::new().await;
  fixture.environment().await;
  let owner = member(&fixture).await;
  grant(&fixture, "user", &owner, "metadata").await;
  let agent = fixture.agent_token().await;
  let agent_id = agent["token"]["userId"].as_str().unwrap().to_owned();
  sqlx::query("UPDATE agents SET owner_id=? WHERE id=?")
    .bind(&owner)
    .bind(&agent_id)
    .execute(fixture.state.db.pool())
    .await
    .unwrap();
  grant(&fixture, "agent", &agent_id, "read").await;

  let report = fixture.run(&["access", "--user", &agent_id]).await;
  assert!(report.status.success());
  assert_eq!(
    row(&report.stdout, "fixture")[1],
    "names only (granted read)"
  );
  let text = String::from_utf8_lossy(&report.stdout);
  assert!(text.contains("less access on 1 of them"), "{text}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_asking_about_another_account_is_refused_not_told_it_is_missing() {
  let fixture = Fixture::new().await;
  fixture.environment().await;
  let root = fixture.json(&["access"]).await;
  let root_id = root["userId"].as_str().unwrap().to_owned();
  fixture.sign_in_member().await;

  let refused = fixture.run(&["access", "--user", &root_id]).await;
  assert!(!refused.status.success());
  let text = String::from_utf8_lossy(&refused.stderr);
  assert!(text.contains("AUTHORIZATION_DENIED"), "{text}");
}
