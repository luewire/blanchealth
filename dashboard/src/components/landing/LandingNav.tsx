"use client";

import Link from "next/link";
import { useState } from "react";
import { ThemeToggle } from "@/components/kiln/ThemeToggle";
import { TELEGRAM_BOT_URL } from "@/lib/telegram";
import {
  MobileNav,
  MobileNavHeader,
  MobileNavMenu,
  MobileNavToggle,
  NavBody,
  NavItems,
  Navbar,
  NavbarButton,
  NavbarLogo,
} from "@/components/ui/resizable-navbar";

const NAV_ITEMS = [
  { name: "Alur", link: "#alur" },
  { name: "Cara Kerja", link: "#cara-kerja" },
  { name: "Jadwal", link: "#jadwal" },
  { name: "Perintah", link: "#perintah" },
  { name: "Privasi & FAQ", link: "#privasi" },
];

export function LandingNav() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  return (
    <Navbar>
      <NavBody>
        <NavbarLogo />
        <NavItems items={NAV_ITEMS} />
        <div className="relative z-20 flex items-center gap-2.5">
          <ThemeToggle compact />
          <NavbarButton as={Link} href="/app" variant="primary">
            Buka Dashboard
          </NavbarButton>
        </div>
      </NavBody>

      <MobileNav>
        <MobileNavHeader>
          <NavbarLogo />
          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <MobileNavToggle
              isOpen={isMobileMenuOpen}
              onClick={() => setIsMobileMenuOpen((prev) => !prev)}
            />
          </div>
        </MobileNavHeader>

        <MobileNavMenu
          isOpen={isMobileMenuOpen}
          onClose={() => setIsMobileMenuOpen(false)}
        >
          <nav className="flex w-full flex-col gap-1" aria-label="Menu seluler">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.link}
                href={item.link}
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex min-h-11 items-center rounded-[var(--r-sm)] px-3 text-base font-medium text-[var(--color-ink)] no-underline hover:bg-[var(--color-paper-3)]"
              >
                {item.name}
              </Link>
            ))}
          </nav>
          <div className="flex w-full flex-col gap-2.5 pt-2 border-t border-[var(--color-rule)]">
            <NavbarButton
              as={Link}
              href="/app"
              onClick={() => setIsMobileMenuOpen(false)}
              variant="primary"
              className="w-full"
            >
              Buka Dashboard
            </NavbarButton>
            <NavbarButton
              href={TELEGRAM_BOT_URL}
              target="_blank"
              rel="noreferrer"
              onClick={() => setIsMobileMenuOpen(false)}
              variant="secondary"
              className="w-full"
            >
              Mulai di Telegram
            </NavbarButton>
          </div>
        </MobileNavMenu>
      </MobileNav>
    </Navbar>
  );
}
