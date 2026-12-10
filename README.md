# BlancHealth

Asisten kesehatan dan catatan nutrisi pribadi berbahasa Indonesia yang menggabungkan **Bot Telegram (Rust + SQLite)**, **Backend Sinkronisasi (Convex)**, dan **Dashboard Web (Next.js App Router)**.

Bot berjalan sebagai proses Rust ringan di VPS menggunakan **long polling** (hanya koneksi HTTPS keluar, tanpa perlu membuka port masuk untuk Telegram), sementara dashboard web menyediakan landing page (`/`), ringkasan harian pengguna (`/app`), kebijakan privasi (`/privacy`), dan panel operasional admin (`/admin`).

---

## Arsitektur

```text
Telegram ──▶ Bot Rust (long polling) ──▶ Gemini API (estimasi nutrisi, Nutrition Facts & Q&A)
                  │                              │
                  ▼                              ▼
             SQLite lokal ◀──── Convex Bridge ────▶ Dashboard Web (Next.js)
                                                       ├─ /        (Landing page)
                                                       ├─ /app     (Dashboard pengguna)
                                                       ├─ /admin   (Panel operasional admin)
                                                       └─ /privacy (Ringkasan privasi)
```

---

## Fitur Utama

### 1. Bot Telegram (`src/`)
- **Estimasi Nutrisi dari Foto & Teks:**
  - Mengirim foto makanan/minuman atau deskripsi teks singkat (mode hemat kuota, misalnya `"nasi uduk telur"`).
  - Otomatis memilih resolusi foto Telegram yang ringan namun tetap tajam (`>= 800px`) agar proses unduh dan analisis Gemini cepat.
  - Mendukung pembacaan tabel **Informasi Nilai Gizi / Nutrition Facts** pada kemasan (mengacu pada takaran saji).
  - Setiap estimasi berstatus *pending* hingga dikonfirmasi pengguna (`Simpan` / `ya` / `Batal` / `/cancel`).
- **Catat Mundur (*Backdate*):**
  - Jika lupa mengirim foto saat makan atau baru terhubung ke internet belakangan, tambahkan keterangan `"kemarin"`, `"semalam"`, atau `"2 hari lalu"` pada teks/caption agar tercatat pada tanggal lokal yang sesuai.
- **Perintah Lengkap:**
  - `/start`, `/privacy`, `/help`, `/whoami`, `/agree`
  - `/today`, `/week`, `/memory`, `/weight`, `/water`
  - `/connect_health`, `/sync_health`, `/disconnect_health`
  - `/ask`, `/daily_report`, `/login`, `/cancel`, `/delete_data`
- **Morning Coach & Daily Report:**
  - Pengecekan otomatis mulai `05:00 WIB` (terkirim setelah data tidur tersinkron, atau fallback `07:00 WIB`).
  - Laporan harian otomatis (`/daily_report`, default `21:00 WIB`) dengan *idempotency log* di SQLite.
- **Integrasi Wearable:**
  - Sinkronisasi tidur, langkah, berat badan, zona aktif (*Active Zone Minutes*), dan riwayat latihan melalui Google Health / Fitbit dan dukungan koneksi Whoop.

### 2. Dashboard Web & Panel Admin (`dashboard/`)
- **Landing Page (`/`):** Penjelasan alur kerja bot, contoh percakapan, jadwal otomatis, FAQ, dan tautan langsung ke bot Telegram.
- **Dashboard Pengguna (`/app`):** Ringkasan Bento harian (Kalori, Protein, Hidrasi, Tidur & Berat, Aktivitas, Rekomendasi Hari Ini, Makanan Hari Ini), input cepat air/berat badan, pengaturan target, kanal notifikasi, dan manajemen perangkat. Tersedia mode **Demo** untuk pratinjau tanpa login Telegram.
- **Panel Admin (`/admin`):** Pemantauan ringkasan pengguna, status worker, antrean command/event, undangan, dan koneksi wearable.

### 3. Privasi & Keamanan
- Allowlist ID Telegram (`ALLOWED_TELEGRAM_USERS`).
- Kunci API Gemini dienkripsi sebelum dikirim dari browser ke VPS.
- Foto makanan diproses di memori (tidak disimpan ke SQLite).
- SQLite dikonfigurasi dengan *foreign keys* dan mode WAL.

---

## Struktur Direktori & Pemetaan File

Agar mudah dibedakan di GitHub tanpa memecah konfigurasi deploy Vercel (`dashboard/`) dan VPS (`src/`), seluruh bagian dipisahkan secara modular sebagai berikut:

### 1. Bot Telegram & Worker VPS (Rust + SQLite)
- `Cargo.toml`, `Cargo.lock` — Dependensi dan konfigurasi binary Rust.
- `src/main.rs` — Entry point bot, HTTP client, dan inisialisasi scheduler.
- `src/channels/` — Handler pesan Telegram (`telegram.rs`), WhatsApp, dan LINE.
- `src/ai/mod.rs` — Estimasi nutrisi foto/teks, validasi Nutrition Facts & kopi/minuman, serta **multi-provider BYOK** (Gemini, Claude, OpenRouter, OpenAI, Groq).
- `src/db/` & `migrations/` — Skema SQLite, riwayat makanan, *food memory*, *sleep quality assessment*, dan *idempotency log*.
- `src/providers/` — Adapter & auto-sync wearable (`google_health.rs`, `whoop.rs`, `garmin_agg.rs`).
- `src/jobs/mod.rs` — Loop background auto-sync (tiap 5 menit), PKCE OAuth exchange, Morning Coach, dan Daily Report.
- `src/convex/mod.rs` — Bridge sinkronisasi antara SQLite VPS dan Convex Cloud.
- `deploy/` — Script instalasi VPS (`install_vps.sh`) dan unit systemd (`blanchealth.service`).

### 2. Backend Sinkronisasi (Convex)
- `convex/schema.ts` — Skema tabel Convex (`users`, `invites`, `dailySummaries`, `connections`, `commands`, `secrets`, `oauthSessions`, `adminSessions`, dll.).
- `convex/dashboard.ts` — Query/mutation dashboard pengguna (login Telegram, settings, `enqueueCommand`, `importWearableSummaries`, OAuth session).
- `convex/admin.ts` — Query/mutation khusus konsol admin dengan verifikasi sesi & peran `admin`.
- `convex/worker.ts`, `convex/workerAuth.ts`, `convex/http.ts` — Endpoint komunikasi worker VPS.

### 3. Landing Page Publik (`/`)
- `dashboard/src/app/(marketing)/page.tsx`, `layout.tsx`, `landing.css` — Halaman utama publik, alur kerja, contoh ringkasan, jadwal, dan privasi.
- `dashboard/src/components/landing/` — Komponen khusus landing (`LandingNav.tsx`, `CommandMetricsSwitcher.tsx`, `ScheduleFlowDiagram.tsx`, `FaqAccordion.tsx`, `TelegramActionRow.tsx`, `SessionRedirect.tsx`).
- `dashboard/src/components/kiln/` — `EnergyRamp.tsx` dan `ThemeToggle.tsx`.
- `dashboard/src/components/ui/WorkflowDeck.tsx` — Kartu interaktif 3 tahap alur BlancHealth.

### 4. Dashboard Pengguna (`/app` & `/privacy`)
- `dashboard/src/app/(user)/app/page.tsx` — Halaman utama dashboard pengguna.
- `dashboard/src/app/(user)/privacy/page.tsx` — Halaman kebijakan privasi.
- `dashboard/src/app/(user)/globals.css`, `tokens.css`, `base.css` — Styling dan tema *charcoal* + hijau khusus area pengguna.
- `dashboard/src/components/DashboardClient.tsx` — Ringkasan harian (kalori, protein, karbo, lemak), navigasi riwayat 14 hari, verifikasi kualitas tidur, catatan makanan, input cepat, dan tab Perangkat/Kanal/Target/Akun.
- `dashboard/src/components/AuthOnboarding.tsx` — Layar masuk kode Telegram, onboarding, dan mode Demo.
- `dashboard/src/components/DataViz.tsx` — Grafik tren 7 hari, `DotMatrixTrend`, `MeterBar`, `ProgressRing`, dan `Sparkline`.
- `dashboard/src/lib/wearableImport.ts` — Parser client-side CSV/ZIP export Garmin Connect & Whoop.
- `dashboard/src/app/api/oauth/[provider]/callback/route.ts` — OAuth callback Google Health & Whoop.

### 5. Dashboard Admin (`/admin/*`)
- `dashboard/src/app/(admin)/admin/page.tsx` — Ringkasan operasional worker & antrean.
- `dashboard/src/app/(admin)/admin/pengguna/page.tsx` — Daftar pengguna, filter status wearable/kunci AI, dan detail operasional (tanpa data nutrisi pribadi).
- `dashboard/src/app/(admin)/admin/undangan/page.tsx` — Pengelolaan kode undangan beta.
- `dashboard/src/app/(admin)/admin/antrean/page.tsx` — Pemantauan antrean perintah & event.
- `dashboard/src/app/(admin)/admin/integrasi/page.tsx` — Status integrasi & OAuth.
- `dashboard/src/app/(admin)/admin.css` & `layout.tsx` — Styling & layout terisolasi area admin.
- `dashboard/src/components/admin/` — `AdminProvider.tsx`, `AdminShell.tsx`, `QueueLedger.tsx`, `StateViews.tsx`.
- `dashboard/src/lib/adminClient.ts`, `demoAdmin.ts` — Client & data contoh konsol admin.

### 6. Komponen & Utilitas Bersama (`dashboard/`)
- `dashboard/src/app/blanc.tokens.css`, `blanc.base.css`, `kiln.tokens.css`, `kiln.admin.tokens.css`, `fonts.ts` — Design tokens & font bersama.
- `dashboard/src/components/ui/` — Primitif UI (`badge.tsx`, `button.tsx`, `controls.tsx`, `dialog.tsx`, `input.tsx`, `surface.tsx`, `BentoCard.tsx`, `MetricTile.tsx`).
- `dashboard/src/lib/convexClient.ts`, `crypto.ts`, `utils.ts` — Klien Convex (HTTP & WebSocket realtime), enkripsi kunci AI di browser, dan helper format.

---

## Menjalankan di Local

Prasyarat:
- **Rust** (`stable 1.94+`)
- **Node.js** (`20+`) & **npm**

### 1. Menjalankan Bot Telegram (Rust)

1. Salin template konfigurasi (jangan pernah commit `.env`):
   ```sh
   cp .env.example .env
   ```
2. Isi variabel environment di `.env`:
   - `TELEGRAM_BOT_TOKEN` — token bot dari `@BotFather`
   - `ALLOWED_TELEGRAM_USERS` — daftar ID numerik Telegram yang diizinkan (pisahkan dengan koma)
   - `GEMINI_API_KEY` — API key dari Google AI Studio
   - `GEMINI_MODEL` — nama model Gemini yang aktif
   - `DATABASE_PATH` — default `./data/blanchealth.db`
   - *(Opsional)* `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`, `GOOGLE_HEALTH_REDIRECT_URI`
3. Jalankan bot atau test:
   ```sh
   cargo test
   cargo run
   ```
4. Kirim `/whoami` ke bot untuk melihat ID Telegram Anda, masukkan ke `ALLOWED_TELEGRAM_USERS`, restart bot, lalu kirim `/start` → `/privacy` → `/agree`.

### 2. Menjalankan Dashboard Web (Next.js)

> **Catatan:** Perintah Next.js dan Convex CLI dijalankan dari dalam folder `dashboard/`, bukan dari root repo.

1. Masuk ke `dashboard/` dan pasang dependensi:
   ```sh
   cd dashboard
   npm install
   ```
2. Siapkan `dashboard/.env.local`:
   - `NEXT_PUBLIC_CONVEX_URL`
   - `NEXT_PUBLIC_VPS_PUBLIC_KEY_PEM` *(opsional)*
   - `NEXT_PUBLIC_VPS_KEY_FINGERPRINT`
   - `NEXT_PUBLIC_VPS_KEY_VERSION`
3. Jalankan server development:
   ```sh
   npm run dev
   ```
   Atau verifikasi tipe dan build produksi:
   ```sh
   npm run typecheck
   npm run build
   npm run start
   ```
4. Buka **http://localhost:3000** (atau **http://localhost:3000/app** untuk dashboard pengguna).

---

## Setup Admin (`/admin`)

Login ke `/admin` menggunakan kode 6 karakter dari perintah `/login` di bot Telegram, khusus untuk pengguna yang memiliki `role: "admin"` di tabel `users` Convex.

1. Pastikan akun Telegram Anda sudah terdaftar di bot (`/start` → `/privacy` → `/agree`).
2. Ambil nilai `externalAuthId` akun Anda dari tabel `users` di [Convex Dashboard](https://dashboard.convex.dev) (atau via CLI dari folder `dashboard/`: `npx convex data users --limit 10`).
3. Promosikan akun menjadi `admin` dengan menjalankan fungsi **`admin:setRole`**:
   - **Lewat Convex Dashboard:** Tab **Functions** → pilih `admin:setRole` → jalankan dengan argumen:
     ```json
     {
       "externalAuthId": "ISI_EXTERNAL_AUTH_ID_ANDA",
       "role": "admin"
     }
     ```
   - **Atau lewat CLI (dari `dashboard/`):**
     ```sh
     cd dashboard
     npx convex run admin:setRole '{"externalAuthId":"ISI_EXTERNAL_AUTH_ID_ANDA","role":"admin"}'
     ```
4. Buka `/admin`, kirim `/login` di bot Telegram, lalu masukkan kode 6 karakter yang diterima.

*(Untuk pratinjau UI admin tanpa Convex, buka `/admin?demo=1`.)*

---

## Menjalankan di VPS

Bot memakai **long polling** sehingga tidak memerlukan webhook (pastikan tidak ada webhook lama pada token bot).

### Optimasi Build di VPS RAM Terbatas (~2 GB)
Untuk mencegah kehabisan memori saat kompilasi Rust di VPS:
```sh
CARGO_BUILD_JOBS=1 cargo build --release
```
Disarankan juga menggunakan linker **`mold`** dan **`sccache`** di `~/.cargo/config.toml` agar proses *linking* dan kompilasi ulang jauh lebih cepat dengan batas `jobs = 1`.

### Deploy dengan `systemd`
```sh
sudo bash deploy/install_vps.sh
sudo systemctl restart blanchealth
sudo systemctl status blanchealth
```
Konfigurasi environment produksi disimpan di `/etc/blanchealth/blanchealth.env` (permission `600`) dengan `DATABASE_PATH=/opt/blanchealth/data/blanchealth.db`. Pastikan backup database dilakukan secara berkala.
