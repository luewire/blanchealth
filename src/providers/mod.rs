pub mod garmin_agg;
pub mod google_health;
pub mod whoop;

use std::{future::Future, pin::Pin};

use anyhow::Result;
use chrono::{TimeZone, Utc};
use sqlx::SqlitePool;

use crate::domain::{UserId, parse_tz};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Metric {
    Weight,
    Sleep,
    Steps,
}

impl Metric {
    pub fn as_str(&self) -> &'static str {
        match self {
            Metric::Weight => "weight",
            Metric::Sleep => "sleep",
            Metric::Steps => "steps",
        }
    }
}

#[derive(Clone, Debug)]
pub enum CanonicalRecord {
    Weight {
        source_id: Option<String>,
        weight_kg: f64,
        recorded_at: i64,
        raw_json: Option<String>,
    },
    Sleep {
        source_id: String,
        start_at: i64,
        end_at: i64,
        duration_minutes: i64,
        raw_json: Option<String>,
    },
    Steps {
        source_id: String,
        local_date: String,
        steps: i64,
        raw_json: Option<String>,
    },
}

#[derive(Clone, Debug, Default)]
pub struct FetchPage {
    pub records: Vec<CanonicalRecord>,
    pub next_cursor: Option<String>,
}

#[derive(Clone, Debug)]
pub struct UpsertSummary {
    pub weight_added: usize,
    pub sleep_added: usize,
    pub steps_today: Option<i64>,
}

#[allow(dead_code)]
pub trait WearableProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn metrics(&self) -> &'static [Metric];
    fn fetch_since<'a>(
        &'a self,
        access_token: &'a str,
        metric: Metric,
        cursor: Option<&'a str>,
        tz_name: &'a str,
    ) -> BoxFuture<'a, Result<FetchPage>>;
}

pub async fn get_sync_cursor(
    db: &SqlitePool,
    user_id: UserId,
    provider: &str,
    metric: Metric,
) -> Result<Option<String>> {
    let cursor: Option<Option<String>> = sqlx::query_scalar(
        "SELECT cursor FROM sync_cursors WHERE user_id = ? AND provider = ? AND metric = ?",
    )
    .bind(user_id)
    .bind(provider)
    .bind(metric.as_str())
    .fetch_optional(db)
    .await?;
    Ok(cursor.flatten())
}

pub async fn record_sync_success(
    db: &SqlitePool,
    user_id: UserId,
    provider: &str,
    metric: Metric,
    cursor: Option<&str>,
    now_ms: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO sync_cursors (user_id, provider, metric, cursor, last_attempt_at, last_success_at, consecutive_failures, last_error)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL)
         ON CONFLICT(user_id, provider, metric) DO UPDATE SET
            cursor = COALESCE(excluded.cursor, sync_cursors.cursor),
            last_attempt_at = excluded.last_attempt_at,
            last_success_at = excluded.last_success_at,
            consecutive_failures = 0,
            last_error = NULL",
    )
    .bind(user_id)
    .bind(provider)
    .bind(metric.as_str())
    .bind(cursor)
    .bind(now_ms)
    .bind(now_ms)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn upsert_records(
    db: &SqlitePool,
    user_id: UserId,
    provider: &str,
    tz_name: &str,
    records: &[CanonicalRecord],
    now_ms: i64,
) -> Result<UpsertSummary> {
    let tz = parse_tz(tz_name);
    let now_utc = Utc.timestamp_millis_opt(now_ms)
        .single()
        .unwrap_or_else(Utc::now);
    let mut summary = UpsertSummary {
        weight_added: 0,
        sleep_added: 0,
        steps_today: None,
    };

    for rec in records {
        match rec {
            CanonicalRecord::Weight {
                source_id,
                weight_kg,
                recorded_at,
                raw_json,
            } => {
                let local_date = Utc
                    .timestamp_millis_opt(*recorded_at)
                    .single()
                    .unwrap_or(now_utc)
                    .with_timezone(&tz)
                    .date_naive()
                    .format("%Y-%m-%d")
                    .to_string();
                let res = sqlx::query(
                    "INSERT INTO weight_logs (user_id, weight_kg, provider, source_id, raw_json, recorded_at, local_date, tz)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(user_id, provider, source_id) DO NOTHING",
                )
                .bind(user_id)
                .bind(weight_kg)
                .bind(provider)
                .bind(source_id)
                .bind(raw_json)
                .bind(recorded_at)
                .bind(&local_date)
                .bind(tz_name)
                .execute(db)
                .await?;
                summary.weight_added += res.rows_affected() as usize;
            }
            CanonicalRecord::Sleep {
                source_id,
                start_at,
                end_at,
                duration_minutes,
                raw_json,
            } => {
                let local_date = Utc
                    .timestamp_millis_opt(*end_at)
                    .single()
                    .unwrap_or(now_utc)
                    .with_timezone(&tz)
                    .date_naive()
                    .format("%Y-%m-%d")
                    .to_string();
                let res = sqlx::query(
                    "INSERT INTO sleep_records (user_id, provider, source_id, raw_json, start_at, end_at, duration_minutes, synced_at, local_date, tz)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(user_id, provider, source_id) DO UPDATE SET
                        start_at = excluded.start_at,
                        end_at = excluded.end_at,
                        duration_minutes = excluded.duration_minutes,
                        raw_json = excluded.raw_json,
                        synced_at = excluded.synced_at,
                        local_date = excluded.local_date,
                        tz = excluded.tz",
                )
                .bind(user_id)
                .bind(provider)
                .bind(source_id)
                .bind(raw_json)
                .bind(start_at)
                .bind(end_at)
                .bind(duration_minutes)
                .bind(now_ms)
                .bind(&local_date)
                .bind(tz_name)
                .execute(db)
                .await?;
                summary.sleep_added += res.rows_affected() as usize;
            }
            CanonicalRecord::Steps {
                source_id,
                local_date,
                steps,
                raw_json,
            } => {
                sqlx::query(
                    "INSERT INTO activity_records (user_id, provider, source_id, raw_json, local_date, tz, steps, synced_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(user_id, provider, source_id) DO UPDATE SET
                        steps = excluded.steps,
                        raw_json = excluded.raw_json,
                        synced_at = excluded.synced_at,
                        tz = excluded.tz",
                )
                .bind(user_id)
                .bind(provider)
                .bind(source_id)
                .bind(raw_json)
                .bind(local_date)
                .bind(tz_name)
                .bind(steps)
                .bind(now_ms)
                .execute(db)
                .await?;
                summary.steps_today = Some(*steps);
            }
        }
    }

    Ok(summary)
}
