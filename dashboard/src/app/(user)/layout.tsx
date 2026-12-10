import type { Metadata } from "next";
import { fontVariables, themeInitScript } from "../fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "BlancHealth, catatan kesehatan harian",
  description:
    "Ringkasan nutrisi harian, perangkat wearable, kanal chat, target harian, dan kunci Gemini Anda di BlancHealth.",
};

export default function UserRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="id"
      data-theme="light"
      data-type="software"
      data-radius="soft"
      data-buttons="tonal"
      className={fontVariables}
      suppressHydrationWarning
    >
      <head>
        <meta name="theme-color" content="#f1f1f1" />
        <link
          rel="preconnect"
          href="https://healthy-heron-707.convex.cloud"
          crossOrigin="anonymous"
        />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
