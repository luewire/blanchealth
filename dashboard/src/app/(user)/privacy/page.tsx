import {
  ArrowLeft,
  Database,
  KeyRound,
  MessageSquare,
  Send,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { ThemeToggle } from "@/components/kiln/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Surface } from "@/components/ui/surface";
import { TELEGRAM_BOT_URL } from "@/lib/telegram";

const PRIVACY_SECTIONS = [
  {
    num: "01",
    Icon: Database,
    title: "Data mentah tersimpan lokal di VPS",
    body: "Catatan makanan detail, riwayat berat badan, tidur, langkah, hidrasi, dan token OAuth wearable disimpan di database SQLite pada VPS worker. Token OAuth dan API key dienkripsi per kolom menggunakan AEAD (ChaCha20-Poly1305). Dashboard dan Convex hanya menyimpan ringkasan harian agregat untuk menampilkan grafik.",
  },
  {
    num: "02",
    Icon: MessageSquare,
    title: "Transit pesan kanal chat",
    body: "Telegram memakai long polling langsung dari VPS sehingga teks makanan tidak melewati server dashboard atau Convex. WhatsApp dan LINE masuk melalui webhook Convex lalu dihapus segera setelah diproses VPS, dengan TTL maksimum 1 jam sebagai pengaman.",
  },
  {
    num: "03",
    Icon: KeyRound,
    title: "Gemini API key (Bring Your Own Key)",
    body: "Key dienkripsi di browser dengan public key VPS sebelum dikirim. Dashboard dan Convex hanya menyimpan ciphertext dan bentuk tersamar. Ketentuan pemakaian data oleh Google mengikuti Terms of Service Google Gemini pada akun API key Anda.",
  },
  {
    num: "04",
    Icon: Trash2,
    title: "Backup terenkripsi dan penghapusan data",
    body: "Backup SQLite dienkripsi dengan kunci terpisah dan disimpan dengan masa retensi maksimum 30 hari. Perintah /delete_data atau tombol Hapus Data menghapus catatan Anda di SQLite VPS dan ringkasan di Convex; salinan backup terhapus setelah masa retensi 30 hari.",
  },
];

export default function PrivacyPage() {
  return (
    <div className="min-h-dvh flex flex-col bg-paper text-ink">
      <header className="sticky top-0 z-sticky-nav border-b border-rule bg-paper">
        <div className="mx-auto flex min-h-14 max-w-[var(--container)] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link
            href="/?landing=1"
            className="flex items-center gap-2.5 font-semibold text-ink no-underline tracking-tight"
          >
            <BrandMark size={20} />
            <span>BlancHealth</span>
          </Link>

          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Button variant="ghost" size="sm" asChild>
              <Link href="/?landing=1">Beranda</Link>
            </Button>
            <Button variant="secondary" size="sm" asChild>
              <Link href="/app">
                <ArrowLeft className="size-3.5" />
                <span>Dashboard</span>
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="bh-main flex-1 space-y-8">
        <section className="flex flex-wrap items-end justify-between gap-6 border-b border-rule pb-6">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-xs font-medium text-ink">
              <ShieldCheck className="size-3.5 text-accent" />
              <span>Mengacu pada UU PDP (UU No. 27/2022)</span>
            </span>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-ink">
              Kebijakan Privasi BlancHealth
            </h1>
            <p className="max-w-2xl text-sm sm:text-base text-ink-2 leading-relaxed">
              Ringkasan teknis bagaimana catatan makanan, foto, kunci Gemini, dan data wearable diproses, dienkripsi, serta dihapus sesuai kendali Anda.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-paper-3 px-3 py-1 text-xs font-medium text-ink-2">
              AEAD ChaCha20-Poly1305
            </span>
            <span className="rounded-full bg-paper-3 px-3 py-1 text-xs font-medium text-ink-2">
              Retensi backup maks 30 hari
            </span>
          </div>
        </section>

        <section className="grid gap-5 md:grid-cols-2" aria-label="Poin kebijakan privasi">
          {PRIVACY_SECTIONS.map((item) => {
            const Icon = item.Icon;
            return (
              <Surface key={item.num} className="flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-accent">
                      <span className="inline-flex size-7 items-center justify-center rounded-[var(--r-sm)] bg-accent-soft">
                        {item.num}
                      </span>
                    </span>
                    <Icon className="size-4 text-muted" strokeWidth={1.6} aria-hidden="true" />
                  </div>
                  <h2 className="text-base font-semibold text-ink">
                    {item.title}
                  </h2>
                  <p className="text-sm text-ink-2 leading-relaxed">
                    {item.body}
                  </p>
                </div>
              </Surface>
            );
          })}
        </section>

        <Surface className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-ink">
              Kendali penghapusan &amp; akun
            </h2>
            <p className="text-sm text-ink-2">
              Hapus seluruh catatan kapan saja dengan mengirim <code className="font-mono text-xs">/delete_data</code> di Telegram atau dari tab Akun di Dashboard.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button variant="default" asChild>
              <a href={TELEGRAM_BOT_URL} target="_blank" rel="noreferrer">
                <Send className="size-4" />
                <span>Buka Bot Telegram</span>
              </a>
            </Button>
            <Button variant="secondary" asChild>
              <Link href="/app?tab=akun">Kelola di Dashboard</Link>
            </Button>
          </div>
        </Surface>
      </main>
    </div>
  );
}
