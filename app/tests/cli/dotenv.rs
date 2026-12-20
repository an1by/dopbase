use app::cli::dotenv::parse;

#[test]
fn parses_without_expansion() {
  let values = parse("A=$UNSET_VARIABLE\nB=\"two three\"\nEMPTY=\n# ignored\n").unwrap();
  assert_eq!(values.len(), 3);
  assert_eq!(values[0].value, "$UNSET_VARIABLE");
  assert_eq!(values[1].value, "two three");
  assert_eq!(values[2].value, "");
}

#[test]
fn rejects_duplicates() {
  assert!(parse("A=1\nA=2").is_err());
}

#[test]
fn parses_triple_quoted_multiline() {
  let pem = "-----BEGIN OPENSSH PRIVATE KEY-----\nline2\n-----END OPENSSH PRIVATE KEY-----";
  let text = format!("DEPLOY_SSH_KEY=\"\"\"\n{pem}\n\"\"\"\nPLAIN=ok\n");
  let values = parse(&text).unwrap();
  assert_eq!(values.len(), 2);
  assert_eq!(values[0].key, "DEPLOY_SSH_KEY");
  assert_eq!(values[0].value, pem);
  assert_eq!(values[1].value, "ok");
  let roundtrip = app::cli::dotenv::render(&values);
  let again = parse(&roundtrip).unwrap();
  assert_eq!(again[0].value, pem);
}

#[test]
fn rejects_unterminated_triple_quote() {
  assert!(parse("A=\"\"\"\nstill open\n").is_err());
}

#[test]
fn editor_round_trips_values_and_preserves_value_free_layout() {
  use app::{
    cli::dotenv::{parse_document, render, render_layout, validate_layout},
    models::SecretInput,
  };
  let values: Vec<_> = [
    "",
    "a b",
    "first\nsecond\r\n",
    "a\tb",
    "quote\" and \\ slash",
    "$HOME $(touch /tmp/do-not-run)",
    "literal\\n",
    "#secret",
    "C:\\new\\table",
    "{\n  \"private_key\": \"-----BEGIN-----\\nMIIE\\n-----END-----\\n\"\n}",
    "{\"note\": \"it's\"}\n",
    "ends with a backslash\\",
    "backslash before a break\\\nnext",
    "KEY_0=inside\n# not a comment\nOTHER='x'",
  ]
  .into_iter()
  .enumerate()
  .map(|(index, value)| SecretInput {
    key: format!("KEY_{index}"),
    value: value.into(),
  })
  .collect();
  let rendered = render(&values);
  let parsed = parse(&rendered).unwrap();
  assert_eq!(
    parsed.iter().map(|entry| &entry.value).collect::<Vec<_>>(),
    values.iter().map(|entry| &entry.value).collect::<Vec<_>>()
  );
  // An export stays one line per key.
  assert_eq!(rendered.lines().count(), values.len());
  // The editor writes line breaks as line breaks and still gives back
  // every value, with one value-free slot per key.
  let edited = render_layout(None, &values).unwrap();
  let (reparsed, slots) = parse_document(&edited).unwrap();
  assert_eq!(
    reparsed
      .iter()
      .map(|entry| &entry.value)
      .collect::<Vec<_>>(),
    values.iter().map(|entry| &entry.value).collect::<Vec<_>>()
  );
  assert_eq!(
    slots,
    (0..values.len())
      .map(|index| format!("KEY_{index}=\n"))
      .collect::<String>()
  );
  let text = "# app\nexport A=\"private value\"\n\nB=second # label\n";
  let (entries, layout) = parse_document(text).unwrap();
  assert_eq!(entries[0].value, "private value");
  assert_eq!(entries[1].value, "second");
  assert_eq!(layout, "# app\nexport A=\n\n# label\nB=\n");
  assert!(!layout.contains("private value"));
  validate_layout(&layout).unwrap();
  let merged = render_layout(
    Some(&layout),
    &[
      SecretInput {
        key: "B".into(),
        value: "current".into(),
      },
      SecretInput {
        key: "C".into(),
        value: "new".into(),
      },
    ],
  )
  .unwrap();
  assert!(!merged.contains("A="));
  assert!(merged.contains("B=current\nC=new\n"));
  for invalid in [
    "A=secret",
    "A=\"\"",
    "A= # comment",
    "A=\nA=",
    "not a slot",
    "1A=",
  ] {
    assert!(validate_layout(invalid).is_err(), "accepted invalid layout");
  }
}

#[test]
fn editor_parser_rejects_malformed_input_without_echoing_it() {
  for input in [
    "bad-private-marker=secret",
    "A=\"private-marker",
    "A=\"private\"marker\"",
    "A='private'marker'",
    "private-marker",
  ] {
    let error = parse(input).unwrap_err().to_string();
    assert!(error.contains("line 1"));
    assert!(!error.contains("private"));
  }
}

#[test]
fn reads_quoted_values_that_run_over_several_lines() {
  use app::cli::dotenv::parse_document;
  let text = "# tls\nexport PEM=\"-----BEGIN-----\nMIIE\n-----END-----\n\" # prod\r\nJSON='{\n  \"a\": \"x\\ny\"\n}'\nB=\"two\" # label\nAFTER=1\n";
  let (entries, layout) = parse_document(text).unwrap();
  assert_eq!(
    entries
      .iter()
      .map(|entry| (entry.key.as_str(), entry.value.as_str()))
      .collect::<Vec<_>>(),
    [
      ("PEM", "-----BEGIN-----\nMIIE\n-----END-----\n"),
      ("JSON", "{\n  \"a\": \"x\\ny\"\n}"),
      ("B", "two"),
      ("AFTER", "1"),
    ]
  );
  assert_eq!(
    layout,
    "# tls\n# prod\nexport PEM=\nJSON=\n# label\nB=\nAFTER=\n"
  );
}

#[test]
fn editor_writes_values_the_way_they_were_pasted() {
  use app::{cli::dotenv::render_layout, models::SecretInput};
  let entries = [
    ("PEM", "-----BEGIN-----\nMIIE\n-----END-----\n"),
    ("JSON", "{\n  \"a\": \"x y\"\n}"),
    ("BOTH", "it's \"both\""),
    ("TAB", "a\tb"),
    ("PLAIN", "postgres://db:5432/app"),
    ("WINDOWS", "C:\\it's"),
  ]
  .map(|(key, value)| SecretInput {
    key: key.into(),
    value: value.into(),
  });
  assert_eq!(
    render_layout(Some("export JSON=\n"), &entries).unwrap(),
    "export JSON='{\n  \"a\": \"x y\"\n}'\nPEM=\"-----BEGIN-----\nMIIE\n-----END-----\n\"\nBOTH=\"it's \\\"both\\\"\"\nTAB=\"a\\tb\"\nPLAIN=postgres://db:5432/app\nWINDOWS=\"C:\\\\it's\"\n"
  );
}

#[test]
fn multi_line_errors_name_the_line_without_echoing_the_value() {
  for (input, line) in [
    ("OK=1\nA=\"private\nmarker", "line 2"),
    ("OK=1\nA='private\nmarker", "line 2"),
    ("A=\"{\n  \"private\": 1\n}\"", "line 2"),
    ("A='private\nmarker' trailing", "line 2"),
    ("A=\"one\ntwo\"\nprivate-marker", "line 3"),
  ] {
    let error = parse(input).unwrap_err().to_string();
    assert!(error.contains(line), "{error}");
    assert!(!error.contains("private"));
  }
}

#[test]
fn double_quotes_keep_unknown_escapes_and_a_backslash_that_ends_a_line() {
  let values = parse("A=\"one\\qtwo\"\nB=\"end\\\nnext\"\n").unwrap();
  assert_eq!(values[0].value, "one\\qtwo");
  assert_eq!(values[1].value, "end\\\nnext");
}

#[test]
fn parse_file_reads_the_entries_in_a_file() {
  let directory = tempfile::TempDir::new().unwrap();
  let path = directory.path().join(".env");
  std::fs::write(&path, "A=1\nB=two\n").unwrap();
  let values = app::cli::dotenv::parse_file(&path).unwrap();
  assert_eq!(
    values
      .iter()
      .map(|entry| (entry.key.as_str(), entry.value.as_str()))
      .collect::<Vec<_>>(),
    [("A", "1"), ("B", "two")]
  );
}

#[test]
fn parse_file_names_a_file_it_cannot_read() {
  let directory = tempfile::TempDir::new().unwrap();
  let path = directory.path().join("missing.env");
  let error = app::cli::dotenv::parse_file(&path).unwrap_err().to_string();
  assert!(error.contains("missing.env"), "{error}");
}
