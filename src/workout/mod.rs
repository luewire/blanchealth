use anyhow::Result;
use chrono::{Datelike, NaiveDate, TimeZone, Timelike, Utc, Weekday};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;

use crate::{
    db::{pick_source, user_timezone},
    domain::{UserId, parse_tz},
    providers::{Metric, google_health::ExerciseItem},
};

pub mod musculo;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkoutMode {
    Hybrid,
    Strength,
    Endurance,
}

impl WorkoutMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Hybrid => "hybrid",
            Self::Strength => "strength",
            Self::Endurance => "endurance",
        }
    }

    pub fn label_id(&self) -> &'static str {
        match self {
            Self::Hybrid => "Hybrid (Lari + Beban)",
            Self::Strength => "Strength (Fokus Otot)",
            Self::Endurance => "Endurance (Lari & Stamina)",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "strength" | "otot" | "beban" => Self::Strength,
            "endurance" | "lari" | "run" | "stamina" => Self::Endurance,
            _ => Self::Hybrid,
        }
    }

    pub fn parse_exact(raw: &str) -> Option<Self> {
        match raw.trim().to_lowercase().as_str() {
            "hybrid" => Some(Self::Hybrid),
            "strength" | "otot" | "beban" => Some(Self::Strength),
            "endurance" | "lari" | "run" | "stamina" => Some(Self::Endurance),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EquipmentProfile {
    Gym,
    Dumbbell,
    Home,
}

impl EquipmentProfile {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Gym => "gym",
            Self::Dumbbell => "dumbbell",
            Self::Home => "home",
        }
    }

    pub fn label_id(&self) -> &'static str {
        match self {
            Self::Gym => "Gym Lengkap",
            Self::Dumbbell => "Dumbbell Saja",
            Self::Home => "Rumah / Tanpa Alat",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "dumbbell" | "db" | "apartemen" => Self::Dumbbell,
            "home" | "rumah" | "bodyweight" | "kos" => Self::Home,
            _ => Self::Gym,
        }
    }

    pub fn parse_exact(raw: &str) -> Option<Self> {
        match raw.trim().to_lowercase().as_str() {
            "gym" | "full" => Some(Self::Gym),
            "dumbbell" | "db" => Some(Self::Dumbbell),
            "home" | "rumah" | "bodyweight" => Some(Self::Home),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReadinessChoice {
    Full,
    Light,
    Recovery,
}

impl ReadinessChoice {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Light => "light",
            Self::Recovery => "recovery",
        }
    }

    pub fn label_id(&self) -> &'static str {
        match self {
            Self::Full => "Penuh",
            Self::Light => "Ringan (-1 Set)",
            Self::Recovery => "Pemulihan",
        }
    }

    pub fn from_str_lossy(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "light" | "ringan" => Self::Light,
            "recovery" | "pemulihan" | "istirahat" => Self::Recovery,
            _ => Self::Full,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct WorkoutSettingsRow {
    pub enabled: bool,
    pub mode: WorkoutMode,
    pub equipment: EquipmentProfile,
    pub days_per_week: i64,
    pub prefer_low_impact: bool,
    pub protein_g_per_kg: f64,
    pub anchor_weight_kg: Option<f64>,
    pub manual_calories_backup: Option<f64>,
    pub manual_protein_backup: Option<f64>,
    pub manual_water_backup: Option<i64>,
    pub musculo_admin_mode: bool,
    pub running_familiar: bool,
    pub updated_at: i64,
}

impl Default for WorkoutSettingsRow {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: WorkoutMode::Hybrid,
            equipment: EquipmentProfile::Gym,
            days_per_week: 4,
            prefer_low_impact: false,
            protein_g_per_kg: 1.6,
            anchor_weight_kg: None,
            manual_calories_backup: None,
            manual_protein_backup: None,
            manual_water_backup: None,
            musculo_admin_mode: false,
            running_familiar: false,
            updated_at: 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedMove {
    pub slug: String,
    pub name: String,
    pub sets: i64,
    pub reps: String,
    pub rir: String,
    pub tempo: String,
    pub cue_id: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannedSession {
    pub key: String,
    pub title: String,
    pub modality: &'static str, // "strength" | "running" | "recovery" | "rest"
    pub duration_minutes: i64,
    pub water_bonus_ml: i64,
    pub summary_id: String,
    pub moves: Vec<PlannedMove>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AdherenceState {
    pub session_key: String,
    pub session_title: String,
    pub readiness_choice: ReadinessChoice,
    pub status: String, // "planned" | "completed_wearable" | "completed_manual"
    pub completed_source: Option<String>,
}

/// Phase 0.1: Menjumlahkan segmen tidur semalam (termasuk tidur terbelah Subuh)
/// sekaligus memfilter tidur siang pendek (berakhir >= 14:00 lokal & durasi < 180 menit)
/// serta menggabungkan interval tumpang-tindih agar tidak double-count.
pub fn compute_overnight_sleep_minutes(
    segments: &[(i64, i64, i64)],
    tz_name: &str,
) -> Option<i64> {
    if segments.is_empty() {
        return None;
    }
    let tz = parse_tz(tz_name);

    let mut morning_or_long: Vec<(i64, i64, i64)> = segments
        .iter()
        .copied()
        .filter(|&(start_ms, end_ms, dur_min)| {
            if dur_min <= 0 {
                return false;
            }
            if end_ms <= 0 {
                return true;
            }
            let local_end_hour = Utc
                .timestamp_millis_opt(end_ms)
                .single()
                .map(|dt| dt.with_timezone(&tz).hour())
                .unwrap_or(6);
            let _ = start_ms;
            // Simpan segmen yang berakhir sebelum pukul 14:00 lokal (tidur malam + lanjut tidur pasca-Subuh),
            // atau tidur panjang >= 3 jam bagi pekerja shift malam.
            local_end_hour < 14 || dur_min >= 180
        })
        .collect();

    if morning_or_long.is_empty() {
        return None;
    }

    // Pisahkan baris tanpa interval valid (mis. hasil impor CSV yang hanya menyimpan durasi).
    let mut timeless_sum = 0_i64;
    let mut intervals: Vec<(i64, i64, i64)> = Vec::new();
    for (s, e, d) in morning_or_long.drain(..) {
        if s > 0 && e > s {
            intervals.push((s, e, d));
        } else {
            timeless_sum = timeless_sum.max(d);
        }
    }

    if intervals.is_empty() {
        return (timeless_sum > 0).then_some(timeless_sum);
    }

    intervals.sort_by_key(|&(s, _, _)| s);
    let mut total_mins = 0_i64;
    let mut cur_start = intervals[0].0;
    let mut cur_end = intervals[0].1;
    let mut cur_asleep = intervals[0].2;

    for &(s, e, d) in &intervals[1..] {
        if s < cur_end {
            // Interval tumpang-tindih (sinkronisasi duplikat/diperpanjang): ambil nilai maksimum proporsional
            if e > cur_end {
                let extra_wall = ((e - cur_end) / 60_000).max(0);
                cur_asleep = cur_asleep.max(d).min(((e - cur_start) / 60_000).max(d))
                    .max(cur_asleep + extra_wall.min(d));
                cur_end = e;
            } else {
                cur_asleep = cur_asleep.max(d);
            }
        } else {
            total_mins += cur_asleep;
            cur_start = s;
            cur_end = e;
            cur_asleep = d;
        }
    }
    total_mins += cur_asleep;
    let combined = total_mins.max(timeless_sum);
    (combined > 0).then_some(combined)
}

/// Phase 0.5: Median dari sampel berat badan terbaru untuk meredam fluktuasi air harian (+/- 1.5 kg).
pub fn median_weight(samples: &[f64]) -> Option<f64> {
    let mut valid: Vec<f64> = samples
        .iter()
        .copied()
        .filter(|w| w.is_finite() && (25.0..=300.0).contains(w))
        .collect();
    if valid.is_empty() {
        return None;
    }
    valid.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mid = valid.len() / 2;
    let med = if valid.len() % 2 == 1 {
        valid[mid]
    } else {
        (valid[mid - 1] + valid[mid]) / 2.0
    };
    Some((med * 10.0).round() / 10.0)
}

pub fn round_protein_5g(weight_kg: f64, multiplier: f64) -> f64 {
    let mult = multiplier.clamp(1.2, 2.4);
    let raw = (weight_kg * mult).clamp(45.0, 220.0);
    ((raw / 5.0).round() * 5.0).max(45.0)
}

pub fn baseline_water_ml(weight_kg: f64, manual_backup: Option<i64>) -> i64 {
    let computed = (((weight_kg * 32.0) / 50.0).round() as i64 * 50).clamp(1800, 3800);
    manual_backup.unwrap_or(2000).max(computed)
}

pub async fn query_smoothed_weight_kg(
    db: &SqlitePool,
    user_id: UserId,
    as_of_date: &str,
) -> Result<Option<(f64, String, String)>> {
    let parsed_date = NaiveDate::parse_from_str(as_of_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let since_date = (parsed_date - chrono::Duration::days(13))
        .format("%Y-%m-%d")
        .to_string();

    let recent_dates: Vec<String> = sqlx::query_scalar(
        "SELECT DISTINCT local_date FROM weight_logs
         WHERE user_id = ? AND local_date >= ? AND local_date <= ?
         ORDER BY local_date DESC LIMIT 7",
    )
    .bind(user_id)
    .bind(&since_date)
    .bind(as_of_date)
    .fetch_all(db)
    .await?;

    let mut samples = Vec::new();
    let mut latest_meta: Option<(String, String)> = None;

    for d in &recent_dates {
        if let Some(provider) = pick_source(db, user_id, Metric::Weight, d).await?
            && let Some(kg) = sqlx::query_scalar::<_, f64>(
                "SELECT weight_kg FROM weight_logs
                 WHERE user_id = ? AND provider = ? AND local_date = ?
                 ORDER BY recorded_at DESC LIMIT 1",
            )
            .bind(user_id)
            .bind(&provider)
            .bind(d)
            .fetch_optional(db)
            .await?
        {
            if latest_meta.is_none() {
                latest_meta = Some((d.clone(), provider));
            }
            samples.push(kg);
        }
    }

    if let Some(med) = median_weight(&samples)
        && let Some((d, src)) = latest_meta
    {
        return Ok(Some((med, d, src)));
    }

    // Fallback ke berat badan terakhir sepanjang waktu (tidak hilang setelah 14 hari!)
    let fallback: Option<(f64, String, String)> = sqlx::query_as(
        "SELECT weight_kg, local_date, provider
         FROM weight_logs
         WHERE user_id = ?
         ORDER BY recorded_at DESC LIMIT 1",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;

    Ok(fallback.map(|(kg, d, src)| ((kg * 10.0).round() / 10.0, d, src)))
}

pub async fn load_workout_settings(
    db: &SqlitePool,
    user_id: UserId,
) -> Result<WorkoutSettingsRow> {
    type RowTuple = (
        i64,
        String,
        String,
        i64,
        i64,
        f64,
        Option<f64>,
        Option<f64>,
        Option<f64>,
        Option<i64>,
        i64,
        i64,
        i64,
    );
    let row: Option<RowTuple> = sqlx::query_as(
        "SELECT enabled, mode, equipment, days_per_week, prefer_low_impact,
                protein_g_per_kg, anchor_weight_kg, manual_calories_backup,
                manual_protein_backup, manual_water_backup,
                musculo_admin_mode, running_familiar, updated_at
         FROM user_workout_settings WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;

    let Some((
        enabled,
        mode,
        equipment,
        days,
        low_imp,
        prot_mult,
        anchor_w,
        cal_bak,
        prot_bak,
        water_bak,
        musculo_admin_mode,
        running_familiar,
        updated_at,
    )) = row
    else {
        return Ok(WorkoutSettingsRow::default());
    };

    Ok(WorkoutSettingsRow {
        enabled: enabled == 1,
        mode: WorkoutMode::from_str_lossy(&mode),
        equipment: EquipmentProfile::from_str_lossy(&equipment),
        days_per_week: days.clamp(2, 6),
        prefer_low_impact: low_imp == 1,
        protein_g_per_kg: prot_mult.clamp(1.4, 2.2),
        anchor_weight_kg: anchor_w,
        manual_calories_backup: cal_bak,
        manual_protein_backup: prot_bak,
        manual_water_backup: water_bak,
        musculo_admin_mode: musculo_admin_mode == 1,
        running_familiar: running_familiar == 1,
        updated_at,
    })
}

/// Menyimpan perubahan pengaturan Program Olahraga sekaligus mengkalibrasi `user_targets`
/// (backup hanya diambil saat transisi OFF -> ON; dikembalikan saat ON -> OFF).
pub async fn save_workout_settings_and_targets(
    db: &SqlitePool,
    user_id: UserId,
    mut next: WorkoutSettingsRow,
    as_of_date: &str,
    now_ms: i64,
) -> Result<WorkoutSettingsRow> {
    let prev = load_workout_settings(db, user_id).await?;
    let current_targets: Option<(Option<f64>, Option<f64>, Option<i64>)> = sqlx::query_as(
        "SELECT target_calories, target_protein_grams, target_water_ml FROM user_targets WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let (cur_cal, cur_prot, cur_water) = current_targets.unwrap_or((Some(2000.0), Some(90.0), Some(2000)));

    if !prev.enabled && next.enabled {
        // Transisi OFF -> ON: kunci backup manual asli pengguna
        next.manual_calories_backup = cur_cal;
        next.manual_protein_backup = cur_prot;
        next.manual_water_backup = cur_water;
    } else if prev.enabled && next.enabled {
        // Pindah mode / alat saat tetap ON: pertahankan backup asli
        next.manual_calories_backup = next.manual_calories_backup.or(prev.manual_calories_backup).or(cur_cal);
        next.manual_protein_backup = next.manual_protein_backup.or(prev.manual_protein_backup).or(cur_prot);
        next.manual_water_backup = next.manual_water_backup.or(prev.manual_water_backup).or(cur_water);
    } else if prev.enabled && !next.enabled {
        next.manual_calories_backup = prev.manual_calories_backup;
        next.manual_protein_backup = prev.manual_protein_backup;
        next.manual_water_backup = prev.manual_water_backup;
    }

    if let Some((smoothed_kg, _, _)) = query_smoothed_weight_kg(db, user_id, as_of_date).await? {
        let should_update_anchor = match next.anchor_weight_kg.or(prev.anchor_weight_kg) {
            None => true,
            Some(existing_anchor) => (smoothed_kg - existing_anchor).abs() >= 1.0 || (!prev.enabled && next.enabled),
        };
        next.anchor_weight_kg = if should_update_anchor {
            Some(smoothed_kg)
        } else {
            next.anchor_weight_kg.or(prev.anchor_weight_kg)
        };
    } else {
        next.anchor_weight_kg = next.anchor_weight_kg.or(prev.anchor_weight_kg);
    }

    next.musculo_admin_mode = next.musculo_admin_mode || prev.musculo_admin_mode;
    next.updated_at = now_ms;

    sqlx::query(
        "INSERT INTO user_workout_settings (
            user_id, enabled, mode, equipment, days_per_week, prefer_low_impact,
            protein_g_per_kg, anchor_weight_kg, manual_calories_backup,
            manual_protein_backup, manual_water_backup, musculo_admin_mode,
            running_familiar, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
            enabled = excluded.enabled,
            mode = excluded.mode,
            equipment = excluded.equipment,
            days_per_week = excluded.days_per_week,
            prefer_low_impact = excluded.prefer_low_impact,
            protein_g_per_kg = excluded.protein_g_per_kg,
            anchor_weight_kg = excluded.anchor_weight_kg,
            manual_calories_backup = excluded.manual_calories_backup,
            manual_protein_backup = excluded.manual_protein_backup,
            manual_water_backup = excluded.manual_water_backup,
            musculo_admin_mode = MAX(user_workout_settings.musculo_admin_mode, excluded.musculo_admin_mode),
            running_familiar = excluded.running_familiar,
            updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(if next.enabled { 1_i64 } else { 0_i64 })
    .bind(next.mode.as_str())
    .bind(next.equipment.as_str())
    .bind(next.days_per_week)
    .bind(if next.prefer_low_impact { 1_i64 } else { 0_i64 })
    .bind(next.protein_g_per_kg)
    .bind(next.anchor_weight_kg)
    .bind(next.manual_calories_backup)
    .bind(next.manual_protein_backup)
    .bind(next.manual_water_backup)
    .bind(if next.musculo_admin_mode { 1_i64 } else { 0_i64 })
    .bind(if next.running_familiar { 1_i64 } else { 0_i64 })
    .bind(now_ms)
    .execute(db)
    .await?;

    if next.enabled {
        let weight_ref = next.anchor_weight_kg.unwrap_or(65.0);
        let mult = match next.mode {
            WorkoutMode::Strength => next.protein_g_per_kg.max(1.6),
            WorkoutMode::Hybrid => next.protein_g_per_kg.max(1.6),
            WorkoutMode::Endurance => next.protein_g_per_kg.clamp(1.4, 2.0),
        };
        let new_protein = round_protein_5g(weight_ref, mult);
        let new_water = baseline_water_ml(weight_ref, next.manual_water_backup);
        // Kalori tetap stabil (tidak menambahkan kalori latihan jam tangan)
        let keep_cal = cur_cal.or(next.manual_calories_backup).unwrap_or(2000.0);

        sqlx::query(
            "INSERT INTO user_targets (user_id, target_calories, target_protein_grams, target_water_ml, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
                target_calories = excluded.target_calories,
                target_protein_grams = excluded.target_protein_grams,
                target_water_ml = excluded.target_water_ml,
                updated_at = excluded.updated_at",
        )
        .bind(user_id)
        .bind(keep_cal)
        .bind(new_protein)
        .bind(new_water)
        .bind(now_ms)
        .execute(db)
        .await?;
    } else if prev.enabled && !next.enabled {
        // Restore target manual pengguna saat Toggle OFF
        sqlx::query(
            "INSERT INTO user_targets (user_id, target_calories, target_protein_grams, target_water_ml, updated_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
                target_calories = excluded.target_calories,
                target_protein_grams = excluded.target_protein_grams,
                target_water_ml = excluded.target_water_ml,
                updated_at = excluded.updated_at",
        )
        .bind(user_id)
        .bind(next.manual_calories_backup.or(cur_cal))
        .bind(next.manual_protein_backup.or(cur_prot))
        .bind(next.manual_water_backup.or(cur_water))
        .bind(now_ms)
        .execute(db)
        .await?;
    }

    Ok(next)
}

/// Dipanggil ketika ada pencatatan berat badan baru (/weight atau sync wearable):
/// bila program ON dan berat smoothed bergeser >= 1.0 kg, perbarui anchor & protein.
pub async fn maybe_reanchor_on_weight_change(
    db: &SqlitePool,
    user_id: UserId,
    as_of_date: &str,
    now_ms: i64,
) -> Result<bool> {
    let settings = load_workout_settings(db, user_id).await?;
    if !settings.enabled {
        return Ok(false);
    }
    let Some((smoothed_kg, _, _)) = query_smoothed_weight_kg(db, user_id, as_of_date).await? else {
        return Ok(false);
    };
    let shifted = match settings.anchor_weight_kg {
        None => true,
        Some(prev_anchor) => (smoothed_kg - prev_anchor).abs() >= 1.0,
    };
    if !shifted {
        return Ok(false);
    }
    let _ = save_workout_settings_and_targets(db, user_id, settings, as_of_date, now_ms).await?;
    Ok(true)
}

fn move_item(
    slug: &str,
    name: &str,
    sets: i64,
    reps: &str,
    rir: &str,
    tempo: &str,
    cue_id: &str,
) -> PlannedMove {
    PlannedMove {
        slug: slug.to_owned(),
        name: name.to_owned(),
        sets,
        reps: reps.to_owned(),
        rir: rir.to_owned(),
        tempo: tempo.to_owned(),
        cue_id: cue_id.to_owned(),
    }
}

fn upper_a_moves(eq: EquipmentProfile) -> Vec<PlannedMove> {
    match eq {
        EquipmentProfile::Gym => vec![
            move_item("machine-chest-press", "Machine Chest Press", 3, "8–12 rep", "1–2 RIR", "2-1-2", "Atur kursi sejajar dada tengah, dorong terkontrol tanpa mengunci siku."),
            move_item("seated-row", "Seated Cable / Machine Row", 3, "8–12 rep", "1–2 RIR", "2-1-2", "Tarik pegangan ke arah perut bawah dengan merapatkan tulang belikat."),
            move_item("lat-pulldown", "Lat Pulldown", 3, "8–12 rep", "1–2 RIR", "2-1-2", "Tarik palang ke dada atas, jaga bahu turun menjauhi telinga."),
            move_item("machine-shoulder-press", "Machine Shoulder Press", 3, "8–12 rep", "2 RIR", "2-0-2", "Dorong vertikal stabil tanpa melengkungkan punggung bawah."),
            move_item("plank", "Forearm Plank", 3, "45 detik", "Terkontrol", "Tahan", "Tarik tulang rusuk ke bawah dan jaga garis lurus kepala–tumit."),
        ],
        EquipmentProfile::Dumbbell => vec![
            move_item("dumbbell-bench-press", "Dumbbell Bench Press", 3, "8–12 rep", "1–2 RIR", "2-1-3", "Rentang gerak penuh di bawah, siku membentuk sudut ~45° dari bahu."),
            move_item("one-arm-dumbbell-row", "One-Arm Dumbbell Row", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Tarik beban ke arah saku celana dan tahan 1 detik di puncak kontraksi."),
            move_item("seated-dumbbell-press", "Dumbbell Shoulder Press", 3, "8–12 rep", "2 RIR", "2-0-2", "Turunkan sejajar telinga secara perlahan sebelum mendorong naik."),
            move_item("dead-bug", "Dead Bug Core", 3, "10 rep/sisi", "Terkontrol", "2-1-2", "Tempelkan punggung bawah rapat ke lantai sepanjang gerakan."),
        ],
        EquipmentProfile::Home => vec![
            move_item("push-up", "Push-Up (atau Incline)", 3, "8–15 rep", "1–2 RIR", "2-1-3", "Dada mendekati lantai dalam 3 detik, dorong penuh hingga belikat membuka."),
            move_item("doorway-row", "Doorway / Towel Row", 3, "10–15 rep", "1–2 RIR", "2-1-2", "Tarik dada mendekati tumpuan pintu/handuk dengan merapatkan tulang belikat."),
            move_item("pike-push-up", "Pike Push-Up", 3, "8–12 rep", "2 RIR", "2-1-2", "Pinggul tinggi membentuk huruf V terbalik untuk menargetkan bahu."),
            move_item("plank", "Forearm Plank", 3, "45 detik", "Terkontrol", "Tahan", "Kencangkan perut seolah menahan pukulan sambil bernapas teratur."),
        ],
    }
}

fn lower_a_moves(eq: EquipmentProfile) -> Vec<PlannedMove> {
    match eq {
        EquipmentProfile::Gym => vec![
            move_item("leg-press", "Leg Press", 3, "8–12 rep", "1–2 RIR", "3-1-1", "Tekan penuh lewat telapak kaki, lutut searah ujung jari tanpa mengunci di atas."),
            move_item("seated-leg-curl", "Seated Leg Curl", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Tekuk lutut penuh untuk mengaktifkan hamstring dan tahan 1 detik di bawah."),
            move_item("leg-extension", "Leg Extension", 3, "10–12 rep", "2 RIR", "2-1-2", "Luruskan lutut terkontrol tanpa menghentak dan turunkan perlahan."),
            move_item("standing-calf-raise", "Calf Raise Machine", 3, "12–15 rep", "1 RIR", "2-1-2", "Tahan 1 detik di puncak jinjit dan regangkan penuh di bawah."),
            move_item("dead-bug", "Dead Bug Core", 3, "10 rep/sisi", "Terkontrol", "2-1-2", "Tempelkan punggung bawah rapat ke lantai sepanjang gerakan."),
        ],
        EquipmentProfile::Dumbbell => vec![
            move_item("goblet-squat", "Dumbbell Goblet Squat", 3, "8–12 rep", "1–2 RIR", "3-1-1", "Pegang dumbbell rapat di depan dada, dada tegak dan turun dalam."),
            move_item("dumbbell-romanian-deadlift", "Dumbbell Romanian Deadlift", 3, "10–12 rep", "1–2 RIR", "3-1-1", "Engsel di pinggul dengan punggung rata, rasakan tarikan paha belakang."),
            move_item("walking-lunge", "Dumbbell Walking Lunge", 3, "10 rep/kaki", "2 RIR", "2-0-2", "Jaga torso sedikit condong ke depan agar glutes & paha depan bekerja optimal."),
            move_item("calf-raise", "Single-Leg Calf Raise", 3, "12–15 rep/kaki", "1 RIR", "2-1-2", "Rentang gerak penuh untuk memperkuat tendon Achilles."),
        ],
        EquipmentProfile::Home => vec![
            move_item("squat", "Tempo Bodyweight Squat", 3, "12–18 rep", "1–2 RIR", "3-1-1", "Turun perlahan 3 detik dan tahan 1 detik di posisi bawah."),
            move_item("glute-bridge-march", "Glute Bridge March", 3, "12 rep/sisi", "1–2 RIR", "2-1-2", "Kunci pinggul tetap sejajar tanpa turun saat mengangkat kaki bergantian."),
            move_item("walking-lunge", "Reverse / Walking Lunge", 3, "12 rep/kaki", "1–2 RIR", "2-1-2", "Kontrol lutut belakang mendekati lantai tanpa membentur."),
            move_item("single-leg-calf-raise", "Single-Leg Calf Raise", 3, "12–15 rep/kaki", "1 RIR", "2-1-2", "Berpegangan ringan pada dinding untuk keseimbangan, jinjit maksimal."),
        ],
    }
}

fn full_body_moves(eq: EquipmentProfile) -> Vec<PlannedMove> {
    match eq {
        EquipmentProfile::Gym => vec![
            move_item("leg-press", "Leg Press", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Posisi kaki stabil selebar bahu, kontrol penuh fase turun."),
            move_item("machine-chest-press", "Machine Chest Press", 3, "8–12 rep", "1–2 RIR", "2-1-2", "Fokus kontrol dada & bahu depan dengan rentang gerak nyaman."),
            move_item("lat-pulldown", "Lat Pulldown", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Tarik menggunakan siku ke arah pinggang, hindari mengayun badan."),
            move_item("seated-leg-curl", "Seated Leg Curl", 3, "10–12 rep", "2 RIR", "2-1-2", "Jaga pinggul tetap menempel pada bantalan kursi."),
            move_item("dead-bug", "Dead Bug Core", 3, "10 rep/sisi", "Terkontrol", "2-1-2", "Stabilitas inti tanpa mengangkat punggung bawah."),
        ],
        EquipmentProfile::Dumbbell => vec![
            move_item("goblet-squat", "Goblet Squat", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Jaga tekanan merata di seluruh telapak kaki."),
            move_item("dumbbell-bench-press", "Incline / Flat DB Press", 3, "10–12 rep", "1–2 RIR", "2-1-2", "Turunkan terkontrol hingga sejajar dada."),
            move_item("one-arm-dumbbell-row", "One-Arm Dumbbell Row", 3, "10–12 rep/sisi", "1–2 RIR", "2-1-2", "Tarik belikat ke belakang bawah sebelum menekuk siku."),
            move_item("bird-dog", "Bird Dog Stability", 3, "10 rep/sisi", "Terkontrol", "2-1-2", "Rentangkan lengan & kaki berlawanan tanpa memutar panggul."),
        ],
        EquipmentProfile::Home => vec![
            move_item("incline-push-up", "Push-Up / Incline Push-Up", 3, "10–15 rep", "1–2 RIR", "2-1-2", "Sesuaikan tinggi tumpuan agar mencapai 1–2 repetisi sebelum gagal."),
            move_item("towel-row", "Towel / Doorway Row", 3, "12–15 rep", "1–2 RIR", "2-1-2", "Tahan puncak tarikan 1 detik untuk aktivasi punggung tengah."),
            move_item("step-up", "Step-Up Kursi / Tangga", 3, "10–12 rep/kaki", "1–2 RIR", "2-1-2", "Dorong murni dari tumit kaki atas tanpa menolak keras dari kaki bawah."),
            move_item("bird-dog", "Bird Dog Core", 3, "10 rep/sisi", "Terkontrol", "2-1-2", "Jaga pinggang tetap rata sepanjang rentang gerak."),
        ],
    }
}

fn endurance_run_moves(kind: &str, low_impact: bool) -> Vec<PlannedMove> {
    let (main_slug, main_name, dur_rep, rir_zone, cue) = match (kind, low_impact) {
        ("easy", true) => (
            "treadmill-incline-walk",
            "Jalan Cepat Incline / Sepeda Zona 2",
            "25–35 menit",
            "RPE 3–4 (Bisa Ngobrol)",
            "Kardio low-impact ramah sendi untuk menjaga kapasitas aerobik tanpa mengganggu pemulihan otot kaki.",
        ),
        ("interval_1_1", true) => (
            "cycling",
            "Interval Sepeda 1:1 (6 Putaran)",
            "1m cepat / 1m santai ×6",
            "RPE 7/10 (Terkontrol)",
            "Pemanasan 10m → 6 × (1 menit cepat terkendali / 1 menit kayuhan santai) → pendinginan 5m.",
        ),
        ("interval_1_1", false) => (
            "running",
            "Interval 1:1 (6–8 Putaran)",
            "1m cepat / 1m jalan ×6",
            "RPE 7/10 (Bukan Sprint)",
            "Pemanasan 10m jalan/jog ringan → 6–8 × (1 menit cepat terkendali / 1 menit jalan) → pendinginan 5–10m.",
        ),
        ("long", _) => (
            "running",
            "Lari Mudah Akhir Pekan (25–40 Menit)",
            "25–40 menit",
            "RPE 3–4 (Pace Ngobrol)",
            "Pertahankan lari mudah benar-benar mudah dan minum air sebelum terasa haus.",
        ),
        _ => (
            "running",
            "Lari Mudah (Intensitas Ngobrol Nyaman)",
            "20–35 menit",
            "RPE 3–4 (Bisa Ngobrol)",
            "Pertahankan lari mudah benar-benar mudah agar tubuh pulih dari sesi interval.",
        ),
    };

    vec![
        move_item(
            "leg-swings-stretch",
            "Dynamic Leg Swings (Pemanasan)",
            1,
            "10 ayunan/kaki",
            "Pemanasan",
            "Dinamis",
            "Ayunkan kaki depan-belakang secara bertahap untuk membuka sendi pinggul sebelum lari.",
        ),
        move_item(
            "worlds-greatest-stretch",
            "World's Greatest Stretch",
            1,
            "5 rep/sisi",
            "Mobilitas",
            "2-1-2",
            "Buka panggul dan rotasi punggung atas agar postur lari tetap tegak.",
        ),
        move_item(main_slug, main_name, 1, dur_rep, rir_zone, "Ritme Stabil", cue),
        move_item(
            "wall-calf-stretch",
            "Wall Calf Stretch (Pendinginan)",
            1,
            "30 detik/sisi",
            "Pendinginan",
            "Tahan",
            "Tempelkan tumit belakang ke lantai setelah lari untuk merilekskan betis & Achilles.",
        ),
    ]
}

fn recovery_mobility_moves() -> Vec<PlannedMove> {
    vec![
        move_item("cat-cow-stretch", "Cat-Cow Spinal Mobility", 2, "8 siklus napas", "Pemulihan", "3-1-3", "Sinkronkan lengkungan punggung dengan tarikan dan embusan napas panjang."),
        move_item("worlds-greatest-stretch", "World's Greatest Stretch", 2, "5 rep/sisi", "Pemulihan", "2-1-2", "Buka panggul dan bahu perlahan tanpa memaksa nyeri."),
        move_item("kneeling-hip-flexor-stretch", "Kneeling Hip Flexor Stretch", 2, "30 detik/sisi", "Pemulihan", "Tahan", "Kencangkan glutes sisi belakang untuk melepas ketegangan pinggul akibat duduk/lari."),
        move_item("childs-pose", "Child's Pose Breathing", 1, "60 detik", "Relaksasi", "Napas Dalam", "Fokus napas diafragma untuk menurunkan tonus saraf simpatis."),
    ]
}

/// Menghasilkan sesi terencana untuk tanggal tertentu berdasarkan mode, alat, dan pilihan readiness.
/// Jadwal mengikuti pola 5 hari aktif + 2 hari istirahat/minggu (dapat disesuaikan pada mode pemula/kembali).
pub fn planned_session_for_date(
    settings: &WorkoutSettingsRow,
    date: NaiveDate,
    readiness: ReadinessChoice,
) -> PlannedSession {
    let wd = date.weekday();
    let eq = settings.equipment;
    let low_imp = settings.prefer_low_impact;

    let base = match settings.mode {
        WorkoutMode::Hybrid => match wd {
            Weekday::Tue => PlannedSession {
                key: "hybrid_upper".to_owned(),
                title: "Upper Body Strength (Mesin)".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 400,
                summary_id: "Fokus dorong & tarik tubuh atas (1–2 RIR). Mesin membantu pemula mengontrol gerakan dengan aman.".to_owned(),
                moves: upper_a_moves(eq),
            },
            Weekday::Wed => PlannedSession {
                key: "hybrid_quality_run".to_owned(),
                title: if low_imp { "Interval Sepeda 1:1 (6 Putaran)".to_owned() } else { "Sesi Kualitas Lari: Interval 1:1 / Norwegian 4×4".to_owned() },
                modality: "running",
                duration_minutes: 30,
                water_bonus_ml: 450,
                summary_id: "Maksimal 1 sesi interval keras/minggu (opsi Interval 1:1 untuk pemula/kembali atau Norwegian 4×4). Pilih Ringan bila lelah.".to_owned(),
                moves: endurance_run_moves("interval_1_1", low_imp),
            },
            Weekday::Thu => PlannedSession {
                key: "hybrid_lower".to_owned(),
                title: "Lower Body & Core (Mesin)".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 450,
                summary_id: "Penguatan paha depan, hamstring, glutes, betis, dan core dengan rentang gerak nyaman.".to_owned(),
                moves: lower_a_moves(eq),
            },
            Weekday::Sat if settings.days_per_week >= 4 => PlannedSession {
                key: "hybrid_easy_run".to_owned(),
                title: if low_imp { "Kardio Mudah Zona 2".to_owned() } else { "Lari Mudah (Talk Test)".to_owned() },
                modality: "running",
                duration_minutes: 30,
                water_bonus_ml: 400,
                summary_id: "Pertahankan lari mudah benar-benar mudah (bisa bicara kalimat penuh) untuk adaptasi aerobik.".to_owned(),
                moves: endurance_run_moves("easy", low_imp),
            },
            Weekday::Sun if settings.days_per_week >= 5 => PlannedSession {
                key: "hybrid_full".to_owned(),
                title: "Full Body Ringkas".to_owned(),
                modality: "strength",
                duration_minutes: 40,
                water_bonus_ml: 400,
                summary_id: "Sesi penutup pekan yang ringkas; tidak ada aturan jeda 6 jam wajib antara beban dan lari.".to_owned(),
                moves: full_body_moves(eq),
            },
            _ => PlannedSession {
                key: "rest_recovery".to_owned(),
                title: "Istirahat & Pemulihan".to_owned(),
                modality: "rest",
                duration_minutes: 15,
                water_bonus_ml: 0,
                summary_id: "Hari istirahat tetap dihitung dalam siklus 7 hari (5 aktif + 2 istirahat). Melewatkan sesi tidak menggeser jadwal.".to_owned(),
                moves: recovery_mobility_moves(),
            },
        },
        WorkoutMode::Strength => match wd {
            Weekday::Tue => PlannedSession {
                key: "str_upper_a".to_owned(),
                title: "Upper Body A (Push & Pull Mesin)".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 400,
                summary_id: "Hipertrofi dada, punggung, dan bahu pada tempo terkontrol (1–2 RIR) dengan gerakan mesin yang stabil.".to_owned(),
                moves: upper_a_moves(eq),
            },
            Weekday::Wed => PlannedSession {
                key: "str_lower_a".to_owned(),
                title: "Lower Body A (Quad & Hamstring)".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 450,
                summary_id: "Fokus leg press, leg curl, dan leg extension untuk stimulasi kaki yang aman.".to_owned(),
                moves: lower_a_moves(eq),
            },
            Weekday::Thu if settings.days_per_week >= 3 => PlannedSession {
                key: "str_upper_b".to_owned(),
                title: "Upper Body B (Variasi Tarik & Dorong)".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 400,
                summary_id: "Frekuensi ke-2 tubuh atas minggu ini untuk distribusi volume yang nyaman.".to_owned(),
                moves: upper_a_moves(eq),
            },
            Weekday::Fri if settings.days_per_week >= 4 => PlannedSession {
                key: "str_lower_b".to_owned(),
                title: "Lower Body & Core B".to_owned(),
                modality: "strength",
                duration_minutes: 45,
                water_bonus_ml: 450,
                summary_id: "Penguatan paha, betis, dan stabilitas core dengan 1–2 RIR.".to_owned(),
                moves: lower_a_moves(eq),
            },
            Weekday::Sat if settings.days_per_week >= 5 => PlannedSession {
                key: "str_full_c".to_owned(),
                title: "Full Body Ringkas / Kardio Ringan".to_owned(),
                modality: "strength",
                duration_minutes: 40,
                water_bonus_ml: 400,
                summary_id: "Pelengkap pekan yang fleksibel; utamakan konsistensi tanpa memaksakan kelelahan.".to_owned(),
                moves: full_body_moves(eq),
            },
            _ => PlannedSession {
                key: "rest_recovery".to_owned(),
                title: "Istirahat & Sintesis Otot".to_owned(),
                modality: "rest",
                duration_minutes: 15,
                water_bonus_ml: 0,
                summary_id: "Hari istirahat bagian dari pola 5 aktif + 2 istirahat. Fokus protein harian dan tidur cukup.".to_owned(),
                moves: recovery_mobility_moves(),
            },
        },
        WorkoutMode::Endurance => match wd {
            Weekday::Tue => PlannedSession {
                key: "run_quality_tue".to_owned(),
                title: "Sesi Kualitas: Interval 1:1 / Norwegian 4×4".to_owned(),
                modality: "running",
                duration_minutes: 30,
                water_bonus_ml: 500,
                summary_id: "Maksimal 1 sesi interval keras per minggu. Pemula/kembali cukup mulai dari Lari Mudah/Jalan atau Interval 1:1.".to_owned(),
                moves: endurance_run_moves("interval_1_1", low_imp),
            },
            Weekday::Wed => PlannedSession {
                key: "run_easy_wed".to_owned(),
                title: "Lari Mudah (Talk Test)".to_owned(),
                modality: "running",
                duration_minutes: 28,
                water_bonus_ml: 400,
                summary_id: "Intensitas ngobrol nyaman untuk adaptasi aerobik tanpa menumpuk kelelahan.".to_owned(),
                moves: endurance_run_moves("easy", low_imp),
            },
            Weekday::Thu if settings.days_per_week >= 4 => PlannedSession {
                key: "run_strength_prehab".to_owned(),
                title: "Penguatan Pendukung Pelari".to_owned(),
                modality: "strength",
                duration_minutes: 30,
                water_bonus_ml: 350,
                summary_id: "Penguatan kaki, betis, dan core dengan mesin/beban ringan untuk mendukung daya tahan lari.".to_owned(),
                moves: lower_a_moves(eq),
            },
            Weekday::Sat => PlannedSession {
                key: "run_easy_sat".to_owned(),
                title: "Lari Mudah Akhir Pekan (25–40 Menit)".to_owned(),
                modality: "running",
                duration_minutes: 35,
                water_bonus_ml: 500,
                summary_id: "Lari mudah akhir pekan pace santai (bisa bicara kalimat penuh).".to_owned(),
                moves: endurance_run_moves("long", low_imp),
            },
            Weekday::Sun if settings.days_per_week >= 5 => PlannedSession {
                key: "run_active_sun".to_owned(),
                title: "Jalan Santai & Mobilitas Pelari".to_owned(),
                modality: "recovery",
                duration_minutes: 20,
                water_bonus_ml: 200,
                summary_id: "Aktivitas ringan melancarkan aliran darah sebelum hari istirahat Senin.".to_owned(),
                moves: recovery_mobility_moves(),
            },
            _ => PlannedSession {
                key: "rest_recovery".to_owned(),
                title: "Istirahat / Jalan Santai".to_owned(),
                modality: "rest",
                duration_minutes: 15,
                water_bonus_ml: 0,
                summary_id: "Hari istirahat bagian dari siklus 5 aktif + 2 istirahat. Melewatkan sesi tidak menggeser hari berikutnya.".to_owned(),
                moves: recovery_mobility_moves(),
            },
        },
    };

    if base.modality == "rest" {
        return base;
    }

    match readiness {
        ReadinessChoice::Full => base,
        ReadinessChoice::Light => {
            let scaled_moves = base
                .moves
                .into_iter()
                .map(|mut m| {
                    if m.sets > 2 {
                        m.sets -= 1;
                        m.rir = "2–3 RIR (Buffer)".to_owned();
                    } else if m.slug == "running" || m.slug == "cycling" || m.slug == "treadmill-incline-walk" {
                        m.reps = "20–25 menit ringan".to_owned();
                        m.rir = "RPE 3 (Santai)".to_owned();
                    }
                    m
                })
                .collect();
            PlannedSession {
                title: format!("{} · Versi Ringan", base.title),
                duration_minutes: (base.duration_minutes * 3 / 4).max(20),
                water_bonus_ml: (base.water_bonus_ml * 3 / 4).max(250),
                summary_id: "Volume dikurangi ~1 set / intensitas diturunkan agar tetap konsisten tanpa memicu kelelahan berlebih.".to_owned(),
                moves: scaled_moves,
                ..base
            }
        }
        ReadinessChoice::Recovery => PlannedSession {
            key: format!("{}_recovery", base.key),
            title: "Sesi Pemulihan & Mobilitas (15 mnt)".to_owned(),
            modality: "recovery",
            duration_minutes: 15,
            water_bonus_ml: 200,
            summary_id: "Sesi diganti ke mobilitas aktif & pernapasan untuk memulihkan sistem saraf dan sendi hari ini.".to_owned(),
            moves: recovery_mobility_moves(),
        },
    }
}

/// Mengambil status kepatuhan latihan hari ini tanpa menimpa status secara otomatis dari wearable.
/// Data wearable dicatat terpisah sebagai konteks aktivitas agar rencana dan eksekusi tetap independen.
pub async fn sync_and_get_adherence(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    settings: &WorkoutSettingsRow,
) -> Result<Option<AdherenceState>> {
    if !settings.enabled {
        return Ok(None);
    }
    if musculo::is_musculo_user(db, user_id, settings).await? {
        return musculo::sync_musculo_adherence(db, user_id, local_date, settings).await;
    }
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());

    let existing: Option<(String, String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT session_key, session_title, readiness_choice, status, completed_source
         FROM workout_adherence_logs
         WHERE user_id = ? AND local_date = ?",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_optional(db)
    .await?;

    let readiness = existing
        .as_ref()
        .map(|(_, _, r, _, _)| ReadinessChoice::from_str_lossy(r))
        .unwrap_or(ReadinessChoice::Full);
    let planned = planned_session_for_date(settings, date, readiness);

    if let Some((_, _, _, status, src)) = existing {
        return Ok(Some(AdherenceState {
            session_key: planned.key,
            session_title: planned.title,
            readiness_choice: readiness,
            status,
            completed_source: src,
        }));
    }

    Ok(Some(AdherenceState {
        session_key: planned.key,
        session_title: planned.title,
        readiness_choice: readiness,
        status: "planned".to_owned(),
        completed_source: None,
    }))
}

pub async fn set_session_status_or_readiness(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    readiness: Option<ReadinessChoice>,
    completed: Option<bool>,
    source: &str,
    now_ms: i64,
) -> Result<AdherenceState> {
    let settings = load_workout_settings(db, user_id).await?;
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());

    let existing: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT readiness_choice, status, completed_source
         FROM workout_adherence_logs WHERE user_id = ? AND local_date = ?",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_optional(db)
    .await?;

    let next_readiness = readiness.unwrap_or_else(|| {
        existing
            .as_ref()
            .map(|(r, _, _)| ReadinessChoice::from_str_lossy(r))
            .unwrap_or(ReadinessChoice::Full)
    });
    let planned = planned_session_for_date(&settings, date, next_readiness);

    let (next_status, next_src, completed_at) = match completed {
        Some(true) => ("completed_manual".to_owned(), Some(source.to_owned()), Some(now_ms)),
        Some(false) => ("planned".to_owned(), None, None),
        None => match existing {
            Some((_, st, sr)) => (st, sr, None),
            None => ("planned".to_owned(), None, None),
        },
    };

    sqlx::query(
        "INSERT INTO workout_adherence_logs (
            user_id, local_date, mode, session_key, session_title,
            readiness_choice, status, completed_source, completed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, local_date) DO UPDATE SET
            mode = excluded.mode,
            session_key = excluded.session_key,
            session_title = excluded.session_title,
            readiness_choice = excluded.readiness_choice,
            status = excluded.status,
            completed_source = excluded.completed_source,
            completed_at = COALESCE(excluded.completed_at, workout_adherence_logs.completed_at),
            updated_at = excluded.updated_at",
    )
    .bind(user_id)
    .bind(local_date)
    .bind(settings.mode.as_str())
    .bind(&planned.key)
    .bind(&planned.title)
    .bind(next_readiness.as_str())
    .bind(&next_status)
    .bind(&next_src)
    .bind(completed_at)
    .bind(now_ms)
    .execute(db)
    .await?;

    Ok(AdherenceState {
        session_key: planned.key,
        session_title: planned.title,
        readiness_choice: next_readiness,
        status: next_status,
        completed_source: next_src,
    })
}

/// Menghasilkan blok Morning Coach saat Program Olahraga aktif (anti-nocebo sleep framing).
pub async fn morning_coach_workout_addon(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    sleep_today_mins: Option<i64>,
) -> Result<Option<String>> {
    let settings = load_workout_settings(db, user_id).await?;
    if !settings.enabled {
        return Ok(None);
    }
    if musculo::is_musculo_user(db, user_id, &settings).await? {
        return musculo::morning_coach_addon(db, user_id, local_date, sleep_today_mins, &settings)
            .await;
    }
    let adh = sync_and_get_adherence(db, user_id, local_date, &settings).await?;
    let readiness = adh
        .as_ref()
        .map(|a| a.readiness_choice)
        .unwrap_or(ReadinessChoice::Full);
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let session = planned_session_for_date(&settings, date, readiness);

    if session.modality == "rest" {
        return Ok(Some(format!(
            "\n• Program ({}) hari ini: {} — fokus pemulihan & penuhi protein harian.",
            settings.mode.label_id(),
            session.title
        )));
    }

    let sleep_guidance = match sleep_today_mins {
        Some(mins) if mins < 300 => {
            " Tidur semalam cukup singkat (<5 jam) — opsi Sesi Ringan (-1 set) atau Pemulihan tersedia di /program atau Beranda /app."
        }
        Some(mins) if mins <= 360 => {
            " Tidur tercatat ≤6 jam: cek rasanya saat pemanasan; bila sore terasa berat, kamu bisa pilih opsi Ringan (-1 set) di /program atau /app."
        }
        _ => "",
    };

    let move_preview = session
        .moves
        .iter()
        .take(3)
        .map(|m| m.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");

    Ok(Some(format!(
        "\n• Program ({}) hari ini: {} (~{} mnt: {}). Bonus air +{} ml.{}",
        settings.mode.label_id(),
        session.title,
        session.duration_minutes,
        move_preview,
        session.water_bonus_ml,
        sleep_guidance
    )))
}

/// Menghasilkan blok tambahan Daily Report malam (Workout + Protein + Preview Besok).
pub async fn daily_report_workout_addon(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
    protein_today_g: f64,
    sleep_today_mins: Option<i64>,
) -> Result<Option<String>> {
    let settings = load_workout_settings(db, user_id).await?;
    if !settings.enabled {
        return Ok(None);
    }
    if musculo::is_musculo_user(db, user_id, &settings).await? {
        return musculo::daily_report_addon(
            db,
            user_id,
            local_date,
            protein_today_g,
            sleep_today_mins,
        )
        .await;
    }
    let adh = sync_and_get_adherence(db, user_id, local_date, &settings).await?;
    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let readiness = adh
        .as_ref()
        .map(|a| a.readiness_choice)
        .unwrap_or(ReadinessChoice::Full);
    let today_session = planned_session_for_date(&settings, date, readiness);
    let tomorrow_session =
        planned_session_for_date(&settings, date + chrono::Duration::days(1), ReadinessChoice::Full);

    let status_line = match adh.as_ref().map(|a| a.status.as_str()) {
        Some("completed_wearable") => {
            let src = adh
                .as_ref()
                .and_then(|a| a.completed_source.as_deref())
                .unwrap_or("wearable");
            format!("{} — selesai (terdeteksi dari {src})", today_session.title)
        }
        Some("completed_manual") => format!("{} — selesai (dicentang)", today_session.title),
        _ if today_session.modality == "rest" => format!("{} (hari pemulihan)", today_session.title),
        _ => format!("{} — belum tercatat selesai (/program done jika sudah latihan)", today_session.title),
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
            format!("Target protein pemulihan tercapai ({}/{} g).", protein_today_g.round() as i64, tp.round() as i64)
        } else {
            format!("Protein hari ini {}/{} g (kurang ~{} g dari patokan badan).", protein_today_g.round() as i64, tp.round() as i64, rem)
        }
    } else {
        String::new()
    };

    let sleep_note = sleep_today_mins
        .filter(|&m| m <= 360)
        .map(|m| format!(" Tidur tadi pagi {}j {}m — usahakan istirahat lebih awal malam ini.", m / 60, m % 60))
        .unwrap_or_default();

    Ok(Some(format!(
        "\n\nRingkasan Program Olahraga ({})\n• Hari ini: {status_line}\n• Pemulihan: {prot_eval}{sleep_note}\n• Besok: {}",
        settings.mode.label_id(),
        tomorrow_session.title
    )))
}

/// Tips penyelamat protein sore hari setelah konfirmasi makan siang/sore (12:00-19:30 lokal).
pub async fn post_meal_protein_rescue_tip(
    db: &SqlitePool,
    user_id: UserId,
    now_utc: chrono::DateTime<Utc>,
    kcal_today: f64,
    protein_today: f64,
) -> Result<Option<String>> {
    let settings = load_workout_settings(db, user_id).await?;
    if !settings.enabled {
        return Ok(None);
    }
    let tz_name = user_timezone(db, user_id).await?;
    let local_now = now_utc.with_timezone(&parse_tz(&tz_name));
    let hour = local_now.hour();
    if !(12..=19).contains(&hour) {
        return Ok(None);
    }

    let targets: Option<(Option<f64>, Option<f64>)> = sqlx::query_as(
        "SELECT target_calories, target_protein_grams FROM user_targets WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let Some((Some(t_cal), Some(t_prot))) = targets else {
        return Ok(None);
    };

    let rem_prot = t_prot - protein_today;
    let rem_cal = (t_cal - kcal_today).max(250.0);
    if rem_prot < 30.0 {
        return Ok(None);
    }
    let req_density = (rem_prot / rem_cal) * 100.0;
    if req_density < 8.5 {
        return Ok(None);
    }

    let program_label = if musculo::is_musculo_user(db, user_id, &settings).await? {
        "MUSCULO GYM".to_owned()
    } else {
        settings.mode.as_str().to_uppercase()
    };

    Ok(Some(format!(
        "\nTips Program {program_label}: sisa ~{} kkal untuk mengejar ~{} g protein malam ini — pilih lauk padat protein rendah minyak (mis. dada ayam bakar/pop tanpa kulit, pepes ikan, putih telur, atau tempe kukus/bakar).",
        (t_cal - kcal_today).max(0.0).round() as i64,
        rem_prot.round() as i64
    )))
}

/// Konteks aktivitas wearable & Program Olahraga untuk `/ask` AI (`build_health_context`).
pub async fn build_workout_ai_context(
    db: &SqlitePool,
    user_id: UserId,
    local_date: &str,
) -> Result<String> {
    let act: Option<(String, i64, i64, i64, i64, f64, Option<String>)> = sqlx::query_as(
        "SELECT provider, light_minutes, moderate_minutes, vigorous_minutes,
                active_zone_minutes, activity_calories_kcal, exercises_json
         FROM activity_intensity_daily
         WHERE user_id = ? AND local_date = ?
         ORDER BY (exercises_json IS NOT NULL) DESC, active_zone_minutes DESC, updated_at DESC
         LIMIT 1",
    )
    .bind(user_id)
    .bind(local_date)
    .fetch_optional(db)
    .await?;

    let mut out = String::from("\n\n[Aktivitas & Latihan Wearable Hari Ini]\n");
    if let Some((prov, l, m, v, azm, kcal, ex_json)) = act {
        out.push_str(&format!(
            "Sumber: {prov} · Zona Aktif: {azm} AZM (Ringan {l}m, Sedang {m}m, Intens {v}m) · Kalori latihan: ~{} kkal\n",
            kcal.round() as i64
        ));
        if let Some(raw) = ex_json
            && let Ok(items) = serde_json::from_str::<Vec<ExerciseItem>>(&raw)
            && !items.is_empty()
        {
            let desc = items
                .iter()
                .map(|i| format!("{} ({} mnt, {})", i.title, i.duration_minutes, i.intensity))
                .collect::<Vec<_>>()
                .join("; ");
            out.push_str(&format!("Sesi latihan terdeteksi: {desc}\n"));
        }
    } else {
        out.push_str("Belum ada sesi latihan terdeteksi dari wearable hari ini.\n");
    }

    let settings = load_workout_settings(db, user_id).await?;
    if musculo::is_musculo_user(db, user_id, &settings).await? {
        let musculo_ctx =
            musculo::build_musculo_ai_context(db, user_id, local_date, &settings).await?;
        out.push_str(&musculo_ctx);
    } else if settings.enabled {
        let adh = sync_and_get_adherence(db, user_id, local_date, &settings).await?;
        let readiness = adh
            .as_ref()
            .map(|a| a.readiness_choice)
            .unwrap_or(ReadinessChoice::Full);
        let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
            .unwrap_or_else(|_| Utc::now().date_naive());
        let planned = planned_session_for_date(&settings, date, readiness);
        let status = adh
            .as_ref()
            .map(|a| a.status.as_str())
            .unwrap_or("planned");
        let anchor_str = settings
            .anchor_weight_kg
            .map(|w| format!("{w:.1} kg"))
            .unwrap_or_else(|| "belum ada".to_owned());
        out.push_str(&format!(
            "\n[Program Olahraga BlancHealth: AKTIF]\nMode: {} · Alat: {} · Patokan BB: {anchor_str} ({:.1} g/kg protein)\nJadwal hari ini: {} [Status: {status}, Porsi: {}]\nRingkasan sesi: {}",
            settings.mode.label_id(),
            settings.equipment.label_id(),
            settings.protein_g_per_kg,
            planned.title,
            readiness.label_id(),
            planned.summary_id
        ));
    } else {
        out.push_str("\n[Program Olahraga BlancHealth: NONAKTIF]");
    }

    Ok(out)
}

pub fn format_program_status_message(
    settings: &WorkoutSettingsRow,
    local_date: &str,
    adh: Option<&AdherenceState>,
    sleep_mins: Option<i64>,
) -> String {
    if !settings.enabled {
        return "Program Olahraga saat ini NONAKTIF.\n\nSaat aktif, BlancHealth menyusun jadwal mingguan berbasis bukti ilmiah (Hybrid, Strength, atau Lari), menyesuaikan patokan protein 1,6 g/kg dari berat badanmu, dan menampilkan animasi gerakan di Beranda /app.\n\nPilih tombol di bawah atau ketik `/program on` untuk mengaktifkan."
            .to_owned();
    }

    let date = NaiveDate::parse_from_str(local_date, "%Y-%m-%d")
        .unwrap_or_else(|_| Utc::now().date_naive());
    let readiness = adh
        .map(|a| a.readiness_choice)
        .unwrap_or(ReadinessChoice::Full);
    let session = planned_session_for_date(settings, date, readiness);

    let weight_note = match settings.anchor_weight_kg {
        Some(kg) => format!(
            "{kg:.1} kg → target protein ~{} g/hari",
            round_protein_5g(kg, settings.protein_g_per_kg).round() as i64
        ),
        None => "belum ada (kirim /weight <kg> atau sinkronkan wearable)".to_owned(),
    };

    let sleep_note = match sleep_mins {
        Some(m) => format!("{}j {}m", m / 60, m % 60),
        None => "belum sinkron hari ini".to_owned(),
    };

    let status_badge = match adh.map(|a| a.status.as_str()) {
        Some("completed_wearable") => "✅ Selesai (terdeteksi wearable)",
        Some("completed_manual") => "✅ Selesai (dicentang)",
        _ if session.modality == "rest" => "🌿 Hari Pemulihan",
        _ => "⏳ Terjadwal hari ini",
    };

    let mut moves_list = String::new();
    for (idx, m) in session.moves.iter().enumerate() {
        moves_list.push_str(&format!(
            "{}. {} — {} × {} ({})\n",
            idx + 1,
            m.name,
            m.sets,
            m.reps,
            m.rir
        ));
    }

    format!(
        "Program Olahraga: AKTIF\nMode: {} · Alat: {}\nPatokan BB: {weight_note}\nTidur semalam: {sleep_note} · Porsi: {}\n\nJadwal Hari Ini ({local_date})\n{} — {status_badge}\n{}\n\nGerakan:\n{moves_list}\nLihat animasi gerakan & jadwal mingguan di Beranda /app. Panduan umum kebugaran, bukan saran medis.",
        settings.mode.label_id(),
        settings.equipment.label_id(),
        readiness.label_id(),
        session.title,
        session.summary_id,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono_tz::Asia::Jakarta;

    #[test]
    fn sums_split_subuh_sleep_and_ignores_afternoon_nap() {
        let main_start = Jakarta
            .with_ymd_and_hms(2026, 12, 14, 22, 30, 0)
            .unwrap()
            .timestamp_millis();
        let main_end = Jakarta
            .with_ymd_and_hms(2026, 12, 15, 4, 30, 0)
            .unwrap()
            .timestamp_millis();
        let subuh_start = Jakarta
            .with_ymd_and_hms(2026, 12, 15, 5, 0, 0)
            .unwrap()
            .timestamp_millis();
        let subuh_end = Jakarta
            .with_ymd_and_hms(2026, 12, 15, 6, 37, 0)
            .unwrap()
            .timestamp_millis();
        let nap_start = Jakarta
            .with_ymd_and_hms(2026, 12, 15, 14, 15, 0)
            .unwrap()
            .timestamp_millis();
        let nap_end = Jakarta
            .with_ymd_and_hms(2026, 12, 15, 14, 55, 0)
            .unwrap()
            .timestamp_millis();

        let segments = vec![
            (main_start, main_end, 360),
            (subuh_start, subuh_end, 97),
            (nap_start, nap_end, 40),
        ];
        let total = compute_overnight_sleep_minutes(&segments, "Asia/Jakarta");
        assert_eq!(total, Some(457));
    }

    #[test]
    fn protein_rounding_and_median_smoothing_prevent_jitter() {
        let samples = vec![62.0, 63.4, 62.2, 61.9, 62.1];
        let med = median_weight(&samples).unwrap();
        assert_eq!(med, 62.1);
        assert_eq!(round_protein_5g(med, 1.6), 100.0);
    }

    #[test]
    fn readiness_light_and_recovery_scale_sessions_cleanly() {
        let settings = WorkoutSettingsRow {
            enabled: true,
            mode: WorkoutMode::Hybrid,
            equipment: EquipmentProfile::Dumbbell,
            days_per_week: 4,
            ..Default::default()
        };
        let tue = NaiveDate::from_ymd_opt(2026, 12, 15).unwrap(); // Tuesday (active in Hybrid)
        let full = planned_session_for_date(&settings, tue, ReadinessChoice::Full);
        let light = planned_session_for_date(&settings, tue, ReadinessChoice::Light);
        let rec = planned_session_for_date(&settings, tue, ReadinessChoice::Recovery);

        assert_eq!(full.moves[0].sets, 3);
        assert_eq!(light.moves[0].sets, 2);
        assert_eq!(rec.modality, "recovery");
    }
}
