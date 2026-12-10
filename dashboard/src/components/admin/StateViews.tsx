"use client";

import { useState } from "react";

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label="Memuat data">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="skeleton-row" />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  headingLevel = "h2",
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  headingLevel?: "h2" | "h3";
}) {
  const Heading = headingLevel;
  return (
    <div className="state-box" role="status">
      <div className="state-box__copy">
        <Heading className="state-box__title">{title}</Heading>
        <p className="state-box__desc">{description}</p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          className="app-btn app-btn--secondary"
          onClick={onAction}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  headingLevel = "h2",
}: {
  message: string;
  onRetry?: () => void;
  headingLevel?: "h2" | "h3";
}) {
  const Heading = headingLevel;
  return (
    <div className="state-box state-box--error" role="alert">
      <div className="state-box__copy">
        <Heading className="state-box__title">Gagal memuat data</Heading>
        <p className="state-box__desc">{message}</p>
      </div>
      {onRetry && (
        <button
          type="button"
          className="app-btn app-btn--secondary"
          onClick={onRetry}
        >
          Coba lagi
        </button>
      )}
    </div>
  );
}

export function ConfirmAction({
  label,
  confirmLabel,
  busyLabel = "Memproses…",
  variant = "secondary",
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  busyLabel?: string;
  variant?: "secondary" | "danger";
  onConfirm: () => Promise<void> | void;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function handleConfirm() {
    setBusy(true);
    try {
      await onConfirm();
      setArmed(false);
    } finally {
      setBusy(false);
    }
  }

  if (!armed) {
    return (
      <button
        type="button"
        className={`app-btn ${variant === "danger" ? "app-btn--danger" : "app-btn--secondary"}`}
        onClick={() => setArmed(true)}
      >
        {label}
      </button>
    );
  }

  return (
    <span className="toolbar__group">
      <button
        type="button"
        className={`app-btn ${variant === "danger" ? "app-btn--danger" : "app-btn--primary"}`}
        disabled={busy}
        aria-busy={busy}
        onClick={handleConfirm}
      >
        {busy ? busyLabel : confirmLabel}
      </button>
      <button
        type="button"
        className="app-btn app-btn--ghost"
        disabled={busy}
        onClick={() => setArmed(false)}
      >
        Batal
      </button>
    </span>
  );
}

export function StatusTag({ status }: { status: string }) {
  const s = status.toLowerCase();
  let tone = "";
  if (
    s === "connected" ||
    s === "succeeded" ||
    s === "done" ||
    s === "accepted" ||
    s === "valid"
  ) {
    tone = "status-tag--ok";
  } else if (
    s === "pending" ||
    s === "claimed" ||
    s === "processing" ||
    s === "waiting" ||
    s === "verifying"
  ) {
    tone = "status-tag--warn";
  } else if (
    s === "failed" ||
    s === "expired" ||
    s === "dead_letter" ||
    s === "error" ||
    s === "timeout" ||
    s === "invalid" ||
    s === "revoked"
  ) {
    tone = "status-tag--error";
  }
  return <span className={`status-tag ${tone}`}>{status}</span>;
}

export function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay} hari lalu`;
}

export function formatDuration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
}
