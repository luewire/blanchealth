"use client";

import { useState, type KeyboardEvent } from "react";

interface SpecRow {
  name: string;
  detail: string;
  note: string;
  previewInput: string;
  previewOutput: string;
  mono?: boolean;
}

const COMMAND_ROWS: SpecRow[] = [
  {
    name: "/today",
    detail: "Ringkasan nutrisi hari ini",
    note: "Asia/Jakarta",
    previewInput: "/today",
    previewOutput:
      "Hari ini: 1.480 / 2.000 kkal · 92 g protein · 164 g karbo · 48 g lemak · 1.650 ml air.",
    mono: true,
  },
  {
    name: "/week",
    detail: "Rekap tujuh hari terakhir",
    note: "7 hari",
    previewInput: "/week",
    previewOutput:
      "Rata-rata 7 hari: 1.840 kkal/hari · 88 g protein · 6 hari aktif mencatat.",
    mono: true,
  },
  {
    name: "/weight <kg>",
    detail: "Catat berat badan manual",
    note: "20 sampai 300 kg",
    previewInput: "/weight 68.4",
    previewOutput:
      "Berat badan 68,4 kg tersimpan untuk hari ini (Asia/Jakarta).",
    mono: true,
  },
  {
    name: "/water <ml>",
    detail: "Tambah asupan minum",
    note: "10 sampai 5.000 ml",
    previewInput: "/water 350",
    previewOutput:
      "+350 ml dicatat. Total hidrasi hari ini: 1.650 / 2.000 ml (82%).",
    mono: true,
  },
  {
    name: "/connect_health",
    detail: "Hubungkan Google Health, Whoop, atau Garmin",
    note: "Izin baca saja",
    previewInput: "/connect_health",
    previewOutput:
      "Tautkan Google Health, Whoop, atau Garmin (hanya izin baca untuk tidur, pemulihan, berat, dan langkah).",
    mono: true,
  },
];

const SPEC_ROWS: SpecRow[] = [
  {
    name: "Pesan teks",
    detail: "Perkiraan nutrisi + ingat porsi favorit",
    note: "Maks 4.000 huruf",
    previewInput: "2 butir telur dadar + nasi putih setengah",
    previewOutput:
      "Memori porsi dipakai → Perkiraan 360 kkal, 18 g protein. Balas ya untuk simpan.",
  },
  {
    name: "Kiriman foto",
    detail: "Langsung dihitung, lalu foto dibuang",
    note: "Maks 8 MB",
    previewInput: "[Foto piring makan siang · 1,4 MB]",
    previewOutput:
      "Foto dianalisis saat itu juga tanpa disimpan ke server setelah perkiraan selesai.",
  },
  {
    name: "Target bawaan",
    detail: "Bawaan akun baru (bisa diubah)",
    note: "2.000 kkal, 100 g, 2.000 ml",
    previewInput: "Pengaturan akun baru",
    previewOutput:
      "Kalori 2.000 kkal · Protein 100 g · Air 2.000 ml. Bisa diubah kapan saja di Dashboard.",
  },
  {
    name: "Data wearable",
    detail: "Berat, tidur, pemulihan, langkah",
    note: "Google Health · Whoop · Garmin",
    previewInput: "Pembaruan berkala (15–60 mnt)",
    previewOutput:
      "Data tidur, langkah, dan berat ditarik otomatis dengan izin baca saja.",
  },
  {
    name: "Laporan otomatis",
    detail: "Rekap pagi dan malam tepat waktu",
    note: "Anti dobel",
    previewInput: "Jadwal harian (WIB)",
    previewOutput:
      "Ringkasan pagi dan laporan malam terkirim otomatis tepat waktu tanpa pernah terkirim ganda.",
  },
];

export function CommandMetricsSwitcher() {
  const [active, setActive] = useState<"commands" | "specs">("commands");
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const rows = active === "commands" ? COMMAND_ROWS : SPEC_ROWS;
  const current = rows[selectedIndex] ?? rows[0];

  function switchTab(next: "commands" | "specs") {
    setActive(next);
    setSelectedIndex(0);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      switchTab(active === "commands" ? "specs" : "commands");
    }
  }

  return (
    <div className="cmd-grid">
      <div className="cmd-side">
        <div className="cmd-side__top">
          <div className="section__head" style={{ marginBottom: 0 }}>
            <h2 id="perintah-heading">Perintah dan aturan pakai</h2>
            <p className="lead section__lead">
              Dipakai langsung dari chat Telegram pribadi. Pilih baris untuk melihat contoh balasannya.
            </p>
          </div>

          <div
            className="seg"
            role="tablist"
            aria-label="Pilih rincian sistem"
            onKeyDown={handleKeyDown}
          >
            <button
              type="button"
              role="tab"
              id="tab-commands"
              aria-selected={active === "commands"}
              aria-controls="panel-commands"
              tabIndex={active === "commands" ? 0 : -1}
              className="seg__btn"
              onClick={() => switchTab("commands")}
            >
              Perintah Telegram
            </button>
            <button
              type="button"
              role="tab"
              id="tab-specs"
              aria-selected={active === "specs"}
              aria-controls="panel-specs"
              tabIndex={active === "specs" ? 0 : -1}
              className="seg__btn"
              onClick={() => switchTab("specs")}
            >
              Aturan &amp; Kapasitas
            </button>
          </div>
        </div>

        <div className="cmd-preview" aria-live="polite">
          <div className="cmd-preview__head">
            <span className="cmd-preview__dot" aria-hidden="true" />
            <span>@blanchealthbot</span>
            <span className="cmd-preview__note num">{current.note}</span>
          </div>
          <div className="cmd-preview__bubble cmd-preview__bubble--in">
            <span className="cmd-preview__who">Masukan</span>
            <code className="cmd-preview__code">{current.previewInput}</code>
          </div>
          <div className="cmd-preview__bubble cmd-preview__bubble--out">
            <span className="cmd-preview__who">Respons</span>
            <p>{current.previewOutput}</p>
          </div>
        </div>
      </div>

      <section
        role="tabpanel"
        id={active === "commands" ? "panel-commands" : "panel-specs"}
        aria-labelledby={active === "commands" ? "tab-commands" : "tab-specs"}
        className="cmd-card"
      >
        <div className="cmd-card__head">
          <span>{active === "commands" ? "Perintah" : "Bagian"}</span>
          <span>{active === "commands" ? "Fungsi" : "Perilaku sistem"}</span>
          <span>{active === "commands" ? "Cakupan" : "Batas"}</span>
        </div>

        <div className="cmd-rows">
          {rows.map((row, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={row.name}
                type="button"
                onClick={() => setSelectedIndex(idx)}
                className={`cmd-row ${isSelected ? "cmd-row--active" : ""}`}
              >
                <span className={`cmd-row__name ${row.mono ? "cmd-inline" : ""}`}>
                  {row.name}
                </span>
                <span className="cmd-row__detail">{row.detail}</span>
                <span className="cmd-row__note num">{row.note}</span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
