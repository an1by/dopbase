use regex::Regex;
use std::sync::LazyLock;

pub fn is_valid(value: &str) -> bool {
  static SLUG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$").expect("the pattern is a literal that compiles")
  });
  value.len() <= 63 && SLUG.is_match(value)
}
