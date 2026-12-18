use anyhow::Result;
use chrono::{Datelike, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, SqlitePool};

use crate::domain::UserId;
use crate::workout::{AdherenceState, ReadinessChoice, WorkoutSettingsRow};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusculoExerciseActual {
    pub name: String,
    pub actual: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusculoLogInput {
    pub local_date: String,
    #[serde(default)]
    pub timestamp_ms: Option<i64>,
    pub status: String,
    #[serde(default)]
    pub light_kind: Option<String>,
    #[serde(default)]
    pub did_strength_training: bool,
    #[serde(default)]
    pub plan_key: Option<String>,
    #[serde(default)]
    pub outbound: Option<String>,
    #[serde(default)]
    pub inbound: Option<String>,
    #[serde(default)]
    pub outbound_minutes: i64,
    #[serde(default)]
    pub inbound_minutes: i64,
    #[serde(default)]
    pub soreness: Option<String>,
    #[serde(default)]
    pub treadmill_type: Option<String>,
    #[serde(default)]
    pub treadmill_minutes: i64,
    #[serde(default)]
    pub treadmill_rpe: i64,
    #[serde(default)]
    pub strength_duration: i64,
    #[serde(default)]
    pub strength_rpe: i64,
    #[serde(default)]
    pub duration: i64,
    #[serde(default)]
    pub rpe: i64,
    #[serde(default)]
    pub is_hard_treadmill: bool,
    #[serde(default)]
    pub is_heavy_legs: bool,
    #[serde(default)]
    pub is_heavy_strength: bool,
    #[serde(default)]
    pub exercises_actual: Vec<MusculoExerciseActual>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusculoLogRow {
    pub local_date: String,
    pub timestamp_ms: i64,
    pub status: String,
    pub light_kind: String,
    pub did_strength_training: bool,
    pub plan_key: String,
    pub outbound: String,
    pub inbound: String,
    pub outbound_minutes: i64,
    pub inbound_minutes: i64,
    pub soreness: String,
    pub treadmill_type: String,
    pub treadmill_minutes: i64,
    pub treadmill_rpe: i64,
    pub treadmill_load: i64,
    pub strength_duration: i64,
    pub strength_rpe: i64,
    pub strength_load: i64,
    pub duration: i64,
    pub rpe: i64,
    pub session_load: i64,
    pub aerobic_minutes: i64,
    pub is_hard_treadmill: bool,
    pub is_heavy_legs: bool,
    pub is_heavy_strength: bool,
    pub exercises_actual: Vec<MusculoExerciseActual>,
    pub notes: String,
    pub updated_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusculoDecision {
    pub recommended_plan_key: String,
    pub suggest_rest_or_light: bool,
    pub reduce_leg_sets: bool,
    pub recommended_treadmill_type: String,
    pub has_recent_hard_or_heavy_legs_48h: bool,
    pub weekly_threshold_count: i64,
    pub sharp_pain_warning: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusculoWeeklyProgress {
    pub strength_sessions: i64,
    pub quality_sessions: i64,
    pub aerobic_minutes: i64,
    pub strength_load: i64,
    pub treadmill_load: i64,
    pub total_session_load: i64,
    pub prev_week_strength_load: i64,
    pub prev_week_treadmill_load: i64,
    pub prev_week_session_load: i64,
}

fn norm_status(raw: &str) -> &'static str {
    match raw.trim().to_lowercase().as_str() {
        "rest" | "istirahat" => "rest",
        "light" | "aktivitas_ringan" | "ringan" => "light",
        "gym" => "gym",
        _ => "rest",
    }
}

fn norm_light_kind(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("").trim().to_lowercase().as_str() {
        "easy_run_5k" | "easy_5k" | "5k" => "easy_run_5k",
        "jalan_santai" | "jalan" => "jalan_santai",
        "mobilitas" | "mobility" => "mobilitas",
        _ => "none",
    }
}

fn norm_commute(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("").trim().to_lowercase().as_str() {
        "jalan" | "walk" => "jalan",
        "motor" | "motorbike" => "motor",
        "lari" | "run" => "lari",
        _ => "none",
    }
}

fn norm_soreness(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("").trim().to_lowercase().as_str() {
        "agak_pegal" | "agak pegal" | "mild" => "agak_pegal",
        "sangat_pegal" | "sangat pegal" | "severe" => "sangat_pegal",
        _ => "segar",
    }
}

fn norm_plan_key(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("").trim().to_lowercase().as_str() {
        "a" | "beban_a" => "A",
        "b" | "beban_b" => "B",
        "c" | "beban_c" => "C",
        "upper_light" | "ringan" => "upper_light",
        _ => "none",
    }
}

fn norm_treadmill_type(raw: Option<&str>) -> &'static str {
    match raw.unwrap_or("").trim().to_lowercase().as_str() {
        "walk" | "jalan" | "jalan_santai" => "walk",
        "easy" | "mudah" => "easy",
        "threshold" => "threshold",
        "vo2max_4x4" | "4x4" => "vo2max_4x4",
        _ => "none",
    }
}

pub fn normalize_musculo_log(input: MusculoLogInput, now_ms: i64) -> MusculoLogRow {
    let status = norm_status(&input.status).to_owned();
    let ts_ms = input.timestamp_ms.unwrap_or(now_ms);
    let notes = input.notes.trim().to_owned();

    if status == "rest" {
        return MusculoLogRow {
            local_date: input.local_date,
            timestamp_ms: ts_ms,
            status,
            light_kind: "none".to_owned(),
            did_strength_training: false,
            plan_key: "none".to_owned(),
            outbound: "none".to_owned(),
            inbound: "none".to_owned(),
            outbound_minutes: 0,
            inbound_minutes: 0,
            soreness: "segar".to_owned(),
            treadmill_type: "none".to_owned(),
            treadmill_minutes: 0,
            treadmill_rpe: 0,
            treadmill_load: 0,
            strength_duration: 0,
            strength_rpe: 0,
            strength_load: 0,
            duration: 0,
            rpe: 0,
            session_load: 0,
            aerobic_minutes: 0,
            is_hard_treadmill: false,
            is_heavy_legs: false,
            is_heavy_strength: false,
            exercises_actual: Vec::new(),
            notes,
            updated_at: now_ms,
        };
    }

    if status == "light" {
        let light_kind = {
            let k = norm_light_kind(input.light_kind.as_deref());
            if k == "none" { "jalan_santai" } else { k }
        }
        .to_owned();
        let dur = input.duration.max(0);
        let rpe = if dur > 0 { input.rpe.clamp(1, 10) } else { 0 };
        let load = dur * rpe;
        return MusculoLogRow {
            local_date: input.local_date,
            timestamp_ms: ts_ms,
            status,
            light_kind,
            did_strength_training: false,
            plan_key: "none".to_owned(),
            outbound: "none".to_owned(),
            inbound: "none".to_owned(),
            outbound_minutes: 0,
            inbound_minutes: 0,
            soreness: norm_soreness(input.soreness.as_deref()).to_owned(),
            treadmill_type: "none".to_owned(),
            treadmill_minutes: 0,
            treadmill_rpe: 0,
            treadmill_load: 0,
            strength_duration: 0,
            strength_rpe: 0,
            strength_load: 0,
            duration: dur,
            rpe,
            session_load: load,
            aerobic_minutes: dur,
            is_hard_treadmill: false,
            is_heavy_legs: false,
            is_heavy_strength: false,
            exercises_actual: Vec::new(),
            notes,
            updated_at: now_ms,
        };
    }

    // status == "gym"
    let outbound = norm_commute(input.outbound.as_deref()).to_owned();
    let inbound = norm_commute(input.inbound.as_deref()).to_owned();
    let outbound_minutes = if outbound == "jalan" || outbound == "lari" {
        input.outbound_minutes.max(0)
    } else {
        0
    };
    let inbound_minutes = if inbound == "jalan" || inbound == "lari" {
        input.inbound_minutes.max(0)
    } else {
        0
    };

    let soreness = norm_soreness(input.soreness.as_deref()).to_owned();
    let plan_key = norm_plan_key(input.plan_key.as_deref()).to_owned();
    let did_strength_training =
        input.did_strength_training && matches!(plan_key.as_str(), "A" | "B" | "C" | "upper_light");

    let treadmill_type = norm_treadmill_type(input.treadmill_type.as_deref()).to_owned();
    let treadmill_minutes = if treadmill_type == "none" {
        0
    } else {
        input.treadmill_minutes.max(0)
    };
    let treadmill_rpe = if treadmill_minutes > 0 {
        input.treadmill_rpe.clamp(1, 10)
    } else {
        0
    };
    let treadmill_load = treadmill_minutes * treadmill_rpe;

    let strength_duration = if did_strength_training || plan_key == "upper_light" {
        input.strength_duration.max(0)
    } else {
        0
    };
    let strength_rpe = if strength_duration > 0 {
        input.strength_rpe.clamp(1, 10)
    } else {
        0
    };
    let strength_load = strength_duration * strength_rpe;

    let session_load = strength_load + treadmill_load;
    let duration = strength_duration + treadmill_minutes;
    let rpe = if duration > 0 {
        ((session_load as f64) / (duration as f64)).round() as i64
    } else {
        0
    };
    // Durasi beban dan perjalanan motor tidak dihitung ke menit aerobik aktual.
    let aerobic_minutes = outbound_minutes + inbound_minutes + treadmill_minutes;

    let is_hard_treadmill = input.is_hard_treadmill
        || treadmill_type == "threshold"
        || treadmill_type == "vo2max_4x4"
        || (treadmill_minutes >= 20 && treadmill_rpe >= 8);
    let is_heavy_legs = input.is_heavy_legs
        || (did_strength_training && plan_key == "A")
        || (did_strength_training && plan_key == "C" && strength_rpe >= 8);
    let is_heavy_strength = input.is_heavy_strength || (did_strength_training && strength_rpe >= 7);

    let exercises_actual = input
        .exercises_actual
        .into_iter()
        .filter(|e| !e.name.trim().is_empty() && !e.actual.trim().is_empty())
        .map(|e| MusculoExerciseActual {
            name: e.name.trim().to_owned(),
            actual: e.actual.trim().to_owned(),
        })
        .collect();

    MusculoLogRow {
        local_date: input.local_date,
        timestamp_ms: ts_ms,
        status,
        light_kind: "none".to_owned(),
        did_strength_training,
        plan_key,
        outbound,
        inbound,
        outbound_minutes,
        inbound_minutes,
        soreness,
        treadmill_type,
        treadmill_minutes,
        treadmill_rpe,
        treadmill_load,
        strength_duration,
        strength_rpe,
        strength_load,
        duration,
        rpe,
        session_load,
        aerobic_minutes,
        is_hard_treadmill,
        is_heavy_legs,
        is_heavy_strength,
        exercises_actual,
        notes,
        updated_at: now_ms,
    }
}

pub fn week_bounds_mon_sun(date: NaiveDate) -> (NaiveDate, NaiveDate) {
    let offset = i64::from(date.weekday().num_days_from_monday());
    let mon = date - Duration::days(offset);
    let sun = mon + Duration::days(6);
    (mon, sun)
}

pub fn compute_decision_from_history(
    target_date: NaiveDate,
    now_ms: i64,
    history: &[MusculoLogRow],
    outbound: &str,
    inbound: &str,
    soreness: &str,
    running_familiar: bool,
) -> MusculoDecision {
    let outbound_n = norm_commute(Some(outbound));
    let inbound_n = norm_commute(Some(inbound));
    let soreness_n = norm_soreness(Some(soreness));

    let has_recent_hard_or_heavy_legs_48h = history.iter().any(|log| {
        if !(log.is_hard_treadmill || log.is_heavy_legs) {
            return false;
        }
        let Ok(prev_date) = NaiveDate::parse_from_str(&log.local_date, "%Y-%m-%d") else {
            return false;
        };
        let day_diff = (target_date - prev_date).num_days();
        if day_diff == 1 {
            true
        } else if day_diff == 2 {
            if now_ms > log.timestamp_ms && log.timestamp_ms > 0 {
                (now_ms - log.timestamp_ms) < 48 * 3600 * 1000
            } else {
                true
            }
        } else {
            false
        }
    });

    // Normal rotation A -> B -> C based on most recent strength session before target_date
    let mut prev_strength_logs: Vec<&MusculoLogRow> = history
        .iter()
        .filter(|l| {
            l.did_strength_training
                && matches!(l.plan_key.as_str(), "A" | "B" | "C")
                && NaiveDate::parse_from_str(&l.local_date, "%Y-%m-%d")
                    .map(|d| d < target_date)
                    .unwrap_or(false)
        })
        .collect();
    prev_strength_logs.sort_by(|a, b| a.local_date.cmp(&b.local_date));
    let next_rotation = match prev_strength_logs.last().map(|l| l.plan_key.as_str()) {
        Some("A") => "B",
        Some("B") => "C",
        _ => "A",
    };

    let has_commute_run = outbound_n == "lari" || inbound_n == "lari";
    let (recommended_plan_key, suggest_rest_or_light, reduce_leg_sets, sharp_pain_warning) =
        match soreness_n {
            "sangat_pegal" => ("upper_light".to_owned(), true, true, true),
            "agak_pegal" => {
                let p = if next_rotation == "C" { "C" } else { "B" };
                (p.to_owned(), false, true, false)
            }
            _ => {
                if has_recent_hard_or_heavy_legs_48h || has_commute_run {
                    let p = if next_rotation == "C" { "C" } else { "B" };
                    (p.to_owned(), false, true, false)
                } else {
                    (next_rotation.to_owned(), false, false, false)
                }
            }
        };

    let (week_mon, week_sun) = week_bounds_mon_sun(target_date);
    let weekly_threshold_count = history
        .iter()
        .filter(|l| {
            let Ok(d) = NaiveDate::parse_from_str(&l.local_date, "%Y-%m-%d") else {
                return false;
            };
            d >= week_mon
                && d <= week_sun
                && d != target_date
                && (l.is_hard_treadmill
                    || l.treadmill_type == "threshold"
                    || l.treadmill_type == "vo2max_4x4")
        })
        .count() as i64;

    let has_motor = outbound_n == "motor" || inbound_n == "motor";
    let threshold_eligible =
        !has_recent_hard_or_heavy_legs_48h && weekly_threshold_count < 1 && running_familiar;

    let recommended_treadmill_type = if !has_motor {
        "none"
    } else if soreness_n == "sangat_pegal" {
        "walk"
    } else if soreness_n == "segar" && threshold_eligible {
        "threshold"
    } else {
        "easy"
    }
    .to_owned();

    MusculoDecision {
        recommended_plan_key,
        suggest_rest_or_light,
        reduce_leg_sets,
        recommended_treadmill_type,
        has_recent_hard_or_heavy_legs_48h,
        weekly_threshold_count,
        sharp_pain_warning,
    }
}

pub fn compute_weekly_progress_from_logs(
    target_date: NaiveDate,
    logs: &[MusculoLogRow],
) -> MusculoWeeklyProgress {
    let (cur_mon, cur_sun) = week_bounds_mon_sun(target_date);
    let prev_mon = cur_mon - Duration::days(7);
    let prev_sun = cur_mon - Duration::days(1);

    let mut progress = MusculoWeeklyProgress::default();
    for log in logs {
        let Ok(d) = NaiveDate::parse_from_str(&log.local_date, "%Y-%m-%d") else {
            continue;
        };
        if d >= cur_mon && d <= cur_sun {
            if log.did_strength_training {
                progress.strength_sessions += 1;
            }
            if log.is_hard_treadmill
                || log.treadmill_type == "threshold"
                || log.treadmill_type == "vo2max_4x4"
            {
                progress.quality_sessions += 1;
            }
            progress.aerobic_minutes += log.aerobic_minutes;
            progress.strength_load += log.strength_load;
            progress.treadmill_load += log.treadmill_load;
            progress.total_session_load += log.session_load;
        } else if d >= prev_mon && d <= prev_sun {
            progress.prev_week_strength_load += log.strength_load;
            progress.prev_week_treadmill_load += log.treadmill_load;
            progress.prev_week_session_load += log.session_load;
        }
    }
    progress
}

#[derive(FromRow)]
struct DbMusculoRow {
    local_date: String,
    timestamp_ms: i64,
    status: String,
    light_kind: String,
    did_strength_training: i64,
    plan_key: String,
    outbound_mode: String,
    inbound_mode: String,
    outbound_minutes: i64,
    inbound_minutes: i64,
    soreness: String,
    treadmill_type: String,
    treadmill_minutes: i64,
    treadmill_rpe: i64,
    treadmill_load: i64,
    strength_duration: i64,
    strength_rpe: i64,
    strength_load: i64,
    duration_minutes: i64,
    rpe: i64,
    session_load: i64,
    aerobic_minutes: i64,
    is_hard_treadmill: i64,
    is_heavy_legs: i64,
    is_heavy_strength: i64,
    exercises_actual_json: String,
    notes: String,
    updated_at: i64,
}

fn map_db_row(row: DbMusculoRow) -> MusculoLogRow {
    let exercises_actual =
        serde_json::from_str::<Vec<MusculoExerciseActual>>(&row.exercises_actual_json)
            .unwrap_or_default();
    MusculoLogRow {
        local_date: row.local_date,
        timestamp_ms: row.timestamp_ms,
        status: row.status,
        light_kind: row.light_kind,
        did_strength_training: row.did_strength_training == 1,
        plan_key: row.plan_key,
        outbound: row.outbound_mode,
        inbound: row.inbound_mode,
        outbound_minutes: row.outbound_minutes,
        inbound_minutes: row.inbound_minutes,
        soreness: row.soreness,
        treadmill_type: row.treadmill_type,
        treadmill_minutes: row.treadmill_minutes,
        treadmill_rpe: row.treadmill_rpe,
        treadmill_load: row.treadmill_load,
        strength_duration: row.strength_duration,
        strength_rpe: row.strength_rpe,
        strength_load: row.strength_load,
        duration: row.duration_minutes,
        rpe: row.rpe,
        session_load: row.session_load,
        aerobic_minutes: row.aerobic_minutes,
        is_hard_treadmill: row.is_hard_treadmill == 1,
        is_heavy_legs: row.is_heavy_legs == 1,
        is_heavy_strength: row.is_heavy_strength == 1,
        exercises_actual,
        notes: row.notes,
        updated_at: row.updated_at,
    }
}

pub async fn is_musculo_user(
    db: &SqlitePool,
    user_id: UserId,
    settings: &WorkoutSettingsRow,
) -> Result<bool> {
    if settings.musculo_admin_mode {
        return Ok(true);
    }
    let has_logs: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM musculo_gym_logs WHERE user_id = ?)",
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    Ok(has_logs)
}

pub async fn get_musculo_log_for_date(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
) -> Result<Option<MusculoLogRow>> {
    let row: Option<DbMusculoRow> = sqlx::query_as(
        "SELECT local_date, timestamp_ms, status, light_kind, did_strength_training,
                plan_key, outbound_mode, inbound_mode, outbound_minutes, inbound_minutes,
                soreness, treadmill_type, treadmill_minutes, treadmill_rpe, treadmill_load,
                strength_duration, strength_rpe, strength_load, duration_minutes, rpe,
                session_load, aerobic_minutes, is_hard_treadmill, is_heavy_legs,
                is_heavy_strength, exercises_actual_json, notes, updated_at
         FROM musculo_gym_logs
         WHERE user_id = ? AND local_date = ?",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_optional(db)
    .await?;
    Ok(row.map(map_db_row))
}

pub async fn list_musculo_logs_range(
    db: &SqlitePool,
    user_id: UserId,
    start_date: &str,
    end_date: &str,
) -> Result<Vec<MusculoLogRow>> {
    let rows: Vec<DbMusculoRow> = sqlx::query_as(
        "SELECT local_date, timestamp_ms, status, light_kind, did_strength_training,
                plan_key, outbound_mode, inbound_mode, outbound_minutes, inbound_minutes,
                soreness, treadmill_type, treadmill_minutes, treadmill_rpe, treadmill_load,
                strength_duration, strength_rpe, strength_load, duration_minutes, rpe,
                session_load, aerobic_minutes, is_hard_treadmill, is_heavy_legs,
                is_heavy_strength, exercises_actual_json, notes, updated_at
         FROM musculo_gym_logs
         WHERE user_id = ? AND local_date >= ? AND local_date <= ?
         ORDER BY local_date ASC",
    )
    .bind(user_id)
    .bind(start_date)
    .bind(end_date)
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(map_db_row).collect())
}

pub async fn upsert_musculo_log(
    db: &SqlitePool,
    user_id: UserId,
    input: MusculoLogInput,
    now_ms: i64,
) -> Result<MusculoLogRow> {
    let row = normalize_musculo_log(input, now_ms);
    let exercises_json = serde_json::to_string(&row.exercises_actual)?;

    sqlx::query(
        "INSERT INTO musculo_gym_logs (
            user_id, local_date, timestamp_ms, status, light_kind,
            did_strength_training, plan_key, outbound_mode, inbound_mode,
            outbound_minutes, inbound_minutes, soreness, treadmill_type,
            treadmill_minutes, treadmill_rpe, treadmill_load,
            strength_duration, strength_rpe, strength_load,
            duration_minutes, rpe, session_load, aerobic_minutes,
            is_hard_treadmill, is_heavy_legs, is_heavy_strength,
            exercises_actual_json, notes, updated_at
         ) VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?
         )
         ON CONFLICT(user_id, local_date) DO UPDATE SET
            timestamp_ms = excluded.timestamp_ms,
            status = excluded.status,
            light_kind = excluded.light_kind,
            did_strength_training = excluded.did_strength_training,
            plan_key = excluded.plan_key,
            outbound_mode = excluded.outbound_mode,
            inbound_mode = excluded.inbound_mode,
            outbound_minutes = excluded.outbound_minutes,
            inbound_minutes = excluded.inbound_minutes,
            soreness = excluded.soreness,
            treadmill_type = excluded.treadmill_type,
            treadmill_minutes = excluded.treadmill_minutes,
            treadmill_rpe = excluded.treadmill_rpe,
            treadmill_load = excluded.treadmill_load,
            strength_duration = excluded.strength_duration,
            strength_rpe = excluded.strength_rpe,
            strength_load = excluded.strength_load,
            duration_minutes = excluded.duration_minutes,
            rpe = excluded.rpe,
            session_load = excluded.session_load,
            aerobic_minutes = excluded.aerobic_minutes,
            is_hard_treadmill = excluded.is_hard_treadmill,
            is_heavy_legs = excluded.is_heavy_legs,
            is_heavy_strength = excluded.is_heavy_strength,
            exercises_actual_json = excluded.exercises_actual_json,
            notes = excluded.notes,
            updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(&row.local_date)
    .bind(row.timestamp_ms)
    .bind(&row.status)
    .bind(&row.light_kind)
    .bind(if row.did_strength_training { 1_i64 } else { 0_i64 })
    .bind(&row.plan_key)
    .bind(&row.outbound)
    .bind(&row.inbound)
    .bind(row.outbound_minutes)
    .bind(row.inbound_minutes)
    .bind(&row.soreness)
    .bind(&row.treadmill_type)
    .bind(row.treadmill_minutes)
    .bind(row.treadmill_rpe)
    .bind(row.treadmill_load)
    .bind(row.strength_duration)
    .bind(row.strength_rpe)
    .bind(row.strength_load)
    .bind(row.duration)
    .bind(row.rpe)
    .bind(row.session_load)
    .bind(row.aerobic_minutes)
    .bind(if row.is_hard_treadmill { 1_i64 } else { 0_i64 })
    .bind(if row.is_heavy_legs { 1_i64 } else { 0_i64 })
    .bind(if row.is_heavy_strength { 1_i64 } else { 0_i64 })
    .bind(&exercises_json)
    .bind(&row.notes)
    .bind(row.updated_at)
    .execute(db)
    .await?;

    // Pastikan flag musculo_admin_mode aktif agar semua fitur BlancHealth mengenali akun ini.
    sqlx::query(
        "INSERT INTO user_workout_settings (user_id, enabled, musculo_admin_mode, updated_at)
         VALUES (?, 1, 1, ?)
         ON CONFLICT(user_id) DO UPDATE SET
            musculo_admin_mode = 1,
            updated_at = MAX(user_workout_settings.updated_at, excluded.updated_at)",
    )
    .bind(user_id)
    .bind(now_ms)
    .execute(db)
    .await?;

    Ok(row)
}

pub async fn delete_musculo_log(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
) -> Result<()> {
    sqlx::query("DELETE FROM musculo_gym_logs WHERE user_id = ? AND local_date = ?")
        .bind(user_id)
        .bind(local_date)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn query_musculo_weekly_progress(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
) -> Result<MusculoWeeklyProgress> {
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let (cur_mon, cur_sun) = week_bounds_mon_sun(date);
    let prev_mon = cur_mon - Duration::days(7);
    let logs = list_musculo_logs_range(
        db,
        user_id,
        &prev_mon.format("%Y-%m-%d").to_string(),
        &cur_sun.format("%Y-%m-%d").to_string(),
    )
    .await?;
    Ok(compute_weekly_progress_from_logs(date, &logs))
}

pub async fn compute_musculo_decision_for_date(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    outbound: &str,
    inbound: &str,
    soreness: &str,
    settings: &WorkoutSettingsRow,
    now_ms: i64,
) -> Result<MusculoDecision> {
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let lookback_start = (date - Duration::days(21)).format("%Y-%m-%d").to_string();
    let logs = list_musculo_logs_range(db, user_id, &lookback_start, local_date).await?;
    Ok(compute_decision_from_history(
        date,
        now_ms,
        &logs,
        outbound,
        inbound,
        soreness,
        settings.running_familiar,
    ))
}

fn plan_label(plan_key: &str) -> &'static str {
    match plan_key {
        "A" => "Beban A (Seluruh Tubuh · Fokus Kaki)",
        "B" => "Beban B (Tubuh Atas)",
        "C" => "Beban C (Seluruh Tubuh Ringan)",
        "upper_light" => "Tubuh Atas Ringan / Mobilitas",
        _ => "Tanpa Beban",
    }
}

fn commute_label(mode: &str) -> &'static str {
    match mode {
        "jalan" => "Jalan",
        "motor" => "Motor",
        "lari" => "Lari",
        _ => "-",
    }
}

fn soreness_label(s: &str) -> &'static str {
    match s {
        "agak_pegal" => "Agak Pegal",
        "sangat_pegal" => "Sangat Pegal",
        _ => "Segar",
    }
}

fn treadmill_label(t: &str) -> &'static str {
    match t {
        "walk" => "Jalan Santai (Treadmill Wajib)",
        "easy" => "Treadmill Mudah (20–30 mnt)",
        "threshold" => "Treadmill Threshold (3×6 mnt)",
        "vo2max_4x4" => "Interval VO2max (4×4 mnt)",
        _ => "Tidak Ada",
    }
}

pub fn musculo_log_to_adherence(log: &MusculoLogRow) -> AdherenceState {
    let readiness_choice = match log.soreness.as_str() {
        "agak_pegal" => ReadinessChoice::Light,
        "sangat_pegal" => ReadinessChoice::Recovery,
        _ => ReadinessChoice::Full,
    };
    let (session_key, session_title) = match log.status.as_str() {
        "rest" => (
            "musculo_rest".to_owned(),
            "Musculo Gym · Rest Penuh".to_owned(),
        ),
        "light" => {
            let kind = match log.light_kind.as_str() {
                "mobilitas" => "Mobilitas",
                "easy_run_5k" => "Easy Run 5K",
                _ => "Jalan Santai",
            };
            (
                if log.light_kind == "easy_run_5k" {
                    "musculo_easy_5k".to_owned()
                } else {
                    "musculo_light".to_owned()
                },
                format!("Musculo Gym · {kind} ({} mnt)", log.duration),
            )
        }
        _ => {
            let commute = if log.outbound == log.inbound && log.outbound != "none" {
                format!("{} PP", commute_label(&log.outbound))
            } else {
                format!(
                    "{}–{}",
                    commute_label(&log.outbound),
                    commute_label(&log.inbound)
                )
            };
            let plan = if log.did_strength_training || log.plan_key == "upper_light" {
                format!("Beban {}", log.plan_key)
            } else {
                "Treadmill/Kardio".to_owned()
            };
            (
                format!("musculo_gym_{}", log.plan_key),
                format!("Musculo Gym · {plan} ({commute})"),
            )
        }
    };

    AdherenceState {
        session_key,
        session_title,
        readiness_choice,
        status: "completed_manual".to_owned(),
        completed_source: Some("web".to_owned()),
    }
}

pub async fn sync_musculo_adherence(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    settings: &WorkoutSettingsRow,
) -> Result<Option<AdherenceState>> {
    if !settings.enabled {
        return Ok(None);
    }
    if let Some(log) = get_musculo_log_for_date(db, user_id, local_date).await? {
        return Ok(Some(musculo_log_to_adherence(&log)));
    }
    let now_ms = Utc::now().timestamp_millis();
    let decision = compute_musculo_decision_for_date(
        db,
        user_id,
        local_date,
        "jalan",
        "jalan",
        "segar",
        settings,
        now_ms,
    )
    .await?;
    Ok(Some(AdherenceState {
        session_key: format!("musculo_plan_{}", decision.recommended_plan_key),
        session_title: format!(
            "Musculo Gym · Giliran {}",
            plan_label(&decision.recommended_plan_key)
        ),
        readiness_choice: ReadinessChoice::Full,
        status: "planned".to_owned(),
        completed_source: None,
    }))
}

pub async fn morning_coach_addon(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    sleep_today_mins: Option<i64>,
    settings: &WorkoutSettingsRow,
) -> Result<Option<String>> {
    if !settings.enabled {
        return Ok(None);
    }
    let now_ms = Utc::now().timestamp_millis();
    let decision = compute_musculo_decision_for_date(
        db,
        user_id,
        local_date,
        "jalan",
        "jalan",
        "segar",
        settings,
        now_ms,
    )
    .await?;
    let progress = query_musculo_weekly_progress(db, user_id, local_date).await?;

    let recovery_note = if decision.has_recent_hard_or_heavy_legs_48h {
        "Ada sesi keras/kaki berat <48 jam (hindari Beban A & Threshold)."
    } else {
        "Tidak ada sesi keras/kaki berat <48 jam."
    };
    let threshold_note = if decision.weekly_threshold_count >= 1 {
        "Kuota Threshold minggu ini sudah 1/1."
    } else if !settings.running_familiar {
        "Kuota Threshold 0/1 (status terbiasa lari belum aktif -> pakai Treadmill Mudah jika bermotor)."
    } else if decision.has_recent_hard_or_heavy_legs_48h {
        "Kuota Threshold 0/1 (tunda dulu karena jeda <48 jam)."
    } else {
        "Kuota Threshold 0/1 (siap bila pergi/pulang bermotor & kaki segar)."
    };
    let sleep_note = match sleep_today_mins {
        Some(mins) if mins <= 360 => {
            " Tidur singkat — cek kondisi kaki dulu di Musculo Gym card (/app) dan pilih Rest atau Tubuh Atas Ringan bila terasa berat."
        }
        _ => "",
    };

    Ok(Some(format!(
        "\n• Program Pribadi (Musculo Gym · 2,1 km): giliran {} · Sesi beban minggu ini {}/2–3, aerobik {} mnt. {recovery_note} {threshold_note}{sleep_note}",
        plan_label(&decision.recommended_plan_key),
        progress.strength_sessions,
        progress.aerobic_minutes,
    )))
}

pub async fn daily_report_addon(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    protein_today_g: f64,
    sleep_today_mins: Option<i64>,
) -> Result<Option<String>> {
    let today_log = get_musculo_log_for_date(db, user_id, local_date).await?;
    let progress = query_musculo_weekly_progress(db, user_id, local_date).await?;

    let today_line = match today_log {
        Some(ref log) if log.status == "rest" => {
            "Rest penuh (0 beban, 0 kewajiban treadmill, tanpa utang sesi).".to_owned()
        }
        Some(ref log) if log.status == "light" => format!(
            "Aktivitas Ringan ({}, {} mnt, RPE {}, skor beban {}, +{} mnt aerobik).",
            match log.light_kind.as_str() {
                "mobilitas" => "Mobilitas",
                "easy_run_5k" => "Easy Run 5K",
                _ => "Jalan santai",
            },
            log.duration,
            log.rpe,
            log.session_load,
            log.aerobic_minutes
        ),
        Some(ref log) => format!(
            "Gym — {} ({}→{}, kaki {}), Load total {} (Beban {} + Treadmill {}), +{} mnt aerobik.",
            plan_label(&log.plan_key),
            commute_label(&log.outbound),
            commute_label(&log.inbound),
            soreness_label(&log.soreness),
            log.session_load,
            log.strength_load,
            log.treadmill_load,
            log.aerobic_minutes
        ),
        None => "Belum ada log Musculo Gym hari ini (jadwal fleksibel — catat di Beranda /app atau /program rest bila istirahat).".to_owned(),
    };

    let target_prot: Option<f64> = sqlx::query_scalar(
        "SELECT target_protein_grams FROM user_targets WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?
    .flatten();

    let prot_eval = if let Some(tp) = target_prot {
        let rem = (tp - protein_today_g).round() as i64;
        if rem <= 10 {
            format!(
                "Target protein pemulihan tercapai ({}/{} g).",
                protein_today_g.round() as i64,
                tp.round() as i64
            )
        } else {
            format!(
                "Protein hari ini {}/{} g (kurang ~{} g dari patokan badan).",
                protein_today_g.round() as i64,
                tp.round() as i64,
                rem
            )
        }
    } else {
        String::new()
    };

    let sleep_note = sleep_today_mins
        .filter(|&m| m <= 360)
        .map(|m| {
            format!(
                " Tidur tadi pagi {}j {}m — prioritaskan pemulihan malam ini.",
                m / 60,
                m % 60
            )
        })
        .unwrap_or_default();

    Ok(Some(format!(
        "\n\nRingkasan Musculo Gym (Admin)\n• Hari ini: {today_line}\n• Progres minggu ini: {} sesi beban (target 2–3) · {} sesi Threshold (target 1) · {} mnt aerobik · Tren beban {} (Beban {} / Treadmill {}, minggu lalu {}).\n• Pemulihan: {prot_eval}{sleep_note}",
        progress.strength_sessions,
        progress.quality_sessions,
        progress.aerobic_minutes,
        progress.total_session_load,
        progress.strength_load,
        progress.treadmill_load,
        progress.prev_week_session_load,
    )))
}

pub async fn build_musculo_ai_context(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    settings: &WorkoutSettingsRow,
) -> Result<String> {
    let now_ms = Utc::now().timestamp_millis();
    let today_log = get_musculo_log_for_date(db, user_id, local_date).await?;
    let progress = query_musculo_weekly_progress(db, user_id, local_date).await?;
    let decision = compute_musculo_decision_for_date(
        db,
        user_id,
        local_date,
        today_log
            .as_ref()
            .map(|l| l.outbound.as_str())
            .unwrap_or("jalan"),
        today_log
            .as_ref()
            .map(|l| l.inbound.as_str())
            .unwrap_or("jalan"),
        today_log
            .as_ref()
            .map(|l| l.soreness.as_str())
            .unwrap_or("segar"),
        settings,
        now_ms,
    )
    .await?;

    let anchor_str = settings
        .anchor_weight_kg
        .map(|w| format!("{w:.1} kg"))
        .unwrap_or_else(|| "belum ada".to_owned());

    let mut out = format!(
        "\n[Program Olahraga Admin: Musculo Gym (Rute 2,1 km · ~29 mnt jalan)]\n\
         Status modul: {} · Terbiasa lari: {} · Patokan BB: {anchor_str} ({:.1} g/kg protein)\n\
         Riwayat <48 jam (sesi keras/kaki berat): {} · Giliran beban normal berikutnya: {}\n\
         Progres minggu ini: Sesi beban aktual {}/2–3 · Sesi Threshold {}/1 · Menit aerobik aktual {} mnt\n\
         Tren skor beban mingguan (hanya pembanding tren beban, bukan diagnosis cedera): Minggu ini {} (Beban {}, Treadmill {}) vs Minggu lalu {} (Beban {}, Treadmill {})",
        if settings.enabled { "AKTIF" } else { "NONAKTIF" },
        if settings.running_familiar { "Ya" } else { "Belum" },
        settings.protein_g_per_kg,
        if decision.has_recent_hard_or_heavy_legs_48h { "YA" } else { "Tidak" },
        plan_label(&decision.recommended_plan_key),
        progress.strength_sessions,
        progress.quality_sessions,
        progress.aerobic_minutes,
        progress.total_session_load,
        progress.strength_load,
        progress.treadmill_load,
        progress.prev_week_session_load,
        progress.prev_week_strength_load,
        progress.prev_week_treadmill_load,
    );

    if let Some(log) = today_log {
        let ex_str = if log.exercises_actual.is_empty() {
            "belum dicatat".to_owned()
        } else {
            log.exercises_actual
                .iter()
                .map(|e| format!("{}: {}", e.name, e.actual))
                .collect::<Vec<_>>()
                .join("; ")
        };
        out.push_str(&format!(
            "\nLog hari ini ({local_date}): status={}, rencana={}, pergi={} ({} mnt), pulang={} ({} mnt), kaki={}, treadmill={} ({} mnt, RPE {}, load {}), beban ({} mnt, RPE {}, load {}), total sessionLoad={}, aerobicMinutes={}. Gerakan: {ex_str}. Catatan: {}",
            log.status,
            log.plan_key,
            log.outbound,
            log.outbound_minutes,
            log.inbound,
            log.inbound_minutes,
            log.soreness,
            treadmill_label(&log.treadmill_type),
            log.treadmill_minutes,
            log.treadmill_rpe,
            log.treadmill_load,
            log.strength_duration,
            log.strength_rpe,
            log.strength_load,
            log.session_load,
            log.aerobic_minutes,
            if log.notes.is_empty() { "-" } else { &log.notes }
        ));
    } else {
        out.push_str(&format!(
            "\nLog hari ini ({local_date}): belum dicatat (jadwal fleksibel harian tanpa utang sesi)."
        ));
    }

    Ok(out)
}

pub async fn format_musculo_telegram_status(
    db: &SqlitePool,
    user_id: UserId,
    settings: &WorkoutSettingsRow,
    local_date: &str,
    sleep_mins: Option<i64>,
) -> Result<String> {
    if !settings.enabled {
        return Ok(
            "Program Pribadi Musculo Gym (Admin) sedang NONAKTIF.\n\nAktifkan kembali lewat tombol di bawah atau dari Beranda /app."
                .to_owned(),
        );
    }

    let now_ms = Utc::now().timestamp_millis();
    let today_log = get_musculo_log_for_date(db, user_id, local_date).await?;
    let progress = query_musculo_weekly_progress(db, user_id, local_date).await?;
    let decision = compute_musculo_decision_for_date(
        db,
        user_id,
        local_date,
        today_log
            .as_ref()
            .map(|l| l.outbound.as_str())
            .unwrap_or("jalan"),
        today_log
            .as_ref()
            .map(|l| l.inbound.as_str())
            .unwrap_or("jalan"),
        today_log
            .as_ref()
            .map(|l| l.soreness.as_str())
            .unwrap_or("segar"),
        settings,
        now_ms,
    )
    .await?;

    let today_desc = match today_log {
        Some(ref l) if l.status == "rest" => "Rest Penuh (0 beban, 0 treadmill)".to_owned(),
        Some(ref l) if l.status == "light" => format!(
            "Aktivitas Ringan ({}, {} mnt, RPE {})",
            l.light_kind, l.duration, l.rpe
        ),
        Some(ref l) => format!(
            "Gym — {} · {}→{} · Load {} (Beban {} + Treadmill {})",
            plan_label(&l.plan_key),
            commute_label(&l.outbound),
            commute_label(&l.inbound),
            l.session_load,
            l.strength_load,
            l.treadmill_load
        ),
        None => format!(
            "Belum dicatat · Giliran: {}",
            plan_label(&decision.recommended_plan_key)
        ),
    };

    let sleep_line = sleep_mins
        .map(|m| format!("\nTidur tadi pagi: {}j {}m", m / 60, m % 60))
        .unwrap_or_default();

    Ok(format!(
        "Program Pribadi: Musculo Gym ({local_date})\n\
         Rute: 2,1 km sekali jalan (~29 mnt jalan kaki){sleep_line}\n\n\
         Hari ini: {today_desc}\n\
         Cek <48 jam: {}\n\n\
         Progres Minggu Ini (Aktual, Tanpa Utang):\n\
         • Sesi Beban: {}/2–3\n\
         • Sesi Threshold: {}/1\n\
         • Menit Aerobik: {} mnt\n\
         • Skor Beban: {} (Beban {} + Treadmill {}, minggu lalu {})\n\n\
         Catat detail perjalanan, kondisi kaki, dan set/beban di Beranda /app.",
        if decision.has_recent_hard_or_heavy_legs_48h {
            "Ada sesi keras/kaki berat <48 jam"
        } else {
            "Aman (tidak ada sesi keras/kaki berat <48 jam)"
        },
        progress.strength_sessions,
        progress.quality_sessions,
        progress.aerobic_minutes,
        progress.total_session_load,
        progress.strength_load,
        progress.treadmill_load,
        progress.prev_week_session_load,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_gym_log(
        local_date: &str,
        ts_ms: i64,
        plan_key: &str,
        outbound: &str,
        inbound: &str,
        treadmill_type: &str,
        treadmill_minutes: i64,
        treadmill_rpe: i64,
        strength_duration: i64,
        strength_rpe: i64,
    ) -> MusculoLogRow {
        normalize_musculo_log(
            MusculoLogInput {
                local_date: local_date.to_owned(),
                timestamp_ms: Some(ts_ms),
                status: "gym".to_owned(),
                light_kind: None,
                did_strength_training: matches!(plan_key, "A" | "B" | "C"),
                plan_key: Some(plan_key.to_owned()),
                outbound: Some(outbound.to_owned()),
                inbound: Some(inbound.to_owned()),
                outbound_minutes: if outbound == "jalan" { 29 } else if outbound == "lari" { 16 } else { 0 },
                inbound_minutes: if inbound == "jalan" { 29 } else if inbound == "lari" { 16 } else { 0 },
                soreness: Some("segar".to_owned()),
                treadmill_type: Some(treadmill_type.to_owned()),
                treadmill_minutes,
                treadmill_rpe,
                strength_duration,
                strength_rpe,
                duration: 0,
                rpe: 0,
                is_hard_treadmill: false,
                is_heavy_legs: false,
                is_heavy_strength: false,
                exercises_actual: vec![MusculoExerciseActual {
                    name: "Squat".to_owned(),
                    actual: "2x8 @ 40kg".to_owned(),
                }],
                notes: String::new(),
            },
            ts_ms,
        )
    }

    #[test]
    fn decision_matrix_a_and_b_cover_all_rules() {
        let fri = NaiveDate::from_ymd_opt(2026, 12, 18).unwrap();
        let now_ms = 1_797_586_800_000_i64;
        let thu_ms = now_ms - 24 * 3600 * 1000;

        // 1. Sangat pegal + Motor -> upper_light, suggest rest/light, sharp pain warning, treadmill walk
        let d_severe = compute_decision_from_history(
            fri,
            now_ms,
            &[],
            "motor",
            "motor",
            "sangat_pegal",
            true,
        );
        assert_eq!(d_severe.recommended_plan_key, "upper_light");
        assert!(d_severe.suggest_rest_or_light);
        assert!(d_severe.sharp_pain_warning);
        assert_eq!(d_severe.recommended_treadmill_type, "walk");

        // 2. Agak pegal + Jalan -> B (or C if next rotation C), reduce leg sets, treadmill none
        let d_mild = compute_decision_from_history(
            fri,
            now_ms,
            &[],
            "jalan",
            "jalan",
            "agak_pegal",
            true,
        );
        assert_eq!(d_mild.recommended_plan_key, "B");
        assert!(d_mild.reduce_leg_sets);
        assert_eq!(d_mild.recommended_treadmill_type, "none");

        // 3. Segar + heavy legs <48h + Motor -> avoid A (choose B/C), treadmill easy (not threshold)
        let log_a = sample_gym_log("2026-12-17", thu_ms, "A", "jalan", "jalan", "none", 0, 0, 50, 7);
        assert!(log_a.is_heavy_legs);
        let d_48h = compute_decision_from_history(
            fri,
            now_ms,
            &[log_a],
            "motor",
            "jalan",
            "segar",
            true,
        );
        assert_eq!(d_48h.recommended_plan_key, "B");
        assert!(d_48h.has_recent_hard_or_heavy_legs_48h);
        assert_eq!(d_48h.recommended_treadmill_type, "easy");

        // 4. Segar + no <48h + Lari pulang -> reduce leg sets, treadmill none (no motor)
        let d_run_commute = compute_decision_from_history(
            fri,
            now_ms,
            &[],
            "jalan",
            "lari",
            "segar",
            true,
        );
        assert_eq!(d_run_commute.recommended_plan_key, "B");
        assert!(d_run_commute.reduce_leg_sets);
        assert_eq!(d_run_commute.recommended_treadmill_type, "none");

        // 5. Segar + Motor + running_familiar + quota 0/1 + no <48h -> normal rotation + threshold
        let mon_ms = now_ms - 4 * 24 * 3600 * 1000;
        let log_mon_a = sample_gym_log("2026-12-14", mon_ms, "A", "jalan", "jalan", "none", 0, 0, 45, 7);
        let d_threshold = compute_decision_from_history(
            fri,
            now_ms,
            &[log_mon_a.clone()],
            "motor",
            "motor",
            "segar",
            true,
        );
        assert_eq!(d_threshold.recommended_plan_key, "B");
        assert!(!d_threshold.reduce_leg_sets);
        assert_eq!(d_threshold.recommended_treadmill_type, "threshold");

        // 6. Segar + Motor + !running_familiar -> treadmill easy (not threshold)
        let d_unfamiliar = compute_decision_from_history(
            fri,
            now_ms,
            &[log_mon_a],
            "motor",
            "motor",
            "segar",
            false,
        );
        assert_eq!(d_unfamiliar.recommended_treadmill_type, "easy");
    }

    #[test]
    fn normalize_separates_loads_and_excludes_motor_and_strength_from_aerobic() {
        let now_ms = 1_797_586_800_000_i64;
        // Motor pergi (0 aerobik) + Jalan pulang (29 mnt) + Treadmill Threshold (35 mnt, RPE 8) + Beban B (40 mnt, RPE 7)
        let log = sample_gym_log(
            "2026-12-18",
            now_ms,
            "B",
            "motor",
            "jalan",
            "threshold",
            35,
            8,
            40,
            7,
        );
        assert_eq!(log.outbound_minutes, 0);
        assert_eq!(log.inbound_minutes, 29);
        assert_eq!(log.treadmill_load, 280);
        assert_eq!(log.strength_load, 280);
        assert_eq!(log.session_load, 560);
        // 29 (jalan pulang) + 35 (treadmill) = 64; strength 40m & motor excluded!
        assert_eq!(log.aerobic_minutes, 64);
        assert!(log.is_hard_treadmill);

        // Rest zeroes everything
        let rest = normalize_musculo_log(
            MusculoLogInput {
                local_date: "2026-12-19".to_owned(),
                timestamp_ms: Some(now_ms),
                status: "rest".to_owned(),
                light_kind: None,
                did_strength_training: true,
                plan_key: Some("A".to_owned()),
                outbound: Some("motor".to_owned()),
                inbound: Some("motor".to_owned()),
                outbound_minutes: 20,
                inbound_minutes: 20,
                soreness: Some("sangat_pegal".to_owned()),
                treadmill_type: Some("threshold".to_owned()),
                treadmill_minutes: 30,
                treadmill_rpe: 8,
                strength_duration: 50,
                strength_rpe: 8,
                duration: 50,
                rpe: 8,
                is_hard_treadmill: true,
                is_heavy_legs: true,
                is_heavy_strength: true,
                exercises_actual: vec![],
                notes: "Istirahat penuh".to_owned(),
            },
            now_ms,
        );
        assert_eq!(rest.aerobic_minutes, 0);
        assert_eq!(rest.session_load, 0);
        assert!(!rest.did_strength_training);
        assert_eq!(rest.treadmill_type, "none");
    }

    #[tokio::test]
    async fn musculo_sqlite_integration_and_isolation_for_regular_users() {
        let db = sqlx::sqlite::SqlitePoolOptions::new()
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&db).await.unwrap();

        sqlx::query(
            "INSERT INTO users (user_id, display_name, timezone, primary_channel, consented_at)
             VALUES (1, 'Admin', 'Asia/Jakarta', 'telegram', 1000),
                    (2, 'User Biasa', 'Asia/Jakarta', 'telegram', 1000)",
        )
        .execute(&db)
        .await
        .unwrap();

        let admin = UserId(1);
        let regular = UserId(2);
        let now_ms = 1_797_586_800_000_i64;

        upsert_musculo_log(
            &db,
            admin,
            MusculoLogInput {
                local_date: "2026-12-18".to_owned(),
                timestamp_ms: Some(now_ms),
                status: "gym".to_owned(),
                light_kind: None,
                did_strength_training: true,
                plan_key: Some("A".to_owned()),
                outbound: Some("jalan".to_owned()),
                inbound: Some("jalan".to_owned()),
                outbound_minutes: 29,
                inbound_minutes: 29,
                soreness: Some("segar".to_owned()),
                treadmill_type: Some("none".to_owned()),
                treadmill_minutes: 0,
                treadmill_rpe: 0,
                strength_duration: 50,
                strength_rpe: 7,
                duration: 50,
                rpe: 7,
                is_hard_treadmill: false,
                is_heavy_legs: true,
                is_heavy_strength: true,
                exercises_actual: vec![MusculoExerciseActual {
                    name: "Squat".to_owned(),
                    actual: "2x8 @ 40kg".to_owned(),
                }],
                notes: "Lancar".to_owned(),
            },
            now_ms,
        )
        .await
        .unwrap();

        let admin_ws = crate::workout::load_workout_settings(&db, admin).await.unwrap();
        assert!(admin_ws.musculo_admin_mode);
        assert!(is_musculo_user(&db, admin, &admin_ws).await.unwrap());

        let reg_ws = crate::workout::load_workout_settings(&db, regular).await.unwrap();
        assert!(!reg_ws.musculo_admin_mode);
        assert!(!is_musculo_user(&db, regular, &reg_ws).await.unwrap());

        let adh = crate::workout::sync_and_get_adherence(&db, admin, "2026-12-18", &admin_ws)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(adh.session_key, "musculo_gym_A");
        assert_eq!(adh.status, "completed_manual");

        let ai_ctx = crate::workout::build_workout_ai_context(&db, admin, "2026-12-18")
            .await
            .unwrap();
        assert!(ai_ctx.contains("Musculo Gym"));
        assert!(ai_ctx.contains("Squat: 2x8 @ 40kg"));

        let morning = morning_coach_addon(&db, admin, "2026-12-19", Some(420), &admin_ws)
            .await
            .unwrap()
            .unwrap();
        assert!(morning.contains("Musculo Gym"));
        assert!(morning.contains("Beban B"));

        let daily = daily_report_addon(&db, admin, "2026-12-18", 110.0, Some(420))
            .await
            .unwrap()
            .unwrap();
        assert!(daily.contains("Ringkasan Musculo Gym"));
        assert!(daily.contains("58 mnt aerobik"));
    }
}
