# BlancHealth — Daftar Fitur & Status Implementasi

Dokumen ini merangkum seluruh kemampuan yang **benar-benar sudah ada** di kode BlancHealth (`src/main.rs` dan `migrations/`), serta daftar fitur lanjutan yang masih terbuka untuk dikembangkan.

---

## 1. Arsitektur Singkat

- **Backend:** Rust (`edition = "2024"`), single binary (`blanchealth`).
- **Kanal:** Telegram Bot via *long polling* (`teloxide`, hanya melayani *private chat*).
- **Database:** SQLite lokal (`sqlx`, WAL mode, foreign keys aktif, permission Unix `0700`/`0600`).
- **AI Engine:** Google Gemini REST API (`generateContent`, structured JSON untuk makanan dan grounded Q&A untuk pertanyaan).
- **Wearable Sync:** Google Health API v4 (`health.googleapis.com/v4/`) + Google OAuth 2.0 (polling terjadwal).
- **Deployment:** `systemd` (`deploy/blanchealth.service`) dengan batas memori `MemoryHigh=128M` / `MemoryMax=256M`.

---

## 2. Fitur yang Sudah Tersedia

### A. Akses, Persetujuan & Privasi
- **Allowlist pengguna:** Akses dibatasi berdasarkan ID numerik Telegram pada `ALLOWED_TELEGRAM_USERS`.
- **`/whoami`:** Menampilkan Telegram user ID numerik pengguna (berfungsi sebelum masuk allowlist).
- **`/start`, `/privacy`, `/help`:** Panduan penggunaan, penjelasan data yang disimpan/dikirim ke Gemini & Telegram, dan daftar perintah.
- **`/agree`:** Menyimpan persetujuan pengguna ke tabel `users` sebelum pencatatan diizinkan.
- **`/delete_data`:** Menghapus profil pengguna dan seluruh data terkait di SQLite (`ON DELETE CASCADE`).

### B. Pencatatan Makanan & Nutrisi
- **Input teks & foto otomatis:** Teks (maks 4 KiB) atau foto makanan (maks 8 MiB, diproses sementara di RAM dan **tidak disimpan** ke disk/SQLite).
- **Estimasi Gemini Vision/LLM:** Menghasilkan nama makanan, porsi, kalori (kkal), protein (g), karbohidrat (g), lemak (g), dan tingkat keyakinan (`confidence`), dengan `clamp` batas aman.
- **Konfirmasi sebelum simpan permanen:** Hasil estimasi disimpan sementara berstatus `'pending'`. Pengguna mengonfirmasi dengan `"ya"`, `"iya"`, `"simpan"`, `"benar"`, atau `"setuju"`, atau membatalkan dengan `/cancel`.
- **Update total harian langsung:** Saat dikonfirmasi, balasan langsung menampilkan total kalori dan makro hari ini.
- **Pembersihan otomatis `pending`:** Catatan `'pending'` yang tidak dikonfirmasi lebih dari 24 jam dihapus otomatis.

### C. Food Memory & Tanya Jawab (Conversational AI)
- **`/memory`:** Menampilkan daftar makanan yang paling sering dikonfirmasi beserta porsi terakhir dan rata-rata kalorinya. Daftar ini juga dikirim sebagai referensi ke `analyze_food`.
- **`/ask <pertanyaan>` & deteksi pertanyaan otomatis:** Menjawab pertanyaan nutrisi/kesehatan (juga otomatis untuk pesan yang diakhiri `?` atau diawali kata tanya seperti *"berapa..."*, *"apa..."*, *"rekomendasi..."*) berdasarkan **data nyata di SQLite** (ringkasan hari ini, 7 hari terakhir, food memory, hidrasi, berat badan, tidur, dan langkah).

### D. Laporan & Otomasi Proaktif
- **`/today`:** Ringkasan makanan terkonfirmasi hari ini dan total makro (zona waktu `Asia/Jakarta`).
- **`/week`:** Ringkasan 7 hari terakhir per tanggal, total mingguan, dan rata-rata kalori per hari tercatat.
- **`/daily_report [on|off|0-23]`:** Mengatur laporan harian otomatis (default pukul `21:00 WIB`).
- **Hybrid Morning Coach (`05:00–07:59 WIB`):**
  - Antara `05:00–06:59 WIB`, langsung mengirim ringkasan pagi **hanya jika** data tidur hari ini (`sleep_records`) sudah tersinkron.
  - Pada `07:00 WIB` (fallback), mengirim ringkasan dengan data yang tersedia (makanan kemarin / berat badan) jika ada, atau tetap diam jika tidak ada data sama sekali.
- **Idempotency Notifikasi:** Setiap pengiriman otomatis dicatat di `notification_logs` (`idempotency_key` unik) agar tidak pernah terkirim ganda di hari yang sama.

### E. Berat Badan, Hidrasi & Google Health / Fitbit
- **`/weight <kg>`:** Mencatat berat badan manual (20–300 kg) dan menampilkan selisih dari catatan sebelumnya.
- **`/water <ml>`:** Mencatat minum air (10–5000 ml) dan menampilkan total hidrasi hari ini.
- **`/connect_health [kode_atau_url]`:** Menghubungkan akun Google Health / Fitbit lewat Google OAuth 2.0 (scope read-only: `activity_and_fitness`, `sleep`, `health_metrics_and_measurements`).
- **`/sync_health` & sinkronisasi otomatis:** Menarik data `weight` (mis. Fitbit Aria Air), `sleep`, dan `steps` dari Google Health API v4 (otomatis tiap 15 menit pada `05:00–07:59 WIB` dan tiap 60 menit di luar jam tersebut).
- **`/disconnect_health`:** Memutus koneksi OAuth Google Health.

---

## 3. Struktur Tabel SQLite (`migrations/`)

- `0001_init.sql`: `users`, `meals`
- `0002_notifications.sql`: kolom `daily_report_enabled` & `daily_report_hour` pada `users`, serta tabel `notification_logs`
- `0003_health_metrics.sql`: `weight_logs`, `hydration_logs`
- `0004_google_health.sql`: `oauth_connections`, `sleep_records`, `activity_records`, serta `source_id` unik pada `weight_logs`

---

## 4. Kandidat Pengembangan Berikutnya (Belum Ada di Kode)

1. **Alur Koreksi Makanan & Multi-Foto:** Tombol inline Telegram (`✅ Simpan`, `✏️ Koreksi`, `❌ Batal`) per item agar user bisa mengoreksi salah tebak AI (*"Bukan nasi goreng, itu nasi ayam"*) dan mengonfirmasi beberapa foto sekaligus.
2. **Detail Nutrisi Lanjutan:** Menambahkan komponen makanan, cara memasak, serat, gula, natrium, dan suplemen.
3. **Target Kesehatan Personal:** Target kalori/protein/air harian dan evaluasi selisihnya di `/today` & Morning Coach.
4. **Metrik Wearable Tambahan:** Menarik `heart_rate`, `HRV`, `calories_burned`, atau `workout/exercise` dari Google Health API v4, plus aturan notifikasi penting (level L0–L3) dan event-driven insight pasca-workout.
5. **Keandalan Operasional:** Backup database SQLite terenkripsi otomatis serta rotasi/pembersihan data lama.

---

## 5. Verifikasi Kode Lokal

- `cargo test --offline`: **7 unit/SQLite tests** lulus (`parses_commands_and_confirmations`, `detects_health_questions`, `clamps_and_formats_estimate`, `cleans_stale_pending_and_summarizes_today_and_week`, `enforces_daily_report_decision_and_idempotency`, `logs_weight_water_and_runs_hybrid_morning_coach`, dan `parses_google_health_payloads_and_triggers_morning_coach_early_with_sleep`).
