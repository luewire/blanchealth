"use client";

import { fmtID } from "@/lib/utils";

export function ProgressRing({
  label,
  value,
  target,
  unit,
  colorVar,
}: {
  label: string;
  value: number;
  target: number;
  unit: string;
  colorVar: string;
}) {
  const safeTarget = Math.max(1, target);
  const pct = Math.min(100, Math.round((value / safeTarget) * 100));
  const r = 38;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;

  return (
    <div className="flex items-center gap-4 rounded-card border border-rule bg-paper-2 p-4 shadow-card">
      <svg
        width="92"
        height="92"
        viewBox="0 0 92 92"
        role="img"
        aria-label={`${label}: ${fmtID(Math.round(value))} dari ${fmtID(target)} ${unit} (${pct}%)`}
        className="shrink-0"
      >
        <circle
          cx="46"
          cy="46"
          r={r}
          fill="none"
          strokeWidth="8"
          stroke="var(--data-track)"
        />
        <circle
          cx="46"
          cy="46"
          r={r}
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          stroke={colorVar}
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform="rotate(-90 46 46)"
          className="transition-[stroke-dashoffset] duration-300 ease-out"
        />
        <text
          x="46"
          y="50"
          textAnchor="middle"
          fill="var(--color-ink)"
          fontSize="14"
          fontWeight="600"
          className="font-mono bh-num"
        >
          {pct}%
        </text>
      </svg>
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-2">{label}</div>
        <div className="mt-1 text-2xl font-semibold text-ink bh-figure">
          {fmtID(Math.round(value))}
        </div>
        <div className="text-xs text-muted bh-num">
          dari {fmtID(target)} {unit}
        </div>
      </div>
    </div>
  );
}

export function Sparkline({
  values,
  label,
}: {
  values: number[];
  label: string;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.1, max - min);
  const w = 112;
  const h = 34;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (w - 8) + 4;
    const y = h - 5 - ((v - min) / span) * (h - 10);
    return { x, y };
  });
  const points = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label={label}
      className="shrink-0"
    >
      <polyline
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
      <circle cx={last.x} cy={last.y} r="3" fill="var(--color-accent)" />
    </svg>
  );
}

export function CalorieBarChart({
  days,
  target,
}: {
  days: Array<{ date: string; calories: number }>;
  target: number;
}) {
  if (days.length === 0) {
    return (
      <p className="py-8 text-sm text-muted">
        Belum ada data kalori 7 hari terakhir.
      </p>
    );
  }

  const maxVal = Math.max(target * 1.15, ...days.map((d) => d.calories), 100);
  const h = 156;
  const topPad = 14;
  const baseLine = h - 22;
  const chartH = baseLine - topPad;
  const targetY = baseLine - Math.round((target / maxVal) * chartH);
  const colW = 64;
  const totalW = days.length * colW;

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${totalW} ${h}`}
        className="w-full h-44"
        role="img"
        aria-label={`Grafik batang kalori 7 hari dengan target ${fmtID(target)} kkal`}
      >
        <line
          x1="0"
          y1={baseLine}
          x2={totalW}
          y2={baseLine}
          stroke="var(--color-rule-strong)"
          strokeWidth="1"
        />
        <line
          x1="0"
          y1={targetY}
          x2={totalW}
          y2={targetY}
          stroke="var(--color-muted)"
          strokeDasharray="3 4"
          strokeWidth="1"
        />
        {days.map((d, i) => {
          const isToday = i === days.length - 1;
          const overTarget = d.calories > target;
          const barH =
            d.calories > 0
              ? Math.max(4, Math.round((d.calories / maxVal) * chartH))
              : 0;
          const x = i * colW + 16;
          const y = baseLine - barH;
          return (
            <g key={d.date}>
              <title>{`${d.date}: ${fmtID(Math.round(d.calories))} kkal`}</title>
              {barH > 0 ? (
                <rect
                  x={x}
                  y={y}
                  width="32"
                  height={barH}
                  rx="4"
                  fill={
                    isToday
                      ? "var(--color-accent)"
                      : overTarget
                        ? "var(--data-fat)"
                        : "var(--color-ink)"
                  }
                  opacity={isToday ? 1 : overTarget ? 0.85 : 0.22}
                />
              ) : (
                <rect
                  x={x}
                  y={baseLine - 2}
                  width="32"
                  height="2"
                  rx="1"
                  fill="var(--data-track)"
                />
              )}
              <text
                x={x + 16}
                y={h - 5}
                textAnchor="middle"
                fill={isToday ? "var(--color-ink)" : "var(--color-muted)"}
                fontWeight={isToday ? "600" : "400"}
                fontSize="11"
                className="font-mono bh-num"
              >
                {d.date.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Garis putus-putus: target {fmtID(target)} kkal</span>
        <span className="inline-flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-[2px] bg-accent" />
            <span>Hari ini</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-[2px] bg-fat" />
            <span>Melebihi target</span>
          </span>
        </span>
      </div>
    </div>
  );
}

export function MeterBar({
  label,
  value,
  target,
  unit,
  color = "var(--color-accent)",
}: {
  label: string;
  value: number;
  target: number;
  unit: string;
  color?: string;
}) {
  const safeTarget = Math.max(1, target);
  const pct = Math.min(100, Math.round((value / safeTarget) * 100));

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-ink-2">{label}</span>
        <span className="font-mono text-xs text-ink bh-num">
          {fmtID(Math.round(value))} / {fmtID(target)} {unit}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={target}
        className="h-2 w-full overflow-hidden rounded-full bg-track"
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${value > 0 ? Math.max(pct, 3) : 0}%`,
            backgroundColor: color,
          }}
        />
      </div>
    </div>
  );
}

export function DotMatrixTrend({
  values,
  labels,
  peakLabel,
}: {
  values: number[];
  labels: string[];
  peakLabel?: string;
}) {
  const max = Math.max(1, ...values);
  const rows = 5;

  return (
    <div className="space-y-2.5">
      <div className="flex items-end justify-between gap-1.5">
        {values.map((v, colIdx) => {
          const filled = v <= 0 ? 0 : Math.max(1, Math.round((v / max) * rows));
          const isPeak = v > 0 && v === max;
          const isToday = colIdx === values.length - 1;
          return (
            <div
              key={`${labels[colIdx] ?? colIdx}-${colIdx}`}
              className="flex flex-col items-center gap-1.5"
              title={`${labels[colIdx] ?? ""}: ${fmtID(v)} langkah`}
            >
              <div className="flex flex-col-reverse gap-1">
                {Array.from({ length: rows }).map((_, rowIdx) => {
                  const active = rowIdx < filled;
                  return (
                    <span
                      key={rowIdx}
                      className={`size-2 rounded-[2px] ${
                        active
                          ? isPeak
                            ? "bg-accent"
                            : isToday
                              ? "bg-ink"
                              : "bg-ink/40"
                          : "bg-track"
                      }`}
                    />
                  );
                })}
              </div>
              <span
                className={`font-mono text-[10px] bh-num ${
                  isToday ? "font-semibold text-ink" : "text-muted"
                }`}
              >
                {labels[colIdx] ?? ""}
              </span>
            </div>
          );
        })}
      </div>
      {peakLabel && (
        <div className="text-xs text-muted text-right">{peakLabel}</div>
      )}
    </div>
  );
}
