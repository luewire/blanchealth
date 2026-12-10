use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use anyhow::Result;
use chrono::Utc;
use teloxide::prelude::*;

use crate::{
    config::{AppState, allowed_users, google_health_oauth_config, whoop_oauth_config},
    convex::{ConvexClient, current_rss_bytes, execute_command, sync_settings_to_sqlite},
    crypto::generate_pkce_pair,
    db::{
        evaluate_daily_report, evaluate_morning_coach, log_water, log_weight, record_notification,
        resolve_user,
    },
    domain::{Channel, ChannelRef, DailyReportDecision, UserId},
    providers::google_health::maybe_background_sync_google_health,
};

pub async fn convex_worker_loop(state: Arc<AppState>) {
    let Some(config) = state.convex.as_ref() else {
        return;
    };
    let client = ConvexClient {
        http: &state.http,
        config,
    };
    let started_at = Instant::now();
    let mut last_heartbeat = Instant::now() - Duration::from_secs(60);
    let mut last_bg_sync = Instant::now() - Duration::from_secs(300);
    let mut last_settings_ms = 0_i64;
    let mut ticker = tokio::time::interval(Duration::from_secs(10));

    // Sinkronkan ringkasan 7 hari terakhir untuk semua user aktif saat worker mulai
    if let Ok(user_ids) = sqlx::query_scalar::<_, i64>("SELECT user_id FROM users").fetch_all(&state.db).await {
        for raw_uid in user_ids {
            if let Err(err) = crate::convex::push_user_recent_summaries(
                &state.db,
                &state.http,
                config,
                UserId(raw_uid),
                7,
            )
            .await
            {
                log::warn!("Initial push_user_recent_summaries failed for user {raw_uid}: {err:#}");
            }
        }
    }

    loop {
        ticker.tick().await;

        if last_heartbeat.elapsed() >= Duration::from_secs(45) {
            if let Err(err) = client
                .send_heartbeat(started_at.elapsed().as_secs(), 0, current_rss_bytes())
                .await
            {
                log::warn!("Convex heartbeat gagal: {err}");
            } else {
                last_heartbeat = Instant::now();
            }

            // Isi ulang PKCE pool di Convex secara berkala
            let mut challenges = Vec::with_capacity(4);
            for _ in 0..4 {
                if let Ok((verifier, challenge)) = generate_pkce_pair()
                    && sqlx::query(
                        "INSERT INTO pkce_pool (challenge, verifier) VALUES (?, ?) ON CONFLICT DO NOTHING",
                    )
                    .bind(&challenge)
                    .bind(&verifier)
                    .execute(&state.db)
                    .await
                    .is_ok()
                {
                    challenges.push(challenge);
                }
            }
            if !challenges.is_empty() {
                let _ = client.replenish_pkce_pool(&challenges).await;
            }
        }

        match client.fetch_settings_since(last_settings_ms).await {
            Ok(items) if !items.is_empty() => {
                match sync_settings_to_sqlite(&state.db, &items).await {
                    Ok(max_ts) if max_ts > last_settings_ms => last_settings_ms = max_ts,
                    Ok(_) => {}
                    Err(err) => log::warn!("Gagal menyimpan settings Convex ke SQLite: {err}"),
                }
            }
            Ok(_) => {}
            Err(err) => log::warn!("Convex fetch_settings_since gagal: {err}"),
        }

        while let Ok(Some(cmd)) = client.claim_command().await {
            let outcome = execute_command(
                &state.db,
                &state.http,
                state.master_key.as_ref(),
                state.asymmetric_key.as_ref(),
                Some(config),
                &cmd,
            )
            .await;
            let (ok, err_msg) = match outcome {
                Ok(()) => (true, None),
                Err(err) => (false, Some(err.to_string())),
            };
            if let Err(err) = client
                .complete_command(&cmd.id, ok, err_msg.as_deref())
                .await
            {
                log::warn!("Convex complete_command gagal untuk {}: {err}", cmd.id);
                break;
            }
        }

        // Proses sesi OAuth PKCE yang sedang menunggu penukaran code di VPS
        if let Ok(sessions) = client.claim_verifying_oauth_sessions().await {
            for s in sessions {
                let res = exchange_pkce_oauth_session(&state, &s).await;
                let (ok, err_msg) = match res {
                    Ok(()) => (true, None),
                    Err(err) => (false, Some(err.to_string())),
                };
                let _ = client
                    .complete_oauth_session(&s.id, ok, err_msg.as_deref())
                    .await;
            }
        }

        // Sinkronisasi berkala Google Health & Whoop tiap 5 menit untuk user aktif
        if last_bg_sync.elapsed() >= Duration::from_secs(60) {
            last_bg_sync = Instant::now();
            if let Ok(rows) = sqlx::query_as::<_, (i64, Option<i64>)>(
                "SELECT user_id, last_synced_at FROM oauth_connections WHERE provider = 'google_health' AND status = 'active'",
            )
            .fetch_all(&state.db)
            .await
            {
                let now_utc = Utc::now();
                for (raw_uid, prev_synced) in rows {
                    let uid = UserId(raw_uid);
                    maybe_background_sync_google_health(
                        &state.db,
                        &state.http,
                        state.master_key.as_ref(),
                        uid,
                        now_utc,
                    )
                    .await;
                    let new_synced: Option<i64> = sqlx::query_scalar(
                        "SELECT last_synced_at FROM oauth_connections WHERE user_id = ? AND provider = 'google_health'",
                    )
                    .bind(uid)
                    .fetch_optional(&state.db)
                    .await
                    .ok()
                    .flatten();
                    if new_synced != prev_synced {
                        let _ = crate::convex::push_user_recent_summaries(
                            &state.db,
                            &state.http,
                            config,
                            uid,
                            7,
                        )
                        .await;
                        let _ = client
                            .report_connection_status(
                                raw_uid,
                                "google_health",
                                "connected",
                                new_synced,
                                None,
                            )
                            .await;
                    }
                }
            }

            if let Ok(whoop_rows) = sqlx::query_as::<_, (i64, Option<i64>)>(
                "SELECT user_id, last_synced_at FROM oauth_connections WHERE provider = 'whoop' AND status = 'active'",
            )
            .fetch_all(&state.db)
            .await
            {
                let now_ms = Utc::now().timestamp_millis();
                for (raw_uid, prev_synced) in whoop_rows {
                    let due = prev_synced
                        .map(|ts| now_ms - ts >= 5 * 60 * 1000)
                        .unwrap_or(true);
                    if !due {
                        continue;
                    }
                    let uid = UserId(raw_uid);
                    if let Ok(_) = crate::providers::whoop::sync_whoop_for_user(
                        &state.db,
                        &state.http,
                        state.master_key.as_ref(),
                        uid,
                    )
                    .await
                    {
                        let _ = sqlx::query(
                            "UPDATE oauth_connections SET last_synced_at = ? WHERE user_id = ? AND provider = 'whoop'",
                        )
                        .bind(now_ms)
                        .bind(raw_uid)
                        .execute(&state.db)
                        .await;
                        let _ = crate::convex::push_user_recent_summaries(
                            &state.db,
                            &state.http,
                            config,
                            uid,
                            7,
                        )
                        .await;
                        let _ = client
                            .report_connection_status(
                                raw_uid,
                                "whoop",
                                "connected",
                                Some(now_ms),
                                None,
                            )
                            .await;
                    }
                }
            }
        }

        // Proses event pesan masuk WhatsApp / LINE lalu hapus payload di Convex
        if let Ok(events) = client.claim_channel_events().await {
            for ev in events {
                let channel = if ev.channel == "whatsapp" {
                    Channel::WhatsApp
                } else {
                    Channel::Line
                };
                let ch_ref = ChannelRef {
                    channel,
                    external_id: ev.external_user_id.clone(),
                    reply_target: ev.reply_target.clone(),
                };
                let ok = if let Ok(Some(uid)) = resolve_user(&state.db, &ch_ref).await {
                    if let Some(txt) = ev.payload_text.as_deref() {
                        if let Some(arg) = txt.strip_prefix("/weight") {
                            log_weight(&state.db, uid, arg.trim()).await.is_ok()
                        } else if let Some(arg) = txt.strip_prefix("/water") {
                            log_water(&state.db, uid, arg.trim()).await.is_ok()
                        } else {
                            true
                        }
                    } else {
                        true
                    }
                } else {
                    true
                };
                let _ = client.complete_channel_event(&ev.id, ok).await;
            }
        }
    }
}

async fn exchange_pkce_oauth_session(
    state: &AppState,
    s: &crate::convex::VerifyingOAuthSession,
) -> Result<()> {
    if s.local_user_id <= 0 {
        anyhow::bail!(
            "Akun web belum terhubung ke bot Telegram/WhatsApp (localUserId belum tersedia). Hubungkan akun terlebih dahulu."
        );
    }
    let Some(code) = s.code.as_deref() else {
        anyhow::bail!("OAuth code kosong");
    };
    let verifier: Option<String> =
        sqlx::query_scalar("SELECT verifier FROM pkce_pool WHERE challenge = ?")
            .bind(&s.code_challenge)
            .fetch_optional(&state.db)
            .await?;
    let Some(verifier) = verifier else {
        anyhow::bail!("PKCE verifier tidak ditemukan di VPS");
    };

    let (token_url, client_id, client_secret, redirect_uri) = match s.provider.as_str() {
        "google_health" => {
            let Some((cid, csec, ruri)) = google_health_oauth_config() else {
                anyhow::bail!("GOOGLE_HEALTH_CLIENT_ID / SECRET belum diisi");
            };
            ("https://oauth2.googleapis.com/token", cid, csec, ruri)
        }
        "whoop" => {
            let Some((cid, csec, ruri)) = whoop_oauth_config() else {
                anyhow::bail!("WHOOP_CLIENT_ID / WHOOP_CLIENT_SECRET belum diisi");
            };
            ("https://api.prod.whoop.com/oauth/oauth2/token", cid, csec, ruri)
        }
        other => {
            anyhow::bail!("Provider {other} belum dikonfigurasi untuk penukaran OAuth");
        }
    };

    let effective_redirect = s.redirect_uri.as_deref().unwrap_or(&redirect_uri);
    let mut body = reqwest::Url::parse("http://localhost")?;
    body.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("client_secret", &client_secret)
        .append_pair("code", code)
        .append_pair("code_verifier", &verifier)
        .append_pair("grant_type", "authorization_code")
        .append_pair("redirect_uri", effective_redirect);
    let form_body = body.query().unwrap_or_default().to_owned();

    let resp = state
        .http
        .post(token_url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await?;
    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        anyhow::bail!("{} token exchange {status}: {err_body}", s.provider);
    }
    let json_val: serde_json::Value = resp.json().await?;
    let access_token = json_val
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| anyhow::anyhow!("access_token tidak ada"))?;
    let refresh_token = json_val
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or_default();
    let expires_in = json_val
        .get("expires_in")
        .and_then(|v| v.as_i64())
        .unwrap_or(3600);
    let expires_at = Utc::now().timestamp_millis() + expires_in * 1000;

    if let Some(key) = state.master_key.as_ref() {
        let (ct_acc, nonce_acc) =
            key.encrypt(access_token, &format!("{}:{}:access_token", s.local_user_id, s.provider))?;
        if refresh_token.is_empty() {
            sqlx::query(
                "INSERT INTO oauth_connections (user_id, provider, access_token_enc, refresh_token_enc, nonce_access, nonce_refresh, key_version, expires_at)
                 VALUES (?, ?, ?, NULL, ?, NULL, ?, ?)
                 ON CONFLICT(user_id, provider) DO UPDATE SET
                    access_token_enc = excluded.access_token_enc,
                    nonce_access = excluded.nonce_access,
                    key_version = excluded.key_version,
                    legacy_access_token = NULL,
                    expires_at = excluded.expires_at,
                    status = 'active'",
            )
            .bind(s.local_user_id)
            .bind(&s.provider)
            .bind(ct_acc)
            .bind(nonce_acc)
            .bind(key.version)
            .bind(expires_at)
            .execute(&state.db)
            .await?;
        } else {
            let (ct_ref, nonce_ref) =
                key.encrypt(refresh_token, &format!("{}:{}:refresh_token", s.local_user_id, s.provider))?;
            sqlx::query(
                "INSERT INTO oauth_connections (user_id, provider, access_token_enc, refresh_token_enc, nonce_access, nonce_refresh, key_version, expires_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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
            .bind(s.local_user_id)
            .bind(&s.provider)
            .bind(ct_acc)
            .bind(ct_ref)
            .bind(nonce_acc)
            .bind(nonce_ref)
            .bind(key.version)
            .bind(expires_at)
            .execute(&state.db)
            .await?;
        }
    } else if refresh_token.is_empty() {
        sqlx::query(
            "INSERT INTO oauth_connections (user_id, provider, legacy_access_token, legacy_refresh_token, expires_at)
             VALUES (?, ?, ?, '', ?)
             ON CONFLICT(user_id, provider) DO UPDATE SET
                legacy_access_token = excluded.legacy_access_token,
                access_token_enc = NULL,
                nonce_access = NULL,
                expires_at = excluded.expires_at,
                status = 'active'",
        )
        .bind(s.local_user_id)
        .bind(&s.provider)
        .bind(access_token)
        .bind(expires_at)
        .execute(&state.db)
        .await?;
    } else {
        sqlx::query(
            "INSERT INTO oauth_connections (user_id, provider, legacy_access_token, legacy_refresh_token, expires_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id, provider) DO UPDATE SET
                legacy_access_token = excluded.legacy_access_token,
                legacy_refresh_token = excluded.legacy_refresh_token,
                access_token_enc = NULL,
                refresh_token_enc = NULL,
                nonce_access = NULL,
                nonce_refresh = NULL,
                expires_at = excluded.expires_at,
                status = 'active'",
        )
        .bind(s.local_user_id)
        .bind(&s.provider)
        .bind(access_token)
        .bind(refresh_token)
        .bind(expires_at)
        .execute(&state.db)
        .await?;
    }

    let _ = sqlx::query("DELETE FROM pkce_pool WHERE challenge = ?")
        .bind(&s.code_challenge)
        .execute(&state.db)
        .await;

    let uid = crate::domain::UserId(s.local_user_id);
    let sync_result = match s.provider.as_str() {
        "whoop" => crate::providers::whoop::sync_whoop_for_user(
            &state.db,
            &state.http,
            state.master_key.as_ref(),
            uid,
        )
        .await
        .map(|_| ()),
        _ => crate::providers::google_health::sync_google_health_for_user(
            &state.db,
            &state.http,
            state.master_key.as_ref(),
            uid,
        )
        .await
        .map(|_| ()),
    };
    match sync_result
    {
        Ok(_) => {
            if let Some(cfg) = state.convex.as_ref() {
                let _ = crate::convex::push_user_recent_summaries(&state.db, &state.http, cfg, uid, 7).await;
                let client = ConvexClient {
                    http: &state.http,
                    config: cfg,
                };
                let _ = client
                    .report_connection_status(
                        s.local_user_id,
                        &s.provider,
                        "connected",
                        Some(Utc::now().timestamp_millis()),
                        None,
                    )
                    .await;
            }
        }
        Err(err) => {
            log::warn!("Initial PKCE {} sync failed for user {uid}: {err:#}", s.provider);
            if let Some(cfg) = state.convex.as_ref() {
                let client = ConvexClient {
                    http: &state.http,
                    config: cfg,
                };
                let _ = client
                    .report_connection_status(
                        s.local_user_id,
                        &s.provider,
                        "connected",
                        None,
                        Some(&err.to_string()),
                    )
                    .await;
            }
        }
    }
    Ok(())
}

pub async fn daily_report_scheduler(bot: Bot, state: Arc<AppState>) {
    let mut ticker = tokio::time::interval(Duration::from_secs(60));
    loop {
        ticker.tick().await;
        if let Err(error) = run_daily_reports(&bot, &state).await {
            let _ = error;
            log::error!("daily report scheduler cycle failed");
        }
    }
}

async fn run_daily_reports(bot: &Bot, state: &AppState) -> Result<()> {
    let allowed = allowed_users();
    if allowed.is_empty() {
        return Ok(());
    }
    let users = sqlx::query_as::<_, (i64, String, Option<String>)>(
        "SELECT user_id, external_id, reply_target FROM channel_identities WHERE channel = 'telegram'",
    )
    .fetch_all(&state.db)
    .await?;
    let now_utc = Utc::now();
    for (raw_user_id, external_id, reply_target) in users {
        let Ok(telegram_user_id) = external_id.parse::<i64>() else {
            continue;
        };
        if !allowed.contains(&telegram_user_id) {
            continue;
        }
        let chat_id = reply_target
            .as_deref()
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(telegram_user_id);
        let user_id = UserId(raw_user_id);
        maybe_background_sync_google_health(
            &state.db,
            &state.http,
            state.master_key.as_ref(),
            user_id,
            now_utc,
        )
        .await;
        if let DailyReportDecision::Send {
            idempotency_key,
            message,
        } = evaluate_morning_coach(&state.db, user_id, now_utc).await?
            && record_notification(
                &state.db,
                user_id,
                "morning_coach",
                &idempotency_key,
                now_utc.timestamp_millis(),
            )
            .await?
        {
            let _ = bot
                .send_message(
                    ChatId(chat_id),
                    message.chars().take(4000).collect::<String>(),
                )
                .await;
        }
        if let DailyReportDecision::Send {
            idempotency_key,
            message,
        } = evaluate_daily_report(&state.db, user_id, now_utc).await?
            && record_notification(
                &state.db,
                user_id,
                "daily_report",
                &idempotency_key,
                now_utc.timestamp_millis(),
            )
            .await?
        {
            let _ = bot
                .send_message(
                    ChatId(chat_id),
                    message.chars().take(4000).collect::<String>(),
                )
                .await;
        }
    }
    Ok(())
}
