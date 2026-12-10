import * as React from "react";
import { cn } from "@/lib/utils";

export function Surface({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-card border border-rule bg-paper-2 p-5 sm:p-6 shadow-card",
        className,
      )}
      {...props}
    />
  );
}

export function Well({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-well border border-rule bg-paper p-3.5",
        className,
      )}
      {...props}
    />
  );
}

export function Alert({
  variant = "neutral",
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: "neutral" | "ok" | "warn" | "danger";
}) {
  const tone =
    variant === "ok"
      ? "border-accent/30 bg-accent-soft text-ink"
      : variant === "warn"
        ? "border-warning/35 bg-warning-soft text-ink"
        : variant === "danger"
          ? "border-error/35 bg-error-soft text-error"
          : "border-rule bg-paper-2 text-ink";
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-well border px-3.5 py-2.5 text-sm",
        tone,
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
