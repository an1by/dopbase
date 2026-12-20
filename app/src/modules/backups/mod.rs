use axum::{
  Router,
  extract::DefaultBodyLimit,
  routing::{get, post},
};

use crate::state::AppState;

pub mod controller;
pub mod doc;
pub mod model;
pub mod service;
pub mod snapshot;
pub mod upgrade;
mod workspace_upgrade;

pub fn routes() -> Router<AppState> {
  Router::new()
    .route(
      crate::constants::api::backups::COLLECTION,
      get(controller::list).post(controller::create),
    )
    .route(
      crate::constants::api::backups::MASTER_KEY,
      get(controller::download_master_key),
    )
    .route(
      crate::constants::api::backups::UPLOAD,
      // Only the upload carries a file. The other routes keep the
      // server-wide limit.
      post(controller::upload).layer(DefaultBodyLimit::max(snapshot::MAX_BACKUP_FILE_BYTES)),
    )
    .route(
      crate::constants::api::backups::ITEM,
      get(controller::download).delete(controller::delete),
    )
    .route(
      crate::constants::api::backups::RESTORE,
      post(controller::restore),
    )
}
