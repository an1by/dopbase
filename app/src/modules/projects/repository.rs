use super::model::ProjectResponse;
use crate::constants::tokens::PROJECT_ID_PREFIX;
use crate::utils::project_reference;
use sqlx::SqlitePool;

const SELECT: &str = "SELECT p.id, p.name, l.workspace_id, w.name AS workspace_name, l.relative_path, p.created_at, p.updated_at FROM projects p LEFT JOIN project_locations l ON l.project_id = p.id LEFT JOIN workspaces w ON w.id = l.workspace_id";

pub async fn list(pool: &SqlitePool) -> Result<Vec<ProjectResponse>, sqlx::Error> {
  sqlx::query_as(&format!(
    "{SELECT} ORDER BY COALESCE(w.name, ''), p.name, p.id"
  ))
  .fetch_all(pool)
  .await
}

pub async fn find_id<'e>(
  executor: impl sqlx::SqliteExecutor<'e>,
  id: &str,
) -> Result<Option<ProjectResponse>, sqlx::Error> {
  sqlx::query_as(&format!("{SELECT} WHERE p.id = $1"))
    .bind(id)
    .fetch_optional(executor)
    .await
}

pub async fn find_all(
  conn: &mut sqlx::SqliteConnection,
  reference: &str,
) -> Result<Vec<ProjectResponse>, sqlx::Error> {
  if reference.starts_with(PROJECT_ID_PREFIX) {
    return sqlx::query_as(&format!("{SELECT} WHERE p.id = $1"))
      .bind(reference)
      .fetch_all(&mut *conn)
      .await;
  }
  let normalized =
    project_reference::to_api_reference(reference).unwrap_or_else(|_| reference.replace('\\', "/"));
  if let Some((workspace, project_path)) = normalized.split_once('/') {
    let by_name: Vec<ProjectResponse> = sqlx::query_as(&format!(
      "{SELECT} WHERE (w.id = $1 OR w.name = $1) AND (p.id = $2 OR p.name = $2)"
    ))
    .bind(workspace)
    .bind(project_path)
    .fetch_all(&mut *conn)
    .await?;
    if !by_name.is_empty() {
      return Ok(by_name);
    }
    return sqlx::query_as(&format!(
      "{SELECT} WHERE (w.id = $1 OR w.name = $1) AND l.relative_path = $2"
    ))
    .bind(workspace)
    .bind(project_path)
    .fetch_all(&mut *conn)
    .await;
  }
  sqlx::query_as(&format!("{SELECT} WHERE p.id = $1 OR p.name = $2"))
    .bind(reference)
    .bind(reference)
    .fetch_all(&mut *conn)
    .await
}

pub async fn insert(
  tx: &mut sqlx::SqliteConnection,
  id: &str,
  name: &str,
  now: &str,
) -> Result<ProjectResponse, sqlx::Error> {
  sqlx::query("INSERT INTO projects(id,name,created_at,updated_at)VALUES($1,$2,$3,$4)")
    .bind(id)
    .bind(name)
    .bind(now)
    .bind(now)
    .execute(&mut *tx)
    .await?;
  Ok(ProjectResponse {
    id: id.into(),
    name: name.into(),
    workspace_id: None,
    workspace_name: None,
    relative_path: None,
    level: Default::default(),
    created_at: now.into(),
    updated_at: now.into(),
  })
}

pub async fn name_taken_unscoped(
  conn: &mut sqlx::SqliteConnection,
  name: &str,
  exclude_project_id: Option<&str>,
) -> Result<bool, sqlx::Error> {
  let taken: bool = match exclude_project_id {
    Some(project_id) => {
      sqlx::query_scalar(
        "SELECT EXISTS(
         SELECT 1 FROM projects p
         LEFT JOIN project_locations l ON l.project_id = p.id
         WHERE l.project_id IS NULL AND p.name = $1 AND p.id != $2)",
      )
      .bind(name)
      .bind(project_id)
      .fetch_one(&mut *conn)
      .await?
    }
    None => {
      sqlx::query_scalar(
        "SELECT EXISTS(
         SELECT 1 FROM projects p
         LEFT JOIN project_locations l ON l.project_id = p.id
         WHERE l.project_id IS NULL AND p.name = $1)",
      )
      .bind(name)
      .fetch_one(&mut *conn)
      .await?
    }
  };
  Ok(taken)
}

pub async fn name_taken_in_workspace(
  conn: &mut sqlx::SqliteConnection,
  workspace_id: &str,
  name: &str,
  exclude_project_id: Option<&str>,
) -> Result<bool, sqlx::Error> {
  let taken: bool = match exclude_project_id {
    Some(project_id) => {
      sqlx::query_scalar(
        "SELECT EXISTS(
         SELECT 1 FROM projects p
         INNER JOIN project_locations l ON l.project_id = p.id
         WHERE l.workspace_id = $1 AND p.name = $2 AND p.id != $3)",
      )
      .bind(workspace_id)
      .bind(name)
      .bind(project_id)
      .fetch_one(&mut *conn)
      .await?
    }
    None => {
      sqlx::query_scalar(
        "SELECT EXISTS(
         SELECT 1 FROM projects p
         INNER JOIN project_locations l ON l.project_id = p.id
         WHERE l.workspace_id = $1 AND p.name = $2)",
      )
      .bind(workspace_id)
      .bind(name)
      .fetch_one(&mut *conn)
      .await?
    }
  };
  Ok(taken)
}

pub async fn workspace_exists(
  conn: &mut sqlx::SqliteConnection,
  workspace_id: &str,
) -> Result<bool, sqlx::Error> {
  sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = $1)")
    .bind(workspace_id)
    .fetch_one(&mut *conn)
    .await
}

pub async fn upsert_location(
  conn: &mut sqlx::SqliteConnection,
  project_id: &str,
  workspace_id: &str,
  relative_path: &str,
) -> Result<(), sqlx::Error> {
  sqlx::query(
    "INSERT INTO project_locations(project_id, workspace_id, relative_path) VALUES($1, $2, $3)
     ON CONFLICT(project_id) DO UPDATE SET workspace_id = excluded.workspace_id, relative_path = excluded.relative_path",
  )
  .bind(project_id)
  .bind(workspace_id)
  .bind(relative_path)
  .execute(&mut *conn)
  .await?;
  Ok(())
}

pub async fn clear_location(
  conn: &mut sqlx::SqliteConnection,
  project_id: &str,
) -> Result<(), sqlx::Error> {
  sqlx::query("DELETE FROM project_locations WHERE project_id = $1")
    .bind(project_id)
    .execute(&mut *conn)
    .await?;
  Ok(())
}
