//! Token names. A name labels a token; its id is what everything else uses.
//! It only has to differ from the live tokens beside it, so a revoked or
//! expired token keeps its row for history and leaves its name free.

use crate::{http::HttpError, services::token};
use sqlx::SqliteConnection;

/// The tokens a new name has to stand apart from.
#[derive(Clone, Copy)]
pub enum Siblings<'a> {
  /// The runner tokens of an environment, by its id.
  Environment(&'a str),
  /// The personal tokens of a person or an AI agent, by account id.
  Account(&'a str),
}

impl Siblings<'_> {
  /// Whether one of them is live at `now` (neither revoked nor expired)
  /// and named `name`.
  async fn has_live(
    self,
    conn: &mut SqliteConnection,
    name: &str,
    now: &str,
  ) -> Result<bool, sqlx::Error> {
    let (sql, holder) = match self {
      // A runner token's expiry may be empty, meaning never. That case is
      // its own EXISTS so each one seeks runner_tokens_live_name_idx
      // instead of reading every unrevoked token with the name.
      Self::Environment(id) => (
        "SELECT EXISTS(SELECT 1 FROM runner_tokens WHERE environment_id = $1 AND name = $2 AND revoked_at IS NULL AND expires_at > $3) \
          OR EXISTS(SELECT 1 FROM runner_tokens WHERE environment_id = $1 AND name = $2 AND revoked_at IS NULL AND expires_at IS NULL)",
        id,
      ),
      Self::Account(id) => (
        "SELECT EXISTS(SELECT 1 FROM personal_tokens WHERE account_id = $1 AND name = $2 AND revoked_at IS NULL AND expires_at > $3)",
        id,
      ),
    };
    sqlx::query_scalar(sql)
      .bind(holder)
      .bind(name)
      .bind(now)
      .fetch_one(conn)
      .await
  }

  fn taken(self) -> HttpError {
    HttpError::conflict(
      "TOKEN_ALREADY_EXISTS",
      match self {
        Self::Environment(_) => {
          "A live token in this environment already has this name. Revoke it or pick another name."
        }
        Self::Account(_) => {
          "A live token of this account already has this name. Revoke it or pick another name."
        }
      },
    )
  }
}

/// The trimmed name someone asked for, or `None` when they left it out or
/// empty and want a random one.
pub fn requested(name: Option<&str>) -> Option<&str> {
  name.map(str::trim).filter(|name| !name.is_empty())
}

/// The name a new token gets: `requested` when no live sibling has it, else
/// a conflict, or a random one that no live sibling has. Call it inside the
/// write transaction (BEGIN IMMEDIATE) that inserts the token, so no other
/// write can take the name in between.
pub async fn claim(
  conn: &mut SqliteConnection,
  siblings: Siblings<'_>,
  requested: Option<&str>,
  now: &str,
) -> Result<String, HttpError> {
  if let Some(name) = requested {
    if siblings.has_live(conn, name, now).await? {
      return Err(siblings.taken());
    }
    return Ok(name.to_owned());
  }
  // About a billion names, so a clash is rare and a second try settles it.
  loop {
    let name = token::random_name();
    if !siblings.has_live(conn, &name, now).await? {
      return Ok(name);
    }
  }
}
