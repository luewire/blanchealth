use std::path::Path;

use anyhow::{Result, bail};
use chrono::Utc;
use sqlx::SqlitePool;

use crate::crypto::MasterKey;

const TRACKED_TABLES: &[&str] = &[
    "users",
    "meals",
    "notification_logs",
    "weight_logs",
    "hydration_logs",
    "sleep_records",
    "activity_records",
    "oauth_connections",
];

#[derive(Debug, Clone)]
pub struct Pre0006Snapshot {
    pub row_counts: Vec<(&'static str, i64)>,
}

async fn has_migration_applied(db: &SqlitePool, version: i64) -> Result<bool> {
    let exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='_sqlx_migrations')",
    )
    .fetch_one(db)
    .await?;
    if !exists {
        return Ok(false);
    }
    let applied: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM _sqlx_migrations WHERE version = ? AND success = 1)",
    )
    .bind(version)
    .fetch_one(db)
    .await?;
    Ok(applied)
}

async fn count_table_rows(db: &SqlitePool, table: &str) -> Result<i64> {
    let sql = match table {
        "users" => "SELECT COUNT(*) FROM users",
        "meals" => "SELECT COUNT(*) FROM meals",
        "notification_logs" => "SELECT COUNT(*) FROM notification_logs",
        "weight_logs" => "SELECT COUNT(*) FROM weight_logs",
        "hydration_logs" => "SELECT COUNT(*) FROM hydration_logs",
        "sleep_records" => "SELECT COUNT(*) FROM sleep_records",
        "activity_records" => "SELECT COUNT(*) FROM activity_records",
        "oauth_connections" => "SELECT COUNT(*) FROM oauth_connections",
        other => bail!("Tabel tidak dikenal: {other}"),
    };
    let count: i64 = sqlx::query_scalar(sql).fetch_one(db).await?;
    Ok(count)
}

async fn check_foreign_keys_clean(db: &SqlitePool, phase: &str) -> Result<()> {
    let rows: Vec<(String, i64, String, i64)> = sqlx::query_as("PRAGMA foreign_key_check")
        .fetch_all(db)
        .await?;
    if !rows.is_empty() {
        bail!("PRAGMA foreign_key_check gagal ({phase}): {rows:?}");
    }
    Ok(())
}

/// Pre-flight sebelum menjalankan `0006_user_id_rebuild.sql`.
/// Mengembalikan `Some(snapshot)` jika migrasi 0006 belum dijalankan dan 0005 sudah ada.
pub async fn preflight_before_0006(
    db: &SqlitePool,
    db_path: Option<&str>,
) -> Result<Option<Pre0006Snapshot>> {
    let applied_0005 = has_migration_applied(db, 5).await?;
    let applied_0006 = has_migration_applied(db, 6).await?;
    if !applied_0005 || applied_0006 {
        return Ok(None);
    }

    check_foreign_keys_clean(db, "sebelum 0006").await?;

    for (table, sql) in [
        ("meals", "SELECT COUNT(*) FROM meals WHERE local_date IS NULL OR tz IS NULL"),
        ("hydration_logs", "SELECT COUNT(*) FROM hydration_logs WHERE local_date IS NULL OR tz IS NULL"),
        ("weight_logs", "SELECT COUNT(*) FROM weight_logs WHERE local_date IS NULL OR tz IS NULL"),
        ("sleep_records", "SELECT COUNT(*) FROM sleep_records WHERE local_date IS NULL OR tz IS NULL"),
        ("activity_records", "SELECT COUNT(*) FROM activity_records WHERE local_date IS NULL OR tz IS NULL"),
    ] {
        let nulls: i64 = sqlx::query_scalar(sql).fetch_one(db).await?;
        if nulls > 0 {
            bail!("Pre-flight 0006 gagal: {nulls} baris di {table} masih memiliki local_date/tz NULL");
        }
    }

    let mut row_counts = Vec::with_capacity(TRACKED_TABLES.len());
    for &table in TRACKED_TABLES {
        row_counts.push((table, count_table_rows(db, table).await?));
    }

    if let Some(path) = db_path.filter(|p| *p != ":memory:" && !p.starts_with("sqlite::memory:")) {
        let backup_dir = Path::new(path)
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."))
            .join("backups");
        tokio::fs::create_dir_all(&backup_dir).await?;
        let backup_path = backup_dir.join(format!("pre-0006-{}.db", Utc::now().timestamp()));
        let backup_str = backup_path.to_string_lossy().into_owned();
        sqlx::query("VACUUM INTO ?")
            .bind(&backup_str)
            .execute(db)
            .await?;
        let meta = tokio::fs::metadata(&backup_path).await?;
        if meta.len() == 0 {
            bail!("Backup VACUUM INTO menghasilkan file 0 byte");
        }
        log::info!(
            "Backup pre-0006 dibuat di {} ({} bytes)",
            backup_path.display(),
            meta.len()
        );
    }

    Ok(Some(Pre0006Snapshot { row_counts }))
}

/// Verifikasi setelah `0006_user_id_rebuild.sql` selesai dijalankan.
pub async fn verify_after_0006(db: &SqlitePool, snapshot: Pre0006Snapshot) -> Result<()> {
    check_foreign_keys_clean(db, "sesudah 0006").await?;
    for (table, before) in snapshot.row_counts {
        let after = count_table_rows(db, table).await?;
        if before != after {
            bail!(
                "Verifikasi 0006 gagal: jumlah baris {table} berubah (sebelum={before}, sesudah={after})"
            );
        }
    }
    Ok(())
}

/// Jalankan migrasi secara bertahap agar pre-flight dan verifikasi `0006` selalu berjalan.
pub async fn run_migrations_with_preflight(db: &SqlitePool, db_path: Option<&str>) -> Result<()> {
    // Jika 0005 belum terpasang, jalankan migrasi sampai 0005 dulu agar preflight 0006 bisa cek backfill.
    // Termasuk migrasi 0010 (Musculo Gym admin-only).
    let migrator = sqlx::migrate!("./migrations");
    if !has_migration_applied(db, 5).await? {
        // Jalankan 0001..=0005 secara normal jika belum ada, atau jalankan semua jika fresh DB.
        let has_0001 = has_migration_applied(db, 1).await?;
        if !has_0001 {
            // Fresh DB: belum ada data untuk di-preflight.
            migrator.run(db).await?;
            return Ok(());
        }
    }

    if let Some(snapshot) = preflight_before_0006(db, db_path).await? {
        migrator.run(db).await?;
        verify_after_0006(db, snapshot).await?;
    } else {
        migrator.run(db).await?;
    }
    Ok(())
}

/// Data migration idempoten di Rust: mengenkripsi ulang token OAuth `legacy_*`
/// dengan XChaCha20-Poly1305 dan mengosongkan kolom plaintext.
pub async fn migrate_legacy_oauth_tokens(
    db: &SqlitePool,
    master_key: Option<&MasterKey>,
) -> Result<usize> {
    #[derive(sqlx::FromRow)]
    struct LegacyRow {
        id: i64,
        user_id: i64,
        provider: String,
        legacy_access_token: Option<String>,
        legacy_refresh_token: Option<String>,
    }

    let rows: Vec<LegacyRow> = sqlx::query_as(
        "SELECT id, user_id, provider, legacy_access_token, legacy_refresh_token
         FROM oauth_connections
         WHERE legacy_access_token IS NOT NULL OR legacy_refresh_token IS NOT NULL",
    )
    .fetch_all(db)
    .await?;

    if rows.is_empty() {
        return Ok(0);
    }
    let Some(key) = master_key else {
        log::warn!(
            "Ditemukan {} koneksi OAuth legacy plaintext, tetapi master key belum dikonfigurasi; enkripsi ulang ditunda.",
            rows.len()
        );
        return Ok(0);
    };

    let mut migrated = 0_usize;
    let mut tx = db.begin().await?;
    for r in rows {
        if let Some(plain_access) = &r.legacy_access_token {
            let aad = format!("{}:{}:access_token", r.user_id, r.provider);
            let (ct, nonce) = key.encrypt(plain_access, &aad)?;
            sqlx::query(
                "UPDATE oauth_connections
                 SET access_token_enc = ?, nonce_access = ?, key_version = ?, legacy_access_token = NULL
                 WHERE id = ?",
            )
            .bind(ct)
            .bind(nonce)
            .bind(key.version)
            .bind(r.id)
            .execute(&mut *tx)
            .await?;
        }
        if let Some(plain_refresh) = &r.legacy_refresh_token {
            let aad = format!("{}:{}:refresh_token", r.user_id, r.provider);
            let (ct, nonce) = key.encrypt(plain_refresh, &aad)?;
            sqlx::query(
                "UPDATE oauth_connections
                 SET refresh_token_enc = ?, nonce_refresh = ?, key_version = ?, legacy_refresh_token = NULL
                 WHERE id = ?",
            )
            .bind(ct)
            .bind(nonce)
            .bind(key.version)
            .bind(r.id)
            .execute(&mut *tx)
            .await?;
        }
        migrated += 1;
    }

    sqlx::query(
        "INSERT INTO schema_flags (key, val) VALUES ('oauth_tokens_encrypted_v1', 'done')
         ON CONFLICT(key) DO UPDATE SET val = 'done', set_at = CAST(unixepoch('now') * 1000 AS INTEGER)",
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(migrated)
}

/// Membuat backup SQLite lewat `VACUUM INTO` lalu mengenkripsinya dengan kunci backup terpisah.
#[allow(dead_code)]
pub async fn create_encrypted_backup(
    db: &SqlitePool,
    backup_dir: &Path,
    backup_key: &MasterKey,
) -> Result<std::path::PathBuf> {
    tokio::fs::create_dir_all(backup_dir).await?;
    let ts = Utc::now().timestamp();
    let plain_path = backup_dir.join(format!("blanchealth-{ts}.db"));
    let enc_path = backup_dir.join(format!("blanchealth-{ts}.db.enc"));

    let plain_str = plain_path.to_string_lossy().into_owned();
    sqlx::query("VACUUM INTO ?")
        .bind(&plain_str)
        .execute(db)
        .await?;

    let bytes = tokio::fs::read(&plain_path).await?;
    let _ = tokio::fs::remove_file(&plain_path).await;

    let aad = format!("backup:{ts}:v{}", backup_key.version);
    // Gunakan MasterKey::encrypt pada payload base64/binary
    let b64 = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &bytes);
    let (ct, nonce) = backup_key.encrypt(&b64, &aad)?;
    let mut out = Vec::with_capacity(nonce.len() + ct.len());
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    tokio::fs::write(&enc_path, &out).await?;
    Ok(enc_path)
}

/// Rotasi/pembersihan data operasional lama (notification_logs, provider_events, pkce_pool)
/// sesuai masa retensi (mis. 30 hari).
#[allow(dead_code)]
pub async fn rotate_old_data(db: &SqlitePool, retention_days: i64) -> Result<u64> {
    let cutoff_ms = Utc::now().timestamp_millis() - retention_days * 24 * 60 * 60 * 1000;
    let mut removed = 0_u64;
    removed += sqlx::query("DELETE FROM notification_logs WHERE sent_at < ?")
        .bind(cutoff_ms)
        .execute(db)
        .await?
        .rows_affected();
    removed += sqlx::query("DELETE FROM provider_events WHERE status = 'done' AND received_at < ?")
        .bind(cutoff_ms)
        .execute(db)
        .await?
        .rows_affected();
    removed += sqlx::query("DELETE FROM pkce_pool WHERE created_at < ?")
        .bind(cutoff_ms)
        .execute(db)
        .await?
        .rows_affected();
    Ok(removed)
}
