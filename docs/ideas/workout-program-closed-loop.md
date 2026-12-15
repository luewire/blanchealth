# One-Pager: Modul Program Olahraga BlancHealth (Hasil /idea-refine Fase 2–3)

> Disusun oleh `synthesizer` dari laporan 01 (wearable), 02 (UX/animasi), 03 (sains) + `implementation_plan.md`. Klaim kode yang dipakai sudah dicek ulang: `src/db/mod.rs:753` (`ORDER BY end_at DESC LIMIT 1`), `convex/dashboard.ts:204` (`.take(14)`), `src/providers/garmin_agg.rs:10` (`#[allow(dead_code)]`).

## 1. Problem Statement (How Might We)

**Bagaimana kita bisa** membantu pengguna BlancHealth di Indonesia yang sudah mencatat makan lewat Telegram agar **tahu harus latihan apa hari ini, dan makan/tidur seperti apa untuk mendukungnya**, memakai data badan dari wearable yang sudah tersambung, **tanpa menambah tab baru, input manual, atau rasa bersalah** saat jadwal bolong?

Masalah nyatanya ("painkiller"): pengguna yang serius membentuk badan sekarang memakai 3 app terpisah (pencatat makan, app gym, app jam), dan tidak ada yang bilang "tidurmu 5 jam dan protein baru 46 g, jadi sesi hari ini begini". Program latihan generik saja hanya "vitamin" karena gratis di mana-mana.

## 2. Klaster Arah & Stress-Test

| | **A. "Beranda Studio" (visual dulu)** | **B. "Satu Loop Tidur–Latih–Makan" (direkomendasikan)** | **C. "Autopilot Wearable"** |
|---|---|---|---|
| Inti | Section Beranda kaya: rencana mingguan, animasi SVG, heatmap otot, panel per mode (Var. UX 1 & 6) | Kartu Beranda ringkas: hari ini + mingguan + animasi inline, **plus satu baris penghubung** tidur → intensitas dan latihan → protein/air; Telegram mengirim pengingat & menerima centang 1-tap (Var. UX 3, 4, 5; Wearable Var. 1 & 4) | Recalibration bus: setiap event wearable otomatis mengubah set, target kalori, protein (Wearable Var. 2) |
| Nilai pengguna | Vitamin. Cantik, tapi sama seperti app workout gratis | **Painkiller.** Hanya BlancHealth yang tahu makanan + tidur + badan sekaligus | Painkiller di atas kertas, tapi data hari ini tidak cukup jujur |
| Kelayakan (kode nyata) | Tinggi: `@bryllim/workout-guide` 288 SVG; token `blanc.tokens.css` | Sedang: butuh Fase 0 dulu (tidur, berat), sisanya pakai tabel/aksi Convex yang ada | **Rendah:** Garmin stub mati, Whoop tanpa workout/steps, CSV tidak masuk SQLite, aktivitas hanya dari Google Health |
| Diferensiasi | Lemah | **Kuat**: loop makan Indonesia + Telegram | Kuat tapi berisiko nocebo & salah hitung (kalori jam error 20–40%) |
| Risiko utama | Bloat di layar 375px; tidak ada alasan kembali | Copy harus disiplin agar kartu tetap ringkas | Target bergoyang tiap hari, kepercayaan hilang |

**Rekomendasi: Arah B.** Animasi dan rencana mingguan (visi user) tetap ada, tetapi nilai jualnya adalah *koneksinya*. Wearable menjadi **patokan yang disaring** (berat rata-rata 7 hari, tidur semalam utuh) dan selalu **menyarankan**, bukan mengubah otomatis. Arah C ditunda sampai data terbukti andal; elemen visual A (heatmap, panel lari) masuk Phase 2.

## 3. Key Assumptions to Validate

| Tingkat | Asumsi | Cara validasi konkret |
|---|---|---|
| 🔴 Must | Data tidur semalam bisa dihitung dengan benar (tidur Subuh terbelah, tidur siang) sebelum ~07:00 WIB | Setelah Fase 0: bandingkan total tidur dari SQLite vs app Fitbit/Whoop untuk 10 pengguna × 7 malam; target selisih ≤ 15 menit pada ≥ 90% malam |
| 🔴 Must | Pengguna mau menyalakan toggle dan membuka kartu ≥ 3×/minggu | Toggle di balik feature flag untuk 20–30 pengguna aktif; ukur aktivasi dan buka kartu/minggu selama 2 minggu |
| 🔴 Must | Penyelesaian sesi bisa ditangkap tanpa logbook (wearable ATAU centang 1-tap di Telegram) | Hitung % sesi terjadwal yang punya sinyal selesai; latihan beban sering tidak terdeteksi jam, jadi centang Telegram wajib ada |
| 🟡 Should | Saran "tidur ≤ 6 jam → opsi versi ringan" diterima tanpa menurunkan motivasi | Tampilkan sebagai pilihan 3-status (Penuh / Ringan / Istirahat); ukur pilihan + survei 1 pertanyaan |
| 🟡 Should | Menghubungkan latihan ke protein (1,6 g/kg dari berat rata-rata) menaikkan asupan protein | Bandingkan rata-rata protein harian 2 minggu sebelum vs sesudah toggle ON |
| 🟡 Should | Pengguna punya alat yang diresepkan (gym / dumbbell / tanpa alat) | Satu pertanyaan saat onboarding; lihat distribusinya |
| 🟢 Might | Animasi inline menaikkan penyelesaian sesi | A/B: kartu dengan vs tanpa animasi (Phase 2) |
| 🟢 Might | Pengguna Garmin/Whoop cukup banyak untuk diprioritaskan | Query jumlah koneksi per provider di Convex/SQLite |

## 4. Phase 0 — Fondasi Data (perbaikan bug, terpisah dari fitur)

Ini bug yang **sudah ada hari ini** dan merusak Beranda/Morning Coach bahkan tanpa fitur workout. Harus selesai sebelum MVP karena loop di Arah B bergantung padanya.

| # | Bug | Bukti | Perbaikan |
|---|---|---|---|
| 0.1 | Segmen tidur `LIMIT 1`: tidur terbelah setelah Subuh/tidur siang menimpa tidur utama | `src/db/mod.rs:753`, `:934` | Jumlahkan semua segmen di jendela malam (mis. 18:00–12:00), abaikan nap (Whoop `nap:true`) |
| 0.2 | Whoop memakai *time in bed* sebagai durasi tidur, tanpa pagination | `whoop.rs` (laporan 01 §1.2) | Pakai `stage_summary` asleep time + ikuti cursor |
| 0.3 | Beranda menampilkan tidur "kemarin" sebagai fallback tanpa label | `DashboardClient.tsx:1021-1030` | Tampilkan "belum sinkron" + tanggal sumber |
| 0.4 | Import CSV/ZIP hanya menulis ke Convex, tidak ke SQLite (bot Telegram tidak melihatnya) | `convex/dashboard.ts:483-597` | Satu jalur tulis (atau sync balik ke VPS) |
| 0.5 | Berat hilang di web setelah 14 hari | `convex/dashboard.ts:204` `.take(14)` | Query "berat terakhir" terpisah + rata-rata 7 hari |
| 0.6 | Whoop membuat baris berat "zombie" harian dari profil statis, membajak `pick_source` | `whoop.rs` `whoop-body-{date}` | Hanya simpan saat nilai profil berubah; prioritas rendah |
| 0.7 | `ExerciseItem` membuang `start_at`/`end_at` dan tipe kanonik | `google_health.rs:1126-1132` | Simpan timestamp + tipe (strength/run/other) |
| 0.8 | Aktivitas (`activity_intensity_daily`) hanya terisi dari Google Health | laporan 01 §1.2 | Untuk MVP: terima secara jujur. UI menampilkan "deteksi otomatis hanya untuk Fitbit/Google Health"; Whoop workout menyusul |

Catatan: target sync hanya Convex → SQLite (one-way). Target protein yang dihitung modul workout **harus ditulis di Convex** agar tidak tertimpa.

## 5. MVP Scope (Phase 1)

**Masuk:**
- Toggle ON/OFF di tab Target + perintah Telegram; OFF = Beranda persis seperti sekarang.
- Onboarding 3 pertanyaan: mode (Hybrid / Otot / Lari), hari tersedia per minggu (2–5), alat (gym / dumbbell / tanpa alat).
- Template program statis berbasis bukti (10–20 set/otot/minggu, RIR bukan %1RM, lari ~80% mudah), di-generate per minggu.
- Section Beranda (di bawah Row 2, tanpa tab baru): strip 7 hari + kartu "Latihan Hari Ini" dengan animasi SVG inline per gerakan (accordion di 375px).
- **Baris penghubung loop** (diferensiasi inti): "Tidur 5j 40m → tersedia versi ringan" (pilihan Penuh/Ringan/Istirahat) dan "Hari latihan: protein 46/99 g, tambah air ~500 ml" (protein 1,6 g/kg dari berat rata-rata 7 hari).
- Penyelesaian: deteksi otomatis dari `exercises_json` (Google Health) + centang 1-tap di web/Telegram.
- Skor konsistensi mingguan ("3/4 sesi"), bukan streak.
- Pengingat pagi di Telegram dengan link `/app?focus=today`.

**Tidak masuk MVP:** heatmap otot, panel visual lari (zona/kadens), Garmin, workout Whoop, penyesuaian dari HRV/recovery, slider protein 2,2 g/kg.

## 6. Not Doing (dan Mengapa)

1. **Tidak mengubah `targetCalories` dari kalori aktivitas jam.** Error wearable 20–40% + *constrained TEE* bisa merusak defisit pengguna.
2. **Tidak memotong set otomatis atau melabeli "kurang pulih".** Risiko nocebo; pengguna tetap memilih.
3. **Tidak membuat logbook gym (kg × rep per set).** Bertentangan dengan filosofi low-friction; Hevy/Strong sudah ada.
4. **Tidak memakai %1RM di UI.** Pengguna umum tidak tahu 1RM mereka; pakai RIR.
5. **Tidak memakai streak yang bisa putus.** Memicu efek "what-the-hell" di minggu ke-2.
6. **Tidak mewajibkan protein dibagi 3–4 kali makan.** Bukti campuran; tidak cocok dengan puasa/IF. Total harian saja.
7. **Tidak membuat tab sidebar baru.** Visi user + dock mobile 5 slot simetris.
8. **Tidak menjanjikan "semua wearable setara" di MVP.** Garmin mati, Whoop parsial; lebih baik jujur di UI.
9. **Tidak memakai 3D/WebGL.** Berat untuk mobile; SVG cukup.

## 7. Open Questions untuk User (maks. 5)

1. Apakah Anda setuju **Phase 0 (perbaikan data tidur/berat) dikerjakan dulu** sebelum fitur workout terlihat, walau ini menunda peluncuran?
2. Untuk MVP, apakah boleh **deteksi otomatis hanya untuk Fitbit/Google Health**, sementara Whoop/Garmin pakai centang 1-tap dulu?
3. Mode mana yang paling penting diluncurkan pertama: **Hybrid, Otot, atau Lari?** (Usul: Otot + Hybrid; Lari menyusul karena asetnya animasinya hanya 1 SVG.)
4. Apakah toggle juga harus bisa dinyalakan dari **Telegram saja** (tanpa pernah buka web)?
5. Saat tidur ≤ 6 jam, Anda lebih suka **opsi pilihan (Penuh/Ringan/Istirahat)** atau cukup **tip teks** tanpa mengubah rencana?

## 8. Roadmap

```mermaid
flowchart LR
  P0["Phase 0: Fondasi Data (bug 0.1–0.7)"] --> P1["Phase 1: MVP Loop (toggle, rencana mingguan, kartu hari ini + animasi, baris penghubung, centang Telegram)"]
  P1 --> P2["Phase 2: Kaya Visual & Provider (heatmap otot, panel lari, workout Whoop, Garmin OAuth)"]
  P2 --> P3["Phase 3: Adaptif (progresi otomatis dari histori, HRV/recovery opt-in, rekomendasi menu Indonesia sore hari)"]
```

| Phase | Isi | Gate untuk lanjut |
|---|---|---|
| 0 | Perbaiki tidur, berat, CSV, timestamp exercise | Validasi tidur ≤ 15 menit selisih pada ≥ 90% malam; berat terakhir selalu tampil |
| 1 | MVP di atas, di balik feature flag | ≥ 50% pengguna uji buka kartu ≥ 3×/minggu selama 2 minggu; ≥ 60% sesi punya sinyal selesai |
| 2 | Visual per mode + perluasan provider | Data penyelesaian & asupan protein naik dibanding baseline |
| 3 | Penyesuaian otomatis (masih opt-in) | Data andal di ≥ 2 provider; tidak ada keluhan "target bergoyang" |
