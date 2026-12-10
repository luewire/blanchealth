use std::{env, sync::Arc};

use anyhow::{Context, Result};
use sqlx::SqlitePool;
use tokio::sync::Semaphore;

use crate::{
    convex::ConvexWorkerConfig,
    crypto::{AsymmetricPrivateKey, MasterKey},
};

pub const MAX_PHOTO_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_TEXT_BYTES: usize = 4 * 1024;
pub const PENDING_TTL_MS: i64 = 24 * 60 * 60 * 1000;
pub const MAX_CONCURRENT_PHOTOS: usize = 4;

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub http: reqwest::Client,
    pub master_key: Option<MasterKey>,
    pub asymmetric_key: Option<AsymmetricPrivateKey>,
    pub convex: Option<ConvexWorkerConfig>,
    pub photo_semaphore: Arc<Semaphore>,
}

pub fn is_allowed(user_id: i64) -> bool {
    allowed_users().contains(&user_id)
}

pub fn allowed_users() -> Vec<i64> {
    env::var("ALLOWED_TELEGRAM_USERS")
        .unwrap_or_default()
        .split(',')
        .filter_map(|id| id.trim().parse().ok())
        .collect()
}

pub fn require_env(name: &str) -> Result<String> {
    env::var(name).with_context(|| format!("missing required environment variable {name}"))
}

#[cfg(unix)]
pub fn restrict_database_permissions(path: &str) -> Result<()> {
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};

    let permissions = fs::Permissions::from_mode(0o700);
    if let Some(parent) = Path::new(path)
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        fs::set_permissions(parent, permissions.clone())?;
    }
    if Path::new(path).exists() {
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

#[cfg(not(unix))]
pub fn restrict_database_permissions(_path: &str) -> Result<()> {
    Ok(())
}

pub fn google_health_oauth_config() -> Option<(String, String, String)> {
    let client_id = env::var("GOOGLE_HEALTH_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    let client_secret = env::var("GOOGLE_HEALTH_CLIENT_SECRET")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    let redirect_uri = env::var("GOOGLE_HEALTH_REDIRECT_URI")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://localhost".to_owned());
    Some((client_id, client_secret, redirect_uri))
}

pub fn whoop_oauth_config() -> Option<(String, String, String)> {
    let client_id = env::var("WHOOP_CLIENT_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    let client_secret = env::var("WHOOP_CLIENT_SECRET")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    let redirect_uri = env::var("WHOOP_REDIRECT_URI")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://localhost".to_owned());
    Some((client_id, client_secret, redirect_uri))
}

#[allow(dead_code)]
pub fn garmin_agg_config() -> Option<(String, String)> {
    let base_url = env::var("GARMIN_AGG_BASE_URL")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    let api_key = env::var("GARMIN_AGG_API_KEY")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())?;
    Some((base_url, api_key))
}
