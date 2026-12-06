import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="bh-main space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-5">
        <div>
          <h1 className="text-2xl font-semibold text-ink">
            Kebijakan Privasi BlancHealth
          </h1>
          <p className="text-sm text-muted">
            Beta tertutup, mengacu pada UU PDP (UU No. 27/2022)
          </p>
        </div>
        <Link href="/" className="bh-btn">
          Kembali ke Dashboard
        </Link>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        <article className="bh-card space-y-2">
          <h2 className="text-base font-semibold text-ink">
            1. Data mentah tersimpan lokal di VPS
          </h2>
          <p className="text-sm text-ink-2">
            Catatan makanan detail, riwayat berat badan, tidur, langkah, hidrasi,
            dan token OAuth wearable disimpan di database SQLite pada VPS
            worker. Token OAuth dan API key dienkripsi per kolom menggunakan
            AEAD (ChaCha20-Poly1305). Dashboard dan Convex hanya menyimpan
            ringkasan harian agregat untuk menampilkan grafik.
          </p>
        </article>

        <article className="bh-card space-y-2">
          <h2 className="text-base font-semibold text-ink">
            2. Transit pesan kanal chat
          </h2>
          <p className="text-sm text-ink-2">
            Telegram memakai long polling langsung dari VPS sehingga teks
            makanan tidak melewati server dashboard atau Convex. WhatsApp dan
            LINE masuk melalui webhook Convex lalu dihapus segera setelah
            diproses VPS, dengan TTL maksimum 1 jam sebagai pengaman.
          </p>
        </article>

        <article className="bh-card space-y-2">
          <h2 className="text-base font-semibold text-ink">
            3. Gemini API key (Bring Your Own Key)
          </h2>
          <p className="text-sm text-ink-2">
            Key dienkripsi di browser dengan public key VPS sebelum dikirim.
            Dashboard dan Convex hanya menyimpan ciphertext dan bentuk tersamar.
            Ketentuan pemakaian data oleh Google mengikuti Terms of Service
            Google Gemini pada akun API key Anda.
          </p>
        </article>

        <article className="bh-card space-y-2">
          <h2 className="text-base font-semibold text-ink">
            4. Backup terenkripsi dan penghapusan data
          </h2>
          <p className="text-sm text-ink-2">
            Backup SQLite dienkripsi dengan kunci terpisah dan disimpan dengan
            masa retensi maksimum 30 hari. Perintah /delete_data atau tombol
            Hapus Data menghapus catatan Anda di SQLite VPS dan ringkasan di
            Convex; salinan backup terhapus setelah masa retensi 30 hari.
          </p>
        </article>
      </section>
    </main>
  );
}
