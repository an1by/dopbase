//! Files as secret values, on the client side.
//!
//! A secret value is always text. A file that is valid UTF-8 text is stored
//! as it is; any other file is stored as standard base64. The file tag sent
//! with the value says which, so the same bytes can be written back out by
//! `secret get --output` and `run --mount`.

use std::{
  fs::{self, File},
  io::Read,
  path::Path,
};

use anyhow::{Context, Result, bail};
use base64::{Engine, engine::general_purpose::STANDARD};
use zeroize::Zeroizing;

use crate::modules::secrets::model::{FileEncoding, SecretFile, SecretFileInput};

/// The largest value the server stores, in bytes.
pub const MAX_VALUE_BYTES: usize = 64 * 1024;
/// The largest binary file whose base64 still fits in a value.
pub const MAX_BINARY_BYTES: usize = MAX_VALUE_BYTES / 4 * 3;
/// How much of an oversized file is read to tell text from binary.
const SNIFF_BYTES: u64 = 8 * 1024;

/// A local file, read and ready to send as a secret value.
pub struct LocalFile {
  /// The value to store: the text itself, or base64 for a binary file.
  pub value: Zeroizing<String>,
  pub tag: SecretFileInput,
  /// The file's size in bytes.
  pub size: usize,
}

/// A size as people read it: `812 B`, `2.3 KB`, `71 KB`. 1 KB is 1,024
/// bytes, the same as the web app.
pub fn format_size(bytes: u64) -> String {
  if bytes < 1024 {
    return format!("{bytes} B");
  }
  // Display only, so the float's rounding of very large sizes is harmless.
  let mut value = bytes as f64;
  let mut unit = "B";
  for next in ["KB", "MB", "GB", "TB"] {
    if value < 1024.0 {
      break;
    }
    value /= 1024.0;
    unit = next;
  }
  if value >= 10.0 {
    format!("{value:.0} {unit}")
  } else {
    format!("{value:.1} {unit}")
  }
}

/// Whether `bytes` are text: valid UTF-8 with no NUL byte. `partial` allows
/// the bytes to stop in the middle of a character, for a prefix of a file.
fn is_text(
  bytes: &[u8],
  partial: bool,
) -> bool {
  if bytes.contains(&0) {
    return false;
  }
  match std::str::from_utf8(bytes) {
    Ok(_) => true,
    Err(error) => partial && error.error_len().is_none(),
  }
}

fn too_large(
  name: &str,
  size: u64,
  text: bool,
) -> anyhow::Error {
  let size = format_size(size);
  if text {
    anyhow::anyhow!(
      "{name} is {size}. A secret can hold up to {}.",
      format_size(MAX_VALUE_BYTES as u64)
    )
  } else {
    anyhow::anyhow!(
      "{name} is {size}. Binary files can be up to {} because encoding makes them larger.",
      format_size(MAX_BINARY_BYTES as u64)
    )
  }
}

/// Turns a file's bytes into a secret value and its tag. Text is kept byte
/// for byte, line endings and any byte order mark included.
pub fn from_bytes(
  name: &str,
  bytes: Vec<u8>,
) -> Result<LocalFile> {
  let bytes = Zeroizing::new(bytes);
  let size = bytes.len();
  if size == 0 {
    bail!("{name} is empty.");
  }
  let (value, encoding) = match std::str::from_utf8(&bytes) {
    Ok(text) if !text.contains('\0') => (Zeroizing::new(text.to_owned()), FileEncoding::Text),
    _ => (
      Zeroizing::new(STANDARD.encode(&*bytes)),
      FileEncoding::Base64,
    ),
  };
  let limit = match encoding {
    FileEncoding::Text => MAX_VALUE_BYTES,
    FileEncoding::Base64 => MAX_BINARY_BYTES,
  };
  if size > limit {
    return Err(too_large(name, size as u64, encoding == FileEncoding::Text));
  }
  Ok(LocalFile {
    value,
    tag: SecretFileInput {
      name: name.to_owned(),
      encoding,
    },
    size,
  })
}

/// Reads `path` as a secret value. A file too large to store is refused
/// after reading only enough of it to say why.
pub fn read(path: &Path) -> Result<LocalFile> {
  let name = path
    .file_name()
    .and_then(|name| name.to_str())
    .with_context(|| format!("{} has no usable file name", path.display()))?;
  let metadata =
    fs::metadata(path).with_context(|| format!("could not read {}", path.display()))?;
  if !metadata.is_file() {
    bail!("{} is not a file", path.display());
  }
  if metadata.len() > MAX_VALUE_BYTES as u64 {
    let mut head = Vec::new();
    File::open(path)
      .with_context(|| format!("could not read {}", path.display()))?
      .take(SNIFF_BYTES)
      .read_to_end(&mut head)
      .with_context(|| format!("could not read {}", path.display()))?;
    return Err(too_large(name, metadata.len(), is_text(&head, true)));
  }
  let bytes = fs::read(path).with_context(|| format!("could not read {}", path.display()))?;
  from_bytes(name, bytes)
}

/// The bytes of the file a value came from: base64 decoded for a binary
/// file, the value itself otherwise. A secret that is not a file is written
/// as its value.
pub fn contents(
  value: &str,
  file: Option<&SecretFile>,
) -> Result<Zeroizing<Vec<u8>>> {
  match file.map(|file| file.encoding) {
    Some(FileEncoding::Base64) => STANDARD
      .decode(value)
      .map(Zeroizing::new)
      .context("the stored value is marked as a base64 file but does not decode"),
    Some(FileEncoding::Text) | None => Ok(Zeroizing::new(value.as_bytes().to_vec())),
  }
}

/// How a stored file reads in a listing: `release.jks (2.3 KB, base64)`.
pub fn describe(file: &SecretFile) -> String {
  format!(
    "{} ({}, {})",
    file.name,
    format_size(u64::try_from(file.size).unwrap_or_default()),
    file.encoding.as_str()
  )
}
