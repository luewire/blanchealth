CREATE TABLE IF NOT EXISTS user_targets (
    user_id              INTEGER PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    target_calories      REAL,
    target_protein_grams REAL,
    target_water_ml      INTEGER,
    updated_at           INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS pkce_pool (
    challenge   TEXT    PRIMARY KEY,
    verifier    TEXT    NOT NULL,
    created_at  INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS user_secrets (
    user_id     INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL,
    secret_enc  BLOB    NOT NULL,
    nonce       BLOB    NOT NULL,
    key_version INTEGER NOT NULL DEFAULT 1,
    updated_at  INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    PRIMARY KEY (user_id, kind)
) WITHOUT ROWID;
