import type { Metadata } from "next";
import Script from "next/script";
import { fontVariables, themeInitScript } from "../fonts";
import "./landing.css";

export const metadata: Metadata = {
  title: "BlancHealth, catat makanan lewat foto Telegram",
  description:
    "Asisten catatan makan pribadi di Telegram. Kirim foto makanan, cek perkiraan kalori, dan pantau perkembangan harian dari Google Health, Whoop, atau Garmin.",
};

const slotsInitScript = `
window.hallmarkSlots = function(m) {
  for (var k in m) {
    if (!Object.prototype.hasOwnProperty.call(m, k)) continue;
    var v = m[k];
    var s = document.querySelector('[data-slot="' + k + '"]');
    if (!s) continue;
    var im = new Image();
    im.src = typeof v === 'string' ? v : v.src;
    im.alt = (typeof v === 'object' && v.alt) || s.dataset.alt || '';
    var old = s.querySelectorAll(':scope > img');
    for (var i = 0; i < old.length; i++) old[i].remove();
    s.prepend(im);
  }
};
document.querySelectorAll('[data-slot] img').forEach(function(i) {
  if (i.complete && !i.naturalWidth) i.remove();
  else i.addEventListener('error', function() { i.remove(); }, { once: true });
});
`;

export default function MarketingLayout({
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
        <meta name="site-kind" content="software" />
        <meta name="page-type" content="software" />
        <meta name="theme-color" content="#f1f1f1" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Langsung ke isi utama
        </a>
        {children}
        <Script id="hallmark-slots" strategy="afterInteractive">
          {slotsInitScript}
        </Script>
      </body>
    </html>
  );
}
