use super::model::EnvironmentResponse;
use crate::constants::tokens::PROJECT_ID_PREFIX;
use crate::utils::environment_reference::{EnvironmentReference, normalize_path, parse};
use crate::utils::project_reference;
use sqlx::SqlitePool;
/// One environment, with `secret_count` left at 0. Access checks load it on
/// every secret request, so counting here would be wasted; single responses
/// fill it in with [`secret_count`].
const SELECT: &str = "SELECT e.id,e.project_id,p.name AS project_name,l.workspace_id,w.name AS workspace_name,e.name,e.protected,0 AS secret_count,e.created_at,e.updated_at FROM environments e JOIN projects p ON p.id=e.project_id LEFT JOIN project_locations l ON l.project_id=p.id LEFT JOIN workspaces w ON w.id=l.workspace_id";
/// The same with the secret count, for lists.
const SELECT_COUNTED: &str = "SELECT e.id,e.project_id,p.name AS project_name,l.workspace_id,w.name AS workspace_name,e.name,e.protected,(SELECT COUNT(*) FROM secrets s WHERE s.environment_id=e.id) AS secret_count,e.created_at,e.updated_at FROM environments e JOIN projects p ON p.id=e.project_id LEFT JOIN project_locations l ON l.project_id=p.id LEFT JOIN workspaces w ON w.id=l.workspace_id";

pub async fn insert(
  tx: &mut sqlx::SqliteConnection,
  id: &str,
  project_id: &str,
  name: &str,
  protected: bool,
  now: &str,
) -> Result<bool, sqlx::Error> {
  let result = sqlx::query(
    "INSERT INTO environments(id,project_id,name,protected,created_at,updated_at)VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING",
  )
  .bind(id)
  .bind(project_id)
  .bind(name)
  .bind(protected)
  .bind(now)
  .bind(now)
  .execute(&mut *tx)
  .await?;
  Ok(result.rows_affected() == 1)
}

pub async fn find_id<'e>(
  executor: impl sqlx::SqliteExecutor<'e>,
  id: &str,
) -> Result<Option<EnvironmentResponse>, sqlx::Error> {
  sqlx::query_as(&format!("{SELECT} WHERE e.id=$1"))
    .bind(id)
    .fetch_optional(executor)
    .await
}
pub async fn secret_count<'e>(
  executor: impl sqlx::SqliteExecutor<'e>,
  id: &str,
) -> Result<i64, sqlx::Error> {
  sqlx::query_scalar("SELECT COUNT(*) FROM secrets WHERE environment_id=$1")
    .bind(id)
    .fetch_one(executor)
    .await
}
pub async fn resolve_all(
  pool: &SqlitePool,
  reference: &str,
) -> Result<Vec<EnvironmentResponse>, sqlx::Error> {
  let Some(parsed) = parse(reference) else {
    return Ok(Vec::new());
  };
  match parsed {
    EnvironmentReference::Id(id) => Ok(find_id(pool, &id).await?.into_iter().collect()),
    EnvironmentReference::Legacy {
      project,
      environment,
    } => {
      sqlx::query_as(&format!(
        "{SELECT} WHERE (p.id=$1 OR p.name=$2) AND e.name=$3"
      ))
      .bind(&project)
      .bind(&project)
      .bind(&environment)
      .fetch_all(pool)
      .await
    }
    EnvironmentReference::Qualified {
      workspace,
      project_path,
      environment,
    } => resolve_qualified(pool, &workspace, &project_path, &environment).await,
  }
}

async fn resolve_qualified(
  pool: &SqlitePool,
  workspace: &str,
  project_path: &str,
  environment: &str,
) -> Result<Vec<EnvironmentResponse>, sqlx::Error> {
  let project_path = normalize_path(project_path);
  let by_name: Vec<EnvironmentResponse> = sqlx::query_as(&format!(
    "{SELECT} WHERE (w.id=$1 OR w.name=$1) AND e.name=$2 AND (p.id=$3 OR p.name=$3)"
  ))
  .bind(workspace)
  .bind(environment)
  .bind(&project_path)
  .fetch_all(pool)
  .await?;
  if !by_name.is_empty() {
    return Ok(by_name);
  }
  sqlx::query_as(&format!(
    "{SELECT} WHERE (w.id=$1 OR w.name=$1) AND e.name=$2 AND l.relative_path=$3"
  ))
  .bind(workspace)
  .bind(environment)
  .bind(&project_path)
  .fetch_all(pool)
  .await
}

pub async fn list(
  pool: &SqlitePool,
  project: Option<&str>,
) -> Result<Vec<EnvironmentResponse>, sqlx::Error> {
  match project {
    Some(value) if value.starts_with(PROJECT_ID_PREFIX) => {
      sqlx::query_as(&format!("{SELECT_COUNTED} WHERE p.id=$1 ORDER BY e.name"))
        .bind(value)
        .fetch_all(pool)
        .await
    }
    Some(value) => {
      let normalized =
        project_reference::to_api_reference(value).unwrap_or_else(|_| normalize_path(value));
      if let Some((workspace, project_path)) = normalized.split_once('/') {
        let by_name: Vec<EnvironmentResponse> = sqlx::query_as(&format!(
          "{SELECT_COUNTED} WHERE (w.id=$1 OR w.name=$1) AND (p.id=$2 OR p.name=$2) ORDER BY p.name,e.name"
        ))
        .bind(workspace)
        .bind(project_path)
        .fetch_all(pool)
        .await?;
        if !by_name.is_empty() {
          return Ok(by_name);
        }
        return sqlx::query_as(&format!(
          "{SELECT_COUNTED} WHERE (w.id=$1 OR w.name=$1) AND l.relative_path=$2 ORDER BY p.name,e.name"
        ))
        .bind(workspace)
        .bind(project_path)
        .fetch_all(pool)
        .await;
      }
      sqlx::query_as(&format!(
        "{SELECT_COUNTED} WHERE p.id=$1 OR p.name=$2 ORDER BY p.name,e.name"
      ))
      .bind(value)
      .bind(value)
      .fetch_all(pool)
      .await
    }
    None => {
      sqlx::query_as(&format!("{SELECT_COUNTED} ORDER BY p.name,w.name,e.name"))
        .fetch_all(pool)
        .await
    }
  }
}
