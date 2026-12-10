import type { Metadata } from "next";
import { fontVariables, themeInitScript } from "../fonts";
import "./admin.css";

export const metadata: Metadata = {
  title: "Admin BlancHealth",
  description:
    "Konsol operasional BlancHealth untuk pengguna, undangan beta, antrean worker, dan integrasi wearable.",
};

export default function AdminRootLayout({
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
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Langsung ke konten admin
        </a>
        {children}
      </body>
    </html>
  );
}
