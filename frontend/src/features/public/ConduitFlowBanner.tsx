import { useId } from 'react';
import type { LandingScenario } from './landingScenarios';

/**
 * Animated SVG Attested Conduit flow mapping Event -> Delivery -> Outcome -> Recovery
 * to the active landing scenario. Honors prefers-reduced-motion via CSS.
 */
export function ConduitFlowBanner({ scenario }: { scenario: LandingScenario }) {
  const gradId = useId();
  const toneClass =
    scenario.tone === 'succeeded'
      ? 'vw-conduit--succeeded'
      : scenario.tone === 'danger'
        ? 'vw-conduit--danger'
        : 'vw-conduit--warning';

  const stages = [
    { id: '01', label: 'EVENT', detail: 'Idempotent intake' },
    { id: '02', label: 'DELIVERY', detail: 'Fenced lease + DNS pin' },
    { id: '03', label: 'OUTCOME', detail: scenario.outcomeLabel },
    { id: '04', label: 'RECOVERY', detail: scenario.id === 'replay' ? 'D0 -> D1' : 'Audit intact' },
  ];

  return (
    <div className={`vw-conduit-banner ${toneClass}`} aria-label="Webhook lifecycle conduit">
      <svg
        className="vw-conduit-svg"
        viewBox="0 0 880 56"
        fill="none"
        aria-hidden="true"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="880" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--brand-conduit-start)" />
            <stop offset="100%" stopColor="var(--brand-conduit-end)" />
          </linearGradient>
        </defs>
        <path
          d="M 24 28 L 856 28"
          stroke="var(--border-subtle)"
          strokeWidth="1.5"
          strokeDasharray="4 4"
        />
        <path
          className="vw-conduit-pulse"
          d="M 24 28 L 856 28"
          stroke={`url(#${gradId})`}
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        {[24, 298, 574, 856].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy={28}
            r={5}
            fill="var(--bg-canvas)"
            stroke={`url(#${gradId})`}
            strokeWidth="2.2"
          />
        ))}
      </svg>
      <ol className="vw-conduit-steps">
        {stages.map((stage) => (
          <li key={stage.id} className="vw-conduit-step">
            <span className="vw-conduit-kicker mono">
              {stage.id} · {stage.label}
            </span>
            <span className="vw-conduit-detail">{stage.detail}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
