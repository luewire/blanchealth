-- no-transaction
PRAGMA foreign_keys = OFF;
BEGIN;

CREATE TABLE users_new (
    user_id               INTEGER PRIMARY KEY AUTOINCREMENT,
    legacy_telegram_id    INTEGER,
    display_name          TEXT,
    timezone              TEXT    NOT NULL DEFAULT 'Asia/Jakarta',
    primary_channel       TEXT    DEFAULT 'telegram',
    consented_at          INTEGER NOT NULL,
    daily_report_enabled  INTEGER NOT NULL DEFAULT 1,
    daily_report_hour     INTEGER NOT NULL DEFAULT 21 CHECK (daily_report_hour BETWEEN 0 AND 23),
    quiet_hours_start     INTEGER CHECK (quiet_hours_start BETWEEN 0 AND 23),
    quiet_hours_end       INTEGER CHECK (quiet_hours_end   BETWEEN 0 AND 23),
    created_at            INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER))
);

INSERT INTO users_new (
    legacy_telegram_id, display_name, timezone, primary_channel,
    consented_at, daily_report_enabled, daily_report_hour
)
SELECT
    telegram_user_id, display_name, timezone, COALESCE(primary_channel, 'telegram'),
    consented_at, daily_report_enabled, daily_report_hour
FROM users;

CREATE TEMP TABLE user_map (
    old_id  INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    chat_id INTEGER NOT NULL
);

INSERT INTO user_map (old_id, user_id, chat_id)
SELECT u.telegram_user_id, n.user_id, u.chat_id
FROM users u
JOIN users_new n ON n.legacy_telegram_id = u.telegram_user_id;

-- 1. meals (pertahankan id)
CREATE TABLE meals_new (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id            INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    source_chat_id     INTEGER NOT NULL,
    source_message_id  INTEGER NOT NULL,
    name               TEXT    NOT NULL,
    portion            TEXT    NOT NULL,
    calories_kcal      REAL    NOT NULL,
    protein_grams      REAL    NOT NULL,
    carbohydrate_grams REAL    NOT NULL,
    fat_grams          REAL    NOT NULL,
    confidence         REAL    NOT NULL,
    status             TEXT    NOT NULL CHECK (status IN ('pending', 'confirmed')),
    created_at         INTEGER NOT NULL,
    local_date         TEXT    NOT NULL,
    tz                 TEXT    NOT NULL,
    UNIQUE(source_chat_id, source_message_id)
);

INSERT INTO meals_new (
    id, user_id, source_chat_id, source_message_id, name, portion,
    calories_kcal, protein_grams, carbohydrate_grams, fat_grams,
    confidence, status, created_at, local_date, tz
)
SELECT
    t.id, m.user_id, t.source_chat_id, t.source_message_id, t.name, t.portion,
    t.calories_kcal, t.protein_grams, t.carbohydrate_grams, t.fat_grams,
    t.confidence, t.status, t.created_at, t.local_date, t.tz
FROM meals t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE meals;
ALTER TABLE meals_new RENAME TO meals;

-- 2. notification_logs (pertahankan id)
CREATE TABLE notification_logs_new (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id           INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    notification_type TEXT    NOT NULL,
    idempotency_key   TEXT    NOT NULL UNIQUE,
    status            TEXT    NOT NULL CHECK (status IN ('sent', 'skipped')),
    sent_at           INTEGER NOT NULL
);

INSERT INTO notification_logs_new (id, user_id, notification_type, idempotency_key, status, sent_at)
SELECT t.id, m.user_id, t.notification_type, t.idempotency_key, t.status, t.sent_at
FROM notification_logs t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE notification_logs;
ALTER TABLE notification_logs_new RENAME TO notification_logs;

-- 3. weight_logs (pertahankan id)
CREATE TABLE weight_logs_new (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    weight_kg   REAL    NOT NULL,
    provider    TEXT    NOT NULL DEFAULT 'manual',
    source_id   TEXT,
    raw_json    TEXT,
    recorded_at INTEGER NOT NULL,
    local_date  TEXT    NOT NULL,
    tz          TEXT    NOT NULL,
    UNIQUE (user_id, provider, source_id)
);

INSERT INTO weight_logs_new (id, user_id, weight_kg, provider, source_id, raw_json, recorded_at, local_date, tz)
SELECT t.id, m.user_id, t.weight_kg, t.provider, t.source_id, t.raw_json, t.recorded_at, t.local_date, t.tz
FROM weight_logs t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE weight_logs;
ALTER TABLE weight_logs_new RENAME TO weight_logs;

-- 4. hydration_logs (pertahankan id)
CREATE TABLE hydration_logs_new (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    amount_ml   INTEGER NOT NULL,
    recorded_at INTEGER NOT NULL,
    local_date  TEXT    NOT NULL,
    tz          TEXT    NOT NULL
);

INSERT INTO hydration_logs_new (id, user_id, amount_ml, recorded_at, local_date, tz)
SELECT t.id, m.user_id, t.amount_ml, t.recorded_at, t.local_date, t.tz
FROM hydration_logs t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE hydration_logs;
ALTER TABLE hydration_logs_new RENAME TO hydration_logs;

-- 5. sleep_records (pertahankan id)
CREATE TABLE sleep_records_new (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id          INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    provider         TEXT    NOT NULL DEFAULT 'google_health',
    source_id        TEXT    NOT NULL,
    raw_json         TEXT,
    start_at         INTEGER NOT NULL,
    end_at           INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL,
    synced_at        INTEGER NOT NULL,
    local_date       TEXT    NOT NULL,
    tz               TEXT    NOT NULL,
    UNIQUE (user_id, provider, source_id)
);

INSERT INTO sleep_records_new (
    id, user_id, provider, source_id, raw_json, start_at, end_at,
    duration_minutes, synced_at, local_date, tz
)
SELECT
    t.id, m.user_id, t.provider, t.source_id, t.raw_json, t.start_at, t.end_at,
    t.duration_minutes, t.synced_at, t.local_date, t.tz
FROM sleep_records t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE sleep_records;
ALTER TABLE sleep_records_new RENAME TO sleep_records;

-- 6. activity_records (pertahankan id)
CREATE TABLE activity_records_new (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    provider   TEXT    NOT NULL DEFAULT 'google_health',
    source_id  TEXT,
    raw_json   TEXT,
    local_date TEXT    NOT NULL,
    tz         TEXT    NOT NULL,
    steps      INTEGER NOT NULL,
    synced_at  INTEGER NOT NULL,
    UNIQUE (user_id, provider, source_id)
);

INSERT INTO activity_records_new (id, user_id, provider, source_id, raw_json, local_date, tz, steps, synced_at)
SELECT t.id, m.user_id, t.provider, t.source_id, t.raw_json, t.local_date, t.tz, t.steps, t.synced_at
FROM activity_records t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE activity_records;
ALTER TABLE activity_records_new RENAME TO activity_records;

-- 7. oauth_connections (simpan token lama di legacy_* untuk dienkripsi Rust)
CREATE TABLE oauth_connections_new (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id              INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    provider             TEXT    NOT NULL,
    provider_user_id     TEXT,
    scopes               TEXT,
    access_token_enc     BLOB,
    refresh_token_enc    BLOB,
    nonce_access         BLOB,
    nonce_refresh        BLOB,
    key_version          INTEGER NOT NULL DEFAULT 1,
    legacy_access_token  TEXT,
    legacy_refresh_token TEXT,
    expires_at           INTEGER NOT NULL,
    status               TEXT    NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'needs_reauth', 'revoked')),
    connected_at         INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    last_synced_at       INTEGER,
    last_sync_status     TEXT,
    last_error           TEXT,
    UNIQUE (user_id, provider)
);

INSERT INTO oauth_connections_new (
    user_id, provider, legacy_access_token, legacy_refresh_token,
    expires_at, last_synced_at, last_sync_status
)
SELECT
    m.user_id, t.provider, t.access_token, t.refresh_token,
    t.expires_at, t.last_synced_at, t.last_sync_status
FROM oauth_connections t JOIN user_map m ON m.old_id = t.telegram_user_id;

DROP TABLE oauth_connections;
ALTER TABLE oauth_connections_new RENAME TO oauth_connections;

-- 8. Ganti users
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

-- 9. Tabel baru
CREATE TABLE channel_identities (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id      INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    channel      TEXT    NOT NULL CHECK (channel IN ('telegram', 'whatsapp', 'line')),
    external_id  TEXT    NOT NULL,
    reply_target TEXT,
    linked_at    INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    UNIQUE (channel, external_id)
);

INSERT INTO channel_identities (user_id, channel, external_id, reply_target)
SELECT user_id, 'telegram', CAST(old_id AS TEXT), CAST(chat_id AS TEXT) FROM user_map;

CREATE TABLE sync_cursors (
    user_id              INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    provider             TEXT    NOT NULL,
    metric               TEXT    NOT NULL,
    cursor               TEXT,
    last_attempt_at      INTEGER,
    last_success_at      INTEGER,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    last_error           TEXT,
    PRIMARY KEY (user_id, provider, metric)
) WITHOUT ROWID;

CREATE TABLE provider_events (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    provider          TEXT    NOT NULL,
    external_event_id TEXT    NOT NULL,
    user_id           INTEGER REFERENCES users(user_id) ON DELETE CASCADE,
    event_type        TEXT    NOT NULL,
    status            TEXT    NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'processing', 'done', 'dead_letter')),
    attempts          INTEGER NOT NULL DEFAULT 0,
    received_at       INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    processed_at      INTEGER,
    last_error        TEXT,
    UNIQUE (provider, external_event_id)
);

CREATE TABLE source_priorities (
    user_id  INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    metric   TEXT    NOT NULL,
    provider TEXT    NOT NULL,
    rank     INTEGER NOT NULL,
    PRIMARY KEY (user_id, metric, provider)
) WITHOUT ROWID;

INSERT INTO source_priorities (user_id, metric, provider, rank)
SELECT user_id, m, 'google_health', 1
FROM users, (SELECT 'weight' AS m UNION SELECT 'sleep' UNION SELECT 'steps');

CREATE TABLE schema_flags (
    key    TEXT PRIMARY KEY,
    val    TEXT NOT NULL,
    set_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER))
);

-- 10. Indeks
CREATE INDEX idx_channel_identities_user  ON channel_identities(user_id);
CREATE INDEX idx_meals_user_status        ON meals(user_id, status, created_at);
CREATE INDEX idx_meals_user_date          ON meals(user_id, local_date);
CREATE INDEX idx_notification_user_sent   ON notification_logs(user_id, sent_at);
CREATE INDEX idx_hydration_user_date      ON hydration_logs(user_id, local_date);
CREATE INDEX idx_weight_user_date         ON weight_logs(user_id, local_date);
CREATE INDEX idx_sleep_user_date          ON sleep_records(user_id, local_date);
CREATE INDEX idx_activity_user_date       ON activity_records(user_id, local_date);
CREATE INDEX idx_provider_events_pending  ON provider_events(status, received_at);

COMMIT;
PRAGMA foreign_key_check;
PRAGMA foreign_keys = ON;
