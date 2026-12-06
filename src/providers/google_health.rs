use anyhow::{Context, Result, anyhow};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use sqlx::SqlitePool;

use crate::{
    config::google_health_oauth_config,
    crypto::MasterKey,
    db::{load_oauth_tokens_with_fallback, user_timezone},
    domain::{UserId, hour_in_tz, local_date_for_tz, parse_tz},
    providers::{
        BoxFuture, CanonicalRecord, FetchPage, Metric, WearableProvider, get_sync_cursor,
        record_sync_success, upsert_records,
    },
};

pub struct GoogleHealthProvider<'a> {
    pub http: &'a reqwest::Client,
}

impl<'a> WearableProvider for GoogleHealthProvider<'a> {
    fn id(&self) -> &'static str {
        "google_health"
    }

    fn metrics(&self) -> &'static [Metric] {
        &[Metric::Weight, Metric::Sleep, Metric::Steps]
    }

    fn fetch_since<'b>(
        &'b self,
        access_token: &'b str,
        metric: Metric,
        _cursor: Option<&'b str>,
        tz_name: &'b str,
    ) -> BoxFuture<'b, Result<FetchPage>> {
        Box::pin(async move {
            let now_utc = Utc::now();
            match metric {
                Metric::Weight => {
                    let payload = fetch_google_health_json(
                        self.http,
                        access_token,
                        "https://health.googleapis.com/v4/users/me/dataTypes/weight/dataPoints?pageSize=10",
                    )
                    .await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let records = parse_google_health_weight_points(&payload)
                        .into_iter()
                        .map(|(id, kg, recorded_at)| CanonicalRecord::Weight {
                            source_id: Some(id),
                            weight_kg: kg,
                            recorded_at,
                            raw_json: raw.clone(),
                        })
                        .collect();
                    let next_cursor = payload
                        .get("nextPageToken")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned);
                    Ok(FetchPage { records, next_cursor })
                }
                Metric::Sleep => {
                    let payload = fetch_google_health_json(
                        self.http,
                        access_token,
                        "https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints?pageSize=10",
                    )
                    .await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let records = parse_google_health_sleep_points(&payload)
                        .into_iter()
                        .map(|(id, start_at, end_at, duration_minutes)| CanonicalRecord::Sleep {
                            source_id: id,
                            start_at,
                            end_at,
                            duration_minutes,
                            raw_json: raw.clone(),
                        })
                        .collect();
                    let next_cursor = payload
                        .get("nextPageToken")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned);
                    Ok(FetchPage { records, next_cursor })
                }
                Metric::Steps => {
                    let today_local = local_date_for_tz(now_utc, tz_name);
                    let today_str = today_local.format("%Y-%m-%d").to_string();
                    let mut url = reqwest::Url::parse(
                        "https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints",
                    )?;
                    url.query_pairs_mut()
                        .append_pair("pageSize", "1000")
                        .append_pair(
                            "filter",
                            &format!("steps.interval.civil_start_time >= \"{today_str}T00:00:00\""),
                        );
                    let payload = fetch_google_health_json(
                        self.http,
                        access_token,
                        url.as_str(),
                    )
                    .await?;
                    let steps = parse_google_health_steps_today(&payload, today_local, tz_name);
                    let raw = serde_json::to_string(&payload).ok();
                    Ok(FetchPage {
                        records: vec![CanonicalRecord::Steps {
                            source_id: today_str.clone(),
                            local_date: today_str,
                            steps,
                            raw_json: raw,
                        }],
                        next_cursor: None,
                    })
                }
            }
        })
    }
}

pub const GOOGLE_HEALTH_SCOPES: &str = "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly https://www.googleapis.com/auth/googlehealth.sleep.readonly https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly";

#[derive(Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

pub fn build_google_auth_url(client_id: &str, redirect_uri: &str) -> Result<String> {
    let mut url = reqwest::Url::parse("https://accounts.google.com/o/oauth2/v2/auth")?;
    url.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", GOOGLE_HEALTH_SCOPES)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    Ok(url.to_string())
}

pub fn extract_oauth_code(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(url) = reqwest::Url::parse(trimmed) {
        return url
            .query_pairs()
            .find(|(k, _)| k == "code")
            .map(|(_, v)| v.into_owned())
            .filter(|v| !v.is_empty());
    }
    Some(trimmed.to_owned())
}

pub async fn handle_connect_health(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    user_id: UserId,
    arg: &str,
) -> Result<String> {
    let Some((client_id, client_secret, redirect_uri)) = google_health_oauth_config() else {
        return Ok("Integrasi Google Health belum dikonfigurasi di server (GOOGLE_HEALTH_CLIENT_ID / GOOGLE_HEALTH_CLIENT_SECRET belum diisi).".into());
    };
    let Some(code) = extract_oauth_code(arg) else {
        let auth_url = build_google_auth_url(&client_id, &redirect_uri)?;
        return Ok(format!(
            "Buka tautan berikut di browser untuk menghubungkan Google Health / Fitbit:\n\n{auth_url}\n\nSetelah menyetujui, salin kode (atau URL redirect localhost) lalu kirim:\n/connect_health <kode_atau_url>"
        ));
    };

    let mut body = reqwest::Url::parse("http://localhost")?;
    body.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &client_secret)
        .append_pair("code", &code)
        .append_pair("grant_type", "authorization_code")
        .append_pair("redirect_uri", &redirect_uri);
    let form_body = body.query().unwrap_or_default().to_owned();

    let token_resp = http
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await?;
    if !token_resp.status().is_success() {
        let status = token_resp.status();
        let err_body = token_resp.text().await.unwrap_or_default();
        log::error!("Google OAuth token exchange failed: {status} {err_body}");
        return Ok(format!(
            "Gagal menukar kode OAuth Google ({status}). Pastikan kode belum kedaluwarsa dan Client ID/Secret benar, lalu ulangi /connect_health."
        ));
    }
    let token: GoogleTokenResponse = token_resp.json().await?;

    let refresh_token = token
        .refresh_token
        .context("Google tidak mengembalikan refresh_token; ulangi persetujuan dengan prompt=consent")?;
    let now_ms = Utc::now().timestamp_millis();
    let expires_at = now_ms + token.expires_in.unwrap_or(3600) * 1000;

    if let Some(key) = master_key {
        let aad_access = format!("{}:google_health:access_token", user_id.0);
        let aad_refresh = format!("{}:google_health:refresh_token", user_id.0);
        let (ct_acc, nonce_acc) = key.encrypt(&token.access_token, &aad_access)?;
        let (ct_ref, nonce_ref) = key.encrypt(&refresh_token, &aad_refresh)?;
        sqlx::query(
            "INSERT INTO oauth_connections (
                user_id, provider, access_token_enc, refresh_token_enc,
                nonce_access, nonce_refresh, key_version, expires_at
             ) VALUES (?, 'google_health', ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id, provider) DO UPDATE SET
                access_token_enc = excluded.access_token_enc,
                refresh_token_enc = excluded.refresh_token_enc,
                nonce_access = excluded.nonce_access,
                nonce_refresh = excluded.nonce_refresh,
                key_version = excluded.key_version,
                legacy_access_token = NULL,
                legacy_refresh_token = NULL,
                expires_at = excluded.expires_at,
                status = 'active'",
        )
        .bind(user_id)
        .bind(ct_acc)
        .bind(ct_ref)
        .bind(nonce_acc)
        .bind(nonce_ref)
        .bind(key.version)
        .bind(expires_at)
        .execute(db)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO oauth_connections (user_id, provider, legacy_access_token, legacy_refresh_token, expires_at) \
             VALUES (?, 'google_health', ?, ?, ?) \
             ON CONFLICT(user_id, provider) DO UPDATE SET \
             legacy_access_token = excluded.legacy_access_token, legacy_refresh_token = excluded.legacy_refresh_token, \
             access_token_enc = NULL, refresh_token_enc = NULL, nonce_access = NULL, nonce_refresh = NULL, \
             expires_at = excluded.expires_at, status = 'active'",
        )
        .bind(user_id)
        .bind(&token.access_token)
        .bind(&refresh_token)
        .bind(expires_at)
        .execute(db)
        .await?;
    }

    let sync_msg = match sync_google_health_for_user(db, http, master_key, user_id).await {
        Ok(msg) => msg,
        Err(err) => {
            log::error!("Initial Google Health sync failed: {err:#}");
            "Token tersimpan, tetapi sinkronisasi awal gagal. Coba /sync_health sebentar lagi.".to_owned()
        }
    };
    Ok(format!("Google Health terhubung!\n{sync_msg}"))
}

pub async fn ensure_google_access_token(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    user_id: UserId,
) -> Result<Option<String>> {
    let Some(tokens) = load_oauth_tokens_with_fallback(db, user_id, "google_health", |ct, nonce, aad| {
        let key = master_key
            .ok_or_else(|| anyhow!("master key diperlukan untuk mendekripsi token OAuth"))?;
        key.decrypt(ct, nonce, aad)
    })
    .await?
    else {
        return Ok(None);
    };
    let now_ms = Utc::now().timestamp_millis();
    if tokens.expires_at > now_ms + 60_000 {
        return Ok(Some(tokens.access_token));
    }
    let Some((client_id, client_secret, _)) = google_health_oauth_config() else {
        return Ok(None);
    };
    let mut body = reqwest::Url::parse("http://localhost")?;
    body.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &client_secret)
        .append_pair("refresh_token", &tokens.refresh_token)
        .append_pair("grant_type", "refresh_token");
    let form_body = body.query().unwrap_or_default().to_owned();

    let refreshed: GoogleTokenResponse = http
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let new_expires = now_ms + refreshed.expires_in.unwrap_or(3600) * 1000;
    if let Some(key) = master_key {
        let aad = format!("{}:google_health:access_token", user_id.0);
        let (ct, nonce) = key.encrypt(&refreshed.access_token, &aad)?;
        sqlx::query(
            "UPDATE oauth_connections
             SET access_token_enc = ?, nonce_access = ?, key_version = ?, legacy_access_token = NULL, expires_at = ?
             WHERE user_id = ? AND provider = 'google_health'",
        )
        .bind(ct)
        .bind(nonce)
        .bind(key.version)
        .bind(new_expires)
        .bind(user_id)
        .execute(db)
        .await?;
    } else {
        sqlx::query(
            "UPDATE oauth_connections SET legacy_access_token = ?, access_token_enc = NULL, nonce_access = NULL, expires_at = ? \
             WHERE user_id = ? AND provider = 'google_health'",
        )
        .bind(&refreshed.access_token)
        .bind(new_expires)
        .bind(user_id)
        .execute(db)
        .await?;
    }
    Ok(Some(refreshed.access_token))
}

pub fn parse_google_health_weight_points(payload: &serde_json::Value) -> Vec<(String, f64, i64)> {
    let mut out = Vec::new();
    let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
        return out;
    };
    for p in points {
        let id = p.get("name").and_then(|v| v.as_str()).unwrap_or_default().to_owned();
        let weight = p.pointer("/weight/weight/grams")
            .and_then(|v| v.as_f64())
            .map(|g| g / 1000.0)
            .or_else(|| p.pointer("/weight/weight/kilograms").and_then(|v| v.as_f64()));
        let time_str = p
            .pointer("/weight/sampleTime/physicalTime")
            .or_else(|| p.pointer("/weight/time"))
            .and_then(|v| v.as_str());
        if let (Some(kg), Some(ts)) = (weight, time_str)
            && !id.is_empty()
            && let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts)
        {
            out.push((id, kg, dt.timestamp_millis()));
        }
    }
    out
}

pub fn parse_google_health_sleep_points(payload: &serde_json::Value) -> Vec<(String, i64, i64, i64)> {
    let mut out = Vec::new();
    let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
        return out;
    };
    for p in points {
        let id = p.get("name").and_then(|v| v.as_str()).unwrap_or_default().to_owned();
        let start_str = p.pointer("/sleep/interval/startTime").and_then(|v| v.as_str());
        let end_str = p.pointer("/sleep/interval/endTime").and_then(|v| v.as_str());
        if let (Some(s), Some(e)) = (start_str, end_str)
            && !id.is_empty()
            && let (Ok(sdt), Ok(edt)) = (
                chrono::DateTime::parse_from_rfc3339(s),
                chrono::DateTime::parse_from_rfc3339(e),
            )
        {
            let mins = ((edt.timestamp_millis() - sdt.timestamp_millis()) / 60_000).max(0);
            out.push((id, sdt.timestamp_millis(), edt.timestamp_millis(), mins));
        }
    }
    out
}

pub fn parse_google_health_steps_today(
    payload: &serde_json::Value,
    today_local: NaiveDate,
    tz_name: &str,
) -> i64 {
    let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
        return 0;
    };
    let tz = parse_tz(tz_name);
    let today_prefix = today_local.format("%Y-%m-%d").to_string();
    let mut total = 0_i64;
    for p in points {
        let count = p.pointer("/steps/count").and_then(|v| v.as_i64()).unwrap_or(0);
        if let Some(civil) = p
            .pointer("/steps/interval/civilStartTime")
            .and_then(|v| v.as_str())
        {
            if civil.starts_with(&today_prefix) {
                total += count;
            }
            continue;
        }
        let start_str = p.pointer("/steps/interval/startTime").and_then(|v| v.as_str());
        if let Some(s) = start_str
            && let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s)
            && dt.with_timezone(&tz).date_naive() == today_local
        {
            total += count;
        }
    }
    total
}

async fn fetch_google_health_json(
    http: &reqwest::Client,
    token: &str,
    url: &str,
) -> Result<serde_json::Value> {
    let resp = http.get(url).bearer_auth(token).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!("Google Health API {url} returned {status}: {body}"));
    }
    Ok(resp.json().await?)
}

pub async fn sync_google_health_for_user(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    user_id: UserId,
) -> Result<String> {
    let Some(token) = ensure_google_access_token(db, http, master_key, user_id).await? else {
        return Ok("Google Health belum terhubung. Gunakan /connect_health terlebih dahulu.".into());
    };
    let now_ms = Utc::now().timestamp_millis();
    let tz_name = user_timezone(db, user_id).await?;
    let provider = GoogleHealthProvider { http };

    let mut weight_added = 0_usize;
    let mut sleep_added = 0_usize;
    let mut steps_today = 0_i64;

    for &metric in provider.metrics() {
        let cursor = get_sync_cursor(db, user_id, provider.id(), metric).await?;
        let page = provider
            .fetch_since(&token, metric, cursor.as_deref(), &tz_name)
            .await?;
        let summary = upsert_records(db, user_id, provider.id(), &tz_name, &page.records, now_ms).await?;
        weight_added += summary.weight_added;
        sleep_added += summary.sleep_added;
        if let Some(steps) = summary.steps_today {
            steps_today = steps;
        }
        record_sync_success(
            db,
            user_id,
            provider.id(),
            metric,
            page.next_cursor.as_deref(),
            now_ms,
        )
        .await?;
    }

    sqlx::query(
        "UPDATE oauth_connections SET last_synced_at = ?, last_sync_status = 'ok' \
         WHERE user_id = ? AND provider = 'google_health'",
    )
    .bind(now_ms)
    .bind(user_id)
    .execute(db)
    .await?;

    Ok(format!(
        "Sinkronisasi selesai: +{weight_added} berat badan baru, +{sleep_added} sesi tidur baru, langkah hari ini: {steps_today}."
    ))
}

pub async fn maybe_background_sync_google_health(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) {
    let Ok(last_synced) = sqlx::query_scalar::<_, Option<i64>>(
        "SELECT last_synced_at FROM oauth_connections WHERE user_id = ? AND provider = 'google_health'",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
    else {
        return;
    };
    let Some(last_synced_opt) = last_synced else {
        return;
    };
    let tz_name = user_timezone(db, user_id).await.unwrap_or_else(|_| "Asia/Jakarta".to_owned());
    let hour = hour_in_tz(now_utc, &tz_name);
    let interval_ms = if (5..=7).contains(&hour) {
        15 * 60 * 1000
    } else {
        60 * 60 * 1000
    };
    let now_ms = now_utc.timestamp_millis();
    let due = last_synced_opt.is_none_or(|ts| now_ms - ts >= interval_ms);
    if due && let Err(err) = sync_google_health_for_user(db, http, master_key, user_id).await {
        let _ = err;
        log::warn!("background google health sync failed for user {user_id}");
    }
}
