# Spesifikasi Integrasi Program Musculo Gym (Khusus Akun Admin) ke BlancHealth

Dokumen ini menyesuaikan spesifikasi [IMPLEMENTASI_PROGRAM.md](file:///Users/luewire/Downloads/IMPLEMENTASI_PROGRAM.md) agar terintegrasi penuh dengan seluruh fitur **BlancHealth** (AI Coach, Morning Coach, Laporan Harian, Target Nutrisi/Hidrasi, Google Health, dan Dashboard Web), **khusus untuk akun dengan `role === "admin"`** tanpa mengubah perilaku user biasa (`role === "user"`).

---

## 1. Prinsip Isolasi & Integrasi

1. **Isolasi Tampilan Web (`role === "admin"`):**
   - Pada `blanchealth-web/src/components/DashboardClient.tsx`, tampilan kartu workout dicek berdasarkan `user.role`:
     - **`role === "admin"`** → merender komponen baru `MusculoProgramCard` (menggantikan `TodayProgramCard`).
     - **`role === "user"`** → tetap menggunakan `TodayProgramCard`, `user_workout_settings`, dan `workout_adherence_logs` tanpa perubahan apa pun.
2. **Satu Sumber Kebenaran (Convex ↔ Rust Worker ↔ SQLite):**
   - Mengikuti pola arsitektur BlancHealth yang sudah ada:
     - Frontend memanggil mutation Convex → menulis optimistik ke Convex + memasukkan antrean ke tabel `commands` (`type: "log_musculo_session"`).
     - Rust worker (`BlancHealth/src/convex/mod.rs`) mengambil command, menyimpan ke SQLite, menghitung ulang ringkasan harian (`recompute_daily_summary`), lalu mendorong hasilnya kembali ke Convex (`push_daily_summary`).
3. **Terhubung ke Semua Fitur BlancHealth:**
   - **AI Coach (`/ask` & chat bot):** `build_workout_ai_context` membaca log Musculo Gym + tren beban mingguan agar AI Coach paham kondisi kaki, beban latihan, dan apakah ada sesi keras `<48 jam`.
   - **Morning Coach & Daily Report:** `morning_coach_workout_addon` dan `daily_report_workout_addon` otomatis memakai data Musculo Gym untuk akun admin.
   - **Target Kalori, Protein & Air:** tetap terhubung ke `save_workout_settings_and_targets` dan `maybe_reanchor_on_weight_change` di `src/workout/mod.rs` sehingga perubahan berat badan tetap menyesuaikan target nutrisi secara otomatis.
   - **Google Health / Wearable:** data langkah, tidur semalam (`compute_overnight_sleep_minutes`), dan `ExerciseItem` tetap dibaca untuk memberi konteks pemulihan & melengkapi ringkasan aktivitas harian.

---

## 2. Perubahan Database

### A. SQLite Migration (`BlancHealth/migrations/0010_musculo_gym_admin.sql`)

```sql
CREATE TABLE IF NOT EXISTS musculo_gym_logs (
    user_id               INTEGER NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    local_date            TEXT    NOT NULL,
    status                TEXT    NOT NULL, -- 'rest' | 'light' | 'gym'
    did_strength_training INTEGER NOT NULL DEFAULT 0,
    plan_key              TEXT    NOT NULL DEFAULT 'none', -- 'A' | 'B' | 'C' | 'upper_light' | 'none'
    outbound_mode         TEXT    NOT NULL DEFAULT 'none', -- 'jalan' | 'motor' | 'lari' | 'none'
    inbound_mode          TEXT    NOT NULL DEFAULT 'none', -- 'jalan' | 'motor' | 'lari' | 'none'
    outbound_minutes      INTEGER NOT NULL DEFAULT 0,
    inbound_minutes       INTEGER NOT NULL DEFAULT 0,
    soreness              TEXT    NOT NULL DEFAULT 'segar', -- 'segar' | 'agak_pegal' | 'sangat_pegal'
    treadmill_type        TEXT    NOT NULL DEFAULT 'none', -- 'none' | 'walk' | 'easy' | 'threshold'
    treadmill_minutes     INTEGER NOT NULL DEFAULT 0,
    treadmill_rpe         INTEGER NOT NULL DEFAULT 0,
    treadmill_load        INTEGER NOT NULL DEFAULT 0,
    strength_duration     INTEGER NOT NULL DEFAULT 0,
    strength_rpe          INTEGER NOT NULL DEFAULT 0,
    strength_load         INTEGER NOT NULL DEFAULT 0,
    session_load          INTEGER NOT NULL DEFAULT 0,
    aerobic_minutes       INTEGER NOT NULL DEFAULT 0,
    is_hard_treadmill     INTEGER NOT NULL DEFAULT 0,
    is_heavy_legs         INTEGER NOT NULL DEFAULT 0,
    is_heavy_strength     INTEGER NOT NULL DEFAULT 0,
    exercises_actual_json TEXT    NOT NULL DEFAULT '[]',
    notes                 TEXT    NOT NULL DEFAULT '',
    created_at            INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    updated_at            INTEGER NOT NULL DEFAULT (CAST(unixepoch('now') * 1000 AS INTEGER)),
    PRIMARY KEY (user_id, local_date)
);

-- Flag kesiapan lari untuk syarat Treadmill Threshold pada akun admin
ALTER TABLE user_workout_settings
    ADD COLUMN running_familiar INTEGER NOT NULL DEFAULT 0;
```

### B. Convex Schema (`blanchealth-web/convex/schema.ts`)

1. Tambah tabel baru `musculoGymLogs`:
   - Field: `userId` (`v.id("users")`), `localUserId` (`v.number()`), `localDate` (`v.string()`), `status` (`"rest" | "light" | "gym"`), `didStrengthTraining` (`v.boolean()`), `planKey` (`v.string()`), `outbound` (`v.string()`), `inbound` (`v.string()`), `outboundMinutes` (`v.number()`), `inboundMinutes` (`v.number()`), `soreness` (`"segar" | "agak_pegal" | "sangat_pegal"`), `treadmillType` (`"none" | "walk" | "easy" | "threshold"`), `treadmillMinutes` (`v.number()`), `treadmillRpe` (`v.number()`), `treadmillLoad` (`v.number()`), `strengthDuration` (`v.number()`), `strengthRpe` (`v.number()`), `strengthLoad` (`v.number()`), `sessionLoad` (`v.number()`), `aerobicMinutes` (`v.number()`), `isHardTreadmill` (`v.boolean()`), `isHeavyLegs` (`v.boolean()`), `isHeavyStrength` (`v.boolean()`), `exercisesActual` (`v.array(v.object({ name: v.string(), actual: v.string() }))`), `notes` (`v.string()`), `updatedAt` (`v.number()`).
   - Index: `.index("by_user_date", ["userId", "localDate"])`.
2. Tambah field opsional `runningFamiliar: v.optional(v.boolean())` di `userSettings`.
3. Tambah `v.literal("log_musculo_session")` pada union `commands.type`.

---

## 3. Penyesuaian Backend Rust (`BlancHealth`)

### A. Modul Logika (`src/workout/musculo.rs` + `src/workout/mod.rs`)

1. **Decision Engine (Server-side & Teruji Unit Test):**
   - Implementasikan matriks keputusan dari `IMPLEMENTASI_PROGRAM.md`:
     - Cek riwayat `<48 jam` dari `musculo_gym_logs` (`is_hard_treadmill == 1 || is_heavy_legs == 1`).
     - Cek kuota mingguan `Threshold` (maksimal `0/1` → `1/1` pada tahap awal) dan flag `running_familiar`.
     - Hitung rekomendasi `plan_key` (`A` → `B` → `C`, atau `upper_light` jika `sangat_pegal`) dan `treadmill_type` (`none` jika tanpa motor, `walk` jika `sangat_pegal`, `threshold` jika memenuhi semua syarat, `easy` jika belum memenuhi).
   - Hitung otomatis di backend saat menyimpan:
     - `treadmill_load = treadmill_minutes * treadmill_rpe`
     - `strength_load = strength_duration * strength_rpe`
     - `session_load = treadmill_load + strength_load`
     - `aerobic_minutes = outbound_minutes (jika jalan/lari) + inbound_minutes (jika jalan/lari) + treadmill_minutes + (durasi jika status == 'light')` *(perjalanan motor dan durasi beban tidak dihitung)*.
2. **Handler Command (`src/convex/mod.rs`):**
   - Tambah cabang `"log_musculo_session"` pada `process_convex_command`:
     - Simpan/upsert ke `musculo_gym_logs`.
     - Sinkronkan juga status ringkas ke `DailySummaryRow` (`workout_session_key`, `workout_session_title`, `workout_adherence_status`) lalu panggil `recompute_daily_summary` + `client.push_daily_summary(&summary)`.

### B. Integrasi ke Fitur Lain (`src/db/mod.rs` & `src/workout/mod.rs`)

1. **AI Coach (`build_workout_ai_context`):**
   - Jika user adalah admin (atau memiliki record di `musculo_gym_logs`), tambahkan blok `[Program Musculo Gym]` berisi:
     - Status hari ini & rekomendasi menu beban/treadmill.
     - Moda pergi–pulang & total `aerobic_minutes` hari ini.
     - Peringatan pemulihan bila ada sesi `is_hard_treadmill` / `is_heavy_legs` dalam `<48 jam`.
     - Ringkasan minggu berjalan: jumlah sesi beban aktual (`did_strength_training = 1`), kuota `Threshold`, total `aerobic_minutes`, serta perbandingan `Σ strength_load` dan `Σ treadmill_load` terhadap minggu lalu *(hanya untuk tren beban, bukan diagnosis cedera)*.
2. **Morning Coach (`morning_coach_workout_addon`):**
   - Menampilkan jadwal rotasi Beban berikutnya (`A`/`B`/`C`), status kuota `Threshold` minggu ini, dan pengingat cek kondisi kaki sebelum berangkat ke Musculo Gym.
3. **Daily Report (`daily_report_workout_addon`):**
   - Merangkum aktivitas hari ini (`Rest` / `Aktivitas Ringan` / `Gym`: menu beban + treadmill + `session_load` + `aerobic_minutes`) beserta akumulasi minggu berjalan.
4. **Target Nutrisi (`save_workout_settings_and_targets` & `maybe_reanchor_on_weight_change`):**
   - Tetap aktif seperti biasa agar target kalori, protein (`protein_g_per_kg`), dan air di akun admin tetap otomatis mengikuti berat badan terakhir.

---

## 4. Penyesuaian Frontend (`blanchealth-web`)

1. **Convex API (`convex/dashboard.ts` & `convex/http.ts`):**
   - Query `getMusculoDashboard` (atau bagian dari query dashboard saat `user.role === "admin"`): mengembalikan log hari ini, riwayat 14 hari terakhir (untuk cek `<48 jam` & tren minggu lalu vs minggu ini), serta flag `runningFamiliar`.
   - Mutation `logMusculoSession`: memvalidasi `user.role === "admin"`, menulis ke `musculoGymLogs`, dan mengirim command `log_musculo_session` ke worker.
   - Endpoint worker di `convex/http.ts` (`/worker/musculo/sync`) agar Rust worker bisa menyinkronkan data bila log dicatat lewat bot Telegram/WA/LINE.
2. **Komponen UI Baru (`src/components/workout/MusculoProgramCard.tsx`):**
   - Ditempatkan di `DashboardClient.tsx` khusus ketika `role === "admin"`.
   - Fitur UI sesuai alur harian `IMPLEMENTASI_PROGRAM.md`:
     1. **Pilih Status Hari Ini:** `Rest` | `Aktivitas Ringan` | `Gym`.
     2. **Jika `Gym`:**
        - Pilih Perjalanan: `Jalan PP` | `Motor PP` | `Lari PP` + toggle **`Pulang berbeda?`** (memisahkan `outbound` & `inbound`, serta input menit aktual untuk Jalan/Lari).
        - Check-in Kondisi Kaki: `Segar` | `Agak Pegal` | `Sangat Pegal` + indikator otomatis riwayat `<48 jam`.
        - Kartu Rekomendasi Otomatis: Menu Beban (`Beban A` / `Beban B` / `Beban C` / `Tubuh Atas Ringan`) + daftar gerakan, set×rep, penyesuaian set jika pegal/lari, dan Aturan Treadmill (`Threshold` / `Mudah` / `Jalan Santai` / `Tidak Wajib`).
        - Form Catat Sesi Aktual: input beban/rep per gerakan (`exercisesActual`), durasi beban, RPE beban (1–10), durasi & RPE treadmill (jika wajib/dilakukan), serta catatan.
     3. **Ringkasan Progres Mingguan:**
        - Sesi Beban Aktual (target 2–3), Sesi Kualitas/Threshold (`0/1`), Menit Aerobik Aktual, serta `Σ strengthLoad` & `Σ treadmillLoad` dibanding minggu lalu.

---

## 5. Urutan Implementasi yang Disarankan

1. **Tahap 1 (Backend Core):** Buat migrasi `0010_musculo_gym_admin.sql` dan modul logika `src/workout/musculo.rs` + unit test untuk seluruh *decision matrix* (`Rest`, `Motor + Segar + Threshold`, `Motor + Sangat Pegal`, `<48 jam`, dan perhitungan `strengthLoad`/`treadmillLoad`/`aerobicMinutes`).
2. **Tahap 2 (Integrasi Fitur):** Sambungkan `musculo_gym_logs` ke `build_workout_ai_context`, `morning_coach_workout_addon`, `daily_report_workout_addon`, `recompute_daily_summary`, dan handler `log_musculo_session` di `src/convex/mod.rs`.
3. **Tahap 3 (Convex):** Update `convex/schema.ts`, `convex/dashboard.ts`, dan `convex/http.ts`, lalu deploy schema Convex.
4. **Tahap 4 (Frontend Admin):** Buat `MusculoProgramCard.tsx` dan pasang kondisi `role === "admin"` di `DashboardClient.tsx`.
