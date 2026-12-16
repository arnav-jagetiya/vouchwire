import { useEffect, useId, useRef, useState } from 'react';
import heroPrism960 from '../../assets/hero/hero-prism-dark-960.webp';
import heroPrism1600 from '../../assets/hero/hero-prism-dark-1600.webp';
import { useTheme } from '../../lib/theme-context';

export type HeroScenarioId = 'ok_200' | 'retry_429' | 'ssrf_block';

interface HeroScenarioSpec {
  id: HeroScenarioId;
  buttonLabel: string;
  eventLabel: string;
  fixtureKind: string;
  endpointUrl: string;
  pathSummary: string;
  terminalState: string;
  wireLatency: string;
  accentVar: string;
}

const HERO_SCENARIOS: readonly [HeroScenarioSpec, ...HeroScenarioSpec[]] = [
  {
    id: 'ok_200',
    buttonLabel: '200 · Pinned TLS',
    eventLabel: 'evt_invoice_9921 -> dlv_01JFM99210',
    fixtureKind: 'Simulated Fixture · Primary Path',
    endpointUrl: 'https://hooks.acme-billing.example/v1/webhooks',
    pathSummary: 'A/AAAA verified 93.184.216.34 · SNI pinned · oldest-first v1 HMAC',
    terminalState: 'SUCCEEDED (Attempt 2/8, Claim v2)',
    wireLatency: 'Claim v2 14:02:00.000Z -> 200 at 14:02:00.051Z (51 ms seeded)',
    accentVar: 'var(--status-success)',
  },
  {
    id: 'retry_429',
    buttonLabel: '429 / 60s Lease Reaper',
    eventLabel: 'evt_invoice_9921 -> dlv_01JFM99210',
    fixtureKind: 'Simulated Fixture · Fencing Proof',
    endpointUrl: 'https://hooks.acme-billing.example/v1/webhooks',
    pathSummary:
      'Attempt 1 stalled -> ABANDONED +60s -> LATE_SEND 504 at 14:01:50Z (65,000 ms seeded) fenced',
    terminalState: 'Fenced LATE_SEND (0 rows mutated) -> Claim v2 200 OK',
    wireLatency:
      'v1 LATE_SEND 504 (65,000 ms seeded) · v2 Claim 14:02:00.000Z -> 200 at 14:02:00.051Z (51 ms)',
    accentVar: 'var(--status-warning)',
  },
  {
    id: 'ssrf_block',
    buttonLabel: '169.254 · SSRF Gate',
    eventLabel: 'evt_ssrf_probe_09 -> dlv_01JFMS009',
    fixtureKind: 'Simulated Fixture · Isolated Security',
    endpointUrl: 'https://rebind-probe.example/hook',
    pathSummary: 'Pre-socket Netty DNS + IANA check rejects 169.254.169.254 before connect()',
    terminalState: 'FAILED (SSRF_BLOCKED) -> Endpoint DISABLED (SECURITY)',
    wireLatency: 'null HTTP status · 3 ms pre-socket abort',
    accentVar: 'var(--status-danger)',
  },
];

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * Glacier Light inline optical prism & anodized-slate aperture iris.
 * Built with faceted bevel depth, inner barrel shadow, and calibrated crystal refraction paths
 * sharing the exact 800x500 optical coordinates of hero-prism-dark-*.webp without raster downloads.
 */
function GlacierPrismVector({ selectedId }: { selectedId: HeroScenarioId }) {
  return (
    <svg
      className="hero-glacier-svg"
      viewBox="0 0 800 500"
      width={1600}
      height={1000}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="glacierHalo" cx="60%" cy="50%" r="48%">
          <stop offset="0%" stopColor="#0f7ea6" stopOpacity="0.18" />
          <stop offset="55%" stopColor="#2f5fa8" stopOpacity="0.07" />
          <stop offset="100%" stopColor="#f3f9fc" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="glacierOuterBezel" x1="0.15" y1="0.1" x2="0.88" y2="0.9">
          <stop offset="0%" stopColor="#eaf3fa" />
          <stop offset="52%" stopColor="#bfd5e4" />
          <stop offset="100%" stopColor="#94b5ca" />
        </linearGradient>
        <linearGradient id="glacierInnerChamber" x1="0.2" y1="0.1" x2="0.85" y2="0.9">
          <stop offset="0%" stopColor="#163547" />
          <stop offset="55%" stopColor="#0f2430" />
          <stop offset="100%" stopColor="#1c465c" />
        </linearGradient>
        <linearGradient id="glacierFaceTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#cfe7f5" stopOpacity="0.86" />
        </linearGradient>
        <linearGradient id="glacierFaceRight" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d8ebf7" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#9ec2d8" stopOpacity="0.9" />
        </linearGradient>
        <linearGradient id="glacierFaceBottom" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#b2d1e4" stopOpacity="0.85" />
          <stop offset="100%" stopColor="#e8f4fb" stopOpacity="0.9" />
        </linearGradient>
      </defs>

      {/* Atmospheric daylight optical wash */}
      <rect x="0" y="0" width="800" height="500" fill="url(#glacierHalo)" />

      {/* Precision caliper stage lines */}
      <line
        x1="16"
        y1="316"
        x2="800"
        y2="316"
        stroke="#5a7183"
        strokeOpacity="0.34"
        strokeWidth="1"
      />
      <line
        x1="16"
        y1="342"
        x2="624"
        y2="342"
        stroke="#5a7183"
        strokeOpacity="0.2"
        strokeWidth="1"
      />
      <line
        x1="16"
        y1="364"
        x2="490"
        y2="364"
        stroke="#5a7183"
        strokeOpacity="0.14"
        strokeWidth="1"
      />

      {/* Outer machined iris housing with chamfer highlight */}
      <circle
        cx="482"
        cy="251"
        r="166"
        fill="url(#glacierOuterBezel)"
        stroke="#0f2430"
        strokeOpacity="0.46"
        strokeWidth="1.5"
      />
      <circle
        cx="482"
        cy="251"
        r="146"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.7"
        strokeWidth="1"
      />

      {/* Overlapping anodized iris blade geometry */}
      <path
        d="M410 104 L548 130 L640 236 L586 364 L438 399 L330 294 Z"
        fill="#d5e5f0"
        fillOpacity="0.52"
        stroke="#0f2430"
        strokeOpacity="0.38"
        strokeWidth="1.25"
      />
      <path
        d="M432 118 L572 162 L620 286 L532 384 L388 348 L348 214 Z"
        fill="none"
        stroke="#0f2430"
        strokeOpacity="0.28"
        strokeWidth="1"
      />

      {/* Recessed high-contrast optical barrel chamber creating depth behind crystal */}
      <circle
        cx="482"
        cy="251"
        r="122"
        fill="url(#glacierInnerChamber)"
        stroke="#0f2430"
        strokeOpacity="0.82"
        strokeWidth="1.5"
      />
      <circle
        cx="482"
        cy="251"
        r="116"
        fill="none"
        stroke="#7cd8f7"
        strokeOpacity="0.28"
        strokeWidth="1"
      />

      {/* 3-facet beveled glass prism with internal light refraction caustic */}
      <polygon points="482,155 568,203 482,251 396,203" fill="url(#glacierFaceTop)" />
      <polygon points="482,251 568,203 568,299 482,347" fill="url(#glacierFaceRight)" />
      <polygon points="396,203 482,251 482,347 396,299" fill="url(#glacierFaceBottom)" />

      {/* Internal refractive caustics synced subtly to active signal state */}
      <polyline
        points="415,251 554,205 568,203"
        fill="none"
        stroke="#0f7a55"
        strokeOpacity={selectedId === 'ok_200' ? 0.72 : 0.28}
        strokeWidth="1.5"
      />
      <polyline
        points="415,251 566,250"
        fill="none"
        stroke="#0b5b7a"
        strokeOpacity={selectedId === 'retry_429' ? 0.85 : 0.35}
        strokeWidth="1.5"
      />
      <polyline
        points="415,251 550,295"
        fill="none"
        stroke="#2f5fa8"
        strokeOpacity="0.45"
        strokeWidth="1.25"
      />

      {/* Crisp crystal facet bevel edges */}
      <polygon
        points="482,155 568,203 568,299 482,347 396,299 396,203"
        fill="none"
        stroke="#0f2430"
        strokeOpacity="0.88"
        strokeWidth="1.6"
      />
      <polyline
        points="396,203 482,251 568,203"
        fill="none"
        stroke="#ffffff"
        strokeOpacity="0.82"
        strokeWidth="1.2"
      />
      <line
        x1="482"
        y1="251"
        x2="482"
        y2="347"
        stroke="#0b5b7a"
        strokeOpacity="0.65"
        strokeWidth="1.25"
      />

      {/* Bezel optical port collars seated flush at the egress ring edge */}
      <g fill="#0f2430" fillOpacity="0.88">
        <rect x="615" y="177" width="12" height="14" rx="2" />
        <rect x="624" y="243" width="12" height="14" rx="2" />
        <rect x="615" y="309" width="12" height="14" rx="2" />
      </g>
    </svg>
  );
}

export function HeroSignalVisual() {
  const { resolvedTheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const [selectedId, setSelectedId] = useState<HeroScenarioId>('ok_200');
  const [isVisible, setIsVisible] = useState(true);
  const [isDocumentHidden, setIsDocumentHidden] = useState(
    () => typeof document !== 'undefined' && document.hidden,
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const ingestPathRef = useRef<SVGPathElement | null>(null);
  const okTrackRef = useRef<SVGPathElement | null>(null);
  const ssrfTrackRef = useRef<SVGPathElement | null>(null);
  const headingId = useId();

  const activeScenario = HERO_SCENARIOS.find((item) => item.id === selectedId) ?? HERO_SCENARIOS[0];
  const animationPaused = reducedMotion || !isVisible || isDocumentHidden;

  useEffect(() => {
    const onVisChange = () => setIsDocumentHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisChange);
    return () => document.removeEventListener('visibilitychange', onVisChange);
  }, []);

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const ingestEl = ingestPathRef.current;
    const activeRayEl = selectedId === 'ssrf_block' ? ssrfTrackRef.current : okTrackRef.current;
    const anims: Animation[] = [];

    for (const [el, durationMs] of [
      [ingestEl, 300],
      [activeRayEl, 320],
    ] as const) {
      if (!el) continue;
      const length = 420;
      if (reducedMotion || typeof el.animate !== 'function') {
        el.style.strokeDasharray = '';
        el.style.strokeDashoffset = '0';
        continue;
      }

      el.style.strokeDasharray = `${length}`;
      el.style.strokeDashoffset = `${length}`;
      const anim = el.animate([{ strokeDashoffset: length }, { strokeDashoffset: 0 }], {
        duration: durationMs,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards',
      });
      anim.onfinish = () => {
        el.style.strokeDasharray = '';
      };
      if (animationPaused) {
        anim.finish();
      }
      anims.push(anim);
    }

    return () => {
      for (const anim of anims) anim.cancel();
    };
  }, [reducedMotion, animationPaused, selectedId]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (animationPaused || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      node.style.setProperty('--hero-px', '0px');
      node.style.setProperty('--hero-py', '0px');
      return;
    }

    const onMove = (event: PointerEvent) => {
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      const clampedX = Math.max(-4, Math.min(4, Number((nx * 4).toFixed(2))));
      const clampedY = Math.max(-4, Math.min(4, Number((ny * 4).toFixed(2))));
      node.style.setProperty('--hero-px', `${clampedX}px`);
      node.style.setProperty('--hero-py', `${clampedY}px`);
    };

    const onLeave = () => {
      node.style.setProperty('--hero-px', '0px');
      node.style.setProperty('--hero-py', '0px');
    };

    node.addEventListener('pointermove', onMove);
    node.addEventListener('pointerleave', onLeave);
    return () => {
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerleave', onLeave);
    };
  }, [animationPaused]);

  return (
    <div className="hero-signal-cluster" role="region" aria-labelledby={headingId}>
      <div className="hero-signal-header">
        <span id={headingId} className="hero-signal-kicker">
          {activeScenario.fixtureKind}
        </span>
        <span className="hero-signal-endpoint">{activeScenario.endpointUrl}</span>
      </div>

      <div ref={stageRef} className="hero-optical-stage">
        <div className="hero-optical-glow" aria-hidden="true" />

        {resolvedTheme === 'light' ? (
          <GlacierPrismVector selectedId={selectedId} />
        ) : (
          <picture className="hero-prism-picture">
            <source
              type="image/webp"
              srcSet={`${heroPrism960} 960w, ${heroPrism1600} 1600w`}
              sizes="(max-width: 959px) 92vw, 52vw"
            />
            <img
              src={heroPrism1600}
              width={1600}
              height={1000}
              alt=""
              aria-hidden="true"
              decoding="sync"
              fetchPriority="high"
              className="hero-prism-img"
            />
          </picture>
        )}

        <svg className="hero-overlay-svg" viewBox="0 0 800 500" aria-hidden="true">
          <path
            ref={ingestPathRef}
            d="M12 251 L415 251"
            className="hero-filament-path"
            stroke={
              resolvedTheme === 'light'
                ? '#0b5b7a'
                : selectedId === 'ssrf_block'
                  ? '#7FB6F2'
                  : '#65E5D0'
            }
            strokeWidth={selectedId === 'ssrf_block' ? 1.5 : 2.5}
            opacity={selectedId === 'ssrf_block' ? 0.45 : 0.94}
          />

          <path
            ref={okTrackRef}
            d="M415 251 L554 205 L625 184 L792 184"
            className="hero-filament-path"
            stroke={resolvedTheme === 'light' ? '#0F7A55' : '#5FD8A0'}
            strokeWidth={selectedId === 'ok_200' ? 3.2 : 1.3}
            opacity={selectedId === 'ok_200' ? 1 : 0.25}
          />

          <path
            d="M415 251 L568 250 L792 250"
            className="hero-filament-path"
            stroke={resolvedTheme === 'light' ? '#8C5812' : '#F4C77B'}
            strokeWidth={selectedId === 'retry_429' ? 3.2 : 1.3}
            strokeDasharray={selectedId === 'retry_429' ? '7 4' : undefined}
            opacity={selectedId === 'retry_429' ? 1 : 0.28}
          />

          <path
            ref={ssrfTrackRef}
            d="M160 320 L387 320 L448 455"
            className="hero-filament-path"
            stroke={resolvedTheme === 'light' ? '#B3263A' : '#FF8FA0'}
            strokeWidth={selectedId === 'ssrf_block' ? 3.2 : 1.4}
            opacity={selectedId === 'ssrf_block' ? 1 : 0.3}
          />

          <circle
            cx={selectedId === 'ssrf_block' ? 387 : 482}
            cy={selectedId === 'ssrf_block' ? 320 : 251}
            r={7}
            fill="none"
            stroke={activeScenario.accentVar}
            strokeWidth="2"
          />
          <circle
            cx={selectedId === 'ssrf_block' ? 387 : 482}
            cy={selectedId === 'ssrf_block' ? 320 : 251}
            r={2.5}
            fill={activeScenario.accentVar}
          />
        </svg>
      </div>

      <div className="hero-scenario-strip" role="group" aria-label="Optical signal paths">
        {HERO_SCENARIOS.map((item) => {
          const dotClass =
            item.id === 'ok_200'
              ? 'hero-dot--ok'
              : item.id === 'retry_429'
                ? 'hero-dot--retry'
                : 'hero-dot--ssrf';
          return (
            <button
              key={item.id}
              type="button"
              className={`hero-scenario-btn${selectedId === item.id ? ' hero-scenario-btn--active' : ''}`}
              aria-pressed={selectedId === item.id}
              onClick={() => setSelectedId(item.id)}
            >
              <span className={`hero-dot ${dotClass}`} aria-hidden="true" />
              <span>{item.buttonLabel}</span>
            </button>
          );
        })}
      </div>

      <dl className="hero-telemetry-ribbon" aria-live="polite">
        <div className="hero-telemetry-cell">
          <dt>Trace Identity</dt>
          <dd>{activeScenario.eventLabel}</dd>
        </div>
        <div className="hero-telemetry-cell">
          <dt>Security &amp; Fence</dt>
          <dd>{activeScenario.pathSummary}</dd>
        </div>
        <div className="hero-telemetry-cell">
          <dt>Outcome</dt>
          <dd>
            {activeScenario.terminalState} · {activeScenario.wireLatency}
          </dd>
        </div>
      </dl>
    </div>
  );
}
