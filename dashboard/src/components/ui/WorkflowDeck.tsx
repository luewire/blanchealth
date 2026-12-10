"use client";

import { useState } from "react";
import { Camera, CheckCircle2, LayoutDashboard } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

interface WorkflowStep {
  id: string;
  stepNumber: string;
  title: string;
  summary: string;
  detail: string;
  command: string;
  badge: string;
  icon: "camera" | "confirm" | "dashboard";
}

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    id: "capture",
    stepNumber: "01",
    title: "Kirim foto atau tulis menu",
    summary: "Cukup kirim foto piring atau tulis makananmu langsung di chat BlancHealth Bot.",
    detail:
      "Foto hanya dipakai sebentar untuk menghitung perkiraan nutrisi dan tidak pernah disimpan.",
    command: "nasi, ayam panggang, sayur",
    badge: "Telegram",
    icon: "camera",
  },
  {
    id: "confirm",
    stepNumber: "02",
    title: "Cek perkiraan & konfirmasi",
    summary: "Bot menampilkan perkiraan kalori, protein, karbohidrat, dan lemak sebelum disimpan.",
    detail:
      "Catatan baru masuk ke ringkasan harian setelah kamu membalas ya. Jika tidak dikonfirmasi, akan terhapus otomatis dalam 24 jam.",
    command: "ya",
    badge: "Konfirmasi dulu",
    icon: "confirm",
  },
  {
    id: "track",
    stepNumber: "03",
    title: "Pantau ringkasan & riwayat",
    summary: "Lihat total harian, tren mingguan, target nutrisi, hidrasi, dan data wearable.",
    detail:
      "Gunakan /today atau /week di Telegram, atau buka dashboard web untuk mengatur target dan memantau perkembangan.",
    command: "/today · /week · /ask",
    badge: "Catatan & Dashboard",
    icon: "dashboard",
  },
];

function StepIcon({ icon }: { icon: WorkflowStep["icon"] }) {
  if (icon === "camera") return <Camera size={16} strokeWidth={1.75} aria-hidden="true" />;
  if (icon === "confirm") return <CheckCircle2 size={16} strokeWidth={1.75} aria-hidden="true" />;
  return <LayoutDashboard size={16} strokeWidth={1.75} aria-hidden="true" />;
}

export function WorkflowDeck() {
  const [activeId, setActiveId] = useState<string>(WORKFLOW_STEPS[0].id);
  const active = WORKFLOW_STEPS.find((s) => s.id === activeId) ?? WORKFLOW_STEPS[0];

  return (
    <div className="workflow-deck">
      <div className="workflow-deck__tabs" role="tablist" aria-label="Tahapan kerja BlancHealth">
        {WORKFLOW_STEPS.map((step) => {
          const isSelected = step.id === active.id;
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveId(step.id)}
              className={`workflow-deck__tab ${isSelected ? "workflow-deck__tab--active" : ""}`}
            >
              <span className="workflow-deck__num num">{step.stepNumber}</span>
              <span className="workflow-deck__tab-body">
                <span className="workflow-deck__tab-title">{step.title}</span>
                <span className="workflow-deck__tab-meta">{step.badge}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="workflow-deck__panel" role="tabpanel" aria-label={active.title}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={active.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-1 flex-col justify-between gap-4"
          >
            <div className="workflow-deck__panel-head">
              <span className="workflow-deck__pill">
                <StepIcon icon={active.icon} />
                <span>{active.badge}</span>
              </span>
              <span className="num workflow-deck__step-tag">Langkah {active.stepNumber} / 03</span>
            </div>

            <h3 className="workflow-deck__panel-title">{active.title}</h3>
            <p className="workflow-deck__panel-summary">{active.summary}</p>
            <p className="workflow-deck__panel-detail">{active.detail}</p>

            <div className="workflow-deck__cmd">
              <span className="workflow-deck__cmd-label">Contoh masukan / perintah:</span>
              <code className="cmd-inline">{active.command}</code>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
