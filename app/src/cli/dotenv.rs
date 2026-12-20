use crate::models::SecretInput;
use crate::utils::env_layout::valid_key;
pub use crate::utils::env_layout::validate as validate_layout;
use anyhow::{Context, Result, bail};
use std::{
  collections::{HashMap, HashSet},
  fs,
  path::Path,
};
use zeroize::Zeroizing;
pub fn parse_file(path: &Path) -> Result<Vec<SecretInput>> {
  let text =
    fs::read_to_string(path).with_context(|| format!("failed to read {}", path.display()))?;
  parse(&text)
}
/// One piece of a `.env` document.
enum Statement<'a> {
  /// A blank line or a comment, kept as written.
  Plain(&'a str),
  Entry(Entry<'a>),
}

/// One `KEY=value`. A quoted value may run over several lines.
struct Entry<'a> {
  /// The text before `=`, such as `export KEY`.
  prefix: &'a str,
  key: &'a str,
  value: Zeroizing<String>,
  /// The text of a `# comment` after the value.
  comment: Option<&'a str>,
}

impl Entry<'_> {
  fn into_input(mut self) -> SecretInput {
    SecretInput {
      key: self.key.into(),
      value: std::mem::take(&mut *self.value),
    }
  }
}

#[derive(Clone, Copy)]
enum Quote {
  /// Takes the text as it is.
  Single,
  /// Reads `\n`, `\r`, `\t`, `\"` and `\\`.
  Double,
}

impl Quote {
  /// Appends one line of a quoted value to `value`. Returns the text after
  /// the closing quote, or `None` when the value runs on to the next line.
  fn read_line<'a>(
    self,
    text: &'a str,
    value: &mut String,
  ) -> Option<&'a str> {
    match self {
      Self::Single => {
        let (inner, after) = match text.split_once('\'') {
          Some((inner, after)) => (inner, Some(after)),
          None => (text, None),
        };
        value.push_str(inner);
        after
      }
      Self::Double => {
        let mut chars = text.chars();
        while let Some(ch) = chars.next() {
          match ch {
            '"' => return Some(chars.as_str()),
            '\\' => match chars.next() {
              Some('n') => value.push('\n'),
              Some('r') => value.push('\r'),
              Some('t') => value.push('\t'),
              Some(escaped @ ('"' | '\\')) => value.push(escaped),
              Some(other) => {
                value.push('\\');
                value.push(other);
              }
              // A backslash that ends the line stays, and so does the line
              // break.
              None => value.push('\\'),
            },
            other => value.push(other),
          }
        }
        None
      }
    }
  }
}

/// Reads a `"""..."""` multiline value (fork extension for PEM and other
/// raw multiline secrets).
fn read_triple_quoted<'a>(
  first: &'a str,
  lines: &mut impl Iterator<Item = (usize, &'a str)>,
  opened: usize,
) -> Result<(Zeroizing<String>, Option<&'a str>)> {
  if let Some(inner) = first.strip_suffix("\"\"\"") {
    return Ok((Zeroizing::new(inner.to_owned()), None));
  }
  let mut value = Zeroizing::new(String::new());
  if !first.is_empty() {
    value.push_str(first);
  }
  for (_, raw) in lines.by_ref() {
    let trimmed_end = raw.trim_end();
    if let Some(part) = trimmed_end.strip_suffix("\"\"\"") {
      if !part.is_empty() {
        if !value.is_empty() {
          value.push('\n');
        }
        value.push_str(part);
      }
      return Ok((value, None));
    }
    if !value.is_empty() {
      value.push('\n');
    }
    value.push_str(raw);
  }
  bail!("unterminated triple double quote opened on line {opened}")
}

/// Reads a quoted value from just inside its opening quote, taking more
/// lines until the quote closes. Returns the value and the text of a
/// comment after it. Errors name a line and never the content.
fn read_quoted<'a>(
  first: &'a str,
  lines: &mut impl Iterator<Item = (usize, &'a str)>,
  quote: Quote,
  opened: usize,
) -> Result<(Zeroizing<String>, Option<&'a str>)> {
  let mut value = Zeroizing::new(String::new());
  let mut text = first;
  let mut number = opened;
  loop {
    if let Some(after) = quote.read_line(text, &mut value) {
      let after = after.trim();
      if after.is_empty() {
        return Ok((value, None));
      }
      let Some(comment) = after.strip_prefix('#') else {
        match quote {
          // The usual cause: JSON pasted between double quotes.
          Quote::Double => bail!(
            "unexpected text after the closing quote on line {number}. Wrap a value that has double quotes in single quotes"
          ),
          Quote::Single => bail!("unexpected text after the closing quote on line {number}"),
        }
      };
      return Ok((value, Some(comment)));
    }
    let Some((index, next)) = lines.next() else {
      bail!("the quote opened on line {opened} is never closed")
    };
    value.push('\n');
    text = next;
    number = index + 1;
  }
}

/// Splits a document into statements. A value in single or double quotes may
/// contain line breaks, so one entry can cover several lines. Values are
/// wiped if reading fails part of the way through.
fn statements(text: &str) -> Result<Vec<Statement<'_>>> {
  let mut statements = Vec::new();
  let mut seen = HashSet::new();
  let mut lines = text.lines().enumerate();
  while let Some((index, raw)) = lines.next() {
    let number = index + 1;
    let line = raw.trim();
    if line.is_empty() || line.starts_with('#') {
      statements.push(Statement::Plain(raw));
      continue;
    }
    let Some((prefix, rest)) = raw.split_once('=') else {
      bail!("invalid .env entry on line {number}")
    };
    let prefix = prefix.trim();
    let key = prefix.strip_prefix("export ").unwrap_or(prefix).trim();
    if key.is_empty() {
      bail!("secret keys may not be empty on line {number}");
    }
    if !valid_key(key) {
      bail!("invalid secret key on line {number}");
    }
    if !seen.insert(key) {
      bail!("duplicate key {key} on line {number}")
    }
    let rest = rest.trim_start();
    let (value, comment) = if let Some(body) = rest.strip_prefix("\"\"\"") {
      read_triple_quoted(body, &mut lines, number)?
    } else if let Some(body) = rest.strip_prefix('"') {
      read_quoted(body, &mut lines, Quote::Double, number)?
    } else if let Some(body) = rest.strip_prefix('\'') {
      read_quoted(body, &mut lines, Quote::Single, number)?
    } else {
      let (value, comment) = match rest.split_once(" #") {
        Some((value, comment)) => (value, Some(comment)),
        None => (rest, None),
      };
      (Zeroizing::new(value.trim_end().to_owned()), comment)
    };
    statements.push(Statement::Entry(Entry {
      prefix,
      key,
      value,
      comment,
    }));
  }
  Ok(statements)
}

pub fn parse(text: &str) -> Result<Vec<SecretInput>> {
  Ok(
    statements(text)?
      .into_iter()
      .filter_map(|statement| match statement {
        Statement::Plain(_) => None,
        Statement::Entry(entry) => Some(entry.into_input()),
      })
      .collect(),
  )
}

pub fn render(entries: &[SecretInput]) -> String {
  let mut output = String::new();
  for entry in entries {
    output.push_str(&entry.key);
    output.push('=');
    output.push_str(&quote(&entry.value));
    output.push('\n');
  }
  output
}
/// Whether a value can be written without quotes.
fn is_bare(value: &str) -> bool {
  value
    .chars()
    .all(|ch| ch.is_ascii_alphanumeric() || "_./:@+-".contains(ch))
}

/// Quotes a value for an exported file. Always one line, with line breaks
/// written as `\n`, because that is what most tools that read `.env` files
/// expect.
fn quote(value: &str) -> String {
  if is_bare(value) {
    return value.into();
  }
  format!(
    "\"{}\"",
    value
      .replace('\\', "\\\\")
      .replace('"', "\\\"")
      .replace('\n', "\\n")
      .replace('\r', "\\r")
      .replace('\t', "\\t")
  )
}

/// Writes a value for the editor, where it should read the way it was
/// pasted. Line breaks stay line breaks. A value with double quotes or
/// backslashes goes in single quotes, which take the text as it is, so JSON
/// shows without a backslash before every quote. Anything single quotes
/// can't hold goes in double quotes with escapes.
fn push_editor_value(
  output: &mut String,
  value: &str,
) {
  if is_bare(value) {
    output.push_str(value);
    return;
  }
  if value.contains(['"', '\\']) && !value.contains(['\'', '\r', '\t']) {
    output.push('\'');
    output.push_str(value);
    output.push('\'');
    return;
  }
  output.push('"');
  for ch in value.chars() {
    match ch {
      '\\' => output.push_str("\\\\"),
      '"' => output.push_str("\\\""),
      '\r' => output.push_str("\\r"),
      '\t' => output.push_str("\\t"),
      other => output.push(other),
    }
  }
  output.push('"');
}

/// Parses entries and extracts comments and empty slots without retaining
/// values in layout. A value that runs over several lines leaves one slot.
pub fn parse_document(text: &str) -> Result<(Vec<SecretInput>, String)> {
  let mut entries = Vec::new();
  let mut layout = String::new();
  for statement in statements(text)? {
    match statement {
      Statement::Plain(raw) => layout.push_str(raw),
      Statement::Entry(entry) => {
        // `KEY= # comment` would not read back as an empty slot, so the
        // comment moves to its own line above the key.
        if let Some(comment) = entry.comment {
          layout.push('#');
          layout.push_str(comment);
          layout.push('\n');
        }
        layout.push_str(entry.prefix);
        layout.push('=');
        entries.push(entry.into_input());
      }
    }
    layout.push('\n');
  }
  Ok((entries, layout))
}

/// Restores live values into layout slots and appends keys without a slot.
/// A value with line breaks is written over several lines.
pub fn render_layout(
  layout: Option<&str>,
  entries: &[SecretInput],
) -> Result<String> {
  if let Some(layout) = layout {
    validate_layout(layout)?;
  }
  let values: HashMap<_, _> = entries
    .iter()
    .map(|entry| (entry.key.as_str(), entry.value.as_str()))
    .collect();
  let mut placed = HashSet::new();
  let mut output = String::new();
  for raw in layout.unwrap_or_default().lines() {
    let line = raw.trim();
    if line.is_empty() || line.starts_with('#') {
      output.push_str(raw);
      output.push('\n');
      continue;
    }
    let export = line.starts_with("export ");
    // `validate_layout` above refuses a line that is not `KEY=`. Said
    // again here, in its words, so this needs no assumption.
    let Some((key, _)) = line.strip_prefix("export ").unwrap_or(line).split_once('=') else {
      bail!("invalid layout slot");
    };
    let key = key.trim();
    if let Some(value) = values.get(key) {
      if export {
        output.push_str("export ");
      }
      output.push_str(key);
      output.push('=');
      push_editor_value(&mut output, value);
      output.push('\n');
      placed.insert(key);
    }
  }
  for entry in entries {
    if !placed.contains(entry.key.as_str()) {
      output.push_str(&entry.key);
      output.push('=');
      push_editor_value(&mut output, &entry.value);
      output.push('\n');
    }
  }
  Ok(output)
}
