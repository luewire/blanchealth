"use client";

import { Activity, Clock, Moon, Sparkles, Utensils } from "lucide-react";
import { BrandMark } from "@/components/BrandMark";

const SOURCE_NODES = [
  { id: "coach", label: "05:00", x: 112, y: 46, Icon: Sparkles, active: true },
  { id: "sleep", label: "07:00", x: 184, y: 84, Icon: Moon, active: true },
  { id: "health", label: "15–60m", x: 176, y: 186, Icon: Activity, active: true },
  { id: "meal", label: "21:00", x: 46, y: 162, Icon: Utensils, active: true },
  { id: "clean", label: "24 jam", x: 44, y: 82, Icon: Clock, active: false },
];

const HUB_X = 112;
const HUB_Y = 124;

export function ScheduleFlowDiagram() {
  return (
    <div className="flow-frame">
      <span className="flow-corner flow-corner--tl" aria-hidden="true" />
      <span className="flow-corner flow-corner--tr" aria-hidden="true" />
      <span className="flow-corner flow-corner--bl" aria-hidden="true" />
      <span className="flow-corner flow-corner--br" aria-hidden="true" />

      <div className="flow-stage" role="img" aria-label="Diagram alur otomatis dari jadwal sumber ke worker BlancHealth hingga kartu laporan harian">
        <svg
          className="flow-svg"
          viewBox="0 0 960 270"
          fill="none"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <radialGradient id="flow-glow" cx="50%" cy="35%" r="60%">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.14" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
            </radialGradient>
          </defs>

          <rect x="0" y="0" width="960" height="270" fill="url(#flow-glow)" />

          {/* Radial dashed spokes from left hub to 5 schedule/source nodes */}
          {SOURCE_NODES.map((n) => (
            <line
              key={n.id}
              x1={HUB_X}
              y1={HUB_Y}
              x2={n.x}
              y2={n.y}
              stroke="var(--color-rule-strong)"
              strokeWidth="1.25"
              strokeDasharray="3 4"
            />
          ))}

          {/* Left hub -> Center processor curved paths */}
          <path
            id="flow-in-top"
            d="M 136 120 C 245 110, 290 165, 396 150"
            stroke="var(--color-rule-strong)"
            strokeWidth="1.5"
          />
          <path
            id="flow-in-bot"
            d="M 136 128 C 235 160, 295 198, 396 184"
            stroke="var(--color-rule-strong)"
            strokeWidth="1.25"
            strokeDasharray="4 4"
          />

          {/* Center processor -> Right report cards curved paths */}
          <path
            id="flow-out-top"
            d="M 568 148 C 625 148, 635 124, 690 120"
            stroke="var(--color-rule-strong)"
            strokeWidth="1.5"
          />
          <path
            id="flow-out-bot"
            d="M 568 182 C 625 186, 642 204, 690 200"
            stroke="var(--color-rule-strong)"
            strokeWidth="1.25"
            strokeDasharray="4 4"
          />

          {/* Animated pulses travelling along the flow paths */}
          <circle r="4" fill="var(--color-accent)" className="flow-pulse">
            <animateMotion dur="2.8s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1">
              <mpath href="#flow-in-top" />
            </animateMotion>
          </circle>
          <circle r="3.5" fill="var(--color-ink)" opacity="0.65" className="flow-pulse">
            <animateMotion dur="3.4s" begin="0.9s" repeatCount="indefinite">
              <mpath href="#flow-in-bot" />
            </animateMotion>
          </circle>
          <circle r="4" fill="var(--color-accent)" className="flow-pulse">
            <animateMotion dur="2.6s" begin="0.4s" repeatCount="indefinite">
              <mpath href="#flow-out-top" />
            </animateMotion>
          </circle>
          <circle r="3.5" fill="var(--color-ink)" opacity="0.65" className="flow-pulse">
            <animateMotion dur="3.2s" begin="1.4s" repeatCount="indefinite">
              <mpath href="#flow-out-bot" />
            </animateMotion>
          </circle>

          {/* Left source nodes */}
          {SOURCE_NODES.map((n) => {
            const Icon = n.Icon;
            return (
              <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                <circle
                  r="19"
                  fill="var(--color-paper-2)"
                  stroke="var(--color-rule-strong)"
                  strokeWidth="1.25"
                />
                <foreignObject x="-9" y="-9" width="18" height="18">
                  <div className="flow-node-icon">
                    <Icon size={14} strokeWidth={1.75} />
                  </div>
                </foreignObject>
                <circle
                  cx="14"
                  cy="14"
                  r="4.5"
                  fill={n.active ? "var(--color-accent)" : "var(--color-muted)"}
                  stroke="var(--color-paper-2)"
                  strokeWidth="1.5"
                />
                <text
                  y="32"
                  textAnchor="middle"
                  className="flow-node-label"
                >
                  {n.label}
                </text>
              </g>
            );
          })}

          {/* Left central hub */}
          <g transform={`translate(${HUB_X}, ${HUB_Y})`}>
            <rect
              x="-20"
              y="-20"
              width="40"
              height="40"
              rx="10"
              fill="var(--color-paper-2)"
              stroke="var(--color-rule-strong)"
              strokeWidth="1.5"
            />
            <foreignObject x="-10" y="-10" width="20" height="20">
              <div className="flow-hub-mark">
                <BrandMark size={18} />
              </div>
            </foreignObject>
          </g>

          {/* Center processor box with outer halo */}
          <g transform="translate(396, 126)">
            <rect
              x="-16"
              y="-14"
              width="204"
              height="82"
              rx="16"
              fill="none"
              stroke="var(--color-rule)"
              strokeWidth="1"
            />
            <rect
              x="0"
              y="0"
              width="172"
              height="54"
              rx="10"
              fill="var(--color-paper-2)"
              stroke="var(--color-rule-strong)"
              strokeWidth="1.5"
            />
            <foreignObject x="12" y="15" width="148" height="24">
              <div className="flow-proc-inner">
                <BrandMark size={16} />
                <span>BLANCHEALTH</span>
                <span className="flow-proc-chev">›</span>
              </div>
            </foreignObject>
          </g>

          {/* Right stacked report cards */}
          <g transform="translate(690, 44)">
            <rect
              x="28"
              y="0"
              width="204"
              height="148"
              rx="10"
              fill="var(--color-paper)"
              stroke="var(--color-rule)"
              strokeWidth="1"
            />
            <rect
              x="14"
              y="12"
              width="204"
              height="148"
              rx="10"
              fill="var(--color-paper)"
              stroke="var(--color-rule)"
              strokeWidth="1"
            />
            <rect
              x="0"
              y="24"
              width="204"
              height="148"
              rx="10"
              fill="var(--color-paper-2)"
              stroke="var(--color-rule-strong)"
              strokeWidth="1.25"
            />
            <text x="16" y="46" className="flow-rep-title">
              LAPORAN #21:00
            </text>
            <rect x="16" y="56" width="92" height="7" rx="3" fill="var(--color-ink)" opacity="0.82" />
            <rect x="16" y="70" width="144" height="4" rx="2" fill="var(--color-rule-strong)" />
            <rect x="16" y="80" width="118" height="4" rx="2" fill="var(--color-rule)" />

            {/* Mini bar chart inside report card */}
            <rect x="18" y="130" width="12" height="26" rx="2" fill="var(--color-paper-3)" />
            <rect x="36" y="114" width="12" height="42" rx="2" fill="var(--color-ink-2)" opacity="0.55" />
            <rect x="54" y="124" width="12" height="32" rx="2" fill="var(--color-paper-3)" />
            <rect x="72" y="106" width="12" height="50" rx="2" fill="var(--color-accent)" />
            <rect x="90" y="120" width="12" height="36" rx="2" fill="var(--color-ink-2)" opacity="0.55" />
            <rect x="108" y="100" width="12" height="56" rx="2" fill="var(--color-accent)" />

            {/* Side summary lines */}
            <rect x="136" y="122" width="44" height="4" rx="2" fill="var(--color-rule-strong)" />
            <rect x="136" y="134" width="32" height="4" rx="2" fill="var(--color-rule-strong)" />
            <rect x="136" y="146" width="48" height="4" rx="2" fill="var(--color-rule)" />
          </g>
        </svg>
      </div>

      <div className="flow-footer">
        <div className="flow-footer__col">
          <h3>Sinkronisasi Otomatis</h3>
          <p>
            Data tidur, pemulihan, berat badan, dan langkah dari Google Health, Whoop, dan Garmin diperbarui berkala tanpa mengganggu catatan makan.
          </p>
        </div>
        <div className="flow-footer__col">
          <h3>Laporan Tepat Waktu</h3>
          <p>
            Pengingat pagi jam 05:00 &amp; 07:00 WIB serta rekap harian jam 21:00 WIB dikirim otomatis dan tidak pernah ganda.
          </p>
        </div>
      </div>
    </div>
  );
}
