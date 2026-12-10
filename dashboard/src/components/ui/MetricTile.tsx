"use client";

import React from "react";

export function MetricTile({
  label,
  value,
  meta,
  trailing,
  className = "",
}: {
  label: string;
  value: React.ReactNode;
  meta?: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`bh-well flex items-center justify-between gap-3 ${className}`}
    >
      <div className="min-w-0">
        <div className="text-sm text-muted">{label}</div>
        <div className="mt-2 bh-metric-value text-ink">{value}</div>
        {meta && <div className="mt-1.5 text-xs text-muted">{meta}</div>}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </div>
  );
}
