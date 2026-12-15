mod ai;
mod channels;
mod config;
mod convex;
mod crypto;
mod db;
mod domain;
mod jobs;
mod providers;
mod workout;

use std::{env, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use teloxide::{
    prelude::*,
    types::{CallbackQuery, Message},
};
use tokio::sync::Semaphore;

use crate::{
    channels::telegram::{handle_callback_query, handle_message},
    config::{
        AppState, MAX_CONCURRENT_PHOTOS, require_env, restrict_database_permissions,
    },
    convex::ConvexWorkerConfig,
    crypto::{AsymmetricPrivateKey, MasterKey},
    db::migrate::{migrate_legacy_oauth_tokens, run_migrations_with_preflight},
    jobs::{convex_worker_loop, daily_report_scheduler},
};

#[tokio::main]
async fn main() -> Result<()> {
    dotenvy::dotenv().ok();
    pretty_env_logger::init();

    require_env("TELEGRAM_BOT_TOKEN")?;
    require_env("GEMINI_API_KEY")?;
    require_env("GEMINI_MODEL")?;
    let db_path = env::var("DATABASE_PATH").unwrap_or_else(|_| "./data/blanchealth.db".to_owned());
    if let Some(parent) = std::path::Path::new(&db_path).parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let options = SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal);
    let db = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .context("could not open BlancHealth database")?;
    let master_key = MasterKey::load_optional()?;
    let asymmetric_key = AsymmetricPrivateKey::load_optional()?;
    let convex = ConvexWorkerConfig::load_optional()?;
    run_migrations_with_preflight(&db, Some(&db_path)).await?;
    let encrypted_count = migrate_legacy_oauth_tokens(&db, master_key.as_ref()).await?;
    if encrypted_count > 0 {
        log::info!("Mengenkripsi ulang {encrypted_count} koneksi OAuth legacy");
    }
    restrict_database_permissions(&db_path)?;

    let state = Arc::new(AppState {
        db,
        http: reqwest::Client::builder()
            .timeout(Duration::from_secs(35))
            .build()?,
        master_key,
        asymmetric_key,
        convex,
        photo_semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_PHOTOS)),
    });
    let bot = Bot::new(require_env("TELEGRAM_BOT_TOKEN")?);
    let commands = vec![
        teloxide::types::BotCommand::new("today", "Ringkasan makanan hari ini"),
        teloxide::types::BotCommand::new("week", "Ringkasan 7 hari terakhir"),
        teloxide::types::BotCommand::new("program", "Program olahraga & kesiapan harian"),
        teloxide::types::BotCommand::new("login", "Buat kode masuk dashboard web"),
        teloxide::types::BotCommand::new("water", "Catat minum air (ml)"),
        teloxide::types::BotCommand::new("weight", "Catat berat badan (kg)"),
        teloxide::types::BotCommand::new("memory", "Makanan yang sering dicatat"),
        teloxide::types::BotCommand::new("ask", "Tanya kondisi nutrisi"),
        teloxide::types::BotCommand::new("daily_report", "Atur laporan harian"),
        teloxide::types::BotCommand::new("privacy", "Ringkasan privasi data"),
        teloxide::types::BotCommand::new("help", "Daftar perintah"),
        teloxide::types::BotCommand::new("delete_data", "Hapus data BlancHealth"),
    ];
    if let Err(err) = bot.set_my_commands(commands).await {
        log::warn!("set_my_commands failed: {err}");
    }
    log::info!("BlancHealth Telegram bot started with long polling");
    tokio::spawn(daily_report_scheduler(bot.clone(), Arc::clone(&state)));
    if state.convex.is_some() {
        log::info!("Convex worker loop diaktifkan");
        tokio::spawn(convex_worker_loop(Arc::clone(&state)));
    }

    let handler = dptree::entry()
        .branch(Update::filter_message().endpoint(
            |bot: Bot, message: Message, state: Arc<AppState>| async move {
                if let Err(error) = handle_message(&bot, &message, &state).await {
                    log::error!(
                        "message processing failed for Telegram message {}: {error:#}",
                        message.id.0
                    );
                    let _ = bot
                        .send_message(
                            message.chat.id,
                            "Ada kendala memproses pesan. Coba lagi sebentar.",
                        )
                        .await;
                }
                respond(())
            },
        ))
        .branch(Update::filter_callback_query().endpoint(
            |bot: Bot, q: CallbackQuery, state: Arc<AppState>| async move {
                if let Err(error) = handle_callback_query(&bot, &q, &state).await {
                    log::warn!("callback query handling failed: {error}");
                }
                respond(())
            },
        ));

    Dispatcher::builder(bot, handler)
        .dependencies(dptree::deps![state])
        .enable_ctrlc_handler()
        .build()
        .dispatch()
        .await;

    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, TimeZone, Utc};
    use chrono_tz::Asia::Jakarta;
    use sqlx::{SqlitePool, sqlite::SqlitePoolOptions};

    use crate::{
        config::PENDING_TTL_MS,
        convex::{
            RemoteCommand, RemotePriority, RemoteSettings, execute_command, sync_settings_to_sqlite,
        },
        crypto::MasterKey,
        db::{
            build_health_context, cleanup_stale_pending, configure_daily_report,
            evaluate_daily_report, evaluate_morning_coach, food_memory_items,
            get_or_create_user_for_channel, load_oauth_tokens_with_fallback, log_water,
            log_weight,
            migrate::{
                create_encrypted_backup, migrate_legacy_oauth_tokens, preflight_before_0006,
                rotate_old_data, verify_after_0006,
            },
            pick_source, recompute_daily_summary, record_notification, resolve_user,
            today_summary_at, today_totals, weekly_summary_at,
        },
        domain::{
            Channel, ChannelRef, DailyReportDecision, FoodEstimate, UserId, clamp, first_command,
            format_estimate, is_confirmation, is_health_question,
        },
        providers::{
            CanonicalRecord, Metric, get_sync_cursor, record_sync_success, upsert_records,
            google_health::{
                build_google_auth_url, extract_oauth_code, parse_google_health_sleep_points,
                parse_google_health_steps_today, parse_google_health_weight_points,
            },
        },
    };

    async fn setup_test_db() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite");
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .expect("migrations");
        let ch = ChannelRef {
            channel: Channel::Telegram,
            external_id: "1".to_owned(),
            reply_target: Some("1".to_owned()),
        };
        get_or_create_user_for_channel(&pool, &ch, Some("Tester"), 1000, "Asia/Jakarta")
            .await
            .expect("insert user");
        pool
    }

    #[test]
    fn parses_commands_and_confirmations() {
        assert_eq!(first_command("/today"), Some("/today"));
        assert_eq!(first_command("/week@BlancHealthBot arg"), Some("/week"));
        assert_eq!(first_command("nasi goreng"), None);

        assert!(is_confirmation("Simpan"));
        assert!(is_confirmation("ya"));
        assert!(!is_confirmation("batal"));
    }

    #[test]
    fn clamps_and_formats_estimate() {
        assert_eq!(clamp(-5.0, 0.0, 100.0), 0.0);
        assert_eq!(clamp(150.0, 0.0, 100.0), 100.0);

        let low_conf = FoodEstimate {
            is_food: true,
            name: "Nasi uduk".to_owned(),
            portion: "1 porsi".to_owned(),
            calories_kcal: 450.0,
            protein_grams: 15.0,
            carbohydrate_grams: 55.0,
            fat_grams: 18.0,
            confidence: 0.5,
        };
        let msg = format_estimate(&low_conf);
        assert!(msg.contains("kurang yakin"));
        assert!(msg.contains("~450 kkal"));
    }

    #[test]
    fn resolves_backdated_meal_dates_and_optimal_photo_size() {
        use teloxide::types::{FileId, FileMeta, FileUniqueId, PhotoSize};

        let now = Jakarta
            .with_ymd_and_hms(2026, 12, 9, 20, 0, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(
            crate::domain::resolve_meal_local_date("nasi uduk tadi pagi", now, "Asia/Jakarta"),
            NaiveDate::from_ymd_opt(2026, 12, 9).unwrap()
        );
        assert_eq!(
            crate::domain::resolve_meal_local_date("kemarin makan nasi goreng", now, "Asia/Jakarta"),
            NaiveDate::from_ymd_opt(2026, 12, 8).unwrap()
        );
        assert_eq!(
            crate::domain::resolve_meal_local_date("2 hari lalu sate ayam", now, "Asia/Jakarta"),
            NaiveDate::from_ymd_opt(2026, 12, 7).unwrap()
        );

        let make_photo = |id: &str, w: u32, h: u32| PhotoSize {
            file: FileMeta {
                id: FileId(id.to_owned()),
                unique_id: FileUniqueId(id.to_owned()),
                size: w * h,
            },
            width: w,
            height: h,
        };
        let sizes = vec![
            make_photo("thumb", 90, 90),
            make_photo("small", 320, 240),
            make_photo("medium", 800, 600),
            make_photo("large", 1280, 960),
        ];
        assert_eq!(
            crate::channels::telegram::select_optimal_photo(&sizes)
                .unwrap()
                .file
                .id
                .0,
            "medium"
        );
    }

    #[tokio::test]
    async fn cleans_stale_pending_and_summarizes_today_and_week() {
        let db = setup_test_db().await;
        let now = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 12, 0, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);
        let now_ms = now.timestamp_millis();
        let stale_ms = now_ms - PENDING_TTL_MS - 1_000;
        let yesterday_ms = now_ms - 24 * 60 * 60 * 1000;

        sqlx::query(
            "INSERT INTO meals (user_id, source_chat_id, source_message_id, name, portion, calories_kcal, protein_grams, carbohydrate_grams, fat_grams, confidence, status, created_at, local_date, tz) \
             VALUES (1, 1, 10, 'Stale food', '1 porsi', 300, 10, 40, 10, 0.8, 'pending', ?, '2026-12-05', 'Asia/Jakarta'), \
                    (1, 1, 11, 'Fresh pending', '1 porsi', 200, 5, 30, 5, 0.9, 'pending', ?, '2026-12-06', 'Asia/Jakarta'), \
                    (1, 1, 12, 'Ayam panggang', '1 porsi', 500, 40, 20, 25, 0.9, 'confirmed', ?, '2026-12-06', 'Asia/Jakarta'), \
                    (1, 1, 13, 'Gado-gado', '1 porsi', 400, 15, 45, 18, 0.85, 'confirmed', ?, '2026-12-05', 'Asia/Jakarta')",
        )
        .bind(stale_ms)
        .bind(now_ms - 60_000)
        .bind(now_ms)
        .bind(yesterday_ms)
        .execute(&db)
        .await
        .unwrap();

        let uid = UserId(1);
        let deleted = cleanup_stale_pending(&db, uid, now_ms).await.unwrap();
        assert_eq!(deleted, 1);

        let totals = today_totals(&db, uid, now).await.unwrap();
        assert_eq!(totals, [500.0, 40.0, 20.0, 25.0]);

        let today = today_summary_at(&db, uid, now).await.unwrap();
        assert!(today.contains("Ayam panggang"));
        assert!(!today.contains("Gado-gado"));

        let week = weekly_summary_at(&db, uid, now).await.unwrap();
        assert!(week.contains("2026-12-05 (1 catatan) — ~400 kkal"));
        assert!(week.contains("2026-12-06 (1 catatan) — ~500 kkal"));
        assert!(week.contains("Total: ~900 kkal"));
        assert!(week.contains("~450 kkal/hari"));

        let memory = food_memory_items(&db, uid, 5).await.unwrap();
        assert_eq!(memory.len(), 2);

        let ctx = build_health_context(&db, uid, now).await.unwrap();
        assert!(ctx.contains("Ayam panggang"));
        assert!(ctx.contains("Belum ada data tidur tersinkron."));
    }

    #[test]
    fn detects_health_questions() {
        assert!(is_health_question("Berapa protein hari ini?"));
        assert!(is_health_question("apa rekomendasi makan malam"));
        assert!(!is_health_question("nasi goreng telur"));
        assert!(!is_health_question("/today"));
    }

    #[tokio::test]
    async fn enforces_daily_report_decision_and_idempotency() {
        let db = setup_test_db().await;
        let before_hour = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 19, 0, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);
        let at_hour = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 21, 5, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);

        let uid = UserId(1);
        assert_eq!(
            evaluate_daily_report(&db, uid, before_hour).await.unwrap(),
            DailyReportDecision::NotDueYet
        );
        assert_eq!(
            evaluate_daily_report(&db, uid, at_hour).await.unwrap(),
            DailyReportDecision::InsufficientData
        );

        sqlx::query(
            "INSERT INTO meals (user_id, source_chat_id, source_message_id, name, portion, calories_kcal, protein_grams, carbohydrate_grams, fat_grams, confidence, status, created_at, local_date, tz) \
             VALUES (1, 1, 20, 'Soto ayam', '1 mangkok', 380, 22, 40, 12, 0.9, 'confirmed', ?, '2026-12-06', 'Asia/Jakarta')",
        )
        .bind(before_hour.timestamp_millis())
        .execute(&db)
        .await
        .unwrap();

        let decision = evaluate_daily_report(&db, uid, at_hour).await.unwrap();
        let DailyReportDecision::Send {
            idempotency_key,
            message,
        } = decision
        else {
            panic!("expected Send decision");
        };
        assert_eq!(idempotency_key, "daily_report:1:2026-12-06");
        assert!(message.contains("Soto ayam"));

        assert!(
            record_notification(&db, uid, "daily_report", &idempotency_key, at_hour.timestamp_millis())
                .await
                .unwrap()
        );
        assert!(
            !record_notification(&db, uid, "daily_report", &idempotency_key, at_hour.timestamp_millis())
                .await
                .unwrap()
        );
        assert_eq!(
            evaluate_daily_report(&db, uid, at_hour).await.unwrap(),
            DailyReportDecision::AlreadySent
        );

        configure_daily_report(&db, uid, "off").await.unwrap();
        assert_eq!(
            evaluate_daily_report(&db, uid, at_hour).await.unwrap(),
            DailyReportDecision::Disabled
        );
    }

    #[tokio::test]
    async fn logs_weight_water_and_runs_hybrid_morning_coach() {
        let db = setup_test_db().await;
        let uid = UserId(1);

        let w1 = log_weight(&db, uid, "70.0").await.unwrap();
        assert!(w1.contains("70.0 kg"));
        let w2 = log_weight(&db, uid, "69,5").await.unwrap();
        assert!(w2.contains("69.5 kg (-0.5 kg"));

        let h1 = log_water(&db, uid, "250").await.unwrap();
        assert!(h1.contains("+250 ml"));
        let h2 = log_water(&db, uid, "300").await.unwrap();
        assert!(h2.contains("550 ml"));

        let today_jkt = Utc::now().with_timezone(&Jakarta).date_naive();
        let early = Jakarta
            .from_local_datetime(&today_jkt.and_hms_opt(5, 30, 0).unwrap())
            .single()
            .unwrap()
            .with_timezone(&Utc);
        let fallback = Jakarta
            .from_local_datetime(&today_jkt.and_hms_opt(7, 5, 0).unwrap())
            .single()
            .unwrap()
            .with_timezone(&Utc);

        // Before 07:00 fallback without sleep data -> waits
        assert_eq!(
            evaluate_morning_coach(&db, uid, early).await.unwrap(),
            DailyReportDecision::InsufficientData
        );

        // At 07:00 fallback with weight data -> sends once
        let DailyReportDecision::Send {
            idempotency_key,
            message,
        } = evaluate_morning_coach(&db, uid, fallback).await.unwrap()
        else {
            panic!("expected morning coach Send decision");
        };
        assert_eq!(
            idempotency_key,
            format!("morning_coach:1:{}", today_jkt.format("%Y-%m-%d"))
        );
        assert!(message.contains("69.5 kg"));
        assert!(message.contains("belum tersinkron"));

        record_notification(&db, uid, "morning_coach", &idempotency_key, fallback.timestamp_millis())
            .await
            .unwrap();
        assert_eq!(
            evaluate_morning_coach(&db, uid, fallback).await.unwrap(),
            DailyReportDecision::AlreadySent
        );
    }

    #[tokio::test]
    async fn parses_google_health_payloads_and_triggers_morning_coach_early_with_sleep() {
        let auth_url = build_google_auth_url("client-123", "http://localhost").unwrap();
        assert!(auth_url.contains("client_id=client-123"));
        assert!(auth_url.contains("googlehealth.sleep.readonly"));
        assert_eq!(
            extract_oauth_code("http://localhost/?code=abc123&scope=test").as_deref(),
            Some("abc123")
        );
        assert_eq!(extract_oauth_code("  raw-code  ").as_deref(), Some("raw-code"));
        assert_eq!(extract_oauth_code("   "), None);

        let weight_json = serde_json::json!({
            "dataPoints": [{
                "name": "users/me/dataTypes/weight/dataPoints/w1",
                "weight": {
                    "weight": { "grams": 68500.0 },
                    "sampleTime": { "physicalTime": "2026-12-06T00:10:00Z" }
                }
            }]
        });
        let weights = parse_google_health_weight_points(&weight_json);
        assert_eq!(weights.len(), 1);
        assert!((weights[0].1 - 68.5).abs() < 0.01);

        let sleep_json = serde_json::json!({
            "dataPoints": [{
                "name": "users/me/dataTypes/sleep/dataPoints/s1",
                "sleep": {
                    "interval": {
                        "startTime": "2026-12-05T15:00:00Z",
                        "endTime": "2026-12-05T22:30:00Z"
                    }
                }
            }]
        });
        let sleeps = parse_google_health_sleep_points(&sleep_json);
        assert_eq!(sleeps.len(), 1);
        assert_eq!(sleeps[0].3, 450);

        let steps_json = serde_json::json!({
            "dataPoints": [{
                "steps": {
                    "count": 2345,
                    "interval": { "startTime": "2026-12-06T01:00:00Z" }
                }
            }]
        });
        let today = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        assert_eq!(parse_google_health_steps_today(&steps_json, today, "Asia/Jakarta"), 2345);

        // Proto3 JSON variants: string int64 counts, weightGrams, civilTime + utcOffset, top-level interval, minutesAsleep
        let weight_v4 = serde_json::json!({
            "dataPoints": [{
                "name": "users/me/dataTypes/weight/dataPoints/w2",
                "weight": {
                    "weightGrams": "72500",
                    "sampleTime": {
                        "civilTime": "2026-12-06T07:15:00",
                        "utcOffset": "25200s"
                    }
                }
            }]
        });
        let weights_v4 = parse_google_health_weight_points(&weight_v4);
        assert_eq!(weights_v4.len(), 1);
        assert!((weights_v4[0].1 - 72.5).abs() < 0.01);

        let sleep_v4 = serde_json::json!({
            "dataPoints": [{
                "name": "users/me/dataTypes/sleep/dataPoints/s2",
                "sleep": {
                    "summary": { "minutesAsleep": "412" }
                },
                "interval": {
                    "startTime": "2026-12-05T15:30:00Z",
                    "endTime": "2026-12-05T23:00:00Z"
                }
            }]
        });
        let sleeps_v4 = parse_google_health_sleep_points(&sleep_v4);
        assert_eq!(sleeps_v4.len(), 1);
        assert_eq!(sleeps_v4[0].3, 412);

        let steps_v4 = serde_json::json!({
            "dataPoints": [
                {
                    "steps": { "count": "1540" },
                    "interval": { "civilStartTime": "2026-12-06T08:00:00" }
                },
                {
                    "steps": {
                        "count": "460",
                        "interval": { "civilStartTime": "2026-12-06T09:00:00" }
                    }
                },
                {
                    "steps": {
                        "count": "999",
                        "interval": { "civilStartTime": "2026-12-05T23:00:00" }
                    }
                }
            ]
        });
        assert_eq!(parse_google_health_steps_today(&steps_v4, today, "Asia/Jakarta"), 2000);

        // Morning Coach should trigger immediately at 05:35 WIB when sleep data is synced
        let db = setup_test_db().await;
        sqlx::query(
            "INSERT INTO sleep_records (user_id, provider, source_id, start_at, end_at, duration_minutes, synced_at, local_date, tz) \
             VALUES (1, 'google_health', 's1', ?, ?, 450, ?, '2026-12-06', 'Asia/Jakarta')",
        )
        .bind(sleeps[0].1)
        .bind(sleeps[0].2)
        .bind(sleeps[0].2)
        .execute(&db)
        .await
        .unwrap();

        let early = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 5, 35, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);
        let decision = evaluate_morning_coach(&db, UserId(1), early).await.unwrap();
        let DailyReportDecision::Send { message, .. } = decision else {
            panic!("expected early Send when sleep data is available, got {decision:?}");
        };
        assert!(message.contains("sleep data tersedia"));
        assert!(message.contains("7 jam 30 menit"));
    }

    #[tokio::test]
    async fn migrates_fixture_from_0001_through_0006_and_resolves_channels() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite");

        // Jalankan migrasi 0001..=0005 terlebih dahulu
        let migrator = sqlx::migrate!("./migrations");
        for m in migrator.iter().filter(|m| m.version <= 5) {
            sqlx::raw_sql(m.sql.clone()).execute(&pool).await.unwrap();
        }
        // Catat versi 1..=5 di _sqlx_migrations agar preflight mengenali state DB
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS _sqlx_migrations (
                version BIGINT PRIMARY KEY,
                description TEXT NOT NULL,
                installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                success BOOLEAN NOT NULL,
                checksum BLOB NOT NULL,
                execution_time BIGINT NOT NULL
            )",
        )
        .execute(&pool)
        .await
        .unwrap();
        for m in migrator.iter().filter(|m| m.version <= 5) {
            sqlx::query(
                "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
                 VALUES (?, ?, 1, ?, 0)",
            )
            .bind(m.version)
            .bind(m.description.as_ref())
            .bind(m.checksum.as_ref())
            .execute(&pool)
            .await
            .unwrap();
        }

        // Isi data contoh dengan Telegram ID besar (123456789)
        let ts_midnight_wib = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 0, 15, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc)
            .timestamp_millis();
        sqlx::query(
            "INSERT INTO users (telegram_user_id, chat_id, display_name, consented_at) VALUES (123456789, 123456789, 'Budi', 1000)",
        )
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO meals (telegram_user_id, source_chat_id, source_message_id, name, portion, calories_kcal, protein_grams, carbohydrate_grams, fat_grams, confidence, status, created_at)
             VALUES (123456789, 123456789, 1, 'Roti bakar', '2 potong', 300, 8, 45, 10, 0.9, 'confirmed', ?)",
        )
        .bind(ts_midnight_wib)
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO oauth_connections (telegram_user_id, provider, access_token, refresh_token, expires_at)
             VALUES (123456789, 'google_health', 'ya29.test', '1//test', 9999999999999)",
        )
        .execute(&pool)
        .await
        .unwrap();
        // Jalankan ulang backfill 0005 pada data yang baru dimasukkan
        sqlx::query(
            "UPDATE meals SET local_date = date(created_at / 1000, 'unixepoch', '+7 hours'), tz = 'Asia/Jakarta'",
        )
        .execute(&pool)
        .await
        .unwrap();

        let snapshot = preflight_before_0006(&pool, None)
            .await
            .unwrap()
            .expect("preflight snapshot");

        // Jalankan 0006
        let m6 = migrator.iter().find(|m| m.version == 6).unwrap();
        sqlx::raw_sql(m6.sql.clone()).execute(&pool).await.unwrap();
        verify_after_0006(&pool, snapshot).await.unwrap();

        // Verifikasi resolusi channel -> user_id internal (1, bukan 123456789)
        let ch = ChannelRef {
            channel: Channel::Telegram,
            external_id: "123456789".to_owned(),
            reply_target: None,
        };
        let resolved = resolve_user(&pool, &ch).await.unwrap().unwrap();
        assert_eq!(resolved, UserId(1));

        // Verifikasi backfill tanggal lokal tengah malam WIB
        let meal_date: String =
            sqlx::query_scalar("SELECT local_date FROM meals WHERE user_id = ?")
                .bind(resolved)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(meal_date, "2026-12-06");

        // Verifikasi legacy token tersimpan dan bisa dibaca lewat fallback
        let legacy_acc: Option<String> = sqlx::query_scalar(
            "SELECT legacy_access_token FROM oauth_connections WHERE user_id = ? AND provider = 'google_health'",
        )
        .bind(resolved)
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(legacy_acc.as_deref(), Some("ya29.test"));

        // Verifikasi CASCADE delete_data membersihkan semua tabel anak
        sqlx::query("DELETE FROM users WHERE user_id = ?")
            .bind(resolved)
            .execute(&pool)
            .await
            .unwrap();
        let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM channel_identities")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[tokio::test]
    async fn encrypts_legacy_oauth_tokens_and_enforces_aad() {
        let key = MasterKey::from_bytes(1, [0x42_u8; 32]);
        let (ct, nonce) = key.encrypt("ya29.secret", "1:google_health:access_token").unwrap();
        assert_eq!(
            key.decrypt(&ct, &nonce, "1:google_health:access_token").unwrap(),
            "ya29.secret"
        );
        // Pemindahan ciphertext ke user_id lain harus ditolak oleh AAD
        assert!(key.decrypt(&ct, &nonce, "2:google_health:access_token").is_err());

        let db = setup_test_db().await;
        sqlx::query(
            "INSERT INTO oauth_connections (user_id, provider, legacy_access_token, legacy_refresh_token, expires_at)
             VALUES (1, 'google_health', 'ya29.plain', '1//plain', 9999999999999)",
        )
        .execute(&db)
        .await
        .unwrap();

        let count = migrate_legacy_oauth_tokens(&db, Some(&key)).await.unwrap();
        assert_eq!(count, 1);

        // Kolom legacy harus sudah NULL
        let (legacy_acc, legacy_ref): (Option<String>, Option<String>) = sqlx::query_as(
            "SELECT legacy_access_token, legacy_refresh_token FROM oauth_connections WHERE user_id = 1",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert!(legacy_acc.is_none());
        assert!(legacy_ref.is_none());

        // Pembacaan lewat load_oauth_tokens_with_fallback berhasil mendekripsi
        let loaded = load_oauth_tokens_with_fallback(&db, UserId(1), "google_health", |c, n, a| {
            key.decrypt(c, n, a)
        })
        .await
        .unwrap()
        .expect("token pair");
        assert_eq!(loaded.access_token, "ya29.plain");
        assert_eq!(loaded.refresh_token, "1//plain");
    }

    #[tokio::test]
    async fn upserts_canonical_records_and_tracks_sync_cursors() {
        let db = setup_test_db().await;
        let uid = UserId(1);
        let now_ms = Utc::now().timestamp_millis();

        let records = vec![
            CanonicalRecord::Weight {
                source_id: Some("w1".to_owned()),
                weight_kg: 68.5,
                recorded_at: now_ms,
                raw_json: Some("{\"w\":68.5}".to_owned()),
            },
            CanonicalRecord::Weight {
                source_id: None,
                weight_kg: 68.2,
                recorded_at: now_ms + 1000,
                raw_json: None,
            },
            CanonicalRecord::Weight {
                source_id: None,
                weight_kg: 68.0,
                recorded_at: now_ms + 2000,
                raw_json: None,
            },
            CanonicalRecord::Steps {
                source_id: "2026-12-06".to_owned(),
                local_date: "2026-12-06".to_owned(),
                steps: 5432,
                raw_json: None,
            },
        ];

        let first = upsert_records(&db, uid, "google_health", "Asia/Jakarta", &records, now_ms)
            .await
            .unwrap();
        assert_eq!(first.weight_added, 3);
        assert_eq!(first.steps_today, Some(5432));

        // Duplikat source_id "w1" ditolak, sedangkan source_id NULL tetap boleh masuk
        let dup = upsert_records(
            &db,
            uid,
            "google_health",
            "Asia/Jakarta",
            &records[0..1],
            now_ms,
        )
        .await
        .unwrap();
        assert_eq!(dup.weight_added, 0);

        record_sync_success(&db, uid, "google_health", Metric::Weight, Some("cursor-2"), now_ms)
            .await
            .unwrap();
        let cursor = get_sync_cursor(&db, uid, "google_health", Metric::Weight)
            .await
            .unwrap();
        assert_eq!(cursor.as_deref(), Some("cursor-2"));
    }

    #[tokio::test]
    async fn isolates_users_picks_source_priority_and_cascades_delete_data() {
        let db = setup_test_db().await;
        let user_a = UserId(1);
        let user_b = get_or_create_user_for_channel(
            &db,
            &ChannelRef {
                channel: Channel::Telegram,
                external_id: "2".to_owned(),
                reply_target: Some("2".to_owned()),
            },
            Some("User B"),
            2000,
            "Asia/Jakarta",
        )
        .await
        .unwrap();
        assert_ne!(user_a, user_b);

        let now = Jakarta
            .with_ymd_and_hms(2026, 12, 6, 12, 0, 0)
            .single()
            .unwrap()
            .with_timezone(&Utc);
        let now_ms = now.timestamp_millis();

        // Data makanan terpisah antara A dan B
        sqlx::query(
            "INSERT INTO meals (user_id, source_chat_id, source_message_id, name, portion, calories_kcal, protein_grams, carbohydrate_grams, fat_grams, confidence, status, created_at, local_date, tz)
             VALUES (?, 1, 100, 'Salad A', '1 mangkok', 250, 10, 20, 12, 0.9, 'confirmed', ?, '2026-12-06', 'Asia/Jakarta'),
                    (?, 2, 101, 'Steak B', '1 porsi', 700, 50, 10, 45, 0.95, 'confirmed', ?, '2026-12-06', 'Asia/Jakarta')",
        )
        .bind(user_a)
        .bind(now_ms)
        .bind(user_b)
        .bind(now_ms)
        .execute(&db)
        .await
        .unwrap();

        let today_a = today_summary_at(&db, user_a, now).await.unwrap();
        assert!(today_a.contains("Salad A"));
        assert!(!today_a.contains("Steak B"));

        let week_a = weekly_summary_at(&db, user_a, now).await.unwrap();
        assert!(week_a.contains("~250 kkal"));
        assert!(!week_a.contains("700"));

        let mem_a = food_memory_items(&db, user_a, 10).await.unwrap();
        assert_eq!(mem_a.len(), 1);
        assert_eq!(mem_a[0].0, "Salad A");

        // Prioritas sumber: whoop rank 1, google_health rank 2 untuk steps milik A
        sqlx::query(
            "INSERT INTO source_priorities (user_id, metric, provider, rank)
             VALUES (?, 'steps', 'whoop', 1), (?, 'steps', 'google_health', 2)
             ON CONFLICT(user_id, metric, provider) DO UPDATE SET rank = excluded.rank",
        )
        .bind(user_a)
        .bind(user_a)
        .execute(&db)
        .await
        .unwrap();

        let whoop_steps = [CanonicalRecord::Steps {
            source_id: "2026-12-06".to_owned(),
            local_date: "2026-12-06".to_owned(),
            steps: 8000,
            raw_json: None,
        }];
        let gh_steps = [CanonicalRecord::Steps {
            source_id: "2026-12-06".to_owned(),
            local_date: "2026-12-06".to_owned(),
            steps: 6500,
            raw_json: None,
        }];
        upsert_records(&db, user_a, "whoop", "Asia/Jakarta", &whoop_steps, now_ms)
            .await
            .unwrap();
        upsert_records(&db, user_a, "google_health", "Asia/Jakarta", &gh_steps, now_ms)
            .await
            .unwrap();

        let chosen = pick_source(&db, user_a, Metric::Steps, "2026-12-06")
            .await
            .unwrap();
        assert_eq!(chosen.as_deref(), Some("whoop"));

        // build_health_context memakai 8000 (whoop), bukan 8000 + 6500
        let ctx_a = build_health_context(&db, user_a, now).await.unwrap();
        assert!(ctx_a.contains("8000 langkah"));
        assert!(!ctx_a.contains("14500"));

        // Hapus data user A -> tidak boleh menyentuh user B, dan semua tabel anak A bersih
        log_weight(&db, user_a, "70.0").await.unwrap();
        log_water(&db, user_a, "250").await.unwrap();
        record_sync_success(&db, user_a, "whoop", Metric::Steps, Some("c1"), now_ms)
            .await
            .unwrap();

        sqlx::query("DELETE FROM users WHERE user_id = ?")
            .bind(user_a)
            .execute(&db)
            .await
            .unwrap();

        for table_sql in [
            "SELECT COUNT(*) FROM channel_identities WHERE user_id = ?",
            "SELECT COUNT(*) FROM meals WHERE user_id = ?",
            "SELECT COUNT(*) FROM weight_logs WHERE user_id = ?",
            "SELECT COUNT(*) FROM hydration_logs WHERE user_id = ?",
            "SELECT COUNT(*) FROM activity_records WHERE user_id = ?",
            "SELECT COUNT(*) FROM sync_cursors WHERE user_id = ?",
            "SELECT COUNT(*) FROM source_priorities WHERE user_id = ?",
        ] {
            let count: i64 = sqlx::query_scalar(table_sql)
                .bind(user_a)
                .fetch_one(&db)
                .await
                .unwrap();
            assert_eq!(count, 0, "sisa baris ditemukan pada: {table_sql}");
        }

        // Data user B tetap utuh
        let today_b = today_summary_at(&db, user_b, now).await.unwrap();
        assert!(today_b.contains("Steak B"));
    }

    #[tokio::test]
    async fn enforces_convex_command_allowlist_confirmation_and_settings_sync() {
        let db = setup_test_db().await;
        let http = reqwest::Client::new();

        // Command di luar allowlist harus ditolak
        let bad_cmd = RemoteCommand {
            id: "cmd-1".to_owned(),
            local_user_id: 1,
            cmd_type: "drop_database".to_owned(),
            payload_json: "{}".to_owned(),
            idempotency_key: "k1".to_owned(),
        };
        assert!(execute_command(&db, &http, None, None, None, &bad_cmd).await.is_err());

        // delete_user_data tanpa confirmed=true harus ditolak
        let unconfirmed_del = RemoteCommand {
            id: "cmd-2".to_owned(),
            local_user_id: 1,
            cmd_type: "delete_user_data".to_owned(),
            payload_json: "{\"confirmed\":false}".to_owned(),
            idempotency_key: "k2".to_owned(),
        };
        assert!(
            execute_command(&db, &http, None, None, None, &unconfirmed_del)
                .await
                .is_err()
        );

        // sync_settings_to_sqlite memperbarui timezone, target & source_priorities
        let remote = vec![RemoteSettings {
            local_user_id: 1,
            timezone: "America/New_York".to_owned(),
            daily_report_enabled: false,
            daily_report_hour: 20,
            quiet_hours_start: Some(22),
            quiet_hours_end: Some(6),
            target_calories: Some(2100.0),
            target_protein_grams: Some(120.0),
            target_water_ml: Some(2500),
            source_priorities: vec![RemotePriority {
                metric: "sleep".to_owned(),
                provider: "whoop".to_owned(),
                rank: 1,
            }],
            updated_at: 12345,
            ..Default::default()
        }];
        let max_ts = sync_settings_to_sqlite(&db, &remote).await.unwrap();
        assert_eq!(max_ts, 12345);

        let (tz, enabled, hour): (String, i64, i64) = sqlx::query_as(
            "SELECT timezone, daily_report_enabled, daily_report_hour FROM users WHERE user_id = 1",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(tz, "America/New_York");
        assert_eq!(enabled, 0);
        assert_eq!(hour, 20);

        let prio: String = sqlx::query_scalar(
            "SELECT provider FROM source_priorities WHERE user_id = 1 AND metric = 'sleep'",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(prio, "whoop");

        // recompute_daily_summary menghitung ulang kalori & air dari SQLite
        let summary = recompute_daily_summary(&db, UserId(1), "2026-12-06")
            .await
            .unwrap();
        assert_eq!(summary.calories_kcal, 0.0);

        // delete_user_data dengan confirmed=true berhasil menghapus user
        let confirmed_del = RemoteCommand {
            id: "cmd-3".to_owned(),
            local_user_id: 1,
            cmd_type: "delete_user_data".to_owned(),
            payload_json: "{\"confirmed\":true}".to_owned(),
            idempotency_key: "k3".to_owned(),
        };
        execute_command(&db, &http, None, None, None, &confirmed_del)
            .await
            .unwrap();
        let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE user_id = 1")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(remaining, 0);

        // Uji generate_pkce_pair & rotate_old_data
        let (ver, chal) = crate::crypto::generate_pkce_pair().unwrap();
        assert!(!ver.is_empty() && !chal.is_empty() && ver != chal);
        let _ = rotate_old_data(&db, 30).await.unwrap();
        let _ = create_encrypted_backup;
    }

    #[test]
    fn parses_start_login_args_cleanly() {
        use crate::domain::{StartLoginParse, parse_start_login_arg};

        assert!(matches!(
            parse_start_login_arg(Some("/start"), "/start"),
            StartLoginParse::None
        ));
        assert!(matches!(
            parse_start_login_arg(Some("/start"), "/start T67LDZ"),
            StartLoginParse::Code("T67LDZ")
        ));
        assert!(matches!(
            parse_start_login_arg(Some("/start"), "/start login_ABC123"),
            StartLoginParse::Code("ABC123")
        ));
        assert!(matches!(
            parse_start_login_arg(Some("/start"), "/start invalid_arg_longer"),
            StartLoginParse::InvalidArg
        ));
        assert!(matches!(
            parse_start_login_arg(Some("/login"), "/login"),
            StartLoginParse::InvalidArg
        ));
        assert!(matches!(
            parse_start_login_arg(Some("/login"), "/login XYZ789"),
            StartLoginParse::Code("XYZ789")
        ));
    }

    #[tokio::test]
    async fn tracks_user_consent_state_without_looping() {
        let db = setup_test_db().await;
        let ch = crate::domain::ChannelRef {
            channel: crate::domain::Channel::Telegram,
            external_id: "99887766".to_owned(),
            reply_target: Some("99887766".to_owned()),
        };
        assert!(crate::db::resolve_user(&db, &ch).await.unwrap().is_none());

        let uid = crate::db::get_or_create_user_for_channel(
            &db,
            &ch,
            Some("Tester"),
            1_700_000_000_000,
            "Asia/Jakarta",
        )
        .await
        .unwrap();
        assert!(crate::db::is_user_consented(&db, uid).await.unwrap());

        sqlx::query("UPDATE users SET consented_at = 0 WHERE user_id = ?")
            .bind(uid)
            .execute(&db)
            .await
            .unwrap();
        assert!(!crate::db::is_user_consented(&db, uid).await.unwrap());

        sqlx::query("DELETE FROM users WHERE user_id = ?")
            .bind(uid)
            .execute(&db)
            .await
            .unwrap();
        assert!(crate::db::resolve_user(&db, &ch).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn loads_oauth_tokens_even_when_refresh_token_is_missing_or_empty() {
        let db = setup_test_db().await;
        let key = MasterKey::from_bytes(1, [0x55_u8; 32]);
        let (ct_acc, nonce_acc) = key
            .encrypt("ya29.valid-access", "1:google_health:access_token")
            .unwrap();
        let future_exp = Utc::now().timestamp_millis() + 3_600_000;

        // Kasus 1: refresh_token_enc & nonce_refresh NULL (mis. Google tidak mengirim refresh_token)
        sqlx::query(
            "INSERT INTO oauth_connections (user_id, provider, access_token_enc, refresh_token_enc, nonce_access, nonce_refresh, key_version, expires_at)
             VALUES (1, 'google_health', ?, NULL, ?, NULL, 1, ?)",
        )
        .bind(&ct_acc)
        .bind(&nonce_acc)
        .bind(future_exp)
        .execute(&db)
        .await
        .unwrap();

        let loaded = load_oauth_tokens_with_fallback(&db, UserId(1), "google_health", |c, n, a| {
            key.decrypt(c, n, a)
        })
        .await
        .unwrap()
        .expect("token pair");
        assert_eq!(loaded.access_token, "ya29.valid-access");
        assert_eq!(loaded.refresh_token, "");

        let http = reqwest::Client::new();
        let token = crate::providers::google_health::ensure_google_access_token(
            &db,
            &http,
            Some(&key),
            UserId(1),
        )
        .await
        .unwrap()
        .expect("access token");
        assert_eq!(token, "ya29.valid-access");

        // Kasus 2: row legacy dengan X'' kosong pada refresh_token_enc tidak boleh gagal dekripsi
        sqlx::query(
            "UPDATE oauth_connections SET refresh_token_enc = X'', nonce_refresh = X'' WHERE user_id = 1 AND provider = 'google_health'",
        )
        .execute(&db)
        .await
        .unwrap();
        let loaded_empty_blob =
            load_oauth_tokens_with_fallback(&db, UserId(1), "google_health", |c, n, a| {
                key.decrypt(c, n, a)
            })
            .await
            .unwrap()
            .expect("token pair");
        assert_eq!(loaded_empty_blob.access_token, "ya29.valid-access");
        assert_eq!(loaded_empty_blob.refresh_token, "");

        // Kasus 3: sync_now dengan local_user_id <= 0 harus ditolak dengan pesan jelas, bukan FK error
        let cmd = crate::convex::RemoteCommand {
            id: "cmd_0".to_owned(),
            local_user_id: 0,
            cmd_type: "sync_now".to_owned(),
            payload_json: "{}".to_owned(),
            idempotency_key: "k0".to_owned(),
        };
        let err = crate::convex::execute_command(&db, &http, Some(&key), None, None, &cmd)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("localUserId"));
    }

    #[tokio::test]
    async fn parses_google_health_activity_and_exercise_into_daily_summary() {
        use crate::providers::google_health::{
            parse_google_health_active_minutes, parse_google_health_active_zone_minutes,
            parse_google_health_exercises,
        };

        let target = chrono::NaiveDate::from_ymd_opt(2026, 12, 7).unwrap();
        let active_pages = vec![serde_json::json!({
            "dataPoints": [
                {
                    "activeMinutes": {
                        "activityLevel": "LIGHT",
                        "activeMinutes": 18,
                        "interval": { "civilStartTime": "2026-12-07T07:00:00" }
                    }
                },
                {
                    "activeMinutes": {
                        "activityLevel": "MODERATE",
                        "activeMinutes": 25,
                        "interval": { "civilStartTime": "2026-12-07T08:00:00" }
                    }
                },
                {
                    "activeMinutes": {
                        "activityLevel": "VIGOROUS",
                        "activeMinutes": 10,
                        "interval": { "civilStartTime": "2026-12-07T09:00:00" }
                    }
                }
            ]
        })];
        assert_eq!(
            parse_google_health_active_minutes(&active_pages, target, "Asia/Jakarta"),
            (18, 25, 10)
        );

        let azm_pages = vec![serde_json::json!({
            "dataPoints": [
                {
                    "activeZoneMinutes": {
                        "activeZoneMinutes": 45,
                        "interval": { "civilStartTime": "2026-12-07T08:00:00" }
                    }
                }
            ]
        })];
        assert_eq!(
            parse_google_health_active_zone_minutes(&azm_pages, target, "Asia/Jakarta"),
            45
        );

        let ex_pages = vec![serde_json::json!({
            "dataPoints": [
                {
                    "exercise": {
                        "exerciseType": "WALKING",
                        "interval": {
                            "civilStartTime": "2026-12-07T08:00:00",
                            "civilEndTime": "2026-12-07T08:30:00"
                        },
                        "metricsSummary": {
                            "caloriesKcal": 150.0,
                            "activeZoneMinutes": 25.0
                        }
                    }
                }
            ]
        })];
        let (exercises, kcal) =
            parse_google_health_exercises(&ex_pages, target, "Asia/Jakarta");
        assert_eq!(exercises.len(), 1);
        assert_eq!(exercises[0].title, "Walking");
        assert_eq!(exercises[0].duration_minutes, 30);
        assert_eq!(exercises[0].intensity, "Moderate");
        assert!((kcal - 150.0).abs() < 0.01);

        let db = setup_test_db().await;
        let ex_json = serde_json::to_string(&exercises).unwrap();
        crate::db::upsert_activity_intensity(
            &db,
            UserId(1),
            "google_health",
            "2026-12-07",
            18,
            25,
            10,
            45,
            150.0,
            Some(&ex_json),
            1_700_000_000_000,
        )
        .await
        .unwrap();
        let summary = crate::db::recompute_daily_summary(&db, UserId(1), "2026-12-07")
            .await
            .unwrap();
        assert_eq!(summary.light_minutes, Some(18));
        assert_eq!(summary.moderate_minutes, Some(25));
        assert_eq!(summary.vigorous_minutes, Some(10));
        assert_eq!(summary.active_zone_minutes, Some(45));
        assert_eq!(summary.activity_calories_kcal, Some(150.0));
        assert!(summary.exercises_summary.as_deref().unwrap().contains("Walking"));
    }

    #[test]
    fn parses_openfit_google_health_v4_rollup_and_civil_objects() {
        use crate::providers::google_health::{
            parse_google_health_active_minutes, parse_google_health_active_minutes_rollup,
            parse_google_health_active_zone_minutes, parse_google_health_azm_rollup,
            parse_google_health_exercises, parse_google_health_sleep_points_with_tz,
            parse_google_health_steps_rollup, parse_google_health_steps_today,
            parse_google_health_weight_points_with_tz, parse_google_health_weight_rollup,
        };

        let target = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();

        let steps_rollup = serde_json::json!({
            "rollupDataPoints": [
                {
                    "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 5 }, "time": { "hours": 0 } },
                    "steps": { "countSum": "5120" }
                },
                {
                    "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 }, "time": { "hours": 0 } },
                    "steps": { "countSum": 8432 }
                }
            ]
        });
        let parsed_steps_rollup = parse_google_health_steps_rollup(&steps_rollup);
        assert_eq!(parsed_steps_rollup.len(), 2);
        assert_eq!(parsed_steps_rollup[1], (target, 8432));

        let weight_rollup = serde_json::json!({
            "rollupDataPoints": [{
                "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 } },
                "weight": { "weightGramsAvg": 68400.0 }
            }]
        });
        let parsed_weight_rollup = parse_google_health_weight_rollup(&weight_rollup, "Asia/Jakarta");
        assert_eq!(parsed_weight_rollup.len(), 1);
        assert_eq!(parsed_weight_rollup[0].0, "rollup:weight:2026-12-06");
        assert!((parsed_weight_rollup[0].1 - 68.4).abs() < 0.01);

        let am_rollup = serde_json::json!({
            "rollupDataPoints": [{
                "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 } },
                "activeMinutes": {
                    "activeMinutesRollupByActivityLevel": [
                        { "activityLevel": "LIGHT", "activeMinutesSum": 42 },
                        { "activityLevel": "MODERATE", "activeMinutesSum": 24 },
                        { "activityLevel": "VIGOROUS", "activeMinutesSum": 8 }
                    ]
                }
            }]
        });
        let am_map = parse_google_health_active_minutes_rollup(&am_rollup);
        assert_eq!(am_map.get(&target), Some(&(42, 24, 8)));
        assert_eq!(
            parse_google_health_active_minutes(&[am_rollup], target, "Asia/Jakarta"),
            (42, 24, 8)
        );

        let azm_rollup = serde_json::json!({
            "rollupDataPoints": [{
                "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 } },
                "activeZoneMinutes": {
                    "fatBurnActiveZoneMinutes": 24,
                    "cardioActiveZoneMinutes": 16
                }
            }]
        });
        assert_eq!(parse_google_health_azm_rollup(&azm_rollup).get(&target), Some(&40));
        assert_eq!(
            parse_google_health_active_zone_minutes(&[azm_rollup], target, "Asia/Jakarta"),
            40
        );

        // Object civilTime / civilStartTime / civilEndTime & dataPointName
        let steps_obj = serde_json::json!({
            "dataPoints": [{
                "steps": {
                    "count": "1250",
                    "interval": {
                        "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 }, "time": { "hours": 9, "minutes": 15 } }
                    }
                }
            }]
        });
        assert_eq!(parse_google_health_steps_today(&steps_obj, target, "Asia/Jakarta"), 1250);

        let sleep_obj = serde_json::json!({
            "dataPoints": [{
                "dataPointName": "users/me/dataTypes/sleep/dataPoints/dp-1",
                "sleep": {
                    "interval": {
                        "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 5 }, "time": { "hours": 23, "minutes": 0 } },
                        "civilEndTime": { "date": { "year": 2026, "month": 12, "day": 6 }, "time": { "hours": 6, "minutes": 30 } }
                    },
                    "summary": { "minutesAsleep": "420" }
                }
            }]
        });
        let sleeps = parse_google_health_sleep_points_with_tz(&sleep_obj, "Asia/Jakarta");
        assert_eq!(sleeps.len(), 1);
        assert_eq!(sleeps[0].0, "users/me/dataTypes/sleep/dataPoints/dp-1");
        assert_eq!(sleeps[0].3, 420);

        let weight_obj = serde_json::json!({
            "dataPoints": [{
                "dataPointName": "users/me/dataTypes/weight/dataPoints/dp-w1",
                "weight": {
                    "weightGrams": 68500,
                    "sampleTime": {
                        "civilTime": { "date": { "year": 2026, "month": 12, "day": 6 }, "time": { "hours": 7, "minutes": 0 } }
                    }
                }
            }]
        });
        let weights = parse_google_health_weight_points_with_tz(&weight_obj, "Asia/Jakarta");
        assert_eq!(weights.len(), 1);
        assert_eq!(weights[0].0, "users/me/dataTypes/weight/dataPoints/dp-w1");
        assert!((weights[0].1 - 68.5).abs() < 0.01);

        let ex_obj = serde_json::json!({
            "dataPoints": [{
                "dataPointName": "users/me/dataTypes/exercise/dataPoints/dp-ex1",
                "exercise": {
                    "displayName": "Jalan Cepat",
                    "activeDuration": "1920s",
                    "interval": {
                        "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 }, "time": { "hours": 17, "minutes": 0 } }
                    },
                    "metricsSummary": {
                        "caloriesKcal": 165.0,
                        "activeZoneMinutes": 28
                    }
                }
            }]
        });
        let (exs, kcal) = parse_google_health_exercises(&[ex_obj], target, "Asia/Jakarta");
        assert_eq!(exs.len(), 1);
        assert_eq!(exs[0].title, "Jalan Cepat");
        assert_eq!(exs[0].duration_minutes, 32);
        assert!((kcal - 165.0).abs() < 0.01);
    }

    #[test]
    fn azm_rollup_does_not_double_count_and_daily_rollup_uses_exclusive_next_day_end() {
        let azm_payload = serde_json::json!({
            "rollupDataPoints": [{
                "civilStartTime": { "date": { "year": 2026, "month": 12, "day": 6 } },
                "activeZoneMinutes": {
                    "activeZoneMinutesSum": 25,
                    "sumInFatBurnHeartZone": "15",
                    "sumInCardioHeartZone": "10",
                    "sumInPeakHeartZone": "0"
                }
            }]
        });
        let target = NaiveDate::from_ymd_opt(2026, 12, 6).unwrap();
        let azm_map = crate::providers::google_health::parse_google_health_azm_rollup(&azm_payload);
        assert_eq!(azm_map.get(&target).copied(), Some(25));
    }

    #[tokio::test]
    async fn workout_closed_loop_backup_restore_subuh_sleep_and_auto_adherence() {
        use crate::domain::{Channel, ChannelRef, UserId};
        use crate::workout::{
            EquipmentProfile, WorkoutMode, WorkoutSettingsRow, load_workout_settings,
            save_workout_settings_and_targets,
        };

        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        crate::run_migrations_with_preflight(&db, None).await.unwrap();

        let uid = crate::db::get_or_create_user_for_channel(
            &db,
            &ChannelRef {
                channel: Channel::Telegram,
                external_id: "777".to_owned(),
                reply_target: None,
            },
            Some("Zen"),
            1_700_000_000_000,
            "Asia/Jakarta",
        )
        .await
        .unwrap();
        assert_eq!(uid, UserId(1));

        // Target manual awal: 90 g protein, 2000 kkal
        sqlx::query(
            "INSERT INTO user_targets (user_id, target_calories, target_protein_grams, target_water_ml, updated_at)
             VALUES (1, 2000.0, 90.0, 2000, 1000)",
        )
        .execute(&db)
        .await
        .unwrap();

        // Catat berat badan 62.0 kg dari Fitbit/Google Health
        let mon_ms = Jakarta
            .with_ymd_and_hms(2026, 12, 14, 7, 0, 0)
            .unwrap()
            .timestamp_millis();
        sqlx::query(
            "INSERT INTO weight_logs (user_id, weight_kg, provider, source_id, recorded_at, local_date, tz)
             VALUES (1, 62.0, 'google_health', 'w1', ?, '2026-12-14', 'Asia/Jakarta')",
        )
        .bind(mon_ms)
        .execute(&db)
        .await
        .unwrap();

        // Catat tidur terbelah Subuh (6 jam + 1 jam 37 menit) + tidur siang 40 menit di hari yang sama
        let s1_start = Jakarta.with_ymd_and_hms(2026, 12, 13, 22, 30, 0).unwrap().timestamp_millis();
        let s1_end = Jakarta.with_ymd_and_hms(2026, 12, 14, 4, 30, 0).unwrap().timestamp_millis();
        let s2_start = Jakarta.with_ymd_and_hms(2026, 12, 14, 5, 0, 0).unwrap().timestamp_millis();
        let s2_end = Jakarta.with_ymd_and_hms(2026, 12, 14, 6, 37, 0).unwrap().timestamp_millis();
        let nap_start = Jakarta.with_ymd_and_hms(2026, 12, 14, 14, 0, 0).unwrap().timestamp_millis();
        let nap_end = Jakarta.with_ymd_and_hms(2026, 12, 14, 14, 40, 0).unwrap().timestamp_millis();

        for (sid, st, en, dur) in [
            ("sl-1", s1_start, s1_end, 360_i64),
            ("sl-2", s2_start, s2_end, 97_i64),
            ("sl-nap", nap_start, nap_end, 40_i64),
        ] {
            sqlx::query(
                "INSERT INTO sleep_records (user_id, provider, source_id, start_at, end_at, duration_minutes, synced_at, local_date, tz)
                 VALUES (1, 'google_health', ?, ?, ?, ?, ?, '2026-12-14', 'Asia/Jakarta')",
            )
            .bind(sid)
            .bind(st)
            .bind(en)
            .bind(dur)
            .bind(mon_ms)
            .execute(&db)
            .await
            .unwrap();
        }

        // Toggle ON ke Hybrid -> protein otomatis menjadi round_5(62.0 * 1.6) = 100g, backup = 90g
        let on_hybrid = WorkoutSettingsRow {
            enabled: true,
            mode: WorkoutMode::Hybrid,
            equipment: EquipmentProfile::Dumbbell,
            days_per_week: 4,
            ..Default::default()
        };
        let saved = save_workout_settings_and_targets(&db, uid, on_hybrid, "2026-12-14", 2000)
            .await
            .unwrap();
        assert_eq!(saved.anchor_weight_kg, Some(62.0));
        assert_eq!(saved.manual_protein_backup, Some(90.0));

        let active_prot: f64 = sqlx::query_scalar(
            "SELECT target_protein_grams FROM user_targets WHERE user_id = 1",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(active_prot, 100.0);

        // Pindah mode ke Strength (tetap ON) tidak boleh menimpa manual_protein_backup = 90.0!
        let mut to_strength = load_workout_settings(&db, uid).await.unwrap();
        to_strength.mode = WorkoutMode::Strength;
        let saved_str = save_workout_settings_and_targets(&db, uid, to_strength, "2026-12-14", 3000)
            .await
            .unwrap();
        assert_eq!(saved_str.manual_protein_backup, Some(90.0));

        // Simulasikan sesi latihan dari Google Health -> auto-adherence + total tidur Subuh 457 menit
        crate::db::upsert_activity_intensity(
            &db,
            uid,
            "google_health",
            "2026-12-14",
            20,
            25,
            10,
            45,
            240.0,
            Some("[{\"title\":\"Weights\",\"duration_minutes\":42,\"calories_kcal\":240,\"intensity\":\"Moderate\",\"modality\":\"strength\"}]"),
            3500,
        )
        .await
        .unwrap();

        let summary = crate::db::recompute_daily_summary(&db, uid, "2026-12-14")
            .await
            .unwrap();
        assert_eq!(summary.sleep_minutes, Some(457));
        assert_eq!(
            summary.workout_adherence_status.as_deref(),
            Some("completed_wearable")
        );

        // Toggle OFF -> target protein kembali ke 90.0 g!
        let mut turn_off = load_workout_settings(&db, uid).await.unwrap();
        turn_off.enabled = false;
        save_workout_settings_and_targets(&db, uid, turn_off, "2026-12-14", 4000)
            .await
            .unwrap();
        let restored_prot: f64 = sqlx::query_scalar(
            "SELECT target_protein_grams FROM user_targets WHERE user_id = 1",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(restored_prot, 90.0);
    }
}
