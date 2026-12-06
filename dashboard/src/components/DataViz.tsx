"use client";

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
  const r = 42;
  const c = 2 * Math.PI * r;
  const offset = c - (pct / 100) * c;

  return (
    <div className="bh-card flex items-center gap-4">
      <svg
        width="104"
        height="104"
        viewBox="0 0 104 104"
        role="img"
        aria-label={`${label}: ${Math.round(value)} dari ${target} ${unit} (${pct}%)`}
        className="shrink-0"
      >
        <circle
          cx="52"
          cy="52"
          r={r}
          fill="none"
          strokeWidth="10"
          className="bh-ring-track"
        />
        <circle
          cx="52"
          cy="52"
          r={r}
          fill="none"
          strokeWidth="10"
          strokeLinecap="round"
          stroke={colorVar}
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform="rotate(-90 52 52)"
          className="bh-ring-fill"
        />
        <text
          x="52"
          y="56"
          textAnchor="middle"
          fill="var(--fg-primary)"
          fontSize="16"
          fontWeight="600"
          className="bh-mono"
        >
          {pct}%
        </text>
      </svg>
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-2">{label}</div>
        <div className="mt-1 text-2xl font-semibold text-ink bh-mono">
          {Math.round(value).toLocaleString("id-ID")}
        </div>
        <div className="text-xs text-muted">
          dari {target.toLocaleString("id-ID")} {unit}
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
  const w = 120;
  const h = 36;
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * (w - 8) + 4;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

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
        stroke="var(--accent-main)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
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
      <p className="mt-4 text-sm text-muted">
        Belum ada data kalori 7 hari terakhir.
      </p>
    );
  }

  const maxVal = Math.max(target * 1.15, ...days.map((d) => d.calories), 100);
  const h = 156;
  const targetY = h - Math.round((target / maxVal) * (h - 28)) - 20;

  return (
    <div className="mt-4">
      <svg
        viewBox={`0 0 ${days.length * 64} ${h}`}
        className="w-full h-44"
        role="img"
        aria-label={`Grafik batang kalori 7 hari dengan target ${target} kkal`}
      >
        <line
          x1="0"
          y1={h - 20}
          x2={days.length * 64}
          y2={h - 20}
          stroke="var(--border-subtle)"
          strokeWidth="1"
        />
        <line
          x1="0"
          y1={targetY}
          x2={days.length * 64}
          y2={targetY}
          stroke="var(--accent-main)"
          strokeDasharray="4 4"
          strokeWidth="1.5"
        />
        {days.map((d, i) => {
          const barH = Math.max(6, Math.round((d.calories / maxVal) * (h - 36)));
          const x = i * 64 + 14;
          const y = h - 20 - barH;
          return (
            <g key={d.date}>
              <title>{`${d.date}: ${d.calories.toLocaleString("id-ID")} kkal`}</title>
              <rect
                x={x}
                y={y}
                width="36"
                height={barH}
                rx="6"
                fill="var(--accent-main)"
                opacity={d.calories > target ? 0.95 : 0.72}
              />
              <text
                x={x + 18}
                y={h - 4}
                textAnchor="middle"
                fill="var(--fg-muted)"
                fontSize="11"
                className="bh-mono"
              >
                {d.date.slice(5)}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="mt-2 text-xs text-muted">
        Garis putus-putus menunjukkan target harian {target.toLocaleString("id-ID")} kkal.
      </p>
    </div>
  );
}

export function StripedProgressBar({
  label,
  value,
  target,
  unit,
}: {
  label: string;
  value: number;
  target: number;
  unit: string;
}) {
  const safeTarget = Math.max(1, target);
  const pct = Math.min(100, Math.round((value / safeTarget) * 100));

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="bh-mono font-medium text-ink">
          {Math.round(value).toLocaleString("id-ID")} / {target.toLocaleString("id-ID")} {unit}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(value)}
        aria-valuemin={0}
        aria-valuemax={target}
        className="h-2.5 w-full overflow-hidden rounded-full bg-paper-2"
      >
        <div
          className="h-full rounded-full bh-bar-striped"
          style={{ width: `${Math.max(pct, value > 0 ? 4 : 0)}%` }}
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
    <div className="space-y-2">
      {peakLabel && (
        <div className="flex justify-end">
          <span className="bh-chip">{peakLabel}</span>
        </div>
      )}
      <div className="flex items-end justify-between gap-1.5">
        {values.map((v, colIdx) => {
          const filled = v <= 0 ? 0 : Math.max(1, Math.round((v / max) * rows));
          const isPeak = v > 0 && v === max;
          return (
            <div
              key={`${labels[colIdx] ?? colIdx}-${colIdx}`}
              className="flex flex-col items-center gap-1"
              title={`${labels[colIdx] ?? ""}: ${v.toLocaleString("id-ID")}`}
            >
              <div className="flex flex-col-reverse gap-1">
                {Array.from({ length: rows }).map((_, rowIdx) => {
                  const active = rowIdx < filled;
                  return (
                    <span
                      key={rowIdx}
                      className={`h-2 w-2 rounded-full ${
                        active
                          ? isPeak
                            ? "bg-accent"
                            : "bg-ink-2/60"
                          : "bg-paper-2"
                      }`}
                    />
                  );
                })}
              </div>
              <span className="bh-mono text-[10px] text-muted">
                {(labels[colIdx] ?? "").slice(8, 10) || (labels[colIdx] ?? "")}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
