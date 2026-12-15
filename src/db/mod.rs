pub mod migrate;

use anyhow::Result;
use chrono::{NaiveDate, TimeZone, Utc};
use sqlx::SqlitePool;

use crate::{
    config::PENDING_TTL_MS,
    domain::{
        ChannelRef, DailyReportDecision, UserId, day_bounds_for_tz, hour_in_tz,
        local_date_for_tz, parse_tz,
    },
    providers::Metric,
};

pub async fn resolve_user(db: &SqlitePool, c: &ChannelRef) -> Result<Option<UserId>> {
    let uid: Option<i64> = sqlx::query_scalar(
        "SELECT user_id FROM channel_identities WHERE channel = ? AND external_id = ?",
    )
    .bind(c.channel.as_str())
    .bind(&c.external_id)
    .fetch_optional(db)
    .await?;
    Ok(uid.map(UserId))
}

pub async fn is_user_consented(db: &SqlitePool, user_id: UserId) -> Result<bool> {
    let consented_at: Option<Option<i64>> =
        sqlx::query_scalar("SELECT consented_at FROM users WHERE user_id = ?")
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    Ok(consented_at.flatten().is_some_and(|ts| ts > 0))
}

/// Hanya dipanggil setelah ID lolos allowlist (transisi sebelum dashboard).
pub async fn get_or_create_user_for_channel(
    db: &SqlitePool,
    c: &ChannelRef,
    display_name: Option<&str>,
    consented_at_ms: i64,
    tz_default: &str,
) -> Result<UserId> {
    if let Some(uid) = resolve_user(db, c).await? {
        if let Some(reply_target) = &c.reply_target {
            sqlx::query(
                "UPDATE channel_identities SET reply_target = ? WHERE channel = ? AND external_id = ?",
            )
            .bind(reply_target)
            .bind(c.channel.as_str())
            .bind(&c.external_id)
            .execute(db)
            .await?;
        }
        return Ok(uid);
    }

    let mut tx = db.begin().await?;
    let user_id: i64 = sqlx::query_scalar(
        "INSERT INTO users (display_name, timezone, primary_channel, consented_at)
         VALUES (?, ?, ?, ?) RETURNING user_id",
    )
    .bind(display_name)
    .bind(tz_default)
    .bind(c.channel.as_str())
    .bind(consented_at_ms)
    .fetch_one(&mut *tx)
    .await?;

    let inserted = sqlx::query(
        "INSERT INTO channel_identities (user_id, channel, external_id, reply_target)
         VALUES (?, ?, ?, ?) ON CONFLICT (channel, external_id) DO NOTHING",
    )
    .bind(user_id)
    .bind(c.channel.as_str())
    .bind(&c.external_id)
    .bind(&c.reply_target)
    .execute(&mut *tx)
    .await?;

    if inserted.rows_affected() == 0 {
        tx.rollback().await?;
        let existing = resolve_user(db, c)
            .await?
            .ok_or_else(|| anyhow::anyhow!("identity race tanpa row"))?;
        return Ok(existing);
    }

    for metric in ["weight", "sleep", "steps"] {
        sqlx::query(
            "INSERT INTO source_priorities (user_id, metric, provider, rank)
             VALUES (?, ?, 'google_health', 1) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(metric)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(UserId(user_id))
}

/// Memilih satu provider terbaik untuk `(user_id, metric, local_date)` sesuai `source_priorities`.
/// Data dari dua provider untuk hari yang sama tidak pernah dijumlahkan.
pub async fn pick_source(
    db: &SqlitePool,
    user_id: UserId,
    metric: Metric,
    local_date: &str,
) -> Result<Option<String>> {
    let table_check = match metric {
        Metric::Weight => {
            "SELECT EXISTS(SELECT 1 FROM weight_logs WHERE user_id = ? AND provider = ? AND local_date = ?)"
        }
        Metric::Sleep => {
            "SELECT EXISTS(SELECT 1 FROM sleep_records WHERE user_id = ? AND provider = ? AND local_date = ?)"
        }
        Metric::Steps => {
            "SELECT EXISTS(SELECT 1 FROM activity_records WHERE user_id = ? AND provider = ? AND local_date = ?)"
        }
    };

    let priorities: Vec<String> = sqlx::query_scalar(
        "SELECT provider FROM source_priorities WHERE user_id = ? AND metric = ? ORDER BY rank ASC",
    )
    .bind(user_id)
    .bind(metric.as_str())
    .fetch_all(db)
    .await?;

    for provider in priorities {
        let has_data: bool = sqlx::query_scalar(table_check)
            .bind(user_id)
            .bind(&provider)
            .bind(local_date)
            .fetch_one(db)
            .await?;
        if has_data {
            return Ok(Some(provider));
        }
    }

    let fallback_sql = match metric {
        Metric::Weight => {
            "SELECT provider FROM weight_logs WHERE user_id = ? AND local_date = ? ORDER BY recorded_at DESC LIMIT 1"
        }
        Metric::Sleep => {
            "SELECT provider FROM sleep_records WHERE user_id = ? AND local_date = ? ORDER BY end_at DESC LIMIT 1"
        }
        Metric::Steps => {
            "SELECT provider FROM activity_records WHERE user_id = ? AND local_date = ? ORDER BY synced_at DESC LIMIT 1"
        }
    };
    let fallback: Option<String> = sqlx::query_scalar(fallback_sql)
        .bind(user_id)
        .bind(local_date)
        .fetch_optional(db)
        .await?;
    Ok(fallback)
}

/// Menghitung total tidur malam utuh untuk `(user_id, local_date)` sesuai `source_priorities`
/// (menjumlahkan tidur terbelah Subuh & mengabaikan tidur siang pendek).
pub async fn overnight_sleep_for_date(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    tz_name: &str,
) -> Result<(Option<i64>, Option<String>)> {
    let Some(src) = pick_source(db, user_id, Metric::Sleep, local_date).await? else {
        return Ok((None, None));
    };
    let segments: Vec<(i64, i64, i64)> = sqlx::query_as(
        "SELECT start_at, end_at, duration_minutes
         FROM sleep_records
         WHERE user_id = ? AND provider = ? AND local_date = ?
         ORDER BY start_at ASC",
    )
    .bind(user_id)
    .bind(&src)
    .bind(local_date)
    .fetch_all(db)
    .await?;

    let mins = crate::workout::compute_overnight_sleep_minutes(&segments, tz_name);
    Ok((mins, mins.map(|_| src)))
}

#[allow(dead_code)]
pub struct OAuthTokenPair {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
}

/// Pembaca token OAuth dengan fallback sementara ke kolom `legacy_*`.
pub async fn load_oauth_tokens_with_fallback<F>(
    db: &SqlitePool,
    user_id: UserId,
    provider: &str,
    decrypt_aead: F,
) -> Result<Option<OAuthTokenPair>>
where
    F: Fn(&[u8], &[u8], &str) -> Result<String>,
{
    #[derive(sqlx::FromRow)]
    struct Row {
        access_token_enc: Option<Vec<u8>>,
        refresh_token_enc: Option<Vec<u8>>,
        nonce_access: Option<Vec<u8>>,
        nonce_refresh: Option<Vec<u8>>,
        legacy_access_token: Option<String>,
        legacy_refresh_token: Option<String>,
        expires_at: i64,
    }

    let row: Option<Row> = sqlx::query_as(
        "SELECT access_token_enc, refresh_token_enc, nonce_access, nonce_refresh,
                legacy_access_token, legacy_refresh_token, expires_at
         FROM oauth_connections
         WHERE user_id = ? AND provider = ? AND status = 'active'",
    )
    .bind(user_id)
    .bind(provider)
    .fetch_optional(db)
    .await?;

    let Some(r) = row else { return Ok(None) };

    let access_token = match (r.access_token_enc, r.nonce_access, r.legacy_access_token) {
        (Some(ct), Some(nonce), _) => {
            let aad = format!("{}:{}:access_token", user_id.0, provider);
            decrypt_aead(&ct, &nonce, &aad)?
        }
        (_, _, Some(plain)) => plain,
        _ => anyhow::bail!("access_token kosong untuk user {}", user_id.0),
    };

    let refresh_token = match (r.refresh_token_enc, r.nonce_refresh, r.legacy_refresh_token) {
        (Some(ct), Some(nonce), _) if !ct.is_empty() && !nonce.is_empty() => {
            let aad = format!("{}:{}:refresh_token", user_id.0, provider);
            decrypt_aead(&ct, &nonce, &aad)?
        }
        (_, _, Some(plain)) => plain,
        _ => String::new(),
    };

    Ok(Some(OAuthTokenPair {
        access_token,
        refresh_token,
        expires_at: r.expires_at,
    }))
}

pub async fn user_timezone(db: &SqlitePool, user_id: UserId) -> Result<String> {
    let tz: Option<String> = sqlx::query_scalar(
        "SELECT timezone FROM users WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    Ok(tz.unwrap_or_else(|| "Asia/Jakarta".to_owned()))
}

pub async fn cleanup_stale_pending(
    db: &SqlitePool,
    user_id: UserId,
    now_ms: i64,
) -> Result<u64> {
    let cutoff = now_ms - PENDING_TTL_MS;
    let result = sqlx::query(
        "DELETE FROM meals WHERE user_id = ? AND status = 'pending' AND created_at < ?",
    )
    .bind(user_id)
    .bind(cutoff)
    .execute(db)
    .await?;
    Ok(result.rows_affected())
}

pub async fn today_totals(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<[f64; 4]> {
    let tz_name = user_timezone(db, user_id).await?;
    let (_, start_at, end_at) = day_bounds_for_tz(now_utc, &tz_name)?;
    let totals = sqlx::query_as::<_, (f64, f64, f64, f64)>(
        "SELECT COALESCE(SUM(calories_kcal), 0), COALESCE(SUM(protein_grams), 0), \
         COALESCE(SUM(carbohydrate_grams), 0), COALESCE(SUM(fat_grams), 0) \
         FROM meals WHERE user_id = ? AND status = 'confirmed' \
         AND created_at >= ? AND created_at < ?",
    )
    .bind(user_id)
    .bind(start_at)
    .bind(end_at)
    .fetch_one(db)
    .await?;
    Ok([totals.0, totals.1, totals.2, totals.3])
}

pub async fn today_summary(db: &SqlitePool, user_id: UserId) -> Result<String> {
    today_summary_at(db, user_id, Utc::now()).await
}

pub async fn today_summary_at(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<String> {
    let tz_name = user_timezone(db, user_id).await?;
    let (local_day, start_at, end_at) = day_bounds_for_tz(now_utc, &tz_name)?;
    let meals = sqlx::query_as::<_, (String, String, f64)>(
        "SELECT name, portion, calories_kcal FROM meals WHERE user_id = ? \
         AND status = 'confirmed' AND created_at >= ? AND created_at < ? ORDER BY created_at ASC LIMIT 100",
    )
    .bind(user_id)
    .bind(start_at)
    .bind(end_at)
    .fetch_all(db)
    .await?;
    if meals.is_empty() {
        return Ok("Belum ada makanan terkonfirmasi hari ini. Kirim foto atau deskripsi makanan untuk mencatat.".into());
    }
    let mut list = String::new();
    for (name, portion, calories) in &meals {
        list.push_str(&format!(
            "• {name} ({portion}) — ~{} kkal\n",
            calories.round() as i64
        ));
    }
    let totals = today_totals(db, user_id, now_utc).await?;
    let date = local_day.format("%Y-%m-%d");
    Ok(format!(
        "Ringkasan makanan hari ini ({date})\n{list}\nPerkiraan total: ~{} kkal · protein {} g · karbohidrat {} g · lemak {} g.\n\nAngka ini estimasi AI, bukan pengukuran atau saran medis.",
        totals[0].round() as i64,
        totals[1].round() as i64,
        totals[2].round() as i64,
        totals[3].round() as i64,
    ))
}

pub async fn weekly_summary(db: &SqlitePool, user_id: UserId) -> Result<String> {
    weekly_summary_at(db, user_id, Utc::now()).await
}

pub async fn weekly_summary_at(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<String> {
    let tz_name = user_timezone(db, user_id).await?;
    let tz = parse_tz(&tz_name);
    let (today_local, today_start_ms, end_ms) = day_bounds_for_tz(now_utc, &tz_name)?;
    let start_day = today_local - chrono::Duration::days(6);
    let start_ms = today_start_ms - 6 * 24 * 60 * 60 * 1000;
    let rows = sqlx::query_as::<_, (i64, f64, f64, f64, f64)>(
        "SELECT created_at, calories_kcal, protein_grams, carbohydrate_grams, fat_grams \
         FROM meals WHERE user_id = ? AND status = 'confirmed' \
         AND created_at >= ? AND created_at < ? ORDER BY created_at ASC",
    )
    .bind(user_id)
    .bind(start_ms)
    .bind(end_ms)
    .fetch_all(db)
    .await?;

    if rows.is_empty() {
        return Ok("Belum ada makanan terkonfirmasi dalam 7 hari terakhir.".into());
    }

    let mut per_day: std::collections::BTreeMap<NaiveDate, (usize, f64)> =
        std::collections::BTreeMap::new();
    let mut totals = [0.0_f64; 4];
    for (created_at, kcal, protein, carbs, fat) in rows {
        if let Some(dt_utc) = Utc.timestamp_millis_opt(created_at).single() {
            let day = dt_utc.with_timezone(&tz).date_naive();
            let entry = per_day.entry(day).or_insert((0, 0.0));
            entry.0 += 1;
            entry.1 += kcal;
        }
        totals[0] += kcal;
        totals[1] += protein;
        totals[2] += carbs;
        totals[3] += fat;
    }

    let mut lines = String::new();
    for (day, (count, kcal)) in &per_day {
        lines.push_str(&format!(
            "• {} ({} catatan) — ~{} kkal\n",
            day.format("%Y-%m-%d"),
            count,
            kcal.round() as i64
        ));
    }
    let active_days = per_day.len().max(1) as f64;
    Ok(format!(
        "Ringkasan 7 hari terakhir ({} s.d. {})\n{lines}\nTotal: ~{} kkal · protein {} g · karbohidrat {} g · lemak {} g\nRata-rata per hari tercatat ({} hari): ~{} kkal/hari.\n\nAngka ini estimasi AI, bukan pengukuran atau saran medis.",
        start_day.format("%Y-%m-%d"),
        today_local.format("%Y-%m-%d"),
        totals[0].round() as i64,
        totals[1].round() as i64,
        totals[2].round() as i64,
        totals[3].round() as i64,
        per_day.len(),
        (totals[0] / active_days).round() as i64,
    ))
}

pub async fn food_memory_items(
    db: &SqlitePool,
    user_id: UserId,
    limit: i64,
) -> Result<Vec<(String, String, i64, f64)>> {
    let rows = sqlx::query_as::<_, (String, String, i64, f64)>(
        "SELECT MIN(name) AS display_name, \
         (SELECT m2.portion FROM meals m2 WHERE m2.user_id = m1.user_id \
          AND m2.status = 'confirmed' AND LOWER(m2.name) = LOWER(m1.name) \
          ORDER BY m2.created_at DESC LIMIT 1) AS latest_portion, \
         COUNT(*) AS times_logged, AVG(calories_kcal) AS avg_kcal \
         FROM meals m1 WHERE user_id = ? AND status = 'confirmed' \
         GROUP BY LOWER(name) ORDER BY times_logged DESC, MAX(created_at) DESC LIMIT ?",
    )
    .bind(user_id)
    .bind(limit)
    .fetch_all(db)
    .await?;
    Ok(rows)
}

pub async fn food_memory_report(db: &SqlitePool, user_id: UserId) -> Result<String> {
    let items = food_memory_items(db, user_id, 10).await?;
    if items.is_empty() {
        return Ok("Belum ada food memory. Catat dan konfirmasi beberapa makanan terlebih dahulu.".into());
    }
    let mut lines = String::new();
    for (name, portion, count, kcal) in items {
        lines.push_str(&format!(
            "• {name} ({portion}) — {count}x, rata-rata ~{} kkal\n",
            kcal.round() as i64
        ));
    }
    Ok(format!(
        "Food memory (makanan yang sering dicatat)\n{lines}\nDaftar ini dipakai sebagai referensi saat memperkirakan makananmu."
    ))
}

pub async fn build_health_context(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<String> {
    let today = today_summary_at(db, user_id, now_utc).await?;
    let week = weekly_summary_at(db, user_id, now_utc).await?;
    let memory = food_memory_items(db, user_id, 5).await?;
    let memory_text = if memory.is_empty() {
        "Belum ada food memory.".to_owned()
    } else {
        memory
            .into_iter()
            .map(|(name, portion, count, kcal)| {
                format!("{name} ({portion}, {count}x, ~{} kkal)", kcal.round() as i64)
            })
            .collect::<Vec<_>>()
            .join("; ")
    };
    let latest_weight: Option<(f64, String)> = sqlx::query_as(
        "SELECT weight_kg, provider FROM weight_logs WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let weight_text = latest_weight
        .map(|(kg, src)| format!("{kg:.1} kg (sumber: {src})"))
        .unwrap_or_else(|| "Belum ada catatan berat badan.".to_owned());
    let tz_name = user_timezone(db, user_id).await?;
    let tz = parse_tz(&tz_name);
    let (_, start_at, end_at) = day_bounds_for_tz(now_utc, &tz_name)?;
    let water_ml: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_ml), 0) FROM hydration_logs WHERE user_id = ? AND recorded_at >= ? AND recorded_at < ?",
    )
    .bind(user_id)
    .bind(start_at)
    .bind(end_at)
    .fetch_one(db)
    .await?;
    let today_date = local_date_for_tz(now_utc, &tz_name).format("%Y-%m-%d").to_string();
    let (today_sleep_mins, _) =
        overnight_sleep_for_date(db, user_id, &today_date, &tz_name).await?;
    let latest_sleep: Option<(String, i64)> = sqlx::query_as(
        "SELECT local_date, end_at FROM sleep_records WHERE user_id = ? ORDER BY end_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let sleep_text = if let Some(mins) = today_sleep_mins {
        format!(
            "{} jam {} menit hari ini [Status: {}]",
            mins / 60,
            mins % 60,
            sleep_quality_assessment(mins).0
        )
    } else if let Some((sleep_date, end_ms)) = latest_sleep {
        let (fallback_mins, _) =
            overnight_sleep_for_date(db, user_id, &sleep_date, &tz_name).await?;
        if let Some(mins) = fallback_mins {
            let end_str = Utc
                .timestamp_millis_opt(end_ms)
                .single()
                .map(|dt| dt.with_timezone(&tz).format("%Y-%m-%d %H:%M").to_string())
                .unwrap_or_else(|| sleep_date);
            format!(
                "{} jam {} menit [Status: {}] (terakhir sinkron: {end_str})",
                mins / 60,
                mins % 60,
                sleep_quality_assessment(mins).0
            )
        } else {
            "Belum ada data tidur tersinkron.".to_owned()
        }
    } else {
        "Belum ada data tidur tersinkron.".to_owned()
    };
    let steps_today: Option<i64> =
        if let Some(provider) = pick_source(db, user_id, Metric::Steps, &today_date).await? {
            sqlx::query_scalar(
                "SELECT steps FROM activity_records WHERE user_id = ? AND provider = ? AND local_date = ? LIMIT 1",
            )
            .bind(user_id)
            .bind(&provider)
            .bind(&today_date)
            .fetch_optional(db)
            .await?
        } else {
            None
        };
    let steps_text = steps_today
        .map(|s| format!("{s} langkah"))
        .unwrap_or_else(|| "Belum ada data langkah hari ini.".to_owned());
    let workout_ctx = crate::workout::build_workout_ai_context(db, user_id, &today_date)
        .await
        .unwrap_or_default();
    let timestamp = now_utc
        .with_timezone(&tz)
        .format("%Y-%m-%d %H:%M");
    Ok(format!(
        "Waktu saat ini: {timestamp}\n\n[Data Hari Ini]\n{today}\n\n[Hidrasi Hari Ini]\n{water_ml} ml\n\n[Berat Badan Terakhir]\n{weight_text}\n\n[Data Wearable / Google Health]\nTidur terakhir: {sleep_text}\nLangkah hari ini: {steps_text}{workout_ctx}\n\n[Data 7 Hari Terakhir]\n{week}\n\n[Food Memory]\n{memory_text}"
    ))
}

pub async fn configure_daily_report(
    db: &SqlitePool,
    user_id: UserId,
    arg: &str,
) -> Result<String> {
    if arg.is_empty() {
        let (enabled, hour) = sqlx::query_as::<_, (i64, i64)>(
            "SELECT daily_report_enabled, daily_report_hour FROM users WHERE user_id = ?",
        )
        .bind(user_id)
        .fetch_one(db)
        .await?;
        let status = if enabled == 1 { "aktif" } else { "nonaktif" };
        return Ok(format!(
            "Laporan harian otomatis saat ini {status} (pukul {hour:02}:00 WIB).\nUbah dengan: /daily_report on, /daily_report off, atau /daily_report 20 (jam 0-23 WIB)."
        ));
    }
    match arg.to_lowercase().as_str() {
        "on" => {
            sqlx::query("UPDATE users SET daily_report_enabled = 1 WHERE user_id = ?")
                .bind(user_id)
                .execute(db)
                .await?;
            Ok("Laporan harian otomatis diaktifkan.".into())
        }
        "off" => {
            sqlx::query("UPDATE users SET daily_report_enabled = 0 WHERE user_id = ?")
                .bind(user_id)
                .execute(db)
                .await?;
            Ok("Laporan harian otomatis dinonaktifkan.".into())
        }
        other => match other.parse::<i64>() {
            Ok(hour) if (0..=23).contains(&hour) => {
                sqlx::query(
                    "UPDATE users SET daily_report_enabled = 1, daily_report_hour = ? WHERE user_id = ?",
                )
                .bind(hour)
                .bind(user_id)
                .execute(db)
                .await?;
                Ok(format!(
                    "Laporan harian otomatis dijadwalkan pukul {hour:02}:00 WIB."
                ))
            }
            _ => Ok("Format tidak dikenali. Gunakan /daily_report on, /daily_report off, atau jam 0-23 (mis. /daily_report 21).".into()),
        },
    }
}

pub async fn evaluate_daily_report(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<DailyReportDecision> {
    let settings = sqlx::query_as::<_, (i64, i64)>(
        "SELECT daily_report_enabled, daily_report_hour FROM users WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let Some((enabled, target_hour)) = settings else {
        return Ok(DailyReportDecision::Disabled);
    };
    if enabled != 1 {
        return Ok(DailyReportDecision::Disabled);
    }

    let tz_name = user_timezone(db, user_id).await?;
    if (hour_in_tz(now_utc, &tz_name) as i64) < target_hour {
        return Ok(DailyReportDecision::NotDueYet);
    }

    let (local_day, start_at, end_at) = day_bounds_for_tz(now_utc, &tz_name)?;
    let date_str = local_day.format("%Y-%m-%d").to_string();
    let idempotency_key = format!("daily_report:{user_id}:{date_str}");
    let already_logged: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM notification_logs WHERE idempotency_key = ?)",
    )
    .bind(&idempotency_key)
    .fetch_one(db)
    .await?;
    if already_logged {
        return Ok(DailyReportDecision::AlreadySent);
    }

    let confirmed_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM meals WHERE user_id = ? AND status = 'confirmed' \
         AND created_at >= ? AND created_at < ?",
    )
    .bind(user_id)
    .bind(start_at)
    .bind(end_at)
    .fetch_one(db)
    .await?;
    if confirmed_count == 0 {
        return Ok(DailyReportDecision::InsufficientData);
    }

    let summary = today_summary_at(db, user_id, now_utc).await?;
    let totals = today_totals(db, user_id, now_utc).await?;
    let (sleep_today_mins, _) =
        overnight_sleep_for_date(db, user_id, &date_str, &tz_name).await?;
    let workout_addon = crate::workout::daily_report_workout_addon(
        db,
        user_id,
        &date_str,
        totals[1],
        sleep_today_mins,
    )
    .await?
    .unwrap_or_default();
    Ok(DailyReportDecision::Send {
        idempotency_key,
        message: format!("Laporan harian otomatis\n\n{summary}{workout_addon}"),
    })
}

pub async fn record_notification(
    db: &SqlitePool,
    user_id: UserId,
    notification_type: &str,
    idempotency_key: &str,
    now_ms: i64,
) -> Result<bool> {
    let result = sqlx::query(
        "INSERT INTO notification_logs (user_id, notification_type, idempotency_key, status, sent_at) \
         VALUES (?, ?, ?, 'sent', ?) ON CONFLICT(idempotency_key) DO NOTHING",
    )
    .bind(user_id)
    .bind(notification_type)
    .bind(idempotency_key)
    .bind(now_ms)
    .execute(db)
    .await?;
    Ok(result.rows_affected() > 0)
}

pub async fn log_weight(db: &SqlitePool, user_id: UserId, arg: &str) -> Result<String> {
    let normalized = arg.replace(',', ".");
    let Ok(kg) = normalized.trim().parse::<f64>() else {
        return Ok("Masukkan berat badan dalam kg, misalnya: /weight 68.5".into());
    };
    if !kg.is_finite() || !(20.0..=300.0).contains(&kg) {
        return Ok("Berat badan harus antara 20 sampai 300 kg.".into());
    }
    let previous: Option<f64> = sqlx::query_scalar(
        "SELECT weight_kg FROM weight_logs WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;

    let now_utc = Utc::now();
    let tz_name = user_timezone(db, user_id).await?;
    let local_date = local_date_for_tz(now_utc, &tz_name)
        .format("%Y-%m-%d")
        .to_string();
    sqlx::query(
        "INSERT INTO weight_logs (user_id, weight_kg, provider, recorded_at, local_date, tz) \
         VALUES (?, ?, 'manual', ?, ?, ?)",
    )
    .bind(user_id)
    .bind(kg)
    .bind(now_utc.timestamp_millis())
    .bind(&local_date)
    .bind(&tz_name)
    .execute(db)
    .await?;

    let _ = crate::workout::maybe_reanchor_on_weight_change(
        db,
        user_id,
        &local_date,
        now_utc.timestamp_millis(),
    )
    .await;

    let diff_note = previous
        .map(|prev| {
            let diff = kg - prev;
            if diff.abs() < 0.05 {
                " (sama dengan catatan terakhir)".to_owned()
            } else if diff > 0.0 {
                format!(" (+{diff:.1} kg dari catatan terakhir)")
            } else {
                format!(" ({diff:.1} kg dari catatan terakhir)")
            }
        })
        .unwrap_or_default();
    Ok(format!("Berat badan tercatat: {kg:.1} kg{diff_note}."))
}

pub async fn log_water(db: &SqlitePool, user_id: UserId, arg: &str) -> Result<String> {
    let Ok(ml) = arg.trim().parse::<i64>() else {
        return Ok("Masukkan jumlah air dalam ml, misalnya: /water 250".into());
    };
    if !(10..=5000).contains(&ml) {
        return Ok("Jumlah air per catatan harus antara 10 sampai 5000 ml.".into());
    }
    let now_utc = Utc::now();
    let tz_name = user_timezone(db, user_id).await?;
    let (local_day, start_at, end_at) = day_bounds_for_tz(now_utc, &tz_name)?;
    let local_date = local_day.format("%Y-%m-%d").to_string();
    sqlx::query(
        "INSERT INTO hydration_logs (user_id, amount_ml, recorded_at, local_date, tz) \
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(user_id)
    .bind(ml)
    .bind(now_utc.timestamp_millis())
    .bind(&local_date)
    .bind(&tz_name)
    .execute(db)
    .await?;

    let total_ml: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_ml), 0) FROM hydration_logs WHERE user_id = ? AND recorded_at >= ? AND recorded_at < ?",
    )
    .bind(user_id)
    .bind(start_at)
    .bind(end_at)
    .fetch_one(db)
    .await?;
    Ok(format!(
        "Minum air tercatat: +{ml} ml. Total hidrasi hari ini: {total_ml} ml."
    ))
}

pub async fn evaluate_morning_coach(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
) -> Result<DailyReportDecision> {
    let enabled: Option<i64> = sqlx::query_scalar(
        "SELECT daily_report_enabled FROM users WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    if enabled != Some(1) {
        return Ok(DailyReportDecision::Disabled);
    }

    let tz_name = user_timezone(db, user_id).await?;
    let hour = hour_in_tz(now_utc, &tz_name);
    // Hybrid window: 05:00..=07:59 local time (05:00 check, 07:00 fallback).
    if !(5..=7).contains(&hour) {
        return Ok(DailyReportDecision::NotDueYet);
    }

    let (local_day, today_start, today_end) = day_bounds_for_tz(now_utc, &tz_name)?;
    let date_str = local_day.format("%Y-%m-%d").to_string();
    let idempotency_key = format!("morning_coach:{user_id}:{date_str}");
    let already_logged: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM notification_logs WHERE idempotency_key = ?)",
    )
    .bind(&idempotency_key)
    .fetch_one(db)
    .await?;
    if already_logged {
        return Ok(DailyReportDecision::AlreadySent);
    }

    let (mut sleep_today_mins, _) =
        overnight_sleep_for_date(db, user_id, &date_str, &tz_name).await?;
    if sleep_today_mins.is_none() {
        // Fallback jika sleep_records lama belum mengisi local_date sesuai tz
        let raw_segments: Vec<(i64, i64, i64)> = sqlx::query_as(
            "SELECT start_at, end_at, duration_minutes FROM sleep_records
             WHERE user_id = ? AND end_at >= ? AND end_at < ? ORDER BY start_at ASC",
        )
        .bind(user_id)
        .bind(today_start)
        .bind(today_end)
        .fetch_all(db)
        .await?;
        sleep_today_mins = crate::workout::compute_overnight_sleep_minutes(&raw_segments, &tz_name);
    }

    // Hybrid rule: before 07:00 WIB, trigger only if today's sleep record is already synced.
    if hour < 7 && sleep_today_mins.is_none() {
        return Ok(DailyReportDecision::InsufficientData);
    }

    let yesterday_start = today_start - 24 * 60 * 60 * 1000;
    let (y_count, y_kcal, y_protein): (i64, f64, f64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(calories_kcal), 0.0), COALESCE(SUM(protein_grams), 0.0) \
         FROM meals WHERE user_id = ? AND status = 'confirmed' \
         AND created_at >= ? AND created_at < ?",
    )
    .bind(user_id)
    .bind(yesterday_start)
    .bind(today_start)
    .fetch_one(db)
    .await?;

    let latest_weight: Option<f64> = sqlx::query_scalar(
        "SELECT weight_kg FROM weight_logs WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;

    if sleep_today_mins.is_none() && y_count == 0 && latest_weight.is_none() {
        return Ok(DailyReportDecision::InsufficientData);
    }

    let sleep_line = sleep_today_mins
        .map(|mins| {
            let (label, _) = sleep_quality_assessment(mins);
            format!(
                "Tidur semalam: {} jam {} menit ({label}).",
                mins / 60,
                mins % 60
            )
        })
        .unwrap_or_else(|| "Data tidur/wearable: belum tersinkron.".to_owned());
    let nutrition_line = if y_count > 0 {
        format!(
            "Asupan kemarin: {y_count} catatan (~{} kkal, protein {} g).",
            y_kcal.round() as i64,
            y_protein.round() as i64
        )
    } else {
        "Asupan kemarin: belum ada catatan makanan.".to_owned()
    };
    let weight_line = latest_weight
        .map(|kg| format!("Berat badan terakhir: {kg:.1} kg."))
        .unwrap_or_else(|| "Berat badan: belum ada catatan (/weight).".to_owned());

    let targets: Option<(Option<f64>, Option<f64>, Option<i64>)> = sqlx::query_as(
        "SELECT target_calories, target_protein_grams, target_water_ml FROM user_targets WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let target_line = match targets {
        Some((cal, prot, water)) if cal.is_some() || prot.is_some() || water.is_some() => {
            let mut parts = Vec::new();
            if let Some(c) = cal {
                parts.push(format!("~{} kkal", c.round() as i64));
            }
            if let Some(p) = prot {
                parts.push(format!("protein {} g", p.round() as i64));
            }
            if let Some(w) = water {
                parts.push(format!("air {w} ml"));
            }
            format!("\n• Target harian: {}.", parts.join(" · "))
        }
        _ => String::new(),
    };

    let mode_label = if sleep_today_mins.is_some() {
        "sleep data tersedia"
    } else {
        "fallback 07:00 WIB"
    };
    let workout_line = crate::workout::morning_coach_workout_addon(
        db,
        user_id,
        &date_str,
        sleep_today_mins,
    )
    .await?
    .unwrap_or_default();
    let sleep_focus = sleep_today_mins
        .map(|mins| sleep_quality_assessment(mins).1)
        .unwrap_or("catat makanan dan minum air (/water) agar ringkasan harian akurat.");
    let message = format!(
        "Morning Coach ({date_str} · {mode_label})\n\n\
         • {sleep_line}\n\
         • {nutrition_line}\n\
         • {weight_line}{target_line}{workout_line}\n\n\
         Fokus hari ini: {sleep_focus} Tanya kapan saja lewat /ask."
    );
    Ok(DailyReportDecision::Send {
        idempotency_key,
        message,
    })
}

pub fn sleep_quality_assessment(mins: i64) -> (&'static str, &'static str) {
    if mins < 360 {
        (
            "Kurang",
            "tidur singkat — utamakan asupan protein, kurangi gula tambahan, dan istirahat lebih awal malam ini.",
        )
    } else if mins < 420 {
        (
            "Cukup",
            "durasi cukup — jaga hidrasi dan usahakan tambah 30–60 menit tidur malam ini.",
        )
    } else if mins <= 540 {
        (
            "Baik",
            "pemulihan optimal — kesiapan energi baik untuk aktivitas Moderate/Vigorous.",
        )
    } else {
        (
            "Berlebih",
            "tidur cukup panjang — jaga ritme aktivitas ringan di siang hari.",
        )
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DailySummaryRow {
    pub local_user_id: i64,
    pub local_date: String,
    pub calories_kcal: f64,
    pub protein_grams: f64,
    pub carbs_grams: f64,
    pub fat_grams: f64,
    pub water_ml: i64,
    pub sleep_minutes: Option<i64>,
    pub steps: Option<i64>,
    pub weight_kg: Option<f64>,
    pub weight_source: Option<String>,
    pub sleep_source: Option<String>,
    pub steps_source: Option<String>,
    pub light_minutes: Option<i64>,
    pub moderate_minutes: Option<i64>,
    pub vigorous_minutes: Option<i64>,
    pub active_zone_minutes: Option<i64>,
    pub activity_calories_kcal: Option<f64>,
    pub exercises_summary: Option<String>,
    pub workout_session_key: Option<String>,
    pub workout_session_title: Option<String>,
    pub workout_readiness_choice: Option<String>,
    pub workout_adherence_status: Option<String>,
    pub workout_completed_source: Option<String>,
}

/// Menghitung ulang ringkasan harian dari SQLite untuk `(user_id, local_date)`.
/// Dipakai saat konfirmasi makanan, log berat/air, atau sync wearable agar
/// koreksi dan data yang telat masuk otomatis ikut terhitung.
pub async fn recompute_daily_summary(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
) -> Result<DailySummaryRow> {
    let tz_name = user_timezone(db, user_id)
        .await
        .unwrap_or_else(|_| "Asia/Jakarta".to_owned());
    let (kcal, protein, carbs, fat): (f64, f64, f64, f64) = sqlx::query_as(
        "SELECT COALESCE(SUM(calories_kcal), 0.0), COALESCE(SUM(protein_grams), 0.0),
                COALESCE(SUM(carbohydrate_grams), 0.0), COALESCE(SUM(fat_grams), 0.0)
         FROM meals
         WHERE user_id = ? AND status = 'confirmed' AND local_date = ?",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_one(db)
    .await?;

    let water_ml: i64 = sqlx::query_scalar(
        "SELECT COALESCE(SUM(amount_ml), 0) FROM hydration_logs WHERE user_id = ? AND local_date = ?",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_one(db)
    .await?;

    let (sleep_minutes, sleep_source) =
        overnight_sleep_for_date(db, user_id, local_date, &tz_name).await?;

    let steps_source = pick_source(db, user_id, Metric::Steps, local_date).await?;
    let steps: Option<i64> = if let Some(ref src) = steps_source {
        sqlx::query_scalar(
            "SELECT steps FROM activity_records WHERE user_id = ? AND provider = ? AND local_date = ? LIMIT 1",
        )
        .bind(user_id)
        .bind(src)
        .bind(local_date)
        .fetch_optional(db)
        .await?
    } else {
        None
    };

    let weight_source = pick_source(db, user_id, Metric::Weight, local_date).await?;
    let weight_kg: Option<f64> = if let Some(ref src) = weight_source {
        sqlx::query_scalar(
            "SELECT weight_kg FROM weight_logs WHERE user_id = ? AND provider = ? AND local_date = ? ORDER BY recorded_at DESC LIMIT 1",
        )
        .bind(user_id)
        .bind(src)
        .bind(local_date)
        .fetch_optional(db)
        .await?
    } else {
        None
    };

    let activity_row: Option<(i64, i64, i64, i64, f64, Option<String>)> = sqlx::query_as(
        "SELECT light_minutes, moderate_minutes, vigorous_minutes, active_zone_minutes,
                activity_calories_kcal, exercises_json
         FROM activity_intensity_daily
         WHERE user_id = ? AND local_date = ?
         ORDER BY (exercises_json IS NOT NULL OR active_zone_minutes > 0) DESC, updated_at DESC
         LIMIT 1",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_optional(db)
    .await?;

    let (
        light_minutes,
        moderate_minutes,
        vigorous_minutes,
        active_zone_minutes,
        activity_calories_kcal,
        exercises_summary,
    ) = match activity_row {
        Some((l, m, v, azm, kcal_act, ex)) => (
            Some(l),
            Some(m),
            Some(v),
            Some(azm),
            (kcal_act > 0.0).then_some(kcal_act),
            ex,
        ),
        None => (None, None, None, None, None, None),
    };

    let workout_settings = crate::workout::load_workout_settings(db, user_id)
        .await
        .unwrap_or_default();
    let adherence = crate::workout::sync_and_get_adherence(db, user_id, local_date, &workout_settings)
        .await
        .unwrap_or(None);

    Ok(DailySummaryRow {
        local_user_id: user_id.0,
        local_date: local_date.to_owned(),
        calories_kcal: kcal,
        protein_grams: protein,
        carbs_grams: carbs,
        fat_grams: fat,
        water_ml,
        sleep_minutes,
        steps,
        weight_kg,
        weight_source,
        sleep_source,
        steps_source,
        light_minutes,
        moderate_minutes,
        vigorous_minutes,
        active_zone_minutes,
        activity_calories_kcal,
        exercises_summary,
        workout_session_key: adherence.as_ref().map(|a| a.session_key.clone()),
        workout_session_title: adherence.as_ref().map(|a| a.session_title.clone()),
        workout_readiness_choice: adherence
            .as_ref()
            .map(|a| a.readiness_choice.as_str().to_owned()),
        workout_adherence_status: adherence.as_ref().map(|a| a.status.clone()),
        workout_completed_source: adherence
            .as_ref()
            .and_then(|a| a.completed_source.clone()),
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn upsert_activity_intensity(
    db: &SqlitePool,
    user_id: UserId,
    provider: &str,
    local_date: &str,
    light_minutes: i64,
    moderate_minutes: i64,
    vigorous_minutes: i64,
    active_zone_minutes: i64,
    activity_calories_kcal: f64,
    exercises_json: Option<&str>,
    updated_at: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO activity_intensity_daily (
            user_id, provider, local_date, light_minutes, moderate_minutes,
            vigorous_minutes, active_zone_minutes, activity_calories_kcal, exercises_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, provider, local_date) DO UPDATE SET
            light_minutes = excluded.light_minutes,
            moderate_minutes = excluded.moderate_minutes,
            vigorous_minutes = excluded.vigorous_minutes,
            active_zone_minutes = excluded.active_zone_minutes,
            activity_calories_kcal = excluded.activity_calories_kcal,
            exercises_json = excluded.exercises_json,
            updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(provider)
    .bind(local_date)
    .bind(light_minutes)
    .bind(moderate_minutes)
    .bind(vigorous_minutes)
    .bind(active_zone_minutes)
    .bind(activity_calories_kcal)
    .bind(exercises_json)
    .bind(updated_at)
    .execute(db)
    .await?;
    Ok(())
}
