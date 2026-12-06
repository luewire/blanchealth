"use client";

import React from "react";

export function SegmentedActions({
  items,
  className = "",
}: {
  items: Array<{
    key: string;
    label: string;
    onClick: () => void;
    active?: boolean;
  }>;
  className?: string;
}) {
  return (
    <div
      role="group"
      className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-rule bg-paper-2 p-1 ${className}`}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={item.onClick}
          className={`min-h-[36px] rounded-lg px-3 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            item.active
              ? "bg-accent text-accent-ink"
              : "text-ink-2 hover:bg-surface hover:text-ink"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
