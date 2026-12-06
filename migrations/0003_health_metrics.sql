CREATE TABLE IF NOT EXISTS weight_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    weight_kg REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS weight_logs_user_recorded
    ON weight_logs(telegram_user_id, recorded_at);

CREATE TABLE IF NOT EXISTS hydration_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    amount_ml INTEGER NOT NULL,
    recorded_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS hydration_logs_user_recorded
    ON hydration_logs(telegram_user_id, recorded_at);
