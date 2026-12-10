"use client";

import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

interface FaqItem {
  q: string;
  a: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    q: "Apa yang terjadi setelah saya menekan Mulai di Telegram?",
    a: "Aplikasi Telegram akan membuka chat dengan bot BlancHealth. Tekan Start (/start), baca ringkasan privasi lalu pilih Setuju & Mulai, setelah itu kamu bisa langsung mengirim foto piring atau teks menu makanan.",
  },
  {
    q: "Apakah foto makanan saya disimpan di server?",
    a: "Tidak. Foto hanya dipakai sebentar untuk menghitung perkiraan nutrisi lalu langsung dibuang. Hanya catatan teks yang kamu setujui dengan balasan ya yang disimpan di akunmu.",
  },
  {
    q: "Bagaimana jika perkiraan porsinya kurang pas?",
    a: "Sebelum membalas ya, kamu bisa mengirim koreksi langsung di chat atau memakai perintah /memory untuk menyimpan porsi langganan agar perkiraan berikutnya lebih sesuai.",
  },
  {
    q: "Apakah data Google Health, Whoop, dan Garmin otomatis tersinkron?",
    a: "Sinkronisasi wearable bersifat pilihan dan baru berjalan setelah kamu menautkan akun lewat perintah /connect_health di Telegram atau dari tab Perangkat di Dashboard (izin baca saja).",
  },
  {
    q: "Bagaimana cara menghapus seluruh data saya?",
    a: "Kirim perintah /delete_data di chat Telegram atau gunakan tombol hapus akun di halaman Akun pada Dashboard. Seluruh profil dan riwayat catatan makanmu akan terhapus.",
  },
];

export function FaqAccordion() {
  const [openIndex, setOpenIndex] = useState<number>(0);

  return (
    <div className="faq-card" aria-label="Pertanyaan umum BlancHealth">
      {FAQ_ITEMS.map((item, idx) => {
        const isOpen = openIndex === idx;
        return (
          <div
            key={item.q}
            className={`faq-item ${isOpen ? "faq-item--open" : ""}`}
          >
            <button
              type="button"
              className="faq-trigger"
              aria-expanded={isOpen}
              onClick={() => setOpenIndex(isOpen ? -1 : idx)}
            >
              <span>{item.q}</span>
              <ChevronDown
                size={16}
                strokeWidth={1.75}
                aria-hidden="true"
                className="faq-chev"
              />
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <p className="faq-answer">{item.a}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
