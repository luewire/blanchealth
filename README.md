# BlancHealth MVP

Bot Telegram berbahasa Indonesia untuk mencatat makanan dari teks atau foto, memperkirakan nutrisi memakai Gemini, lalu menyimpan catatan yang sudah dikonfirmasi ke SQLite. Bot berjalan sebagai proses Rust kecil di VPS dan memakai **long polling**: VPS hanya membuat koneksi HTTPS keluar ke Telegram dan Gemini, jadi tidak perlu domain atau port masuk.

## Alur

```text
Telegram → bot Rust (long polling) → Gemini untuk estimasi → SQLite lokal
                     ↑                              ↓
                     └──────── balasan Telegram ────┘
```

## Cakupan MVP

- `/start`, `/privacy`, `/help`, `/whoami`, `/agree`, `/today`, `/week`, `/memory`, `/weight`, `/water`, `/connect_health`, `/sync_health`, `/disconnect_health`, `/ask`, `/daily_report`, `/cancel`, `/delete_data`.
- Morning Coach hybrid (cek mulai 05:00 WIB dan langsung kirim jika `sleep_records` sudah tersinkron, atau fallback 07:00 WIB) dan laporan harian otomatis (`/daily_report`, default 21:00 WIB) dengan *idempotency log* di SQLite.
- Integrasi opsional Google Health API v4 (`/connect_health`, `/sync_health`) untuk sinkronisasi berat badan (mis. Fitbit Aria Air), tidur, dan langkah.
- Food memory otomatis dari riwayat makanan yang sering dikonfirmasi (`/memory`).
- Tanya jawab nutrisi berbasis data SQLite (`/ask <pertanyaan>` atau pesan pertanyaan langsung).
- Akses pribadi memakai allowlist ID Telegram.
- Data makanan hanya disimpan setelah persetujuan dan konfirmasi hasil AI; catatan `pending` yang tidak dikonfirmasi lebih dari 24 jam dibersihkan otomatis.
- Setelah konfirmasi simpan, ringkasan total nutrisi hari berjalan langsung ditampilkan.
- Foto diproses sementara di memori dan tidak disimpan ke SQLite.
- SQLite diaktifkan dengan foreign keys dan WAL; database diberi permission privat di sistem Unix.
- Gemini hanya menerima masukan yang dibutuhkan untuk estimasi makanan. Bot tidak membuat diagnosis.

Fitbit, insight otomatis pagi, target gizi, dashboard, dan penggunaan publik belum termasuk MVP ini.

## Menyiapkan bot

Gunakan bot **khusus BlancHealth** yang dibuat lewat `@BotFather`; jangan gunakan token bot trading. Chat bot Telegram bukan Secret Chat dan tidak memakai enkripsi end-to-end Secret Chats. Foto/teks diproses oleh Telegram dan Gemini. Hindari mengirim informasi darurat atau data yang tidak ingin dikirim ke penyedia tersebut.

1. Pasang Rust stable 1.94 atau lebih baru, lalu siapkan konfigurasi:

   ```sh
   cp .env.example .env
   ```

2. Isi `.env` secara lokal. Jangan commit file ini atau mengirim rahasia ke chat:

   - `TELEGRAM_BOT_TOKEN` dari BotFather.
   - `ALLOWED_TELEGRAM_USERS` — ID numerik Telegram yang boleh memakai bot, dipisahkan koma. Bot bisa dijalankan sementara tanpa ID; kirim `/whoami` untuk mendapatkan ID, lalu masukkan ke allowlist dan restart.
   - `GEMINI_API_KEY` dari Google AI Studio.
   - `GEMINI_MODEL` — nama model Gemini yang tersedia pada akunmu.
   - `DATABASE_PATH` — default `./data/blanchealth.db`.
   - *(Opsional)* `GOOGLE_HEALTH_CLIENT_ID`, `GOOGLE_HEALTH_CLIENT_SECRET`, `GOOGLE_HEALTH_REDIRECT_URI` (default `http://localhost`) — untuk menghubungkan Google Health API / Fitbit via `/connect_health`.

3. Jalankan untuk pengembangan:

   ```sh
   cargo run
   ```

4. Setelah bot menjawab `/whoami`, isi allowlist, restart bot, kirim `/start`, baca `/privacy`, lalu kirim `/agree`.

Kiriman foto atau teks makanan, misalnya `nasi, ayam panggang, sayur`. BlancHealth meminta konfirmasi sebelum menyimpan estimasi. Gunakan `/today` untuk ringkasan hari ini, `/week` untuk ringkasan 7 hari terakhir, dan `/delete_data` untuk menghapus profil serta catatan BlancHealth.

## Menjalankan di VPS

Runtime memakai long polling dan tidak memerlukan webhook. Telegram bot hanya boleh memakai satu mode penerimaan update pada satu waktu. Gunakan token khusus BlancHealth dan pastikan tidak ada webhook lama yang terpasang pada token itu.

Jika VPS memiliki RAM terbatas (~2 GB) dan juga menjalankan layanan lain, sebaiknya lakukan kompilasi binary release di luar VPS (atau gunakan `CARGO_BUILD_JOBS=1 cargo build --release` hanya jika RAM bebas mencukupi):

```sh
CARGO_BUILD_JOBS=1 cargo build --release
```

Salin `deploy/blanchealth.service` ke `/etc/systemd/system/blanchealth.service`. Buat akun layanan khusus `blanchealth`, direktori `/opt/blanchealth` dan `/opt/blanchealth/data`, serta file rahasia `/etc/blanchealth/blanchealth.env` dengan permission `600`. Salin binary release ke `/opt/blanchealth/blanchealth`, lalu sesuaikan kepemilikan direktori dan file ke akun `blanchealth`.

Isi file rahasia dengan `TELEGRAM_BOT_TOKEN`, `ALLOWED_TELEGRAM_USERS`, `GEMINI_API_KEY`, `GEMINI_MODEL`, dan `DATABASE_PATH=/opt/blanchealth/data/blanchealth.db`. Aktifkan service:

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now blanchealth
sudo systemctl status blanchealth
```

MVP ini dibuat untuk satu instance agar hanya ada satu long-polling consumer. Sebelum pemakaian rutin, pastikan backup database terenkripsi dan pemulihan backup sudah disiapkan.
