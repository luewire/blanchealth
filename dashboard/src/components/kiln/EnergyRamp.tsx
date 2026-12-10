interface EnergyRampProps {
  calories: number;
  targetCalories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  caption: string;
}

const RAMP_SEGMENTS = [
  { key: "r1", color: "var(--heat-1)", threshold: 0.2 },
  { key: "r2", color: "var(--heat-2)", threshold: 0.4 },
  { key: "r3", color: "var(--heat-3)", threshold: 0.6 },
  { key: "r4", color: "var(--heat-4)", threshold: 0.8 },
  { key: "r5", color: "var(--heat-5)", threshold: 0.95 },
  { key: "r6", color: "var(--heat-6)", threshold: 1.0 },
];

export function EnergyRamp({
  calories,
  targetCalories,
  proteinGrams,
  carbsGrams,
  fatGrams,
  caption,
}: EnergyRampProps) {
  const ratio = Math.min(Math.max(calories / Math.max(targetCalories, 1), 0), 1);

  return (
    <figure className="energy-panel" aria-label="Contoh ringkasan asupan energi">
      <div className="energy-panel__top">
        <span className="energy-panel__label">
          <span className="example-badge">Contoh</span>
          <span>Ringkasan asupan harian</span>
        </span>
        <span className="energy-panel__target num">
          Target {targetCalories.toLocaleString("id-ID")}&#8239;kkal
        </span>
      </div>

      <div className="energy-panel__figure-row">
        <span className="figure energy-panel__value num">
          {calories.toLocaleString("id-ID")}
        </span>
        <span className="energy-panel__unit">kkal terkonfirmasi</span>
      </div>

      <div
        className="energy-ramp"
        role="img"
        aria-label={`Asupan ${calories} dari target ${targetCalories} kkal`}
      >
        {RAMP_SEGMENTS.map((seg, idx) => {
          const prev = idx === 0 ? 0 : RAMP_SEGMENTS[idx - 1].threshold;
          const active = ratio > prev;
          return (
            <span
              key={seg.key}
              className="energy-ramp__step"
              style={{
                backgroundColor: active ? seg.color : "var(--heat-0)",
              }}
            />
          );
        })}
      </div>

      <dl className="energy-panel__macros">
        <div>
          <dt>Protein</dt>
          <dd className="num">{proteinGrams}&#8239;g</dd>
        </div>
        <div>
          <dt>Karbo</dt>
          <dd className="num">{carbsGrams}&#8239;g</dd>
        </div>
        <div>
          <dt>Lemak</dt>
          <dd className="num">{fatGrams}&#8239;g</dd>
        </div>
      </dl>

      <p className="energy-panel__caption">{caption}</p>
    </figure>
  );
}
