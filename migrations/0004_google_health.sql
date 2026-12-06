CREATE TABLE IF NOT EXISTS oauth_connections (
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    last_synced_at INTEGER,
    last_sync_status TEXT,
    PRIMARY KEY (telegram_user_id, provider)
);

CREATE TABLE IF NOT EXISTS sleep_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    source_id TEXT NOT NULL,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL,
    synced_at INTEGER NOT NULL,
    UNIQUE (telegram_user_id, source_id)
);

CREATE INDEX IF NOT EXISTS sleep_records_user_end
    ON sleep_records(telegram_user_id, end_at);

CREATE TABLE IF NOT EXISTS activity_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    local_date TEXT NOT NULL,
    steps INTEGER NOT NULL,
    synced_at INTEGER NOT NULL,
    UNIQUE (telegram_user_id, local_date)
);

ALTER TABLE weight_logs ADD COLUMN source_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS weight_logs_user_source_id
    ON weight_logs(telegram_user_id, source_id)
    WHERE source_id IS NOT NULL;
