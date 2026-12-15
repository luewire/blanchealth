CREATE TABLE IF NOT EXISTS user_workout_settings (
    user_id                INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    enabled                INTEGER NOT NULL DEFAULT 0,
    mode                   TEXT    NOT NULL DEFAULT 'hybrid',
    equipment              TEXT    NOT NULL DEFAULT 'gym',
    days_per_week          INTEGER NOT NULL DEFAULT 4,
    prefer_low_impact      INTEGER NOT NULL DEFAULT 0,
    protein_g_per_kg       REAL    NOT NULL DEFAULT 1.6,
    anchor_weight_kg       REAL,
    manual_calories_backup REAL,
    manual_protein_backup  REAL,
    manual_water_backup    INTEGER,
    updated_at             INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS workout_adherence_logs (
    user_id          INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    local_date       TEXT    NOT NULL,
    mode             TEXT    NOT NULL,
    session_key      TEXT    NOT NULL,
    session_title    TEXT    NOT NULL,
    readiness_choice TEXT    NOT NULL DEFAULT 'full',
    status           TEXT    NOT NULL DEFAULT 'planned',
    completed_source TEXT,
    completed_at     INTEGER,
    updated_at       INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    PRIMARY KEY (user_id, local_date)
);
