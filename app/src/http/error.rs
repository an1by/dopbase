use std::collections::BTreeMap;

use axum::{
  Json,
  http::{HeaderValue, StatusCode, header},
  response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::constants::errors::INTERNAL_ERROR;

#[derive(Clone, Debug, Serialize, ToSchema)]
pub struct ErrorBody {
  pub success: bool,
  pub error: BTreeMap<String, String>,
}

#[derive(Debug)]
pub struct HttpError {
  pub status: StatusCode,
  pub errors: BTreeMap<String, String>,
  /// Seconds the client should wait before trying again, sent as
  /// `Retry-After`.
  pub retry_after: Option<u64>,
}

impl HttpError {
  pub fn new(
    status: StatusCode,
    code: impl Into<String>,
    message: impl Into<String>,
  ) -> Self {
    Self {
      status,
      errors: BTreeMap::from([(code.into(), message.into())]),
      retry_after: None,
    }
  }

  pub fn validation(errors: BTreeMap<String, String>) -> Self {
    Self {
      status: StatusCode::UNPROCESSABLE_ENTITY,
      errors,
      retry_after: None,
    }
  }

  /// Tells the client how long to wait, rounded up to whole seconds.
  pub fn with_retry_after(
    mut self,
    wait: std::time::Duration,
  ) -> Self {
    self.retry_after = Some(wait.as_secs() + u64::from(wait.subsec_nanos() > 0));
    self
  }

  pub fn bad_request(
    code: &str,
    message: &str,
  ) -> Self {
    Self::new(StatusCode::BAD_REQUEST, code, message)
  }
  pub fn unauthorized(
    code: &str,
    message: &str,
  ) -> Self {
    Self::new(StatusCode::UNAUTHORIZED, code, message)
  }
  pub fn forbidden(
    code: &str,
    message: &str,
  ) -> Self {
    Self::new(StatusCode::FORBIDDEN, code, message)
  }
  pub fn not_found(
    code: &str,
    message: &str,
  ) -> Self {
    Self::new(StatusCode::NOT_FOUND, code, message)
  }
  pub fn conflict(
    code: &str,
    message: &str,
  ) -> Self {
    Self::new(StatusCode::CONFLICT, code, message)
  }
  pub fn internal() -> Self {
    Self::new(
      StatusCode::INTERNAL_SERVER_ERROR,
      INTERNAL_ERROR,
      "An internal error occurred.",
    )
  }
}

impl IntoResponse for HttpError {
  fn into_response(self) -> Response {
    let mut response = (
      self.status,
      Json(ErrorBody {
        success: false,
        error: self.errors,
      }),
    )
      .into_response();
    if let Some(seconds) = self.retry_after {
      response
        .headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from(seconds));
    }
    response
  }
}

impl From<sqlx::Error> for HttpError {
  fn from(error: sqlx::Error) -> Self {
    tracing::error!(%error, "database operation failed");
    Self::internal()
  }
}
