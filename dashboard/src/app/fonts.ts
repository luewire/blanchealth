import { Geist, Geist_Mono } from "next/font/google";

export const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist",
  display: "swap",
});

export const geistMono = Geist_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-geist-mono",
  display: "swap",
});

export const fontVariables = `${geist.variable} ${geistMono.variable}`;

/** Runs before paint: applies the saved theme (light by default) and marks JS as available. */
export const themeInitScript = `
(function(){
  try {
    document.documentElement.classList.add('js');
    var t = localStorage.getItem('blanchealth_theme');
    if (t === 'light' || t === 'dark') {
      document.documentElement.setAttribute('data-theme', t);
    }
  } catch (e) {}
})();
`;

export const THEME_STORAGE_KEY = "blanchealth_theme";
