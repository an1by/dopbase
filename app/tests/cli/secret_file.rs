use app::{
  cli::secret_file::{
    MAX_BINARY_BYTES, MAX_VALUE_BYTES, contents, describe, format_size, from_bytes, read,
  },
  modules::secrets::model::{FileEncoding, SecretFile},
};
use base64::{Engine, engine::general_purpose::STANDARD};

#[test]
fn sizes_read_like_the_web_app() {
  for (bytes, text) in [
    (0, "0 B"),
    (812, "812 B"),
    (1024, "1.0 KB"),
    (2355, "2.3 KB"),
    (10 * 1024, "10 KB"),
    (71 * 1024, "71 KB"),
    (3 * 1024 * 1024 + 512 * 1024, "3.5 MB"),
  ] {
    assert_eq!(format_size(bytes), text);
  }
  assert_eq!(format_size(MAX_VALUE_BYTES as u64), "64 KB");
  assert_eq!(format_size(MAX_BINARY_BYTES as u64), "48 KB");
}

#[test]
fn text_is_kept_byte_for_byte_and_anything_else_becomes_base64() {
  // A byte order mark, Windows line endings and the final newline all stay.
  let text = "\u{feff}line one\r\nline two\r\n";
  let file = from_bytes("notes.pem", text.as_bytes().to_vec()).unwrap();
  assert_eq!(file.tag.encoding, FileEncoding::Text);
  assert_eq!(file.tag.name, "notes.pem");
  assert_eq!(&*file.value, text);
  assert_eq!(file.size, text.len());

  for bytes in [
    vec![0xfe, 0xed, 0xfe, 0xed, 0x00, 0x02],
    // Valid UTF-8, but a NUL byte never belongs in text.
    b"looks like text\0but is not".to_vec(),
    vec![0xff, 0xfe, b'h', 0x00],
  ] {
    let file = from_bytes("release.jks", bytes.clone()).unwrap();
    assert_eq!(file.tag.encoding, FileEncoding::Base64);
    assert_eq!(STANDARD.decode(&*file.value).unwrap(), bytes);
    assert_eq!(file.size, bytes.len());
  }
}

#[test]
fn files_that_cannot_be_stored_say_why() {
  let empty = from_bytes("server.pem", Vec::new()).err().unwrap();
  assert_eq!(empty.to_string(), "server.pem is empty.");

  assert!(from_bytes("chain.pem", vec![b'a'; MAX_VALUE_BYTES]).is_ok());
  let text = from_bytes("chain.pem", vec![b'a'; MAX_VALUE_BYTES + 1])
    .err()
    .unwrap();
  assert_eq!(
    text.to_string(),
    "chain.pem is 64 KB. A secret can hold up to 64 KB."
  );

  assert!(from_bytes("cacerts.jks", vec![0xff; MAX_BINARY_BYTES]).is_ok());
  let binary = from_bytes("cacerts.jks", vec![0xff; 60 * 1024])
    .err()
    .unwrap();
  assert_eq!(
    binary.to_string(),
    "cacerts.jks is 60 KB. Binary files can be up to 48 KB because encoding makes them larger."
  );
}

#[test]
fn reading_a_file_checks_what_it_is_before_loading_it() {
  let directory = tempfile::tempdir().unwrap();
  let path = directory.path().join("server.pem");
  std::fs::write(&path, "-----BEGIN CERTIFICATE-----\n").unwrap();
  let file = read(&path).unwrap();
  assert_eq!(file.tag.name, "server.pem");
  assert_eq!(file.tag.encoding, FileEncoding::Text);

  // Too large to store: named by kind without reading all of it.
  let big_text = directory.path().join("chain.pem");
  std::fs::write(&big_text, vec![b'a'; 71 * 1024]).unwrap();
  assert_eq!(
    read(&big_text).err().unwrap().to_string(),
    "chain.pem is 71 KB. A secret can hold up to 64 KB."
  );
  let big_binary = directory.path().join("cacerts.jks");
  std::fs::write(&big_binary, vec![0xff; 200 * 1024]).unwrap();
  assert!(
    read(&big_binary)
      .err()
      .unwrap()
      .to_string()
      .starts_with("cacerts.jks is 200 KB. Binary files can be up to 48 KB")
  );

  let error = read(directory.path()).err().unwrap().to_string();
  assert!(error.contains("is not a file"), "{error}");
  assert!(read(&directory.path().join("missing.pem")).is_err());
}

#[test]
fn contents_give_back_the_original_bytes() {
  let keystore = [0xfe, 0xed, 0x00, 0x02];
  let binary = SecretFile {
    name: "release.jks".into(),
    encoding: FileEncoding::Base64,
    size: 4,
  };
  assert_eq!(
    *contents(&STANDARD.encode(keystore), Some(&binary)).unwrap(),
    keystore
  );
  assert!(contents("not base64!", Some(&binary)).is_err());
  let text = SecretFile {
    name: "server.pem".into(),
    encoding: FileEncoding::Text,
    size: 6,
  };
  assert_eq!(*contents("a\r\nb\n", Some(&text)).unwrap(), b"a\r\nb\n");
  // A secret that is no file is written as its value.
  assert_eq!(*contents("plain", None).unwrap(), b"plain");
  assert_eq!(describe(&binary), "release.jks (4 B, base64)");
}
