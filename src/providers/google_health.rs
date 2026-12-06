use anyhow::{Context, Result, anyhow};
use chrono::{DateTime, Duration, FixedOffset, NaiveDate, NaiveDateTime, TimeZone, Utc};
use chrono_tz::Tz;
use serde::Deserialize;
use sqlx::SqlitePool;

use crate::{
    config::google_health_oauth_config,
    crypto::MasterKey,
    db::{load_oauth_tokens_with_fallback, upsert_activity_intensity, user_timezone},
    domain::{UserId, day_bounds_for_tz, hour_in_tz, local_date_for_tz, parse_tz},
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
                    let since_date = (local_date_for_tz(now_utc, tz_name) - Duration::days(30))
                        .format("%Y-%m-%d")
                        .to_string();
                    let pages = fetch_google_health_pages_with_fallback(
                        self.http,
                        access_token,
                        "https://health.googleapis.com/v4/users/me/dataTypes/weight/dataPoints",
                        Some(&format!(
                            "weight.sample_time.civil_time >= \"{since_date}T00:00:00\""
                        )),
                        100,
                        10,
                    )
                    .await?;
                    let mut records = Vec::new();
                    let mut next_cursor = None;
                    for payload in pages {
                        let raw = serde_json::to_string(&payload).ok();
                        next_cursor = payload
                            .get("nextPageToken")
                            .and_then(|v| v.as_str())
                            .map(str::to_owned);
                        for (id, kg, recorded_at) in
                            parse_google_health_weight_points_with_tz(&payload, tz_name)
                        {
                            records.push(CanonicalRecord::Weight {
                                source_id: Some(id),
                                weight_kg: kg,
                                recorded_at,
                                raw_json: raw.clone(),
                            });
                        }
                    }
                    Ok(FetchPage { records, next_cursor })
                }
                Metric::Sleep => {
                    let since_utc = (now_utc - Duration::days(14)).to_rfc3339();
                    let pages = fetch_google_health_pages_with_fallback(
                        self.http,
                        access_token,
                        "https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints",
                        Some(&format!("sleep.interval.end_time >= \"{since_utc}\"")),
                        100,
                        10,
                    )
                    .await?;
                    let mut records = Vec::new();
                    let mut next_cursor = None;
                    for payload in pages {
                        let raw = serde_json::to_string(&payload).ok();
                        next_cursor = payload
                            .get("nextPageToken")
                            .and_then(|v| v.as_str())
                            .map(str::to_owned);
                        for (id, start_at, end_at, duration_minutes) in
                            parse_google_health_sleep_points_with_tz(&payload, tz_name)
                        {
                            records.push(CanonicalRecord::Sleep {
                                source_id: id,
                                start_at,
                                end_at,
                                duration_minutes,
                                raw_json: raw.clone(),
                            });
                        }
                    }
                    Ok(FetchPage { records, next_cursor })
                }
                Metric::Steps => {
                    let (today_local, start_ms, end_ms) = day_bounds_for_tz(now_utc, tz_name)?;
                    let today_str = today_local.format("%Y-%m-%d").to_string();
                    let tomorrow_str = (today_local + Duration::days(1))
                        .format("%Y-%m-%d")
                        .to_string();
                    let start_utc = Utc
                        .timestamp_millis_opt(start_ms)
                        .single()
                        .unwrap_or(now_utc)
                        .to_rfc3339();
                    let end_utc = Utc
                        .timestamp_millis_opt(end_ms)
                        .single()
                        .unwrap_or(now_utc)
                        .to_rfc3339();
                    let civil_filter = format!(
                        "steps.interval.civil_start_time >= \"{today_str}T00:00:00\" AND steps.interval.civil_start_time < \"{tomorrow_str}T00:00:00\""
                    );
                    let physical_filter = format!(
                        "steps.interval.start_time >= \"{start_utc}\" AND steps.interval.start_time < \"{end_utc}\""
                    );
                    let pages = fetch_google_health_pages_with_candidates(
                        self.http,
                        access_token,
                        "https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints",
                        &[&civil_filter, &physical_filter],
                        1000,
                        20,
                    )
                    .await?;
                    let mut total_steps = 0_i64;
                    let mut last_raw = None;
                    for payload in &pages {
                        total_steps += parse_google_health_steps_today(payload, today_local, tz_name);
                        last_raw = serde_json::to_string(payload).ok();
                    }
                    Ok(FetchPage {
                        records: vec![CanonicalRecord::Steps {
                            source_id: today_str.clone(),
                            local_date: today_str,
                            steps: total_steps,
                            raw_json: last_raw,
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
    if tokens.refresh_token.trim().is_empty() {
        return Err(anyhow!(
            "Refresh token Google Health tidak tersedia; silakan hubungkan ulang Google Health."
        ));
    }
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

fn json_i64(v: &serde_json::Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        .or_else(|| v.as_f64().map(|f| f.round() as i64))
}

fn json_f64(v: &serde_json::Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<f64>().ok()))
}

fn parse_utc_offset(raw: &str) -> Option<FixedOffset> {
    let trimmed = raw.trim();
    if trimmed == "Z" || trimmed == "z" {
        return FixedOffset::east_opt(0);
    }
    if let Some(secs_str) = trimmed.strip_suffix('s')
        && let Ok(secs) = secs_str.parse::<i32>()
    {
        return FixedOffset::east_opt(secs);
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(&format!("2020-01-01T00:00:00{trimmed}")) {
        return Some(*dt.offset());
    }
    None
}

fn parse_google_timestamp_ms(
    rfc3339: Option<&str>,
    civil: Option<&str>,
    utc_offset: Option<&str>,
    tz: Tz,
) -> Option<i64> {
    if let Some(ts) = rfc3339
        && let Ok(dt) = DateTime::parse_from_rfc3339(ts)
    {
        return Some(dt.timestamp_millis());
    }
    let civil_str = civil?;
    if let Ok(dt) = DateTime::parse_from_rfc3339(civil_str) {
        return Some(dt.timestamp_millis());
    }
    let ndt = NaiveDateTime::parse_from_str(civil_str, "%Y-%m-%dT%H:%M:%S%.f")
        .or_else(|_| NaiveDateTime::parse_from_str(civil_str, "%Y-%m-%dT%H:%M:%S"))
        .ok()?;
    if let Some(offset_str) = utc_offset
        && let Some(offset) = parse_utc_offset(offset_str)
        && let Some(dt) = offset.from_local_datetime(&ndt).earliest()
    {
        return Some(dt.timestamp_millis());
    }
    tz.from_local_datetime(&ndt)
        .earliest()
        .map(|dt| dt.timestamp_millis())
}

#[cfg(test)]
pub fn parse_google_health_weight_points(payload: &serde_json::Value) -> Vec<(String, f64, i64)> {
    parse_google_health_weight_points_with_tz(payload, "UTC")
}

pub fn parse_google_health_weight_points_with_tz(
    payload: &serde_json::Value,
    tz_name: &str,
) -> Vec<(String, f64, i64)> {
    let mut out = Vec::new();
    let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
        return out;
    };
    let tz = parse_tz(tz_name);
    for p in points {
        let id = p.get("name").and_then(|v| v.as_str()).unwrap_or_default().to_owned();
        let weight = p
            .pointer("/weight/weightGrams")
            .and_then(json_f64)
            .map(|g| g / 1000.0)
            .or_else(|| {
                p.pointer("/weight/weight/grams")
                    .and_then(json_f64)
                    .map(|g| g / 1000.0)
            })
            .or_else(|| p.pointer("/weight/weight/kilograms").and_then(json_f64))
            .or_else(|| p.pointer("/weight/kilograms").and_then(json_f64));
        let physical_str = p
            .pointer("/weight/sampleTime/physicalTime")
            .or_else(|| p.pointer("/sampleTime/physicalTime"))
            .or_else(|| p.pointer("/weight/time"))
            .or_else(|| p.pointer("/interval/startTime"))
            .or_else(|| p.pointer("/weight/interval/startTime"))
            .and_then(|v| v.as_str());
        let civil_str = p
            .pointer("/weight/sampleTime/civilTime")
            .or_else(|| p.pointer("/sampleTime/civilTime"))
            .and_then(|v| v.as_str());
        let offset_str = p
            .pointer("/weight/sampleTime/utcOffset")
            .or_else(|| p.pointer("/sampleTime/utcOffset"))
            .and_then(|v| v.as_str());
        if let (Some(kg), Some(recorded_at)) = (
            weight,
            parse_google_timestamp_ms(physical_str, civil_str, offset_str, tz),
        ) && !id.is_empty()
        {
            out.push((id, kg, recorded_at));
        }
    }
    out
}

#[cfg(test)]
pub fn parse_google_health_sleep_points(payload: &serde_json::Value) -> Vec<(String, i64, i64, i64)> {
    parse_google_health_sleep_points_with_tz(payload, "UTC")
}

pub fn parse_google_health_sleep_points_with_tz(
    payload: &serde_json::Value,
    tz_name: &str,
) -> Vec<(String, i64, i64, i64)> {
    let mut out = Vec::new();
    let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
        return out;
    };
    let tz = parse_tz(tz_name);
    for p in points {
        let id = p.get("name").and_then(|v| v.as_str()).unwrap_or_default().to_owned();
        let start_str = p
            .pointer("/sleep/interval/startTime")
            .or_else(|| p.pointer("/interval/startTime"))
            .and_then(|v| v.as_str());
        let end_str = p
            .pointer("/sleep/interval/endTime")
            .or_else(|| p.pointer("/interval/endTime"))
            .and_then(|v| v.as_str());
        let civil_start = p
            .pointer("/sleep/interval/civilStartTime")
            .or_else(|| p.pointer("/interval/civilStartTime"))
            .and_then(|v| v.as_str());
        let civil_end = p
            .pointer("/sleep/interval/civilEndTime")
            .or_else(|| p.pointer("/interval/civilEndTime"))
            .and_then(|v| v.as_str());
        let start_offset = p
            .pointer("/sleep/interval/startUtcOffset")
            .or_else(|| p.pointer("/interval/startUtcOffset"))
            .and_then(|v| v.as_str());
        let end_offset = p
            .pointer("/sleep/interval/endUtcOffset")
            .or_else(|| p.pointer("/interval/endUtcOffset"))
            .and_then(|v| v.as_str());

        if let (Some(start_ms), Some(end_ms)) = (
            parse_google_timestamp_ms(start_str, civil_start, start_offset, tz),
            parse_google_timestamp_ms(end_str, civil_end, end_offset, tz),
        ) && !id.is_empty()
        {
            let summary_mins = p
                .pointer("/sleep/summary/minutesAsleep")
                .and_then(json_i64)
                .filter(|&m| m > 0)
                .or_else(|| {
                    p.pointer("/sleep/summary/minutesInSleepPeriod")
                        .and_then(json_i64)
                        .filter(|&m| m > 0)
                });
            let mins = summary_mins.unwrap_or_else(|| ((end_ms - start_ms) / 60_000).max(0));
            out.push((id, start_ms, end_ms, mins));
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
        let count = p.pointer("/steps/count").and_then(json_i64).unwrap_or(0);
        if let Some(civil) = p
            .pointer("/steps/interval/civilStartTime")
            .or_else(|| p.pointer("/interval/civilStartTime"))
            .and_then(|v| v.as_str())
        {
            if civil.starts_with(&today_prefix) {
                total += count;
            }
            continue;
        }
        let start_str = p
            .pointer("/steps/interval/startTime")
            .or_else(|| p.pointer("/interval/startTime"))
            .and_then(|v| v.as_str());
        if let Some(s) = start_str
            && let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s)
            && dt.with_timezone(&tz).date_naive() == today_local
        {
            total += count;
        }
    }
    total
}

async fn fetch_google_health_pages_with_fallback(
    http: &reqwest::Client,
    token: &str,
    base_url: &str,
    filter: Option<&str>,
    page_size: usize,
    max_pages: usize,
) -> Result<Vec<serde_json::Value>> {
    match filter {
        Some(f) => {
            fetch_google_health_pages_with_candidates(http, token, base_url, &[f], page_size, max_pages)
                .await
        }
        None => fetch_google_health_pages(http, token, base_url, None, page_size, max_pages).await,
    }
}

async fn fetch_google_health_pages_with_candidates(
    http: &reqwest::Client,
    token: &str,
    base_url: &str,
    filters: &[&str],
    page_size: usize,
    max_pages: usize,
) -> Result<Vec<serde_json::Value>> {
    for &f in filters {
        match fetch_google_health_pages(http, token, base_url, Some(f), page_size, max_pages).await {
            Ok(pages) => return Ok(pages),
            Err(err) if err.to_string().contains(" 400 ") => {
                log::warn!(
                    "Google Health API rejected filter `{f}` for {base_url}; trying next fallback: {err}"
                );
            }
            Err(err) => return Err(err),
        }
    }
    fetch_google_health_pages(http, token, base_url, None, page_size, max_pages).await
}

async fn fetch_google_health_pages(
    http: &reqwest::Client,
    token: &str,
    base_url: &str,
    filter: Option<&str>,
    page_size: usize,
    max_pages: usize,
) -> Result<Vec<serde_json::Value>> {
    let mut pages = Vec::new();
    let mut page_token: Option<String> = None;
    for _ in 0..max_pages {
        let mut url = reqwest::Url::parse(base_url)?;
        {
            let mut pairs = url.query_pairs_mut();
            pairs.append_pair("pageSize", &page_size.to_string());
            if let Some(f) = filter {
                pairs.append_pair("filter", f);
            }
            if let Some(ref pt) = page_token {
                pairs.append_pair("pageToken", pt);
            }
        }
        let payload = fetch_google_health_json(http, token, url.as_str()).await?;
        let next = payload
            .get("nextPageToken")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        pages.push(payload);
        match next {
            Some(tok) => page_token = Some(tok),
            None => break,
        }
    }
    Ok(pages)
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

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct ExerciseItem {
    pub title: String,
    pub duration_minutes: i64,
    pub calories_kcal: Option<i64>,
    pub intensity: String,
}

pub fn parse_google_health_active_minutes(
    pages: &[serde_json::Value],
    target_date: NaiveDate,
    tz_name: &str,
) -> (i64, i64, i64) {
    let tz = parse_tz(tz_name);
    let mut light = 0_i64;
    let mut moderate = 0_i64;
    let mut vigorous = 0_i64;

    for payload in pages {
        let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
            continue;
        };
        for p in points {
            let start_ms = parse_google_timestamp_ms(
                p.pointer("/activeMinutes/interval/startTime")
                    .or_else(|| p.pointer("/interval/startTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/activeMinutes/interval/civilStartTime")
                    .or_else(|| p.pointer("/interval/civilStartTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/activeMinutes/interval/utcOffset")
                    .or_else(|| p.pointer("/interval/utcOffset"))
                    .and_then(|v| v.as_str()),
                tz,
            );
            let Some(ts) = start_ms else { continue };
            let Some(dt) = chrono::DateTime::from_timestamp_millis(ts) else {
                continue;
            };
            if dt.with_timezone(&tz).date_naive() != target_date {
                continue;
            }
            let level = p
                .pointer("/activeMinutes/activityLevel")
                .or_else(|| p.pointer("/activityLevel"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_uppercase();
            let mins = p
                .pointer("/activeMinutes/activeMinutes")
                .or_else(|| p.pointer("/activeMinutes/minutes"))
                .or_else(|| p.pointer("/activeMinutes/durationMinutes"))
                .and_then(json_f64)
                .map(|v| v.round() as i64)
                .unwrap_or_else(|| {
                    let end_ms = parse_google_timestamp_ms(
                        p.pointer("/activeMinutes/interval/endTime")
                            .or_else(|| p.pointer("/interval/endTime"))
                            .and_then(|v| v.as_str()),
                        p.pointer("/activeMinutes/interval/civilEndTime")
                            .or_else(|| p.pointer("/interval/civilEndTime"))
                            .and_then(|v| v.as_str()),
                        p.pointer("/activeMinutes/interval/utcOffset")
                            .or_else(|| p.pointer("/interval/utcOffset"))
                            .and_then(|v| v.as_str()),
                        tz,
                    );
                    end_ms
                        .map(|e| ((e - ts) / 60_000).max(0))
                        .unwrap_or(0)
                });
            if mins <= 0 {
                continue;
            }
            if level.contains("VIGOROUS") || level.contains("PEAK") || level.contains("CARDIO") {
                vigorous += mins;
            } else if level.contains("MODERATE") || level.contains("FAT_BURN") {
                moderate += mins;
            } else {
                light += mins;
            }
        }
    }
    (light, moderate, vigorous)
}

pub fn parse_google_health_active_zone_minutes(
    pages: &[serde_json::Value],
    target_date: NaiveDate,
    tz_name: &str,
) -> i64 {
    let tz = parse_tz(tz_name);
    let mut total = 0_i64;
    for payload in pages {
        let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
            continue;
        };
        for p in points {
            let start_ms = parse_google_timestamp_ms(
                p.pointer("/activeZoneMinutes/interval/startTime")
                    .or_else(|| p.pointer("/interval/startTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/activeZoneMinutes/interval/civilStartTime")
                    .or_else(|| p.pointer("/interval/civilStartTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/activeZoneMinutes/interval/utcOffset")
                    .or_else(|| p.pointer("/interval/utcOffset"))
                    .and_then(|v| v.as_str()),
                tz,
            );
            let Some(ts) = start_ms else { continue };
            let Some(dt) = chrono::DateTime::from_timestamp_millis(ts) else {
                continue;
            };
            if dt.with_timezone(&tz).date_naive() != target_date {
                continue;
            }
            let azm = p
                .pointer("/activeZoneMinutes/activeZoneMinutes")
                .or_else(|| p.pointer("/activeZoneMinutes/zoneMinutes"))
                .or_else(|| p.pointer("/activeZoneMinutes/minutes"))
                .and_then(json_f64)
                .map(|v| v.round() as i64)
                .unwrap_or(1);
            if azm > 0 {
                total += azm;
            }
        }
    }
    total
}

pub fn parse_google_health_exercises(
    pages: &[serde_json::Value],
    target_date: NaiveDate,
    tz_name: &str,
) -> (Vec<ExerciseItem>, f64) {
    let tz = parse_tz(tz_name);
    let mut items = Vec::new();
    let mut total_kcal = 0.0_f64;

    for payload in pages {
        let Some(points) = payload.get("dataPoints").and_then(|v| v.as_array()) else {
            continue;
        };
        for p in points {
            let start_ms = parse_google_timestamp_ms(
                p.pointer("/exercise/interval/startTime")
                    .or_else(|| p.pointer("/interval/startTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/exercise/interval/civilStartTime")
                    .or_else(|| p.pointer("/interval/civilStartTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/exercise/interval/utcOffset")
                    .or_else(|| p.pointer("/interval/utcOffset"))
                    .and_then(|v| v.as_str()),
                tz,
            );
            let Some(ts) = start_ms else { continue };
            let Some(dt) = chrono::DateTime::from_timestamp_millis(ts) else {
                continue;
            };
            if dt.with_timezone(&tz).date_naive() != target_date {
                continue;
            }
            let end_ms = parse_google_timestamp_ms(
                p.pointer("/exercise/interval/endTime")
                    .or_else(|| p.pointer("/interval/endTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/exercise/interval/civilEndTime")
                    .or_else(|| p.pointer("/interval/civilEndTime"))
                    .and_then(|v| v.as_str()),
                p.pointer("/exercise/interval/utcOffset")
                    .or_else(|| p.pointer("/interval/utcOffset"))
                    .and_then(|v| v.as_str()),
                tz,
            );
            let duration_minutes = end_ms
                .map(|e| ((e - ts) / 60_000).max(1))
                .unwrap_or(0);
            let raw_title = p
                .pointer("/exercise/displayName")
                .or_else(|| p.pointer("/exercise/exerciseType"))
                .and_then(|v| v.as_str())
                .unwrap_or("Olahraga");
            let title = raw_title
                .replace('_', " ")
                .to_lowercase()
                .split_whitespace()
                .map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        Some(first) => format!("{}{}", first.to_uppercase(), c.as_str()),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
            let kcal = p
                .pointer("/exercise/metricsSummary/caloriesKcal")
                .or_else(|| p.pointer("/exercise/caloriesKcal"))
                .and_then(json_f64);
            if let Some(k) = kcal {
                total_kcal += k;
            }
            let azm = p
                .pointer("/exercise/metricsSummary/activeZoneMinutes")
                .and_then(json_f64)
                .unwrap_or(0.0);
            let intensity = if azm >= duration_minutes as f64 * 1.3 && duration_minutes > 0 {
                "Vigorous".to_owned()
            } else if azm > 0.0 || duration_minutes >= 15 {
                "Moderate".to_owned()
            } else {
                "Ringan".to_owned()
            };
            items.push(ExerciseItem {
                title,
                duration_minutes,
                calories_kcal: kcal.map(|k| k.round() as i64),
                intensity,
            });
        }
    }
    (items, total_kcal)
}

async fn sync_google_health_activity_intensity(
    db: &SqlitePool,
    http: &reqwest::Client,
    token: &str,
    user_id: UserId,
    tz_name: &str,
    now_ms: i64,
) {
    let today_local = local_date_for_tz(Utc::now(), tz_name);
    let today_str = today_local.format("%Y-%m-%d").to_string();
    let day_civil_filter = format!(
        "active_minutes.interval.civil_start_time >= \"{today_str}T00:00:00\""
    );
    let azm_civil_filter = format!(
        "active_zone_minutes.interval.civil_start_time >= \"{today_str}T00:00:00\""
    );
    let ex_civil_filter = format!(
        "exercise.interval.civil_start_time >= \"{today_str}T00:00:00\""
    );

    let (light, moderate, vigorous) = match fetch_google_health_pages_with_candidates(
        http,
        token,
        "https://health.googleapis.com/v4/users/me/dataTypes/active-minutes/dataPoints",
        &[&day_civil_filter],
        500,
        3,
    )
    .await
    {
        Ok(pages) => parse_google_health_active_minutes(&pages, today_local, tz_name),
        Err(err) => {
            log::debug!("Google Health active-minutes fetch skipped/failed: {err}");
            (0, 0, 0)
        }
    };

    let azm = match fetch_google_health_pages_with_candidates(
        http,
        token,
        "https://health.googleapis.com/v4/users/me/dataTypes/active-zone-minutes/dataPoints",
        &[&azm_civil_filter],
        500,
        3,
    )
    .await
    {
        Ok(pages) => parse_google_health_active_zone_minutes(&pages, today_local, tz_name),
        Err(err) => {
            log::debug!("Google Health active-zone-minutes fetch skipped/failed: {err}");
            moderate + vigorous * 2
        }
    };

    let (exercises, total_kcal) = match fetch_google_health_pages_with_candidates(
        http,
        token,
        "https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints",
        &[&ex_civil_filter],
        25,
        2,
    )
    .await
    {
        Ok(pages) => parse_google_health_exercises(&pages, today_local, tz_name),
        Err(err) => {
            log::debug!("Google Health exercise fetch skipped/failed: {err}");
            (Vec::new(), 0.0)
        }
    };

    let exercises_json = if exercises.is_empty() {
        None
    } else {
        serde_json::to_string(&exercises).ok()
    };

    if let Err(err) = upsert_activity_intensity(
        db,
        user_id,
        "google_health",
        &today_str,
        light,
        moderate,
        vigorous,
        azm,
        total_kcal,
        exercises_json.as_deref(),
        now_ms,
    )
    .await
    {
        log::warn!("upsert_activity_intensity failed for user {user_id}: {err:#}");
    }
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

    sync_google_health_activity_intensity(db, http, &token, user_id, &tz_name, now_ms).await;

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
