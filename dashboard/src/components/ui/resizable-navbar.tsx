"use client";
import { cn } from "@/lib/utils";
import { Menu, X } from "lucide-react";
import {
  motion,
  AnimatePresence,
  useScroll,
  useMotionValueEvent,
} from "motion/react";
import Link from "next/link";
import React, { useState } from "react";
import { BrandMark } from "@/components/BrandMark";


interface NavbarProps {
  children: React.ReactNode;
  className?: string;
}

interface NavBodyProps {
  children: React.ReactNode;
  className?: string;
  visible?: boolean;
}

interface NavItemsProps {
  items: {
    name: string;
    link: string;
  }[];
  className?: string;
  onItemClick?: () => void;
}

interface MobileNavProps {
  children: React.ReactNode;
  className?: string;
  visible?: boolean;
}

interface MobileNavHeaderProps {
  children: React.ReactNode;
  className?: string;
}

interface MobileNavMenuProps {
  children: React.ReactNode;
  className?: string;
  isOpen: boolean;
  onClose: () => void;
}

export const Navbar = ({ children, className }: NavbarProps) => {
  const { scrollY } = useScroll();
  const [visible, setVisible] = useState<boolean>(false);

  useMotionValueEvent(scrollY, "change", (latest) => {
    if (latest > 80) {
      setVisible(true);
    } else {
      setVisible(false);
    }
  });

  return (
    <motion.header
      className={cn(
        "sticky inset-x-0 top-0 z-[var(--z-sticky-nav)] w-full border-b border-transparent transition-colors",
        !visible && "bg-[var(--color-paper)] border-[var(--color-rule)]",
        className,
      )}
    >
      {React.Children.map(children, (child) =>
        React.isValidElement(child)
          ? React.cloneElement(
              child as React.ReactElement<{ visible?: boolean }>,
              { visible },
            )
          : child,
      )}
    </motion.header>
  );
};

export const NavBody = ({ children, className, visible }: NavBodyProps) => {
  return (
    <motion.div
      animate={{
        backdropFilter: visible ? "blur(12px)" : "none",
        boxShadow: visible ? "var(--shadow-pop)" : "none",
        width: visible
          ? "min(92%, 960px)"
          : "min(calc(100% - 2 * var(--gutter, 80px)), 1280px)",
        y: visible ? 14 : 0,
      }}
      transition={{
        type: "spring",
        stiffness: 220,
        damping: 36,
      }}
      className={cn(
        "relative z-[60] mx-auto hidden w-full max-w-[1280px] flex-row items-center justify-between self-start rounded-full py-2.5 lg:flex",
        visible
          ? "border border-[var(--color-rule-strong)] bg-[color-mix(in_oklab,var(--color-paper-2)_88%,transparent)] px-5"
          : "bg-transparent px-0 py-3",
        className,
      )}
    >
      {children}
    </motion.div>
  );
};

export const NavItems = ({ items, className, onItemClick }: NavItemsProps) => {
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <motion.nav
      aria-label="Navigasi utama"
      onMouseLeave={() => setHovered(null)}
      className={cn(
        "hidden flex-1 flex-row items-center justify-center space-x-1 text-sm font-medium lg:flex",
        className,
      )}
    >
      {items.map((item, idx) => (
        <Link
          onMouseEnter={() => setHovered(idx)}
          onClick={onItemClick}
          className="relative px-3.5 py-2 text-[var(--color-ink-2)] transition-colors hover:text-[var(--color-ink)] no-underline whitespace-nowrap"
          key={`link-${idx}`}
          href={item.link}
        >
          {hovered === idx && (
            <motion.div
              layoutId="hovered"
              className="absolute inset-0 h-full w-full rounded-full bg-[var(--color-paper-3)]"
            />
          )}
          <span className="relative z-20">{item.name}</span>
        </Link>
      ))}
    </motion.nav>
  );
};

export const MobileNav = ({ children, className, visible }: MobileNavProps) => {
  return (
    <motion.div
      animate={{
        backdropFilter: visible ? "blur(12px)" : "none",
        boxShadow: visible ? "var(--shadow-pop)" : "none",
        width: visible ? "94%" : "100%",
        paddingRight: visible ? "14px" : "16px",
        paddingLeft: visible ? "14px" : "16px",
        borderRadius: visible ? "14px" : "0px",
        y: visible ? 10 : 0,
      }}
      transition={{
        type: "spring",
        stiffness: 220,
        damping: 36,
      }}
      className={cn(
        "relative z-50 mx-auto flex w-full flex-col items-center justify-between py-3 lg:hidden",
        visible &&
          "border border-[var(--color-rule-strong)] bg-[color-mix(in_oklab,var(--color-paper-2)_90%,transparent)]",
        className,
      )}
    >
      {children}
    </motion.div>
  );
};

export const MobileNavHeader = ({
  children,
  className,
}: MobileNavHeaderProps) => {
  return (
    <div
      className={cn(
        "flex w-full flex-row items-center justify-between",
        className,
      )}
    >
      {children}
    </div>
  );
};

export const MobileNavMenu = ({
  children,
  className,
  isOpen,
  onClose,
}: MobileNavMenuProps) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, y: -8, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.98 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={cn(
            "absolute inset-x-0 top-16 z-50 flex w-full flex-col items-start justify-start gap-4 rounded-[var(--r-md)] border border-[var(--color-rule-strong)] bg-[var(--color-paper-2)] px-5 py-6 shadow-[var(--shadow-pop)]",
            className,
          )}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const MobileNavToggle = ({
  isOpen,
  onClick,
}: {
  isOpen: boolean;
  onClick: () => void;
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={isOpen}
      aria-label={isOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
      className="inline-flex size-10 items-center justify-center rounded-[var(--r-sm)] text-[var(--color-ink)] hover:bg-[var(--color-paper-3)]"
    >
      {isOpen ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
    </button>
  );
};

export const NavbarLogo = () => {
  return (
    <Link
      href="/?landing=1"
      className="relative z-20 flex items-center gap-2.5 px-1 py-1 text-lg font-medium tracking-tight text-[var(--color-ink)] no-underline whitespace-nowrap"
    >
      <BrandMark size={20} />
      <span>BlancHealth</span>
    </Link>
  );
};

export const NavbarButton = ({
  href,
  as: Tag = "a",
  children,
  className,
  variant = "primary",
  ...props
}: {
  href?: string;
  as?: React.ElementType;
  children: React.ReactNode;
  className?: string;
  variant?: "primary" | "secondary" | "dark" | "gradient";
} & (
  | React.ComponentPropsWithoutRef<"a">
  | React.ComponentPropsWithoutRef<"button">
)) => {
  const baseStyles =
    "inline-flex items-center justify-center px-4 py-2 min-h-[40px] rounded-[var(--r-btn)] text-sm font-medium relative cursor-pointer hover:-translate-y-0.5 active:translate-y-px transition duration-150 text-center no-underline whitespace-nowrap";

  const variantStyles = {
    primary:
      "bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)]",
    secondary:
      "bg-[var(--color-paper-3)] text-[var(--color-ink)] hover:bg-[var(--color-accent-soft)]",
    dark: "bg-[var(--color-ink)] text-[var(--color-paper)]",
    gradient:
      "bg-[var(--color-accent)] text-[var(--color-accent-ink)]",
  };

  return (
    <Tag
      href={href || undefined}
      className={cn(baseStyles, variantStyles[variant], className)}
      {...props}
    >
      {children}
    </Tag>
  );
};
