use crate::{
  models::{AffectedCounts, SecretInput},
  services::authx::Level,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
#[derive(Clone, Debug, Serialize, sqlx::FromRow, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProjectResponse {
  pub id: String,
  pub name: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub workspace_id: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub workspace_name: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub relative_path: Option<String>,
  /// What the caller can do to the project itself. `metadata` when only
  /// some of its environments are granted.
  #[sqlx(skip)]
  pub level: Level,
  pub created_at: String,
  pub updated_at: String,
}
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectRequest {
  pub name: String,
  #[serde(default)]
  pub workspace_id: Option<String>,
  #[serde(default)]
  pub relative_path: Option<String>,
}
#[derive(Deserialize, ToSchema)]
pub struct RenameProjectRequest {
  pub name: String,
}
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct InitProjectRequest {
  pub project_name: String,
  pub environment_name: String,
  pub entries: Vec<SecretInput>,
}
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct InitProjectResponse {
  pub project: ProjectResponse,
  pub environment_id: String,
  pub secret_count: usize,
}
#[derive(Serialize, ToSchema)]
pub struct DeleteProjectResponse {
  pub affected: AffectedCounts,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLocationRequest {
  pub workspace_id: Option<String>,
  pub relative_path: Option<String>,
}
