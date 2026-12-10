/**
 * Konfigurasi tautan BlancHealth Bot di Telegram.
 *
 * Isi `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` di `dashboard/.env.local`
 * (tanpa awalan `@`, misalnya `blanchealthbot`). Jika belum diisi,
 * nilai bawaan jatuh ke `"blanchealthbot"` agar tautan tetap dapat diuji.
 */
const RAW_BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME?.trim();

export const TELEGRAM_BOT_CONFIGURED = Boolean(RAW_BOT_USERNAME);

export const TELEGRAM_BOT_USERNAME = (RAW_BOT_USERNAME || "blanchealthbot").replace(
  /^@+/,
  "",
);

export const TELEGRAM_BOT_HANDLE = `@${TELEGRAM_BOT_USERNAME}`;

/** Tautan langsung ke chat bot (bekerja di aplikasi Telegram mobile & desktop). */
export const TELEGRAM_BOT_URL = `https://t.me/${TELEGRAM_BOT_USERNAME}`;

/** Tautan cadangan untuk membuka chat bot melalui Telegram Web. */
export const TELEGRAM_WEB_URL = `https://web.telegram.org/k/#@${TELEGRAM_BOT_USERNAME}`;
