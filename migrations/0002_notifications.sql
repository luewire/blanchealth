ALTER TABLE users ADD COLUMN daily_report_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN daily_report_hour INTEGER NOT NULL DEFAULT 21;

CREATE TABLE IF NOT EXISTS notification_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    notification_type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('sent', 'skipped')),
    sent_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS notification_logs_user_sent
    ON notification_logs(telegram_user_id, sent_at);
