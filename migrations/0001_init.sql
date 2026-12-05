CREATE TABLE IF NOT EXISTS users (
    telegram_user_id INTEGER PRIMARY KEY,
    chat_id INTEGER NOT NULL,
    display_name TEXT,
    consented_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_user_id INTEGER NOT NULL REFERENCES users(telegram_user_id) ON DELETE CASCADE,
    source_chat_id INTEGER NOT NULL,
    source_message_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    portion TEXT NOT NULL,
    calories_kcal REAL NOT NULL,
    protein_grams REAL NOT NULL,
    carbohydrate_grams REAL NOT NULL,
    fat_grams REAL NOT NULL,
    confidence REAL NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed')),
    created_at INTEGER NOT NULL,
    UNIQUE(source_chat_id, source_message_id)
);

CREATE INDEX IF NOT EXISTS meals_user_status_created
    ON meals(telegram_user_id, status, created_at);
