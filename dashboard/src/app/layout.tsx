import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BlancHealth — Asisten Kesehatan Pribadi",
  description:
    "Pusat pengaturan BlancHealth: hubungkan perangkat wearable, atur kanal chat, target harian, dan kunci Gemini Anda.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id" data-theme="light" className={inter.variable}>
      <head>
        <link
          rel="preconnect"
          href="https://healthy-heron-707.convex.cloud"
          crossOrigin="anonymous"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
