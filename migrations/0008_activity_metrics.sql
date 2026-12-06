CREATE TABLE IF NOT EXISTS activity_intensity_daily (
    user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    local_date TEXT NOT NULL,
    light_minutes INTEGER NOT NULL DEFAULT 0,
    moderate_minutes INTEGER NOT NULL DEFAULT 0,
    vigorous_minutes INTEGER NOT NULL DEFAULT 0,
    active_zone_minutes INTEGER NOT NULL DEFAULT 0,
    activity_calories_kcal REAL NOT NULL DEFAULT 0,
    exercises_json TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, provider, local_date)
);
