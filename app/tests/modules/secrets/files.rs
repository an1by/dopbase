use super::secrets_import::{browser_login, metadata_agent_token};
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

const PEM: &str = "-----BEGIN CERTIFICATE-----\nMIIBexample\n-----END CERTIFICATE-----\n";
const KEYSTORE: [u8; 6] = [0xfe, 0xed, 0xfe, 0xed, 0x00, 0x02];

fn secrets(environment_id: &str) -> String {
  format!("/api/v1/environments/{environment_id}/secrets")
}

async fn put_file(
  router: &Router,
  token: &str,
  environment_id: &str,
  key: &str,
  value: &str,
  name: &str,
  encoding: &str,
) -> (u16, Value) {
  let (status, body, _) = call(
    router,
    "PUT",
    &format!("{}/{key}", secrets(environment_id)),
    Some(token),
    Some(json!({ "value": value, "file": { "name": name, "encoding": encoding } })),
  )
  .await;
  (status, body)
}

async fn put_plain(
  router: &Router,
  token: &str,
  environment_id: &str,
  key: &str,
  value: &str,
) {
  let (status, body, _) = call(
    router,
    "PUT",
    &format!("{}/{key}", secrets(environment_id)),
    Some(token),
    Some(json!({ "value": value })),
  )
  .await;
  assert_eq!(status, 200, "{body}");
}

async fn listed(
  router: &Router,
  token: &str,
  environment_id: &str,
) -> Vec<Value> {
  let (status, body, _) = call(router, "GET", &secrets(environment_id), Some(token), None).await;
  assert_eq!(status, 200, "{body}");
  body["data"].as_array().unwrap().clone()
}

fn find<'a>(
  list: &'a [Value],
  key: &str,
) -> &'a Value {
  list.iter().find(|secret| secret["key"] == key).unwrap()
}

async fn post(
  router: &Router,
  token: &str,
  path: &str,
  body: Value,
) -> (u16, Value) {
  let (status, body, _) = call(router, "POST", path, Some(token), Some(body)).await;
  (status, body)
}

async fn add_environment(
  router: &Router,
  token: &str,
  name: &str,
) -> String {
  let (status, body) = post(
    router,
    token,
    "/api/v1/projects/concurrency-test/environments",
    json!({ "name": name }),
  )
  .await;
  assert_eq!(status, 201, "{body}");
  body["data"]["id"].as_str().unwrap().to_owned()
}

/// A plain secret, a text file and a binary file in `environment_id`.
async fn seed(
  router: &Router,
  token: &str,
  environment_id: &str,
) {
  put_plain(router, token, environment_id, "API_KEY", "plain-value").await;
  let (status, body) = put_file(
    router,
    token,
    environment_id,
    "TLS_CERT",
    PEM,
    "server.pem",
    "text",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let (status, body) = put_file(
    router,
    token,
    environment_id,
    "KEYSTORE",
    &STANDARD.encode(KEYSTORE),
    "release.jks",
    "base64",
  )
  .await;
  assert_eq!(status, 200, "{body}");
}

#[tokio::test]
async fn a_file_secret_keeps_its_name_encoding_and_size_through_every_read() {
  let (_dir, state, router, token, id) = admin_environment().await;
  put_plain(&router, &token, &id, "API_KEY", "plain-value").await;

  // The tag keeps the file's own name, whatever path the client sent.
  let (status, body) = put_file(
    &router,
    &token,
    &id,
    "TLS_CERT",
    PEM,
    "certs/server.pem",
    "text",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(
    body["data"]["file"],
    json!({ "name": "server.pem", "encoding": "text", "size": PEM.len() })
  );
  let (status, body) = put_file(
    &router,
    &token,
    &id,
    "KEYSTORE",
    &STANDARD.encode(KEYSTORE),
    "C:\\keys\\Release.JKS",
    "base64",
  )
  .await;
  assert_eq!(status, 200, "{body}");
  // The size is the file's, not the base64 text's.
  let keystore = json!({ "name": "release.jks", "encoding": "base64", "size": KEYSTORE.len() });
  assert_eq!(body["data"]["file"], keystore);

  let list = listed(&router, &token, &id).await;
  assert_eq!(find(&list, "KEYSTORE")["file"], keystore);
  assert_eq!(find(&list, "TLS_CERT")["file"]["name"], "server.pem");
  assert!(
    find(&list, "API_KEY").get("file").is_none(),
    "a plain secret has no file field"
  );

  let (status, body, _) = call(
    &router,
    "GET",
    &format!("{}/KEYSTORE", secrets(&id)),
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["file"], keystore);

  let (status, body) = post(
    &router,
    &token,
    &format!("{}/KEYSTORE/reveal", secrets(&id)),
    json!({}),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["file"], keystore);
  assert_eq!(
    STANDARD
      .decode(body["data"]["value"].as_str().unwrap())
      .unwrap(),
    KEYSTORE
  );
  let (status, body) = post(
    &router,
    &token,
    &format!("{}/TLS_CERT/reveal", secrets(&id)),
    json!({}),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(
    body["data"]["value"], PEM,
    "a text file is kept byte for byte"
  );

  let (status, body, _) = call(
    &router,
    "GET",
    &format!("{}/KEYSTORE/versions", secrets(&id)),
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["items"][0]["file"], keystore);

  // A running process learns which entries are files.
  let (status, body, _) = call(
    &router,
    "GET",
    &format!("{}/runtime", secrets(&id)),
    Some(&token),
    None,
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["files"]["KEYSTORE"], keystore);
  assert_eq!(body["data"]["files"]["TLS_CERT"]["encoding"], "text");
  assert!(body["data"]["files"].get("API_KEY").is_none());

  // The event names the file and never holds its content.
  let details: Vec<String> = sqlx::query_scalar(
    "SELECT metadata FROM audit_events WHERE action='secret.created' ORDER BY created_at,id",
  )
  .fetch_all(state.db.pool())
  .await
  .unwrap();
  let created: Vec<Value> = details
    .iter()
    .map(|detail| serde_json::from_str(detail).unwrap())
    .collect();
  assert!(created.iter().any(|detail| detail["file"] == "server.pem"));
  assert!(
    created
      .iter()
      .any(|detail| detail["key"] == "API_KEY" && detail.get("file").is_none())
  );
  for detail in &details {
    assert!(!detail.contains("MIIBexample"), "audit stores no content");
  }
}

#[tokio::test]
async fn a_bad_file_tag_is_refused_and_writes_nothing() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  let cases = [
    ("KEYSTORE", "not base64 at all!", "release.jks", "base64"),
    ("EMPTY", "", "empty.pem", "text"),
    ("EMPTY_BINARY", "", "empty.jks", "base64"),
    ("NAMELESS", PEM, "///", "text"),
    ("DOTS", PEM, "..", "text"),
  ];
  for (key, value, name, encoding) in cases {
    let (status, body) = put_file(&router, &token, &id, key, value, name, encoding).await;
    assert_eq!(status, 422, "{key}: {body}");
    assert!(
      body["error"]["SECRET_FILE_INVALID"].is_string(),
      "{key}: {body}"
    );
  }
  let (status, body, _) = call(
    &router,
    "PUT",
    &format!("{}/ODD", secrets(&id)),
    Some(&token),
    Some(json!({ "value": PEM, "file": { "name": "server.pem", "encoding": "zip" } })),
  )
  .await;
  assert!((400..500).contains(&status), "{body}");
  assert!(listed(&router, &token, &id).await.is_empty());
}

#[tokio::test]
async fn a_typed_value_drops_the_tag_and_a_rollback_brings_it_back() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  let (status, body) = put_file(&router, &token, &id, "TLS_CERT", PEM, "server.pem", "text").await;
  assert_eq!(status, 200, "{body}");
  put_plain(&router, &token, &id, "TLS_CERT", "typed over the file").await;

  let list = listed(&router, &token, &id).await;
  assert_eq!(find(&list, "TLS_CERT")["version"], 2);
  assert!(find(&list, "TLS_CERT").get("file").is_none());

  let (_, body, _) = call(
    &router,
    "GET",
    &format!("{}/TLS_CERT/versions", secrets(&id)),
    Some(&token),
    None,
  )
  .await;
  let items = body["data"]["items"].as_array().unwrap();
  assert!(items[0].get("file").is_none(), "v2 is a plain value");
  assert_eq!(items[1]["file"]["name"], "server.pem", "v1 stays a file");

  let (status, body) = post(
    &router,
    &token,
    &format!("{}/TLS_CERT/rollback", secrets(&id)),
    json!({ "version": 1 }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let list = listed(&router, &token, &id).await;
  let restored = find(&list, "TLS_CERT");
  assert_eq!(restored["version"], 3);
  assert_eq!(
    restored["file"],
    json!({ "name": "server.pem", "encoding": "text", "size": PEM.len() })
  );
  let (_, body) = post(
    &router,
    &token,
    &format!("{}/TLS_CERT/reveal", secrets(&id)),
    json!({}),
  )
  .await;
  assert_eq!(body["data"]["value"], PEM);
}

#[tokio::test]
async fn copies_carry_the_file_tag() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  seed(&router, &token, &id).await;
  let keystore = json!({ "name": "release.jks", "encoding": "base64", "size": KEYSTORE.len() });

  // One key, as Compare does it.
  let single = add_environment(&router, &token, "single").await;
  let (status, body) = post(
    &router,
    &token,
    &format!("{}/KEYSTORE/copy", secrets(&single)),
    json!({ "from": id }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["file"], keystore);

  // Several keys with their values.
  let with_values = add_environment(&router, &token, "with-values").await;
  let (status, body) = post(
    &router,
    &token,
    &format!("/api/v1/environments/{with_values}/copy-secrets"),
    json!({ "from": id, "keys": ["API_KEY", "KEYSTORE", "TLS_CERT"], "values": true }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let list = listed(&router, &token, &with_values).await;
  assert_eq!(find(&list, "KEYSTORE")["file"], keystore);
  assert_eq!(find(&list, "TLS_CERT")["file"]["name"], "server.pem");
  assert!(find(&list, "API_KEY").get("file").is_none());

  // Keys only: the copy is empty, so it is no file.
  let keys_only = add_environment(&router, &token, "keys-only").await;
  let (status, body) = post(
    &router,
    &token,
    &format!("/api/v1/environments/{keys_only}/copy-secrets"),
    json!({ "from": id, "keys": ["KEYSTORE"], "values": false }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let list = listed(&router, &token, &keys_only).await;
  assert!(find(&list, "KEYSTORE").get("file").is_none());
}

#[tokio::test]
async fn the_env_editors_leave_file_secrets_alone() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  seed(&router, &token, &id).await;
  let export = format!("{}/export", secrets(&id));
  let import = format!("{}/import", secrets(&id));

  // A full export says which entries are files.
  let (status, body) = post(&router, &token, &export, json!({})).await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["entries"].as_array().unwrap().len(), 3);
  assert_eq!(body["data"]["files"]["TLS_CERT"]["name"], "server.pem");
  assert_eq!(body["data"]["files"]["KEYSTORE"]["encoding"], "base64");

  // An editor asks for the text secrets only.
  let (status, body) = post(
    &router,
    &token,
    &format!("{export}?files=exclude"),
    json!({}),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let keys: Vec<&str> = body["data"]["entries"]
    .as_array()
    .unwrap()
    .iter()
    .map(|entry| entry["key"].as_str().unwrap())
    .collect();
  assert_eq!(keys, ["API_KEY"]);
  assert_eq!(body["data"]["files"], json!({}));
  assert!(!body.to_string().contains("MIIBexample"));

  // Its save replaces what it showed and keeps the files it hid.
  let entries =
    json!([{ "key": "API_KEY", "value": "edited" }, { "key": "NEW_KEY", "value": "added" }]);
  let (status, preview) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "replace", "dryRun": true, "keepFiles": true, "entries": entries }),
  )
  .await;
  assert_eq!(status, 200, "{preview}");
  assert_eq!(preview["data"]["deletedKeys"], json!([]));
  assert_eq!(preview["data"]["updatedKeys"], json!(["API_KEY"]));
  assert_eq!(preview["data"]["fileKeys"], json!([]));
  let (status, body) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "replace", "keepFiles": true, "entries": entries, "expectedRevision": preview["data"]["revision"] }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let list = listed(&router, &token, &id).await;
  assert_eq!(list.len(), 4);
  assert_eq!(
    find(&list, "TLS_CERT")["version"],
    1,
    "the file was not rewritten"
  );
  assert_eq!(find(&list, "KEYSTORE")["file"]["name"], "release.jks");

  // A hidden file typed over by hand is refused.
  let (status, body) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "replace", "dryRun": true, "keepFiles": true, "entries": [{ "key": "TLS_CERT", "value": "typed" }] }),
  )
  .await;
  assert_eq!(status, 422, "{body}");
  assert!(
    body["error"]["SECRET_IS_FILE"]
      .as_str()
      .is_some_and(|message| message.contains("TLS_CERT")),
    "{body}"
  );

  // A plain replace import still means "match this file", and its preview
  // names the files it would remove or overwrite.
  let (status, preview) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "replace", "dryRun": true, "entries": [{ "key": "API_KEY", "value": "edited" }, { "key": "TLS_CERT", "value": "typed" }] }),
  )
  .await;
  assert_eq!(status, 200, "{preview}");
  assert_eq!(
    preview["data"]["deletedKeys"],
    json!(["KEYSTORE", "NEW_KEY"])
  );
  assert_eq!(preview["data"]["updatedKeys"], json!(["TLS_CERT"]));
  assert_eq!(preview["data"]["fileKeys"], json!(["KEYSTORE", "TLS_CERT"]));
}

#[tokio::test]
async fn an_import_can_carry_file_tags() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  let import = format!("{}/import", secrets(&id));
  let encoded = STANDARD.encode(KEYSTORE);
  let entries =
    json!([{ "key": "API_KEY", "value": "plain" }, { "key": "KEYSTORE", "value": encoded }]);
  let files = json!({ "KEYSTORE": { "name": "release.jks", "encoding": "base64" } });

  let (status, body) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "merge", "entries": entries, "files": files }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  let list = listed(&router, &token, &id).await;
  assert_eq!(
    find(&list, "KEYSTORE")["file"],
    json!({ "name": "release.jks", "encoding": "base64", "size": KEYSTORE.len() })
  );
  assert!(find(&list, "API_KEY").get("file").is_none());

  // The same value again changes nothing, so the tag stays.
  let (status, body) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "merge", "entries": entries }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(
    body["data"]["unchangedKeys"],
    json!(["API_KEY", "KEYSTORE"])
  );
  let list = listed(&router, &token, &id).await;
  assert_eq!(find(&list, "KEYSTORE")["version"], 1);
  assert_eq!(find(&list, "KEYSTORE")["file"]["name"], "release.jks");

  // A new value without a tag makes it a plain secret.
  let (status, body) = post(
    &router,
    &token,
    &import,
    json!({ "mode": "merge", "entries": [{ "key": "KEYSTORE", "value": "plain now" }] }),
  )
  .await;
  assert_eq!(status, 200, "{body}");
  assert_eq!(body["data"]["fileKeys"], json!(["KEYSTORE"]));
  let list = listed(&router, &token, &id).await;
  assert!(find(&list, "KEYSTORE").get("file").is_none());

  // A tag has to belong to an entry and describe its value.
  for (files, entries) in [
    (
      json!({ "MISSING": { "name": "a.pem", "encoding": "text" } }),
      json!([{ "key": "API_KEY", "value": "plain" }]),
    ),
    (
      json!({ "API_KEY": { "name": "a.jks", "encoding": "base64" } }),
      json!([{ "key": "API_KEY", "value": "not base64!" }]),
    ),
  ] {
    let (status, body) = post(
      &router,
      &token,
      &import,
      json!({ "mode": "merge", "entries": entries, "files": files }),
    )
    .await;
    assert_eq!(status, 422, "{body}");
    assert!(body["error"]["SECRET_FILE_INVALID"].is_string(), "{body}");
  }
}

#[tokio::test]
async fn names_only_access_sees_the_file_name_but_not_the_file() {
  let (_dir, _state, router, token, id) = admin_environment().await;
  seed(&router, &token, &id).await;
  let (cookie, csrf) = browser_login(&router).await;
  let agent = metadata_agent_token(&router, &cookie, &csrf, "inventory", "concurrency-test").await;

  let list = listed(&router, &agent, &id).await;
  assert_eq!(
    find(&list, "KEYSTORE")["file"],
    json!({ "name": "release.jks", "encoding": "base64", "size": KEYSTORE.len() })
  );
  let (status, body) = post(
    &router,
    &agent,
    &format!("{}/KEYSTORE/reveal", secrets(&id)),
    json!({}),
  )
  .await;
  assert_eq!(status, 403, "{body}");
  let (status, body) = post(
    &router,
    &agent,
    &format!("{}/export", secrets(&id)),
    json!({}),
  )
  .await;
  assert_eq!(status, 403, "{body}");
}

#[test]
fn file_names_are_stored_in_a_form_a_url_can_carry() {
  use app::modules::secrets::store::clean_file_name;
  for (name, stored) in [
    ("My JSON secrets file.json", "my-json-secrets-file.json"),
    ("release.jks", "release.jks"),
    ("id_rsa", "id_rsa"),
    (".env.production", ".env.production"),
    ("AuthKey_8XK2P9.p8", "authkey_8xk2p9.p8"),
    ("Server (prod) #2.PEM", "server-prod-2.pem"),
    ("my file .json", "my-file.json"),
    ("certs/My Cert.pem", "my-cert.pem"),
    ("C:\\keys\\Release Key.jks", "release-key.jks"),
    ("v1.2.3 notes.txt", "v1.2.3-notes.txt"),
    ("weird..name", "weird.name"),
    ("trailing.", "trailing"),
    ("a%20b&c=d?.txt", "a-20b-c-d.txt"),
    ("Café menu.pdf", "caf-menu.pdf"),
    ("\u{212A}ey.pem", "ey.pem"),
    ("文件.pem", "file.pem"),
    ("---", "file"),
  ] {
    assert_eq!(clean_file_name(name).as_deref(), Some(stored), "{name}");
    // A stored name comes back unchanged, so a copy or an import keeps it.
    assert_eq!(clean_file_name(stored).as_deref(), Some(stored), "{stored}");
  }
  for name in ["", "   ", ".", "..", "...", "certs/"] {
    assert_eq!(clean_file_name(name), None, "{name:?}");
  }
  let long = clean_file_name(&format!("{}.pem", "A".repeat(300))).unwrap();
  assert_eq!(long, "a".repeat(255));
}
