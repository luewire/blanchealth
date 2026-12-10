"use client";

import { Check, Copy, ExternalLink, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  TELEGRAM_BOT_HANDLE,
  TELEGRAM_BOT_URL,
  TELEGRAM_WEB_URL,
} from "@/lib/telegram";

export function TelegramActionRow({
  showSecondaryDashboard = true,
  helperText = "Buka chat bot, tekan Start lalu setujui pesan awal (/start), kemudian kirim foto atau teks makananmu.",
}: {
  showSecondaryDashboard?: boolean;
  helperText?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopyHandle() {
    try {
      await navigator.clipboard.writeText(TELEGRAM_BOT_HANDLE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="tg-actions">
      <div className="hero__actions">
        <a
          href={TELEGRAM_BOT_URL}
          target="_blank"
          rel="noreferrer"
          className="btn btn--primary"
        >
          <Send size={16} strokeWidth={1.75} aria-hidden="true" />
          <span>Mulai di Telegram</span>
        </a>
        {showSecondaryDashboard && (
          <Link href="/app" className="btn btn--secondary">
            Buka Dashboard
          </Link>
        )}
      </div>

      <div className="tg-fallback">
        <button
          type="button"
          onClick={handleCopyHandle}
          className="tg-fallback__btn"
        >
          {copied ? (
            <Check size={14} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Copy size={14} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>
            {copied
              ? `Disalin: ${TELEGRAM_BOT_HANDLE}`
              : `Salin ${TELEGRAM_BOT_HANDLE}`}
          </span>
        </button>

        <span className="tg-fallback__sep" aria-hidden="true">
          ·
        </span>

        <a
          href={TELEGRAM_WEB_URL}
          target="_blank"
          rel="noreferrer"
          className="tg-fallback__link"
        >
          <span>Buka Telegram Web</span>
          <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />
        </a>
      </div>

      {helperText && <p className="tg-helper">{helperText}</p>}
    </div>
  );
}
