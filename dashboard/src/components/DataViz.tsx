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
