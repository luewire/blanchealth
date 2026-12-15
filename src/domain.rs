use anyhow::{Context, Result};
use chrono::{NaiveDate, TimeZone, Timelike, Utc};
use chrono_tz::{Asia::Jakarta, Tz};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, sqlx::Type)]
#[sqlx(transparent)]
pub struct UserId(pub i64);

impl std::fmt::Display for UserId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[allow(dead_code)]
pub enum Channel {
    Telegram,
    WhatsApp,
    Line,
}

#[allow(dead_code)]
impl Channel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Channel::Telegram => "telegram",
            Channel::WhatsApp => "whatsapp",
            Channel::Line => "line",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChannelRef {
    pub channel: Channel,
    pub external_id: String,
    pub reply_target: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoodEstimate {
    pub is_food: bool,
    pub name: String,
    pub portion: String,
    pub calories_kcal: f64,
    pub protein_grams: f64,
    pub carbohydrate_grams: f64,
    pub fat_grams: f64,
    pub confidence: f64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DailyReportDecision {
    Disabled,
    NotDueYet,
    AlreadySent,
    InsufficientData,
    Send { idempotency_key: String, message: String },
}

pub fn parse_tz(tz_name: &str) -> Tz {
    tz_name.parse::<Tz>().unwrap_or(Jakarta)
}

pub fn local_date_for_tz(now_utc: chrono::DateTime<Utc>, tz_name: &str) -> NaiveDate {
    now_utc.with_timezone(&parse_tz(tz_name)).date_naive()
}

pub fn hour_in_tz(now_utc: chrono::DateTime<Utc>, tz_name: &str) -> u32 {
    now_utc.with_timezone(&parse_tz(tz_name)).hour()
}

pub fn day_bounds_for_tz(
    now_utc: chrono::DateTime<Utc>,
    tz_name: &str,
) -> Result<(NaiveDate, i64, i64)> {
    let tz = parse_tz(tz_name);
    let local_day: NaiveDate = now_utc.with_timezone(&tz).date_naive();
    let start_local = tz
        .from_local_datetime(&local_day.and_hms_opt(0, 0, 0).expect("valid midnight"))
        .earliest()
        .context("could not calculate local day start")?;
    let next_day = local_day + chrono::Duration::days(1);
    let end_local = tz
        .from_local_datetime(&next_day.and_hms_opt(0, 0, 0).expect("valid midnight"))
        .earliest()
        .context("could not calculate local day end")?;
    Ok((
        local_day,
        start_local.with_timezone(&Utc).timestamp_millis(),
        end_local.with_timezone(&Utc).timestamp_millis(),
    ))
}

#[allow(dead_code)]
pub fn jakarta_day_bounds(now_utc: chrono::DateTime<Utc>) -> Result<(NaiveDate, i64, i64)> {
    day_bounds_for_tz(now_utc, "Asia/Jakarta")
}

pub fn resolve_meal_local_date(
    description: &str,
    now_utc: chrono::DateTime<Utc>,
    tz_name: &str,
) -> NaiveDate {
    let today = local_date_for_tz(now_utc, tz_name);
    let lower = description.to_lowercase();
    if lower.contains("2 hari lalu") || lower.contains("dua hari lalu") {
        today - chrono::Duration::days(2)
    } else if lower.contains("kemarin") || lower.contains("semalam") {
        today - chrono::Duration::days(1)
    } else {
        today
    }
}

pub fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

pub fn format_estimate(estimate: &FoodEstimate) -> String {
    let uncertainty = if estimate.confidence < 0.75 {
        "Saya kurang yakin pada identifikasi atau porsinya. Koreksi jika perlu.\n"
    } else {
        ""
    };
    format!(
        "Perkiraan makanan\n{} — {}\n~{} kkal · protein {} g · karbohidrat {} g · lemak {} g\n\n{uncertainty}Angka adalah estimasi. Balas “Simpan” untuk mengonfirmasi atau /cancel untuk membatalkan.",
        estimate.name,
        estimate.portion,
        estimate.calories_kcal.round() as i64,
        estimate.protein_grams.round() as i64,
        estimate.carbohydrate_grams.round() as i64,
        estimate.fat_grams.round() as i64,
    )
}

pub fn onboarding_text(command: &str) -> &'static str {
    match command {
        "/privacy" => {
            "Privasi BlancHealth: bot menyimpan Telegram user ID, nama tampilan, waktu persetujuan, dan catatan makanan yang kamu konfirmasi. Foto diproses untuk analisis dan tidak disimpan. Teks/foto dikirim ke Gemini; pesan juga diproses oleh Telegram. Bot chat bukan Secret Chat. Gunakan /delete_data kapan saja untuk menghapus profil dan catatan BlancHealth."
        }
        "/help" => {
            "Perintah BlancHealth\n/today — ringkasan makanan hari ini\n/week — ringkasan makanan 7 hari terakhir\n/program [on|off|hybrid|strength|lari|done] — atur Program Olahraga & kesiapan latihan\n/memory — daftar makanan yang sering dicatat\n/weight <kg> — catat berat badan (mis. /weight 68.5)\n/water <ml> — catat minum air (mis. /water 250)\n/connect_health [kode] — hubungkan Google Health / Fitbit\n/sync_health — sinkronkan data Google Health sekarang\n/disconnect_health — putuskan koneksi Google Health\n/ask <pertanyaan> — tanya kondisi nutrisi & latihan berdasarkan datamu\n/daily_report [on|off|0-23] — atur laporan harian otomatis (default 21:00 WIB)\n/cancel — batalkan perkiraan terakhir\n/privacy — ringkasan privasi data\n/delete_data — hapus catatan BlancHealth\n/whoami — tampilkan ID Telegram\n\nKirim foto atau teks makanan untuk estimasi nutrisi (hemat kuota: cukup tulis teks singkat, mis. \"nasi uduk telur\"; lupa kirim foto: tambah keterangan \"kemarin\" atau \"tadi siang\"), atau kirim pertanyaan langsung (akhiri dengan ?)."
        }
        _ => {
            "Halo, saya BlancHealth. Saya mencatat makanan dari teks atau foto dan membuat ringkasan nutrisi harian. Ini alat wellness, bukan diagnosis medis.\n\nTekan tombol Setuju & Mulai di bawah jika kamu setuju data yang dijelaskan pada /privacy disimpan dan diproses."
        }
    }
}

pub enum StartLoginParse<'a> {
    None,
    Code(&'a str),
    InvalidArg,
}

pub fn parse_start_login_arg<'a>(command: Option<&str>, text: &'a str) -> StartLoginParse<'a> {
    match command {
        Some("/start") => {
            let arg = text.strip_prefix("/start").map(str::trim).unwrap_or("");
            if arg.is_empty() {
                return StartLoginParse::None;
            }
            if let Some(code) = arg.strip_prefix("login_") {
                if !code.is_empty() && code.chars().all(|c| c.is_ascii_alphanumeric()) {
                    return StartLoginParse::Code(code);
                }
                return StartLoginParse::InvalidArg;
            }
            if arg.len() == 6 && arg.chars().all(|c| c.is_ascii_alphanumeric()) {
                return StartLoginParse::Code(arg);
            }
            StartLoginParse::InvalidArg
        }
        Some("/login") => {
            let arg = text.strip_prefix("/login").map(str::trim).unwrap_or("");
            if arg.is_empty() {
                StartLoginParse::InvalidArg
            } else {
                StartLoginParse::Code(arg)
            }
        }
        _ => StartLoginParse::None,
    }
}

pub fn is_health_question(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return false;
    }
    if trimmed.ends_with('?') {
        return true;
    }
    let lower = trimmed.to_lowercase();
    [
        "berapa ",
        "apa ",
        "apakah ",
        "bagaimana ",
        "gimana ",
        "rekomendasi ",
        "saran ",
        "bandingkan ",
        "kurang ",
    ]
    .iter()
    .any(|prefix| lower.starts_with(prefix))
}

pub fn first_command(text: &str) -> Option<&str> {
    let first = text.split_whitespace().next()?;
    if !first.starts_with('/') {
        return None;
    }
    let command = first.split('@').next()?;
    Some(command)
}

pub fn is_confirmation(text: &str) -> bool {
    matches!(
        text.to_lowercase().as_str(),
        "ya" | "iya" | "simpan" | "benar" | "setuju"
    )
}
