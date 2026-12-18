use std::{env, fs, path::Path};

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use crate::{
    ai::validate_gemini_api_key,
    crypto::{AsymmetricPrivateKey, MasterKey},
    db::{DailySummaryRow, recompute_daily_summary, user_timezone},
    domain::{UserId, local_date_for_tz},
    providers::google_health::sync_google_health_for_user,
};

pub const ALLOWED_COMMAND_TYPES: &[&str] = &[
    "sync_now",
    "disconnect_provider",
    "validate_secret",
    "delete_user_data",
    "refresh_config",
    "log_water",
    "log_weight",
    "log_workout_session",
    "log_musculo_session",
    "import_wearable_rows",
];

#[derive(Clone)]
pub struct ConvexWorkerConfig {
    pub site_url: String,
    pub worker_token: String,
    pub worker_id: String,
}

impl ConvexWorkerConfig {
    /// Memuat konfigurasi worker dari `CONVEX_SITE_URL` dan token dari
    /// systemd `LoadCredential` (`CREDENTIALS_DIRECTORY/blanchealth_worker_token`)
    /// atau fallback env `BLANCHEALTH_WORKER_TOKEN`.
    pub fn load_optional() -> Result<Option<Self>> {
        let Some(site_url) = env::var("CONVEX_SITE_URL")
            .ok()
            .map(|s| s.trim().trim_end_matches('/').to_owned())
            .filter(|s| !s.is_empty())
        else {
            return Ok(None);
        };

        let token = if let Ok(dir) = env::var("CREDENTIALS_DIRECTORY") {
            let path = Path::new(&dir).join("blanchealth_worker_token");
            if path.exists() {
                Some(fs::read_to_string(&path).with_context(|| {
                    format!("gagal membaca worker token di {}", path.display())
                })?)
            } else {
                None
            }
        } else {
            None
        }
        .or_else(|| env::var("BLANCHEALTH_WORKER_TOKEN").ok())
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());

        let Some(worker_token) = token else {
            log::warn!("CONVEX_SITE_URL diset, tetapi worker token tidak ditemukan; worker Convex dinonaktifkan.");
            return Ok(None);
        };

        let worker_id = env::var("BLANCHEALTH_WORKER_ID")
            .ok()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "vps-1".to_owned());

        Ok(Some(Self {
            site_url,
            worker_token,
            worker_id,
        }))
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCommand {
    pub id: String,
    pub local_user_id: i64,
    #[serde(rename = "type")]
    pub cmd_type: String,
    pub payload_json: String,
    #[allow(dead_code)]
    pub idempotency_key: String,
}

#[derive(Debug, Deserialize)]
struct ClaimResponse {
    command: Option<RemoteCommand>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePriority {
    pub metric: String,
    pub provider: String,
    pub rank: i64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSettings {
    pub local_user_id: i64,
    pub timezone: String,
    pub daily_report_enabled: bool,
    pub daily_report_hour: i64,
    pub quiet_hours_start: Option<i64>,
    pub quiet_hours_end: Option<i64>,
    pub target_calories: Option<f64>,
    pub target_protein_grams: Option<f64>,
    pub target_water_ml: Option<i64>,
    #[serde(default)]
    pub workout_program_enabled: Option<bool>,
    #[serde(default)]
    pub workout_program_mode: Option<String>,
    #[serde(default)]
    pub workout_equipment: Option<String>,
    #[serde(default)]
    pub workout_days_per_week: Option<i64>,
    #[serde(default)]
    pub workout_prefer_low_impact: Option<bool>,
    #[serde(default)]
    pub workout_protein_per_kg: Option<f64>,
    #[serde(default)]
    pub anchor_weight_kg: Option<f64>,
    #[serde(default)]
    pub manual_calories_backup: Option<f64>,
    #[serde(default)]
    pub manual_protein_backup: Option<f64>,
    #[serde(default)]
    pub manual_water_backup: Option<i64>,
    #[serde(default)]
    pub running_familiar: Option<bool>,
    #[serde(default)]
    pub is_admin: Option<bool>,
    #[serde(default)]
    pub source_priorities: Vec<RemotePriority>,
    pub updated_at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingSecret {
    #[serde(rename = "_id")]
    pub id: String,
    pub local_user_id: i64,
    pub kind: String,
    pub ciphertext_b64: String,
    #[allow(dead_code)]
    pub key_version: i64,
}

#[derive(Debug, Deserialize)]
struct PendingSecretsResponse {
    secrets: Vec<PendingSecret>,
}

#[derive(Debug, Deserialize)]
struct LinkVerifyResponse {
    ok: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyingOAuthSession {
    #[serde(rename = "_id")]
    pub id: String,
    pub local_user_id: i64,
    pub provider: String,
    pub code_challenge: String,
    pub redirect_uri: Option<String>,
    pub code: Option<String>,
}

#[derive(Debug, Deserialize)]
struct VerifyingOAuthResponse {
    sessions: Vec<VerifyingOAuthSession>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChannelEvent {
    #[serde(rename = "_id")]
    pub id: String,
    pub channel: String,
    pub external_user_id: String,
    #[allow(dead_code)]
    pub reply_target: Option<String>,
    #[allow(dead_code)]
    pub message_type: String,
    pub payload_text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClaimChannelEventsResponse {
    events: Vec<RemoteChannelEvent>,
}

#[derive(Debug, Deserialize)]
struct SettingsResponse {
    settings: Vec<RemoteSettings>,
}

pub struct ConvexClient<'a> {
    pub http: &'a reqwest::Client,
    pub config: &'a ConvexWorkerConfig,
}

impl<'a> ConvexClient<'a> {
    pub async fn send_heartbeat(
        &self,
        uptime_sec: u64,
        queue_depth: usize,
        memory_bytes: u64,
    ) -> Result<()> {
        let google_health_client_id = env::var("GOOGLE_HEALTH_CLIENT_ID")
            .ok()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let mut body = serde_json::json!({
            "workerId": self.config.worker_id,
            "version": env!("CARGO_PKG_VERSION"),
            "uptimeSec": uptime_sec,
            "queueDepth": queue_depth,
            "memoryBytes": memory_bytes,
        });
        if let Some(cid) = google_health_client_id
            && let Some(obj) = body.as_object_mut()
        {
            obj.insert("googleHealthClientId".to_owned(), serde_json::json!(cid));
        }
        self.http
            .post(format!("{}/worker/heartbeat", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&body)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn claim_command(&self) -> Result<Option<RemoteCommand>> {
        let resp: ClaimResponse = self
            .http
            .post(format!("{}/worker/commands/claim", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({ "workerId": self.config.worker_id }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.command)
    }

    pub async fn complete_command(
        &self,
        command_id: &str,
        ok: bool,
        error_message: Option<&str>,
    ) -> Result<()> {
        self.http
            .post(format!("{}/worker/commands/complete", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "commandId": command_id,
                "ok": ok,
                "errorMessage": error_message,
            }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn fetch_settings_since(&self, since_ms: i64) -> Result<Vec<RemoteSettings>> {
        let resp: SettingsResponse = self
            .http
            .get(format!(
                "{}/worker/settings?sinceMs={since_ms}",
                self.config.site_url
            ))
            .bearer_auth(&self.config.worker_token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.settings)
    }

    pub async fn verify_link_code(
        &self,
        code: &str,
        channel: &str,
        external_id: &str,
        local_user_id: i64,
    ) -> Result<bool> {
        let resp: LinkVerifyResponse = self
            .http
            .post(format!("{}/worker/link/verify", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "code": code,
                "channel": channel,
                "externalId": external_id,
                "localUserId": local_user_id,
            }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.ok)
    }

    pub async fn issue_login_code(
        &self,
        external_auth_id: &str,
        display_name: Option<&str>,
        local_user_id: i64,
    ) -> Result<String> {
        #[derive(serde::Deserialize)]
        struct IssueLoginResponse {
            code: String,
        }
        let resp: IssueLoginResponse = self
            .http
            .post(format!("{}/worker/login/issue", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "externalAuthId": external_auth_id,
                "displayName": display_name,
                "localUserId": local_user_id,
            }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.code)
    }

    pub async fn confirm_login_code(
        &self,
        code: &str,
        external_auth_id: &str,
        display_name: Option<&str>,
        local_user_id: i64,
    ) -> Result<bool> {
        let resp: LinkVerifyResponse = self
            .http
            .post(format!("{}/worker/login/confirm", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "code": code,
                "externalAuthId": external_auth_id,
                "displayName": display_name,
                "localUserId": local_user_id,
            }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.ok)
    }

    pub async fn claim_verifying_oauth_sessions(&self) -> Result<Vec<VerifyingOAuthSession>> {
        let resp: VerifyingOAuthResponse = self
            .http
            .get(format!("{}/worker/oauth/verifying", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.sessions)
    }

    pub async fn complete_oauth_session(
        &self,
        session_id: &str,
        ok: bool,
        error: Option<&str>,
    ) -> Result<()> {
        self.http
            .post(format!("{}/worker/oauth/complete", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "sessionId": session_id,
                "ok": ok,
                "error": error,
            }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn claim_channel_events(&self) -> Result<Vec<RemoteChannelEvent>> {
        let resp: ClaimChannelEventsResponse = self
            .http
            .post(format!(
                "{}/worker/channel-events/claim",
                self.config.site_url
            ))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({}))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.events)
    }

    pub async fn complete_channel_event(&self, event_id: &str, ok: bool) -> Result<()> {
        self.http
            .post(format!(
                "{}/worker/channel-events/complete",
                self.config.site_url
            ))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "eventId": event_id,
                "ok": ok,
            }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn fetch_pending_secrets(&self, local_user_id: i64) -> Result<Vec<PendingSecret>> {
        let resp: PendingSecretsResponse = self
            .http
            .get(format!(
                "{}/worker/secrets/pending?localUserId={local_user_id}",
                self.config.site_url
            ))
            .bearer_auth(&self.config.worker_token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(resp.secrets)
    }

    pub async fn report_secret_status(
        &self,
        secret_id: &str,
        status: &str,
        error: Option<&str>,
    ) -> Result<()> {
        self.http
            .post(format!("{}/worker/secrets/report", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({
                "secretId": secret_id,
                "status": status,
                "error": error,
            }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    #[allow(dead_code)]
    pub async fn push_daily_summary(&self, s: &DailySummaryRow) -> Result<()> {
        let mut body = serde_json::json!({
            "localUserId": s.local_user_id,
            "localDate": s.local_date,
            "caloriesKcal": s.calories_kcal,
            "proteinGrams": s.protein_grams,
            "carbsGrams": s.carbs_grams,
            "fatGrams": s.fat_grams,
            "waterMl": s.water_ml,
        });
        if let Some(obj) = body.as_object_mut() {
            if let Some(v) = s.sleep_minutes {
                obj.insert("sleepMinutes".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.steps {
                obj.insert("steps".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.weight_kg {
                obj.insert("weightKg".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.weight_source {
                obj.insert("weightSource".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.sleep_source {
                obj.insert("sleepSource".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.steps_source {
                obj.insert("stepsSource".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.light_minutes {
                obj.insert("lightMinutes".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.moderate_minutes {
                obj.insert("moderateMinutes".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.vigorous_minutes {
                obj.insert("vigorousMinutes".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.active_zone_minutes {
                obj.insert("activeZoneMinutes".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = s.activity_calories_kcal {
                obj.insert("activityCaloriesKcal".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.exercises_summary {
                obj.insert("exercisesSummary".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.workout_session_key {
                obj.insert("workoutSessionKey".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.workout_session_title {
                obj.insert("workoutSessionTitle".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.workout_readiness_choice {
                obj.insert("workoutReadinessChoice".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.workout_adherence_status {
                obj.insert("workoutAdherenceStatus".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = &s.workout_completed_source {
                obj.insert("workoutCompletedSource".to_owned(), serde_json::json!(v));
            }
        }
        self.http
            .post(format!("{}/worker/summaries", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&body)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn replenish_pkce_pool(&self, challenges: &[String]) -> Result<()> {
        self.http
            .post(format!("{}/worker/pkce/replenish", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({ "challenges": challenges }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn report_connection_status(
        &self,
        local_user_id: i64,
        provider: &str,
        state: &str,
        last_sync_at: Option<i64>,
        last_error: Option<&str>,
    ) -> Result<()> {
        let mut body = serde_json::json!({
            "localUserId": local_user_id,
            "provider": provider,
            "state": state,
        });
        if let Some(obj) = body.as_object_mut() {
            if let Some(ts) = last_sync_at {
                obj.insert("lastSyncAt".to_owned(), serde_json::json!(ts));
            }
            if let Some(err) = last_error {
                obj.insert("lastError".to_owned(), serde_json::json!(err));
            }
        }
        self.http
            .post(format!("{}/worker/connections/status", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&body)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn delete_user_cloud_data(&self, local_user_id: i64) -> Result<()> {
        self.http
            .post(format!("{}/worker/users/delete", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&serde_json::json!({ "localUserId": local_user_id }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn push_workout_settings(
        &self,
        local_user_id: i64,
        ws: &crate::workout::WorkoutSettingsRow,
        targets: (Option<f64>, Option<f64>, Option<i64>),
    ) -> Result<()> {
        let mut body = serde_json::json!({
            "localUserId": local_user_id,
            "workoutProgramEnabled": ws.enabled,
            "workoutProgramMode": ws.mode.as_str(),
            "workoutEquipment": ws.equipment.as_str(),
            "workoutDaysPerWeek": ws.days_per_week,
            "workoutPreferLowImpact": ws.prefer_low_impact,
            "workoutProteinPerKg": ws.protein_g_per_kg,
            "runningFamiliar": ws.running_familiar,
            "updatedAt": ws.updated_at,
        });
        if let Some(obj) = body.as_object_mut() {
            if let Some(v) = ws.anchor_weight_kg {
                obj.insert("anchorWeightKg".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = ws.manual_calories_backup {
                obj.insert("manualCaloriesBackup".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = ws.manual_protein_backup {
                obj.insert("manualProteinBackup".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = ws.manual_water_backup {
                obj.insert("manualWaterBackup".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = targets.0 {
                obj.insert("targetCalories".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = targets.1 {
                obj.insert("targetProteinGrams".to_owned(), serde_json::json!(v));
            }
            if let Some(v) = targets.2 {
                obj.insert("targetWaterMl".to_owned(), serde_json::json!(v));
            }
        }
        self.http
            .post(format!("{}/worker/settings/workout", self.config.site_url))
            .bearer_auth(&self.config.worker_token)
            .json(&body)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }
}

pub async fn execute_command(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    asymmetric_key: Option<&AsymmetricPrivateKey>,
    convex: Option<&ConvexWorkerConfig>,
    cmd: &RemoteCommand,
) -> Result<()> {
    if !ALLOWED_COMMAND_TYPES.contains(&cmd.cmd_type.as_str()) {
        log::warn!("Menolak command di luar allowlist: {}", cmd.cmd_type);
        bail!("Tipe command tidak diizinkan: {}", cmd.cmd_type);
    }

    let user_id = UserId(cmd.local_user_id);
    let payload: serde_json::Value =
        serde_json::from_str(&cmd.payload_json).unwrap_or(serde_json::Value::Null);

    match cmd.cmd_type.as_str() {
        "sync_now" => {
            if user_id.0 <= 0 {
                bail!("Akun web belum terhubung ke bot Telegram/WhatsApp (localUserId belum tersedia).");
            }
            let has_gh: Option<String> = sqlx::query_scalar(
                "SELECT provider FROM oauth_connections WHERE user_id = ? AND provider = 'google_health' AND status = 'active'",
            )
            .bind(user_id)
            .fetch_optional(db)
            .await
            .unwrap_or(None);
            let has_whoop: Option<String> = sqlx::query_scalar(
                "SELECT provider FROM oauth_connections WHERE user_id = ? AND provider = 'whoop' AND status = 'active'",
            )
            .bind(user_id)
            .fetch_optional(db)
            .await
            .unwrap_or(None);

            let mut any_ok = false;
            let mut last_err: Option<anyhow::Error> = None;

            if has_gh.is_some() || has_whoop.is_none() {
                match sync_google_health_for_user(db, http, master_key, user_id).await {
                    Ok(_) => {
                        any_ok = true;
                        if let Some(cfg) = convex {
                            let client = ConvexClient { http, config: cfg };
                            let _ = client
                                .report_connection_status(
                                    user_id.0,
                                    "google_health",
                                    "connected",
                                    Some(chrono::Utc::now().timestamp_millis()),
                                    None,
                                )
                                .await;
                        }
                    }
                    Err(err) => {
                        if has_gh.is_some()
                            && let Some(cfg) = convex
                        {
                            let client = ConvexClient { http, config: cfg };
                            let _ = client
                                .report_connection_status(
                                    user_id.0,
                                    "google_health",
                                    "connected",
                                    None,
                                    Some(&err.to_string()),
                                )
                                .await;
                        }
                        last_err = Some(err);
                    }
                }
            }

            if has_whoop.is_some() {
                match crate::providers::whoop::sync_whoop_for_user(db, http, master_key, user_id).await {
                    Ok(_) => {
                        any_ok = true;
                        if let Some(cfg) = convex {
                            let client = ConvexClient { http, config: cfg };
                            let _ = client
                                .report_connection_status(
                                    user_id.0,
                                    "whoop",
                                    "connected",
                                    Some(chrono::Utc::now().timestamp_millis()),
                                    None,
                                )
                                .await;
                        }
                    }
                    Err(err) => {
                        if let Some(cfg) = convex {
                            let client = ConvexClient { http, config: cfg };
                            let _ = client
                                .report_connection_status(
                                    user_id.0,
                                    "whoop",
                                    "connected",
                                    None,
                                    Some(&err.to_string()),
                                )
                                .await;
                        }
                        last_err = Some(err);
                    }
                }
            }

            if any_ok {
                let tz_name = user_timezone(db, user_id).await?;
                let today_str = local_date_for_tz(chrono::Utc::now(), &tz_name)
                    .format("%Y-%m-%d")
                    .to_string();
                if let Ok(true) = crate::workout::maybe_reanchor_on_weight_change(
                    db,
                    user_id,
                    &today_str,
                    chrono::Utc::now().timestamp_millis(),
                )
                .await
                    && let Some(cfg) = convex
                {
                    let _ = push_user_workout_settings_to_convex(db, http, cfg, user_id).await;
                }
                if let Some(cfg) = convex {
                    push_user_recent_summaries(db, http, cfg, user_id, 7).await?;
                }
            } else if let Some(err) = last_err {
                return Err(err);
            }
        }
        "disconnect_provider" => {
            let provider = payload
                .get("provider")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("payload disconnect_provider butuh field provider"))?;
            sqlx::query("DELETE FROM oauth_connections WHERE user_id = ? AND provider = ?")
                .bind(user_id)
                .bind(provider)
                .execute(db)
                .await?;
            if let Some(cfg) = convex {
                let client = ConvexClient { http, config: cfg };
                let _ = client
                    .report_connection_status(user_id.0, provider, "disconnected", None, None)
                    .await;
            }
        }
        "delete_user_data" => {
            let confirmed = payload
                .get("confirmed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !confirmed {
                bail!("delete_user_data ditolak: membutuhkan confirmed=true dari pengguna");
            }
            sqlx::query("DELETE FROM users WHERE user_id = ?")
                .bind(user_id)
                .execute(db)
                .await?;
            if let Some(cfg) = convex {
                let client = ConvexClient { http, config: cfg };
                let _ = client.delete_user_cloud_data(user_id.0).await;
            }
        }
        "refresh_config" => {
            // Config disinkronkan lewat fetch_settings_since
        }
        "log_water" => {
            let ml = payload
                .get("ml")
                .and_then(|v| v.as_f64())
                .ok_or_else(|| anyhow::anyhow!("payload log_water butuh field ml"))?;
            let _ = crate::db::log_water(db, user_id, &format!("{ml}")).await?;
            if let Some(cfg) = convex {
                let _ = push_user_today_summary(db, http, cfg, user_id).await;
            }
        }
        "log_weight" => {
            let kg = payload
                .get("kg")
                .and_then(|v| v.as_f64())
                .ok_or_else(|| anyhow::anyhow!("payload log_weight butuh field kg"))?;
            let _ = crate::db::log_weight(db, user_id, &format!("{kg}")).await?;
            if let Some(cfg) = convex {
                let _ = push_user_workout_settings_to_convex(db, http, cfg, user_id).await;
                let _ = push_user_today_summary(db, http, cfg, user_id).await;
            }
        }
        "log_workout_session" => {
            let tz_name = user_timezone(db, user_id).await?;
            let default_today = local_date_for_tz(chrono::Utc::now(), &tz_name)
                .format("%Y-%m-%d")
                .to_string();
            let local_date = payload
                .get("localDate")
                .and_then(|v| v.as_str())
                .unwrap_or(&default_today);
            let readiness = payload
                .get("readiness")
                .and_then(|v| v.as_str())
                .map(crate::workout::ReadinessChoice::from_str_lossy);
            let completed = payload.get("completed").and_then(|v| v.as_bool());
            let _ = crate::workout::set_session_status_or_readiness(
                db,
                user_id,
                local_date,
                readiness,
                completed,
                "web",
                chrono::Utc::now().timestamp_millis(),
            )
            .await?;
            if let Some(cfg) = convex {
                let summary = recompute_daily_summary(db, user_id, local_date).await?;
                let client = ConvexClient { http, config: cfg };
                let _ = client.push_daily_summary(&summary).await;
            }
        }
        "log_musculo_session" => {
            let tz_name = user_timezone(db, user_id).await?;
            let default_today = local_date_for_tz(chrono::Utc::now(), &tz_name)
                .format("%Y-%m-%d")
                .to_string();
            let local_date = payload
                .get("localDate")
                .and_then(|v| v.as_str())
                .unwrap_or(&default_today)
                .to_owned();
            let now_ms = chrono::Utc::now().timestamp_millis();
            if payload.get("reset").and_then(|v| v.as_bool()) == Some(true) {
                crate::workout::musculo::delete_musculo_log(db, user_id, &local_date).await?;
            } else {
                let mut input: crate::workout::musculo::MusculoLogInput =
                    serde_json::from_value(payload.clone())
                        .context("payload log_musculo_session tidak valid")?;
                input.local_date = local_date.clone();
                let _ = crate::workout::musculo::upsert_musculo_log(db, user_id, input, now_ms)
                    .await?;
            }
            if let Some(cfg) = convex {
                let summary = recompute_daily_summary(db, user_id, &local_date).await?;
                let client = ConvexClient { http, config: cfg };
                let _ = client.push_daily_summary(&summary).await;
            }
        }
        "import_wearable_rows" => {
            let provider = payload
                .get("provider")
                .and_then(|v| v.as_str())
                .unwrap_or("garmin_agg");
            let tz_name = user_timezone(db, user_id).await?;
            let now_ms = chrono::Utc::now().timestamp_millis();
            if let Some(rows) = payload.get("rows").and_then(|v| v.as_array()) {
                for r in rows {
                    let Some(d) = r.get("localDate").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    if let Some(steps) = r.get("steps").and_then(|v| v.as_i64()) {
                        let _ = sqlx::query(
                            "INSERT INTO activity_records (user_id, provider, source_id, local_date, tz, steps, synced_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?)
                             ON CONFLICT(user_id, provider, source_id) DO UPDATE SET
                                steps = excluded.steps, synced_at = excluded.synced_at",
                        )
                        .bind(user_id)
                        .bind(provider)
                        .bind(format!("csv-{d}"))
                        .bind(d)
                        .bind(&tz_name)
                        .bind(steps)
                        .bind(now_ms)
                        .execute(db)
                        .await;
                    }
                    if let Some(sleep_min) = r.get("sleepMinutes").and_then(|v| v.as_i64())
                        && sleep_min > 0
                    {
                        let _ = sqlx::query(
                            "INSERT INTO sleep_records (user_id, provider, source_id, start_at, end_at, duration_minutes, synced_at, local_date, tz)
                             VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?)
                             ON CONFLICT(user_id, provider, source_id) DO UPDATE SET
                                duration_minutes = excluded.duration_minutes, synced_at = excluded.synced_at",
                        )
                        .bind(user_id)
                        .bind(provider)
                        .bind(format!("csv-sleep-{d}"))
                        .bind(sleep_min)
                        .bind(now_ms)
                        .bind(d)
                        .bind(&tz_name)
                        .execute(db)
                        .await;
                    }
                    if let Some(kg) = r.get("weightKg").and_then(|v| v.as_f64())
                        && (20.0..=300.0).contains(&kg)
                    {
                        let rec_ms = chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d")
                            .ok()
                            .and_then(|nd| nd.and_hms_opt(7, 0, 0))
                            .map(|ndt| ndt.and_utc().timestamp_millis())
                            .unwrap_or(now_ms);
                        let _ = sqlx::query(
                            "INSERT INTO weight_logs (user_id, weight_kg, provider, source_id, recorded_at, local_date, tz)
                             VALUES (?, ?, ?, ?, ?, ?, ?)
                             ON CONFLICT(user_id, provider, source_id) DO UPDATE SET
                                weight_kg = excluded.weight_kg",
                        )
                        .bind(user_id)
                        .bind(kg)
                        .bind(provider)
                        .bind(format!("csv-weight-{d}"))
                        .bind(rec_ms)
                        .bind(d)
                        .bind(&tz_name)
                        .execute(db)
                        .await;
                    }
                    let azm = r.get("activeZoneMinutes").and_then(|v| v.as_i64()).unwrap_or(0);
                    let act_kcal = r.get("activityCaloriesKcal").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if azm > 0 || act_kcal > 0.0 {
                        let _ = crate::db::upsert_activity_intensity(
                            db, user_id, provider, d, 0, azm, 0, azm, act_kcal, None, now_ms,
                        )
                        .await;
                    }
                }
                let today_str = local_date_for_tz(chrono::Utc::now(), &tz_name)
                    .format("%Y-%m-%d")
                    .to_string();
                let _ = crate::workout::maybe_reanchor_on_weight_change(db, user_id, &today_str, now_ms).await;
            }
        }
        "validate_secret" => {
            let Some(cfg) = convex else {
                bail!("validate_secret butuh koneksi Convex");
            };
            let Some(asym) = asymmetric_key else {
                bail!("asymmetric private key belum dikonfigurasi di VPS");
            };
            let client = ConvexClient { http, config: cfg };
            let pending = client.fetch_pending_secrets(cmd.local_user_id).await?;
            for secret in pending {
                match asym.unseal_b64(&secret.ciphertext_b64) {
                    Ok(plain_key) => match validate_gemini_api_key(http, &plain_key).await {
                        Ok(()) => {
                            if let Some(mk) = master_key {
                                let aad = format!("{}:{}", secret.local_user_id, secret.kind);
                                let (ct, nonce) = mk.encrypt(&plain_key, &aad)?;
                                sqlx::query(
                                    "INSERT INTO user_secrets (user_id, kind, secret_enc, nonce, key_version)
                                     VALUES (?, ?, ?, ?, ?)
                                     ON CONFLICT(user_id, kind) DO UPDATE SET
                                        secret_enc = excluded.secret_enc,
                                        nonce = excluded.nonce,
                                        key_version = excluded.key_version,
                                        updated_at = CAST(unixepoch('now') * 1000 AS INTEGER)",
                                )
                                .bind(secret.local_user_id)
                                .bind(&secret.kind)
                                .bind(ct)
                                .bind(nonce)
                                .bind(mk.version)
                                .execute(db)
                                .await?;
                            }
                            client.report_secret_status(&secret.id, "valid", None).await?;
                        }
                        Err(err) => {
                            client
                                .report_secret_status(&secret.id, "invalid", Some(&err.to_string()))
                                .await?;
                        }
                    },
                    Err(err) => {
                        client
                            .report_secret_status(&secret.id, "invalid", Some(&err.to_string()))
                            .await?;
                    }
                }
            }
        }
        _ => unreachable!(),
    }
    Ok(())
}

pub async fn push_user_today_summary(
    db: &SqlitePool,
    http: &reqwest::Client,
    cfg: &ConvexWorkerConfig,
    user_id: UserId,
) -> Result<()> {
    let tz_name = user_timezone(db, user_id).await?;
    let today = local_date_for_tz(chrono::Utc::now(), &tz_name)
        .format("%Y-%m-%d")
        .to_string();
    let summary = recompute_daily_summary(db, user_id, &today).await?;
    let client = ConvexClient { http, config: cfg };
    client.push_daily_summary(&summary).await?;
    Ok(())
}

pub async fn push_user_recent_summaries(
    db: &SqlitePool,
    http: &reqwest::Client,
    cfg: &ConvexWorkerConfig,
    user_id: UserId,
    days: i64,
) -> Result<()> {
    let tz_name = user_timezone(db, user_id).await?;
    let today_date = local_date_for_tz(chrono::Utc::now(), &tz_name);
    let today = today_date.format("%Y-%m-%d").to_string();
    let since_date = (today_date - chrono::Duration::days(days.max(1)))
        .format("%Y-%m-%d")
        .to_string();

    let mut dates: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT local_date FROM (
            SELECT local_date FROM sleep_records WHERE user_id = ? AND local_date >= ?
            UNION
            SELECT local_date FROM weight_logs WHERE user_id = ? AND local_date >= ?
            UNION
            SELECT local_date FROM activity_records WHERE user_id = ? AND local_date >= ?
            UNION
            SELECT local_date FROM activity_intensity_daily WHERE user_id = ? AND local_date >= ?
            UNION
            SELECT local_date FROM meals WHERE user_id = ? AND status = 'confirmed' AND local_date >= ?
            UNION
            SELECT local_date FROM hydration_logs WHERE user_id = ? AND local_date >= ?
            UNION
            SELECT local_date FROM workout_adherence_logs WHERE user_id = ? AND local_date >= ?
         )
         ORDER BY local_date ASC",
    )
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .bind(user_id)
    .bind(&since_date)
    .fetch_all(db)
    .await?;

    if !dates.iter().any(|d| d == &today) {
        dates.push(today);
    }

    let client = ConvexClient { http, config: cfg };
    for d in dates {
        let summary = recompute_daily_summary(db, user_id, &d).await?;
        client.push_daily_summary(&summary).await?;
    }
    Ok(())
}

pub async fn sync_settings_to_sqlite(
    db: &SqlitePool,
    items: &[RemoteSettings],
) -> Result<i64> {
    let mut max_updated = 0_i64;
    for s in items {
        if s.updated_at > max_updated {
            max_updated = s.updated_at;
        }
        let mut tx = db.begin().await?;
        sqlx::query(
            "UPDATE users
             SET timezone = ?,
                 daily_report_enabled = ?,
                 daily_report_hour = ?,
                 quiet_hours_start = ?,
                 quiet_hours_end = ?
             WHERE user_id = ?",
        )
        .bind(&s.timezone)
        .bind(if s.daily_report_enabled { 1_i64 } else { 0_i64 })
        .bind(s.daily_report_hour)
        .bind(s.quiet_hours_start)
        .bind(s.quiet_hours_end)
        .bind(s.local_user_id)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO user_targets (user_id, target_calories, target_protein_grams, target_water_ml)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
                target_calories = excluded.target_calories,
                target_protein_grams = excluded.target_protein_grams,
                target_water_ml = excluded.target_water_ml,
                updated_at = CAST(unixepoch('now') * 1000 AS INTEGER)",
        )
        .bind(s.local_user_id)
        .bind(s.target_calories)
        .bind(s.target_protein_grams)
        .bind(s.target_water_ml)
        .execute(&mut *tx)
        .await?;

        if !s.source_priorities.is_empty() {
            sqlx::query("DELETE FROM source_priorities WHERE user_id = ?")
                .bind(s.local_user_id)
                .execute(&mut *tx)
                .await?;
            for p in &s.source_priorities {
                sqlx::query(
                    "INSERT INTO source_priorities (user_id, metric, provider, rank)
                     VALUES (?, ?, ?, ?)",
                )
                .bind(s.local_user_id)
                .bind(&p.metric)
                .bind(&p.provider)
                .bind(p.rank)
                .execute(&mut *tx)
                .await?;
            }
        }

        if s.workout_program_enabled.is_some()
            || s.is_admin.unwrap_or(false)
            || s.running_familiar.is_some()
        {
            let enabled = s.workout_program_enabled.unwrap_or(false);
            let mode = s
                .workout_program_mode
                .as_deref()
                .map(crate::workout::WorkoutMode::from_str_lossy)
                .unwrap_or(crate::workout::WorkoutMode::Hybrid);
            let eq = s
                .workout_equipment
                .as_deref()
                .map(crate::workout::EquipmentProfile::from_str_lossy)
                .unwrap_or(crate::workout::EquipmentProfile::Gym);
            let days = s.workout_days_per_week.unwrap_or(4).clamp(2, 6);
            let low_imp = s.workout_prefer_low_impact.unwrap_or(false);
            let prot_mult = s.workout_protein_per_kg.unwrap_or(1.6).clamp(1.4, 2.2);
            let musculo_admin = if s.is_admin.unwrap_or(false) { 1_i64 } else { 0_i64 };
            let running_fam = s.running_familiar.map(|b| if b { 1_i64 } else { 0_i64 });

            sqlx::query(
                "INSERT INTO user_workout_settings (
                    user_id, enabled, mode, equipment, days_per_week, prefer_low_impact,
                    protein_g_per_kg, anchor_weight_kg, manual_calories_backup,
                    manual_protein_backup, manual_water_backup, musculo_admin_mode,
                    running_familiar, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, 0), ?)
                 ON CONFLICT(user_id) DO UPDATE SET
                    enabled = CASE WHEN ? IS NOT NULL THEN excluded.enabled ELSE user_workout_settings.enabled END,
                    mode = excluded.mode,
                    equipment = excluded.equipment,
                    days_per_week = excluded.days_per_week,
                    prefer_low_impact = excluded.prefer_low_impact,
                    protein_g_per_kg = excluded.protein_g_per_kg,
                    anchor_weight_kg = COALESCE(excluded.anchor_weight_kg, user_workout_settings.anchor_weight_kg),
                    manual_calories_backup = COALESCE(excluded.manual_calories_backup, user_workout_settings.manual_calories_backup),
                    manual_protein_backup = COALESCE(excluded.manual_protein_backup, user_workout_settings.manual_protein_backup),
                    manual_water_backup = COALESCE(excluded.manual_water_backup, user_workout_settings.manual_water_backup),
                    musculo_admin_mode = MAX(user_workout_settings.musculo_admin_mode, excluded.musculo_admin_mode),
                    running_familiar = COALESCE(?, user_workout_settings.running_familiar),
                    updated_at = excluded.updated_at",
            )
            .bind(s.local_user_id)
            .bind(if enabled { 1_i64 } else { 0_i64 })
            .bind(mode.as_str())
            .bind(eq.as_str())
            .bind(days)
            .bind(if low_imp { 1_i64 } else { 0_i64 })
            .bind(prot_mult)
            .bind(s.anchor_weight_kg)
            .bind(s.manual_calories_backup)
            .bind(s.manual_protein_backup)
            .bind(s.manual_water_backup)
            .bind(musculo_admin)
            .bind(running_fam)
            .bind(s.updated_at)
            .bind(s.workout_program_enabled.map(|b| if b { 1_i64 } else { 0_i64 }))
            .bind(running_fam)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
    }
    Ok(max_updated)
}

pub async fn push_user_workout_settings_to_convex(
    db: &SqlitePool,
    http: &reqwest::Client,
    cfg: &ConvexWorkerConfig,
    user_id: UserId,
) -> Result<()> {
    let ws = crate::workout::load_workout_settings(db, user_id).await?;
    let targets: (Option<f64>, Option<f64>, Option<i64>) = sqlx::query_as(
        "SELECT target_calories, target_protein_grams, target_water_ml FROM user_targets WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?
    .unwrap_or((None, None, None));
    let client = ConvexClient { http, config: cfg };
    client.push_workout_settings(user_id.0, &ws, targets).await?;
    Ok(())
}

pub fn current_rss_bytes() -> u64 {
    #[cfg(target_os = "linux")]
    {
        if let Ok(statm) = fs::read_to_string("/proc/self/statm")
            && let Some(pages_str) = statm.split_whitespace().nth(1)
            && let Ok(pages) = pages_str.parse::<u64>()
        {
            return pages * 4096;
        }
    }
    0
}
