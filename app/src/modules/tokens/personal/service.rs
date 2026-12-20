use super::{
  model::*,
  repository::{self, Holder, NewToken},
};
use crate::utils::time::Stamp;
use crate::{
  constants::{
    limits::DEAD_TOKEN_LIST_DAYS,
    tokens::{PERSONAL_TOKEN_ID_PREFIX, PERSONAL_TOKEN_PREFIX},
  },
  extractors::{
    require_browser, require_capability, require_mutation, require_person,
    require_recent_browser_auth,
  },
  http::HttpError,
  models::AuthIdentity,
  modules::{
    accounts::Kind,
    common, environments,
    grants::model::ScopeType,
    projects,
    tokens::names::{self, Siblings},
    users,
  },
  services::{
    authx::{self, Capability, Level},
    token,
  },
  state::AppState,
};
use axum::http::HeaderMap;
use chrono::{Duration, Utc};
use std::collections::BTreeMap;

/// Who the caller is to the account whose tokens they touch.
use crate::modules::users::authority::Relation;

struct Target<'a> {
  id: String,
  holder: Holder,
  relation: Relation,
  actor_id: &'a str,
  actor_email: &'a str,
}

/// Resolves `me` and the account of `kind`, for people signed in. Tokens
/// never manage tokens. `others` is what acting on someone else's account
/// of `kind` needs. A missing account, or one of the other kind, gets the
/// refusal an existing one would, so ids can't be probed: the capability
/// refusal without `others`, and for a person the out-of-reach one without
/// `users.view`. Whoever holds `others` hears that it doesn't exist.
async fn target<'a>(
  state: &AppState,
  identity: &'a AuthIdentity,
  id: &str,
  others: Capability,
  kind: Kind,
) -> Result<Target<'a>, HttpError> {
  let (actor_id, actor_email) = require_person(identity)?;
  let required = kind.required_for(id);
  let id = if id == "me" { actor_id } else { id };
  let holder = repository::holder(state.db.pool(), id)
    .await?
    .filter(|holder| required.is_none_or(|kind| holder.kind == kind.as_str()));
  let Some(holder) = holder else {
    require_capability(identity, others)?;
    if !kind.is_agent() && require_capability(identity, Capability::UsersView).is_err() {
      return Err(users::service::exceeds_access());
    }
    return Err(kind.not_found());
  };
  let relation = if id == actor_id {
    Relation::Myself
  } else if holder.owner_id.as_deref() == Some(actor_id) {
    Relation::Owner
  } else {
    Relation::Other
  };
  Ok(Target {
    id: id.to_owned(),
    holder,
    relation,
    actor_id,
    actor_email,
  })
}

impl Target<'_> {
  fn is_agent(&self) -> bool {
    self.holder.kind == Kind::Agent.as_str()
  }
}

fn invalid(
  code: &str,
  message: &str,
) -> HttpError {
  HttpError::validation(BTreeMap::from([(code.into(), message.into())]))
}

pub async fn list(
  state: &AppState,
  identity: &AuthIdentity,
  id: &str,
  kind: Kind,
) -> Result<Vec<PersonalTokenResponse>, HttpError> {
  // Another agent's tokens show to agents.view_all, as below.
  let others = if kind.is_agent() {
    Capability::AgentsViewAll
  } else {
    Capability::UsersView
  };
  let target = target(state, identity, id, others, kind).await?;
  match target.relation {
    Relation::Myself => {}
    Relation::Owner => {
      require_capability(identity, Capability::AgentsView)?;
    }
    Relation::Other if target.is_agent() => {
      require_capability(identity, Capability::AgentsViewAll)?;
    }
    Relation::Other => {
      require_capability(identity, Capability::UsersView)?;
    }
  }
  let cutoff = (Utc::now() - Duration::days(DEAD_TOKEN_LIST_DAYS)).stamp();
  Ok(repository::list(state.db.pool(), &target.id, &cutoff).await?)
}

/// Who may create the token: the account for itself, the owner of an AI
/// agent while their role holds agents.view, or someone with agents.manage
/// who reaches at least as far as the agent.
async fn require_issuer(
  state: &AppState,
  identity: &AuthIdentity,
  target: &Target<'_>,
) -> Result<(), HttpError> {
  if target.relation != Relation::Myself {
    require_browser(identity)?;
  }
  // Someone else's account says nothing about itself, root included, until
  // the caller is known to manage it.
  match target.relation {
    Relation::Myself => {}
    Relation::Owner => {
      require_capability(identity, Capability::AgentsView)?;
    }
    Relation::Other => {
      let needed = if target.is_agent() {
        Capability::AgentsManage
      } else {
        Capability::UsersManage
      };
      require_capability(identity, needed)?;
      users::service::require_within(state, identity, &target.id).await?;
    }
  }
  if target.holder.is_root {
    return Err(HttpError::forbidden(
      "ROOT_PROTECTED",
      "Root has no personal tokens. Sign in instead.",
    ));
  }
  if target.relation == Relation::Myself {
    require_capability(identity, Capability::TokensPersonal)?;
  } else if !target.is_agent() {
    return Err(HttpError::forbidden(
      "TOKEN_OWNER_INVALID",
      "People create their own tokens. You can create them for AI agents only.",
    ));
  }
  // The account's role must allow tokens at all, and it must be active.
  let mut conn = state.db.pool().acquire().await?;
  let holds = authx::load_access(&mut conn, &target.id, &state.config.features)
    .await?
    .is_some_and(|access| access.has(Capability::TokensPersonal));
  if !holds {
    return Err(HttpError::forbidden(
      "TOKENS_NOT_ALLOWED",
      "This account's role can't hold personal tokens.",
    ));
  }
  Ok(())
}

/// What a new token's scope points at.
struct ResolvedScope {
  /// Empty for all projects and for the audit log.
  id: String,
  /// The project the scope belongs to, for a project or an environment. The
  /// audit event is filed under it, which is what decides who may read it.
  project_id: Option<String>,
}

/// Checks the scope against what the caller can see.
async fn resolve_scope(
  state: &AppState,
  identity: &AuthIdentity,
  scope_type: ScopeType,
  scope: Option<&str>,
) -> Result<ResolvedScope, HttpError> {
  let scope = scope.filter(|value| !value.is_empty());
  match (scope_type, scope) {
    (ScopeType::All | ScopeType::Audit, None) => Ok(ResolvedScope {
      id: String::new(),
      project_id: None,
    }),
    (ScopeType::Project, Some(reference)) => {
      let project =
        projects::service::authorize(state, identity, reference, Level::Metadata).await?;
      Ok(ResolvedScope {
        project_id: Some(project.id.clone()),
        id: project.id,
      })
    }
    (ScopeType::Environment, Some(id)) => {
      let environment =
        environments::service::authorize(state, identity, id, Level::Metadata).await?;
      Ok(ResolvedScope {
        id: environment.id,
        project_id: Some(environment.project_id),
      })
    }
    _ => Err(invalid(
      "TOKEN_SCOPE_INVALID",
      "Name a project or an environment, or leave the scope out for all projects.",
    )),
  }
}

/// The expiry for a new token, within the role's limits. Personal tokens
/// always expire.
fn expiry(
  holder: &Holder,
  expires_in: Option<&str>,
) -> Result<String, HttpError> {
  let default_days = holder.token_default_ttl_days.unwrap_or(30);
  let max_days = holder.token_max_ttl_days.unwrap_or(365);
  let duration = match expires_in {
    None => Duration::days(default_days),
    Some(value) => token::expiry_duration(value)
      .map_err(|message| invalid("TOKEN_EXPIRY_INVALID", message))?
      .ok_or_else(|| {
        invalid(
          "TOKEN_EXPIRY_INVALID",
          "Personal tokens always expire. Choose a number of hours or days.",
        )
      })?,
  };
  if duration > Duration::days(max_days) {
    return Err(invalid(
      "TOKEN_EXPIRY_INVALID",
      &format!("This account's tokens last at most {max_days} days."),
    ));
  }
  Ok((Utc::now() + duration).stamp())
}

pub async fn create(
  state: &AppState,
  identity: &AuthIdentity,
  headers: &HeaderMap,
  id: &str,
  request: CreatePersonalTokenRequest,
  kind: Kind,
) -> Result<CreatedPersonalTokenResponse, HttpError> {
  require_mutation(identity, headers)?;
  require_recent_browser_auth(state, identity)?;
  // Someone else's agent gets tokens from agents.manage, as in require_issuer.
  let others = if kind.is_agent() {
    Capability::AgentsManage
  } else {
    Capability::UsersManage
  };
  let target = target(state, identity, id, others, kind).await?;
  require_issuer(state, identity, &target).await?;
  if request.replace_existing {
    // People keep the tokens they made; only an AI agent's are swapped.
    if !target.is_agent() {
      return Err(invalid(
        "TOKEN_REPLACE_INVALID",
        "Only an AI agent's tokens can be replaced. Revoke your own tokens one by one.",
      ));
    }
    // Replacing revokes, which the agent's owner or agents.manage already
    // allows; require_issuer has checked one of them.
  }
  // Left out or empty, the token gets a random name.
  let requested = names::requested(request.name.as_deref());
  if requested.is_some_and(|name| name.chars().count() > 64) {
    return Err(invalid(
      "TOKEN_NAME_INVALID",
      "Token names can have at most 64 characters.",
    ));
  }
  // The role decides what its tokens are for: project data or the audit
  // log, never both.
  if target.holder.token_scope.as_deref() == Some("none") {
    return Err(HttpError::forbidden(
      "TOKENS_NOT_ALLOWED",
      "This account's role can't hold personal tokens.",
    ));
  }
  let audit_role = target.holder.token_scope.as_deref() == Some("audit");
  let scope_type = request.scope_type.unwrap_or(if audit_role {
    ScopeType::Audit
  } else {
    ScopeType::All
  });
  if audit_role != (scope_type == ScopeType::Audit) {
    return Err(invalid(
      "TOKEN_SCOPE_INVALID",
      if audit_role {
        "This account's tokens read the audit log only. Use the audit scope."
      } else {
        "This account's tokens read project data, not the audit log."
      },
    ));
  }
  let level = if audit_role {
    Level::None
  } else {
    let max_level = target
      .holder
      .token_max_level
      .as_deref()
      .and_then(Level::parse)
      .unwrap_or(Level::Metadata);
    match request.level {
      Some(level) if level != Level::None && level <= max_level => level,
      _ => {
        return Err(invalid(
          "TOKEN_LEVEL_INVALID",
          &format!(
            "Choose a level up to {} for this account's tokens.",
            max_level.as_str()
          ),
        ));
      }
    }
  };
  let scope = resolve_scope(state, identity, scope_type, request.scope.as_deref()).await?;
  let expires_at = expiry(&target.holder, request.expires_in.as_deref())?;
  let token_id = token::public_id(PERSONAL_TOKEN_ID_PREFIX);
  let raw = token::generate(PERSONAL_TOKEN_PREFIX).map_err(|_| HttpError::internal())?;
  let now = Utc::now().stamp();
  let mut tx = crate::services::change::Change::begin(state.db.pool()).await?;
  // The tokens being replaced go first, so the new one may take a name
  // one of them had.
  if request.replace_existing {
    let replaced = repository::live_except(&mut tx, &target.id, &token_id, &now).await?;
    for old in replaced {
      repository::revoke(&mut tx, &target.id, &old.id, &now).await?;
      common::audit(
        &mut tx,
        identity.audit_actor_type(),
        Some(target.actor_id),
        Some(target.actor_email),
        crate::services::events::Action::PersonalTokenRevoked,
        old.project_id.as_deref(),
        old.environment_id.as_deref(),
        Some("personal_token"),
        Some(&old.id),
        serde_json::json!({"userId": target.id, "user": target.holder.email, "name": old.name}),
      )
      .await?;
    }
  }
  let name = names::claim(&mut tx, Siblings::Account(&target.id), requested, &now).await?;
  repository::insert(
    &mut tx,
    NewToken {
      id: &token_id,
      user_id: &target.id,
      name: &name,
      token_hash: token::hash(&raw),
      scope_type,
      scope_id: &scope.id,
      level,
      created_by: target.actor_id,
      created_at: &now,
      expires_at: &expires_at,
    },
  )
  .await?;
  common::audit(
    &mut tx,
    identity.audit_actor_type(),
    Some(target.actor_id),
    Some(target.actor_email),
    crate::services::events::Action::PersonalTokenCreated,
    scope.project_id.as_deref(),
    (scope_type == ScopeType::Environment).then_some(scope.id.as_str()),
    Some("personal_token"),
    Some(&token_id),
    serde_json::json!({
      "userId": target.id,
      "user": target.holder.email,
      "name": name,
      "scopeType": scope_type.as_str(),
      "scopeId": scope.id,
      "level": level.as_str(),
      "expiresAt": expires_at,
    }),
  )
  .await?;
  let token = repository::find(&mut tx, &target.id, &token_id)
    .await?
    .ok_or_else(HttpError::internal)?;
  tx.commit().await?;
  Ok(CreatedPersonalTokenResponse {
    token,
    plaintext_token: raw,
  })
}

pub async fn revoke(
  state: &AppState,
  identity: &AuthIdentity,
  headers: &HeaderMap,
  id: &str,
  token_id: &str,
  kind: Kind,
) -> Result<PersonalTokenResponse, HttpError> {
  require_mutation(identity, headers)?;
  // Someone else's agent loses tokens through agents.manage, as below.
  let others = if kind.is_agent() {
    Capability::AgentsManage
  } else {
    Capability::TokensRevokeOthers
  };
  let target = target(state, identity, id, others, kind).await?;
  match target.relation {
    Relation::Myself => {}
    Relation::Owner => {
      require_capability(identity, Capability::AgentsView)?;
    }
    Relation::Other => {
      // An agent's tokens are managed with the agent; a person's with
      // tokens.revoke_others.
      let needed = if target.is_agent() {
        Capability::AgentsManage
      } else {
        Capability::TokensRevokeOthers
      };
      require_capability(identity, needed)?;
      users::service::require_within(state, identity, &target.id).await?;
    }
  }
  let now = Utc::now().stamp();
  let mut tx = crate::services::change::Change::begin(state.db.pool()).await?;
  // `find` leaves out audit tokens, so they stay "not found" here.
  repository::find(&mut tx, &target.id, token_id)
    .await?
    .ok_or_else(|| HttpError::not_found("TOKEN_NOT_FOUND", "The token was not found."))?;
  let token = repository::revoked(&mut tx, &target.id, token_id)
    .await?
    .ok_or_else(HttpError::internal)?;
  if !repository::revoke(&mut tx, &target.id, token_id, &now).await? {
    return Err(HttpError::conflict(
      "TOKEN_REVOKED",
      "The token has already been revoked.",
    ));
  }
  common::audit(
    &mut tx,
    identity.audit_actor_type(),
    Some(target.actor_id),
    Some(target.actor_email),
    crate::services::events::Action::PersonalTokenRevoked,
    token.project_id.as_deref(),
    token.environment_id.as_deref(),
    Some("personal_token"),
    Some(token_id),
    serde_json::json!({"userId": target.id, "user": target.holder.email, "name": token.name}),
  )
  .await?;
  let token = repository::find(&mut tx, &target.id, token_id)
    .await?
    .ok_or_else(HttpError::internal)?;
  tx.commit().await?;
  Ok(token)
}
