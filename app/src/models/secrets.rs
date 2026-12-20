use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Clone, Deserialize, Serialize, ToSchema)]
pub struct SecretInput {
  pub key: String,
  pub value: String,
}

/// Shows the key and hides the value, so a stray `{:?}` can't print a secret.
impl std::fmt::Debug for SecretInput {
  fn fmt(
    &self,
    formatter: &mut std::fmt::Formatter<'_>,
  ) -> std::fmt::Result {
    formatter
      .debug_struct("SecretInput")
      .field("key", &self.key)
      .field("value", &"[redacted]")
      .finish()
  }
}
