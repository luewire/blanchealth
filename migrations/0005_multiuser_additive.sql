-- Tahap A: Aditif (aman dijalankan dalam transaksi standar)
ALTER TABLE users ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Asia/Jakarta';
ALTER TABLE users ADD COLUMN primary_channel TEXT DEFAULT 'telegram';

ALTER TABLE meals ADD COLUMN local_date TEXT;
ALTER TABLE meals ADD COLUMN tz TEXT;

ALTER TABLE hydration_logs ADD COLUMN local_date TEXT;
ALTER TABLE hydration_logs ADD COLUMN tz TEXT;

ALTER TABLE weight_logs ADD COLUMN provider TEXT NOT NULL DEFAULT 'google_health';
ALTER TABLE weight_logs ADD COLUMN raw_json TEXT;
ALTER TABLE weight_logs ADD COLUMN local_date TEXT;
ALTER TABLE weight_logs ADD COLUMN tz TEXT;

ALTER TABLE sleep_records ADD COLUMN provider TEXT NOT NULL DEFAULT 'google_health';
ALTER TABLE sleep_records ADD COLUMN raw_json TEXT;
ALTER TABLE sleep_records ADD COLUMN local_date TEXT;
ALTER TABLE sleep_records ADD COLUMN tz TEXT;

ALTER TABLE activity_records ADD COLUMN provider TEXT NOT NULL DEFAULT 'google_health';
ALTER TABLE activity_records ADD COLUMN source_id TEXT;
ALTER TABLE activity_records ADD COLUMN raw_json TEXT;
ALTER TABLE activity_records ADD COLUMN tz TEXT;

-- Backfill (timestamp eksisting dalam epoch milliseconds -> bagi 1000)
UPDATE meals
SET local_date = COALESCE(date(created_at / 1000, 'unixepoch', '+7 hours'), date('now', '+7 hours')),
    tz = 'Asia/Jakarta'
WHERE local_date IS NULL OR tz IS NULL;

UPDATE hydration_logs
SET local_date = COALESCE(date(recorded_at / 1000, 'unixepoch', '+7 hours'), date('now', '+7 hours')),
    tz = 'Asia/Jakarta'
WHERE local_date IS NULL OR tz IS NULL;

UPDATE weight_logs
SET provider = CASE WHEN source = 'manual' OR source_id IS NULL THEN 'manual' ELSE 'google_health' END,
    local_date = COALESCE(date(recorded_at / 1000, 'unixepoch', '+7 hours'), date('now', '+7 hours')),
    tz = 'Asia/Jakarta'
WHERE local_date IS NULL OR tz IS NULL;

UPDATE sleep_records
SET local_date = COALESCE(date(end_at / 1000, 'unixepoch', '+7 hours'), date('now', '+7 hours')),
    tz = 'Asia/Jakarta'
WHERE local_date IS NULL OR tz IS NULL;

UPDATE activity_records
SET source_id = COALESCE(source_id, local_date),
    tz = 'Asia/Jakarta'
WHERE tz IS NULL OR source_id IS NULL;
