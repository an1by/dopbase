use super::support::Fixture;

#[tokio::test(flavor = "multi_thread")]
async fn token_commands_forward_expiry_and_disclose_the_value_only_at_creation() {
  let fixture = Fixture::new().await;
  let id = fixture.environment().await;
  let created = fixture
    .json(&[
      "token",
      "create",
      "fixture/local",
      "--name",
      "deploy",
      "--role",
      "runner",
      "--expires-in",
      "12h",
    ])
    .await;
  let token_id = created["token"]["id"].as_str().unwrap();
  let plaintext = created["plaintextToken"].as_str().unwrap();
  assert!(plaintext.starts_with("dbs_"));
  assert_eq!(created["token"]["name"], "deploy");
  let expiry =
    chrono::DateTime::parse_from_rfc3339(created["token"]["expiresAt"].as_str().unwrap()).unwrap();
  let issued =
    chrono::DateTime::parse_from_rfc3339(created["token"]["createdAt"].as_str().unwrap()).unwrap();
  assert_eq!((expiry - issued).num_hours(), 12);
  let listed = fixture.json(&["token", "list", &id]).await;
  assert_eq!(listed[0]["id"], token_id);
  assert_eq!(listed[0]["expiresAt"], created["token"]["expiresAt"]);
  assert!(!listed.to_string().contains(plaintext));
  fixture.json(&["token", "revoke", token_id]).await;
  let listed = fixture.json(&["token", "list", &id]).await;
  assert!(listed[0]["revokedAt"].is_string());
  let human = fixture.run(&["token", "list", &id]).await;
  assert!(human.status.success());
  assert!(String::from_utf8_lossy(&human.stdout).contains("revoked"));
  assert!(!String::from_utf8_lossy(&human.stdout).contains(plaintext));
}

#[tokio::test(flavor = "multi_thread")]
async fn personal_tokens_act_for_their_account_until_revoked() {
  use super::support::{failure, output, success};
  let fixture = Fixture::new().await;
  let id = fixture.environment().await;
  // Root has no personal tokens.
  let root = fixture
    .run(&["token", "personal", "create", "--name", "mine"])
    .await;
  assert!(!root.status.success());
  fixture.sign_in_member().await;

  let created = fixture
    .json(&[
      "token",
      "personal",
      "create",
      "--name",
      "laptop-agent",
      "--level",
      "metadata",
      "--env",
      "fixture/local",
      "--expires-in",
      "12h",
    ])
    .await;
  let plaintext = created["plaintextToken"].as_str().unwrap().to_owned();
  assert!(plaintext.starts_with("dpp_"));
  assert_eq!(created["token"]["scopeLabel"], "fixture/local");
  let listed = fixture.json(&["token", "personal", "list"]).await;
  assert_eq!(listed[0]["name"], "laptop-agent");
  assert!(!listed.to_string().contains(&plaintext));

  // The token lists names but never reveals values.
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", &plaintext)
    .args(["--json", "secret", "list", &id]);
  success(&output(command, None).await);
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", &plaintext)
    .args(["export", &id, "--stdout"]);
  failure(
    &output(command, None).await,
    "Your access to this environment does not allow this.",
  );

  let token_id = created["token"]["id"].as_str().unwrap();
  fixture
    .json(&["token", "personal", "revoke", token_id])
    .await;
  let mut command = fixture.command();
  command
    .env("DOPBASE_TOKEN", &plaintext)
    .args(["project", "list"]);
  failure(&output(command, None).await, "AUTHENTICATION_INVALID");
}

async fn expire(
  fixture: &Fixture,
  table: &str,
  id: &str,
) {
  sqlx::query(&format!("UPDATE {table} SET expires_at=? WHERE id=?"))
    .bind(
      (chrono::Utc::now() - chrono::Duration::hours(1))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    )
    .bind(id)
    .execute(fixture.state.db.pool())
    .await
    .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn token_list_marks_each_runner_token_active_expired_or_revoked() {
  use super::support::row;
  let fixture = Fixture::new().await;
  let environment = fixture.environment().await;
  let mut ids = Vec::new();
  for name in ["live", "lapsed", "pulled"] {
    let created = fixture
      .json(&["token", "create", &environment, "--name", name])
      .await;
    ids.push(created["token"]["id"].as_str().unwrap().to_owned());
  }
  expire(&fixture, "runner_tokens", &ids[1]).await;
  let revoked = fixture.run(&["token", "revoke", &ids[2]]).await;
  assert!(revoked.status.success());

  let listed = fixture.run(&["token", "list", &environment]).await;
  assert!(listed.status.success());
  for (id, status) in ids.iter().zip(["active", "expired", "revoked"]) {
    assert_eq!(row(&listed.stdout, id)[2], status, "{id}");
  }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_runner_token_without_an_expiry_lists_as_active_and_never_expiring() {
  use super::support::row;
  let fixture = Fixture::new().await;
  let environment = fixture.environment().await;
  let created = fixture
    .json(&["token", "create", &environment, "--name", "legacy"])
    .await;
  let id = created["token"]["id"].as_str().unwrap();
  sqlx::query("UPDATE runner_tokens SET expires_at=NULL WHERE id=?")
    .bind(id)
    .execute(fixture.state.db.pool())
    .await
    .unwrap();

  let listed = fixture.run(&["token", "list", &environment]).await;
  assert!(listed.status.success());
  let cells = row(&listed.stdout, id);
  assert_eq!(cells[2], "active");
  assert_eq!(cells[3], "never");
}

#[tokio::test(flavor = "multi_thread")]
async fn token_create_prints_the_new_token_s_id_expiry_and_value() {
  use super::support::field;
  let fixture = Fixture::new().await;
  let environment = fixture.environment().await;
  let created = fixture
    .run(&[
      "token",
      "create",
      &environment,
      "--name",
      "deploy",
      "--expires-in",
      "12h",
    ])
    .await;
  assert!(created.status.success());
  let listed = fixture.json(&["token", "list", &environment]).await;
  assert_eq!(field(&created.stdout, "ID:"), listed[0]["id"]);
  assert_eq!(field(&created.stdout, "Expires:"), listed[0]["expiresAt"]);
  assert!(field(&created.stdout, "Token:").starts_with("dbs_"));
}

#[tokio::test(flavor = "multi_thread")]
async fn personal_token_create_prints_the_level_and_scope_it_reaches_up_to() {
  use super::support::field;
  let fixture = Fixture::new().await;
  fixture.environment().await;
  fixture.sign_in_member().await;
  let created = fixture
    .run(&[
      "token",
      "personal",
      "create",
      "--name",
      "reader",
      "--level",
      "metadata",
      "--env",
      "fixture/local",
    ])
    .await;
  assert!(created.status.success());
  let listed = fixture.json(&["token", "personal", "list"]).await;
  assert_eq!(field(&created.stdout, "ID:"), listed[0]["id"]);
  assert_eq!(
    field(&created.stdout, "Up to:"),
    "metadata on fixture/local"
  );
  assert_eq!(field(&created.stdout, "Expires:"), listed[0]["expiresAt"]);
  assert!(field(&created.stdout, "Token:").starts_with("dpp_"));
}

#[tokio::test(flavor = "multi_thread")]
async fn personal_token_list_marks_each_token_active_expired_or_revoked() {
  use super::support::row;
  let fixture = Fixture::new().await;
  fixture.environment().await;
  fixture.sign_in_member().await;
  let mut ids = Vec::new();
  for (name, scope) in [
    ("live", ["--project", "fixture"]),
    ("lapsed", ["--level", "read"]),
    ("pulled", ["--level", "read"]),
  ] {
    let created = fixture
      .json(&[
        "token", "personal", "create", "--name", name, scope[0], scope[1],
      ])
      .await;
    ids.push(created["token"]["id"].as_str().unwrap().to_owned());
  }
  expire(&fixture, "personal_tokens", &ids[1]).await;
  let revoked = fixture.run(&["token", "personal", "revoke", &ids[2]]).await;
  assert!(revoked.status.success());

  let listed = fixture.run(&["token", "personal", "list"]).await;
  assert!(listed.status.success());
  for (id, status) in ids.iter().zip(["active", "expired", "revoked"]) {
    assert_eq!(row(&listed.stdout, id)[2], status, "{id}");
  }
  assert_eq!(row(&listed.stdout, &ids[0])[4], "fixture");
  assert_eq!(row(&listed.stdout, &ids[1])[4], "all projects");
}

#[tokio::test(flavor = "multi_thread")]
async fn personal_token_create_refuses_an_unknown_level() {
  use super::support::failure;
  let fixture = Fixture::new().await;
  failure(
    &fixture
      .run(&["token", "personal", "create", "--level", "admin"])
      .await,
    "Use metadata, read, or write.",
  );
}
