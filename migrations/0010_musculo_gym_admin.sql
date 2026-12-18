CREATE TABLE IF NOT EXISTS musculo_gym_logs (
    user_id               INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    local_date            TEXT    NOT NULL,
    timestamp_ms          INTEGER NOT NULL,
    status                TEXT    NOT NULL, -- 'rest' | 'light' | 'gym'
    light_kind            TEXT    NOT NULL DEFAULT 'none', -- 'none' | 'jalan_santai' | 'mobilitas'
    did_strength_training INTEGER NOT NULL DEFAULT 0,
    plan_key              TEXT    NOT NULL DEFAULT 'none', -- 'A' | 'B' | 'C' | 'upper_light' | 'none'
    outbound_mode         TEXT    NOT NULL DEFAULT 'none', -- 'jalan' | 'motor' | 'lari' | 'none'
    inbound_mode          TEXT    NOT NULL DEFAULT 'none', -- 'jalan' | 'motor' | 'lari' | 'none'
    outbound_minutes      INTEGER NOT NULL DEFAULT 0,
    inbound_minutes       INTEGER NOT NULL DEFAULT 0,
    soreness              TEXT    NOT NULL DEFAULT 'segar', -- 'segar' | 'agak_pegal' | 'sangat_pegal'
    treadmill_type        TEXT    NOT NULL DEFAULT 'none', -- 'none' | 'walk' | 'easy' | 'threshold' | 'vo2max_4x4'
    treadmill_minutes     INTEGER NOT NULL DEFAULT 0,
    treadmill_rpe         INTEGER NOT NULL DEFAULT 0,
    treadmill_load        INTEGER NOT NULL DEFAULT 0,
    strength_duration     INTEGER NOT NULL DEFAULT 0,
    strength_rpe          INTEGER NOT NULL DEFAULT 0,
    strength_load         INTEGER NOT NULL DEFAULT 0,
    duration_minutes      INTEGER NOT NULL DEFAULT 0,
    rpe                   INTEGER NOT NULL DEFAULT 0,
    session_load          INTEGER NOT NULL DEFAULT 0,
    aerobic_minutes       INTEGER NOT NULL DEFAULT 0,
    is_hard_treadmill     INTEGER NOT NULL DEFAULT 0,
    is_heavy_legs         INTEGER NOT NULL DEFAULT 0,
    is_heavy_strength     INTEGER NOT NULL DEFAULT 0,
    exercises_actual_json TEXT    NOT NULL DEFAULT '[]',
    notes                 TEXT    NOT NULL DEFAULT '',
    updated_at            INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    PRIMARY KEY (user_id, local_date)
);

ALTER TABLE user_workout_settings
    ADD COLUMN musculo_admin_mode INTEGER NOT NULL DEFAULT 0;

ALTER TABLE user_workout_settings
    ADD COLUMN running_familiar INTEGER NOT NULL DEFAULT 0;
