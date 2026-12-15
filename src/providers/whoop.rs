use anyhow::{Result, anyhow};
use chrono::Utc;
use sqlx::SqlitePool;

use crate::{
    config::whoop_oauth_config,
    crypto::MasterKey,
    db::{load_oauth_tokens_with_fallback, user_timezone},
    domain::UserId,
    providers::{
        BoxFuture, CanonicalRecord, FetchPage, Metric, WearableProvider, record_sync_success,
        upsert_records,
    },
};

#[allow(dead_code)]
pub struct WhoopProvider<'a> {
    pub http: &'a reqwest::Client,
}

impl<'a> WearableProvider for WhoopProvider<'a> {
    fn id(&self) -> &'static str {
        "whoop"
    }

    fn metrics(&self) -> &'static [Metric] {
        &[Metric::Sleep, Metric::Weight]
    }

    fn fetch_since<'b>(
        &'b self,
        access_token: &'b str,
        metric: Metric,
        cursor: Option<&'b str>,
        tz_name: &'b str,
    ) -> BoxFuture<'b, Result<FetchPage>> {
        Box::pin(async move {
            let base = "https://api.prod.whoop.com/developer/v1";
            match metric {
                Metric::Sleep => {
                    let mut url = format!("{base}/activity/sleep?limit=10");
                    if let Some(c) = cursor {
                        url.push_str(&format!("&nextToken={c}"));
                    }
                    let resp = self.http.get(&url).bearer_auth(access_token).send().await?;
                    if !resp.status().is_success() {
                        return Err(anyhow!("Whoop sleep API returned {}", resp.status()));
                    }
                    let payload: serde_json::Value = resp.json().await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let records = parse_whoop_sleep(&payload, raw.as_deref());
                    let next_cursor = payload
                        .get("next_token")
                        .and_then(|v| v.as_str())
                        .map(str::to_owned);
                    Ok(FetchPage {
                        records,
                        next_cursor,
                    })
                }
                Metric::Weight => {
                    let resp = self
                        .http
                        .get(format!("{base}/user/measurement/body"))
                        .bearer_auth(access_token)
                        .send()
                        .await?;
                    if !resp.status().is_success() {
                        return Err(anyhow!("Whoop body API returned {}", resp.status()));
                    }
                    let payload: serde_json::Value = resp.json().await?;
                    let raw = serde_json::to_string(&payload).ok();
                    let mut records = Vec::new();
                    if let Some(kg) = payload.get("weight_kilogram").and_then(|v| v.as_f64()) {
                        let now = Utc::now();
                        let _ = tz_name;
                        records.push(CanonicalRecord::Weight {
                            // Gunakan nilai berat sebagai bagian source_id agar berat profil statis
                            // Whoop tidak membuat baris "zombie" baru setiap hari yang menimpa timbangan pintar.
                            source_id: Some(format!("whoop-body-{kg:.2}")),
                            weight_kg: kg,
                            recorded_at: now.timestamp_millis(),
                            raw_json: raw,
                        });
                    }
                    Ok(FetchPage {
                        records,
                        next_cursor: None,
                    })
                }
                Metric::Steps => Ok(FetchPage::default()),
            }
        })
    }
}

pub fn parse_whoop_sleep(
    payload: &serde_json::Value,
    raw: Option<&str>,
) -> Vec<CanonicalRecord> {
    let mut out = Vec::new();
    let Some(records) = payload.get("records").and_then(|v| v.as_array()) else {
        return out;
    };
    for r in records {
        if r.get("nap").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }
        let id = r
            .get("id")
            .and_then(|v| v.as_i64().map(|n| n.to_string()).or_else(|| v.as_str().map(str::to_owned)))
            .unwrap_or_default();
        let start_s = r.get("start").and_then(|v| v.as_str());
        let end_s = r.get("end").and_then(|v| v.as_str());
        if let (Some(s), Some(e)) = (start_s, end_s)
            && !id.trim().is_empty()
            && let (Ok(sdt), Ok(edt)) = (
                chrono::DateTime::parse_from_rfc3339(s),
                chrono::DateTime::parse_from_rfc3339(e),
            )
        {
            let stage_asleep_ms = r
                .pointer("/score/stage_summary")
                .and_then(|ss| {
                    let light = ss.get("total_light_sleep_time_milli").and_then(|v| v.as_i64());
                    let sws = ss.get("total_slow_wave_sleep_time_milli").and_then(|v| v.as_i64());
                    let rem = ss.get("total_rem_sleep_time_milli").and_then(|v| v.as_i64());
                    if let (Some(l), Some(sw), Some(rm)) = (light, sws, rem) {
                        Some((l + sw + rm).max(0))
                    } else {
                        let in_bed = ss.get("total_in_bed_time_milli").and_then(|v| v.as_i64())?;
                        let awake = ss.get("total_awake_time_milli").and_then(|v| v.as_i64()).unwrap_or(0);
                        Some((in_bed - awake).max(0))
                    }
                });
            let mins = stage_asleep_ms
                .map(|ms| (ms / 60_000).max(0))
                .unwrap_or_else(|| ((edt.timestamp_millis() - sdt.timestamp_millis()) / 60_000).max(0));
            out.push(CanonicalRecord::Sleep {
                source_id: id,
                start_at: sdt.timestamp_millis(),
                end_at: edt.timestamp_millis(),
                duration_minutes: mins,
                raw_json: raw.map(str::to_owned),
            });
        }
    }
    out
}

pub async fn sync_whoop_for_user(
    db: &SqlitePool,
    http: &reqwest::Client,
    master_key: Option<&MasterKey>,
    user_id: UserId,
) -> Result<usize> {
    let Some(tokens) = load_oauth_tokens_with_fallback(db, user_id, "whoop", |ct, nonce, aad| {
        let key = master_key
            .ok_or_else(|| anyhow!("master key diperlukan untuk mendekripsi token OAuth"))?;
        key.decrypt(ct, nonce, aad)
    })
    .await?
    else {
        return Err(anyhow!("Akun Whoop belum terhubung."));
    };

    let mut access_token = tokens.access_token;
    let refresh_token = tokens.refresh_token;
    let expires_at = tokens.expires_at;

    let now_ms = Utc::now().timestamp_millis();
    if expires_at <= now_ms + 60_000
        && !refresh_token.is_empty()
        && let Some((client_id, client_secret, _)) = whoop_oauth_config()
    {
        let mut form = reqwest::Url::parse("http://localhost")?;
        form.query_pairs_mut()
            .append_pair("client_id", &client_id)
            .append_pair("client_secret", &client_secret)
            .append_pair("refresh_token", &refresh_token)
            .append_pair("grant_type", "refresh_token");
        let resp = http
            .post("https://api.prod.whoop.com/oauth/oauth2/token")
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(form.query().unwrap_or_default().to_owned())
            .send()
            .await?;
        if resp.status().is_success() {
            let val: serde_json::Value = resp.json().await?;
            if let Some(new_acc) = val.get("access_token").and_then(|v| v.as_str()) {
                let new_ref = val
                    .get("refresh_token")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&refresh_token);
                let exp_in = val.get("expires_in").and_then(|v| v.as_i64()).unwrap_or(3600);
                let new_exp = Utc::now().timestamp_millis() + exp_in * 1000;
                if let Some(key) = master_key {
                    let (ct_acc, nonce_acc) =
                        key.encrypt(new_acc, &format!("{}:whoop:access_token", user_id.0))?;
                    let (ct_ref, nonce_ref) =
                        key.encrypt(new_ref, &format!("{}:whoop:refresh_token", user_id.0))?;
                    sqlx::query(
                        "UPDATE oauth_connections
                         SET access_token_enc = ?, refresh_token_enc = ?, nonce_access = ?, nonce_refresh = ?,
                             key_version = ?, legacy_access_token = NULL, legacy_refresh_token = NULL,
                             expires_at = ?, status = 'active'
                         WHERE user_id = ? AND provider = 'whoop'",
                    )
                    .bind(ct_acc)
                    .bind(ct_ref)
                    .bind(nonce_acc)
                    .bind(nonce_ref)
                    .bind(key.version)
                    .bind(new_exp)
                    .bind(user_id)
                    .execute(db)
                    .await?;
                } else {
                    sqlx::query(
                        "UPDATE oauth_connections
                         SET legacy_access_token = ?, legacy_refresh_token = ?, expires_at = ?, status = 'active'
                         WHERE user_id = ? AND provider = 'whoop'",
                    )
                    .bind(new_acc)
                    .bind(new_ref)
                    .bind(new_exp)
                    .bind(user_id)
                    .execute(db)
                    .await?;
                }
                access_token = new_acc.to_owned();
            }
        }
    }

    let tz_name = user_timezone(db, user_id).await?;
    let provider = WhoopProvider { http };
    let mut total = 0usize;
    for metric in [Metric::Sleep, Metric::Weight] {
        let mut cursor: Option<String> = None;
        for _ in 0..2 {
            let page = provider
                .fetch_since(&access_token, metric, cursor.as_deref(), &tz_name)
                .await?;
            let count = page.records.len();
            upsert_records(db, user_id, "whoop", &tz_name, &page.records, now_ms).await?;
            record_sync_success(
                db,
                user_id,
                "whoop",
                metric,
                page.next_cursor.as_deref(),
                now_ms,
            )
            .await?;
            total += count;
            if page.next_cursor.is_none() || metric == Metric::Weight {
                break;
            }
            cursor = page.next_cursor;
        }
    }
    Ok(total)
}
