# BlancHealth

Asisten kesehatan pribadi berbahasa Indonesia dengan **Bot Telegram (Rust + SQLite)**, **Backend Sinkronisasi (Convex)**, dan **Dashboard Web (Next.js)**. Bot berjalan sebagai proses Rust ringan di VPS menggunakan **long polling** (hanya koneksi HTTPS keluar, tanpa perlu port masuk untuk Telegram), sementara dashboard web menampilkan ringkasan harian, target nutrisi, tidur, langkah, serta kontrol perangkat wearable.

## Arsitektur

```text
Telegram ──▶ Bot Rust (long polling) ──▶ Gemini API (estimasi nutrisi & Q&A)
                  │                              │
                  ▼                              ▼
             SQLite lokal ◀──── Convex Bridge ────▶ Dashboard Web (Next.js)
```

## Fitur Utama

- **Telegram Bot:** `/start`, `/privacy`, `/help`, `/whoami`, `/agree`, `/today`, `/week`, `/memory`, `/weight`, `/water`, `/connect_health`, `/sync_health`, `/disconnect_health`, `/ask`, `/daily_report`, `/login`, `/cancel`, `/delete_data`.
- **Morning Coach & Daily Report:** Cek otomatis mulai `05:00 WIB` (kirim setelah data tidur tersinkron, atau fallback `07:00 WIB`) dan laporan harian otomatis (`/daily_report`, default `21:00 WIB`) dengan *idempotency log* di SQLite.
- **Integrasi Google Health / Fitbit:** Sinkronisasi tidur, langkah, berat badan (mis. Fitbit Aria Air), zona aktif (*Active Zone Minutes*), dan riwayat latihan via `/connect_health` dan `/sync_health`.
- **Dashboard Web (`/app`):** Ringkasan Bento harian (Kalori, Protein, Hidrasi, Tidur & Berat, Aktivitas Fitbit, Rekomendasi Hari Ini, Makanan Hari Ini), catatan cepat air/berat badan, pengaturan target, kanal notifikasi, dan manajemen perangkat.
- **Privasi & Keamanan:** Allowlist ID Telegram, kunci API Gemini dienkripsi sebelum dikirim, foto makanan diproses di memori (tidak disimpan ke SQLite), dan database SQLite memakai foreign keys + WAL.

## Struktur Direktori

- `src/` — Source code bot Rust, integrasi Gemini, SQLite, Google Health, dan Convex worker.
- `migrations/` — Migrasi schema SQLite.
- `convex/` — Fungsi dan schema Convex untuk sinkronisasi dashboard.
- `dashboard/` — Aplikasi Next.js App Router (`/` landing, `/app` dashboard pengguna, `/privacy`).
- `deploy/` — Script instalasi VPS (`install_vps.sh`) dan unit `systemd` (`blanchealth.service`).

---

## Menjalankan di Local

Pastikan sudah terpasang:
- **Rust** (stable 1.94+)
- **Node.js** (20+) & **npm**

### 1. Menjalankan Bot Telegram (Rust)

1. Salin template konfigurasi:

   ```sh
   cp .env.example .env
   ```

2. Isi `.env` (jangan pernah commit file `.env`):
   - `TELEGRAM_BOT_TOKEN` — token bot khusus BlancHealth dari `@BotFather`.
   - `ALLOWED_TELEGRAM_USERS` — ID numerik Telegram yang diizinkan (pisahkan koma). Bisa dikosongkan sementara, lalu jalankan `/whoami` di Telegram untuk melihat ID Anda.
   - `GEMINI_API_KEY` — API key dari Google AI Studio.
   - `GEMINI_MODEL` — nama model Gemini yang aktif di akun Anda.
   - `DATABASE_PATH` — default `./data/blanchealth.db`.
   - *(Opsional)* `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`, `GOOGLE_HEALTH_REDIRECT_URI` (default `http://localhost`) untuk Google Health / Fitbit.

3. Jalankan bot:

   ```sh
   cargo run
   ```

4. Kirim `/whoami` ke bot, masukkan ID ke `ALLOWED_TELEGRAM_USERS`, restart bot, lalu kirim `/start` → `/privacy` → `/agree`.

### 2. Menjalankan Dashboard Web (Next.js)

> **Catatan:** Perintah Next.js harus dijalankan di dalam folder `dashboard/`, bukan di root repo.

1. Masuk ke folder `dashboard` dan pasang dependensi:

   ```sh
   cd dashboard
   npm install
   ```

2. Siapkan `dashboard/.env.local` (isi sesuai deployment Convex & kunci VPS Anda):
   - `NEXT_PUBLIC_CONVEX_URL`
   - `NEXT_PUBLIC_VPS_PUBLIC_KEY_PEM` *(opsional untuk enkripsi kunci dari browser)*
   - `NEXT_PUBLIC_VPS_KEY_FINGERPRINT`
   - `NEXT_PUBLIC_VPS_KEY_VERSION`

3. Jalankan mode development:

   ```sh
   npm run dev
   ```

   Atau mode production lokal:

   ```sh
   npm run build
   npm run start
   ```

4. Buka **http://localhost:3000/app** di browser (tersedia juga tombol **Buka Demo** untuk pratinjau tanpa login Telegram).

### Troubleshooting Local

- **`EADDRINUSE: address already in use :::3000`**
  Port `3000` sedang dipakai proses lain. Cek dan hentikan prosesnya atau jalankan di port lain:

  ```sh
  lsof -i :3000
  # atau jalankan di port lain:
  npm run dev -- -p 3001
  ```

- **Perintah `npm run dev` gagal di root repo**
  Pastikan Anda berada di dalam folder `dashboard/` (`cd dashboard`).

---

## Menjalankan di VPS

Runtime bot memakai long polling dan tidak memerlukan webhook. Pastikan tidak ada webhook lama yang terpasang pada token bot.

Jika VPS memiliki RAM terbatas (~2 GB), batasi job kompilasi:

```sh
CARGO_BUILD_JOBS=1 cargo build --release
```

Atau gunakan script deploy di `deploy/install_vps.sh`:

```sh
sudo bash deploy/install_vps.sh
sudo systemctl restart blanchealth
sudo systemctl status blanchealth
```

Konfigurasi environment VPS disimpan di `/etc/blanchealth/blanchealth.env` (permission `600`) dengan `DATABASE_PATH=/opt/blanchealth/data/blanchealth.db`. Sebelum pemakaian rutin, pastikan backup database terenkripsi sudah disiapkan.
