import { useEffect, useId, useRef, useState } from 'react';
import { useTheme } from '../../lib/theme-context';

export type HeroScenarioId = 'ok_200' | 'retry_429' | 'ssrf_block';

interface HeroScenarioSpec {
  id: HeroScenarioId;
  buttonLabel: string;
  eventLabel: string;
  fixtureKind: string;
  pathSummary: string;
  terminalState: string;
  wireLatency: string;
  roleVar: string;
}

const HERO_SCENARIOS: readonly [HeroScenarioSpec, ...HeroScenarioSpec[]] = [
  {
    id: 'ok_200',
    buttonLabel: '200 · Pinned TLS',
    eventLabel: 'evt_invoice_9921 -> dlv_01JFM99210',
    fixtureKind: 'Simulated Fixture · Primary Path',
    pathSummary: 'Public IP 93.184.216.34 verified · TLS SNI pinned · Dual HMAC co-signed',
    terminalState: 'SUCCEEDED (Attempt 2/8, Claim v2)',
    wireLatency: '14:02:00.000Z -> 200 at 14:02:00.051Z (51 ms seeded)',
    roleVar: 'var(--role-emerald)',
  },
  {
    id: 'retry_429',
    buttonLabel: '429 / 60s Lease Reaper',
    eventLabel: 'evt_invoice_9921 -> dlv_01JFM99210',
    fixtureKind: 'Simulated Fixture · Fencing Proof',
    pathSummary:
      'Attempt 1 stalled past 60s lease -> Claim v2 wins -> stale 504 (65,000 ms) fenced',
    terminalState: 'Fenced LATE_SEND (0 rows mutated) -> Claim v2 200 OK',
    wireLatency: 'v1 LATE_SEND 504 (65,000 ms) · v2 200 OK (51 ms)',
    roleVar: 'var(--role-amber)',
  },
  {
    id: 'ssrf_block',
    buttonLabel: '169.254 · SSRF Gate',
    eventLabel: 'evt_ssrf_probe_09 -> dlv_01JFMS009',
    fixtureKind: 'Simulated Fixture · Isolated Security',
    pathSummary: 'Pre-socket destination check rejects 169.254.169.254 before opening socket',
    terminalState: 'FAILED (SSRF_BLOCKED) -> Endpoint DISABLED (SECURITY)',
    wireLatency: '0 B transmitted · 3 ms pre-socket abort',
    roleVar: 'var(--role-crimson)',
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
 * Abyssal Observatory illuminated celestial horizon & orbital trajectory canvas.
 * Renders neutral Obsidian Dark (#090D16) and Porcelain White (#FAFAF8) horizon arcs
 * with zero boxed borders and instant static parity under prefers-reduced-motion.
 */
export function HeroSignalVisual() {
  const [selectedId, setSelectedId] = useState<HeroScenarioId>('ok_200');
  const { resolvedTheme } = useTheme();
  const reducedMotion = usePrefersReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelId = useId();
  const activeScenario = HERO_SCENARIOS.find((item) => item.id === selectedId) ?? HERO_SCENARIOS[0];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 720;
      const h = canvas.clientHeight || 260;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const cs = getComputedStyle(document.documentElement);
      const cyan = cs.getPropertyValue('--role-cyan').trim() || '#22D3EE';
      const emerald = cs.getPropertyValue('--role-emerald').trim() || '#34D399';
      const amber = cs.getPropertyValue('--role-amber').trim() || '#FBBF24';
      const crimson = cs.getPropertyValue('--role-crimson').trim() || '#FB7185';
      const cobalt = cs.getPropertyValue('--role-cobalt').trim() || '#60A5FA';
      const isDark = resolvedTheme === 'dark';

      const cx = w * 0.5;
      const cy = h * 1.62;
      const rad = Math.max(w * 0.68, h * 1.42);

      // Restrained neutral horizon atmospheric wash
      const atm = ctx.createRadialGradient(cx, cy - rad * 0.88, 12, cx, cy, rad * 1.05);
      if (isDark) {
        atm.addColorStop(0, 'rgba(34, 211, 238, 0.12)');
        atm.addColorStop(0.38, 'rgba(244, 246, 250, 0.04)');
        atm.addColorStop(1, 'rgba(9, 13, 22, 0)');
      } else {
        atm.addColorStop(0, 'rgba(14, 116, 144, 0.10)');
        atm.addColorStop(0.45, 'rgba(21, 26, 36, 0.03)');
        atm.addColorStop(1, 'rgba(250, 250, 248, 0)');
      }
      ctx.fillStyle = atm;
      ctx.fillRect(0, 0, w, h);

      // Primary horizon rim
      ctx.beginPath();
      ctx.arc(cx, cy, rad, Math.PI * 1.15, Math.PI * 1.85);
      ctx.strokeStyle = selectedId === 'ssrf_block' ? crimson : cyan;
      ctx.lineWidth = 2;
      ctx.stroke();

      const prog = reducedMotion ? 0.62 : (tick * 0.0045) % 1;
      const drawOrbit = (scale: number, color: string, dashed: boolean, p: number) => {
        const r = rad * scale;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = dashed ? 1.4 : 1.9;
        ctx.globalAlpha = isDark ? 0.72 : 0.62;
        if (dashed) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(cx, cy, r, Math.PI * 1.24, Math.PI * 1.76);
        ctx.stroke();
        ctx.setLineDash([]);

        const ang = Math.PI * 1.24 + Math.PI * 0.52 * p;
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      drawOrbit(
        1.03,
        selectedId === 'ssrf_block' ? crimson : emerald,
        false,
        selectedId === 'ssrf_block' ? 0.48 : prog,
      );
      if (selectedId === 'retry_429') {
        drawOrbit(1.06, amber, true, (prog + 0.34) % 1);
      }
      if (selectedId !== 'ssrf_block') {
        drawOrbit(1.09, cobalt, false, (prog + 0.66) % 1);
      }

      ctx.restore();
    };

    const loop = () => {
      if (!reducedMotion) {
        tick += 1;
      }
      draw();
      if (!reducedMotion) {
        rafId = requestAnimationFrame(loop);
      }
    };

    draw();
    if (!reducedMotion) {
      rafId = requestAnimationFrame(loop);
    }
    window.addEventListener('resize', draw);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', draw);
    };
  }, [resolvedTheme, selectedId, reducedMotion]);

  return (
    <section
      className="observatory-horizon"
      aria-labelledby={labelId}
      data-theme={resolvedTheme}
      data-scenario={selectedId}
    >
      <div className="observatory-horizon-head">
        <span id={labelId} className="micro-label">
          {activeScenario.fixtureKind}
        </span>
      </div>

      <div className="observatory-canvas-stage">
        <canvas
          ref={canvasRef}
          className="observatory-canvas"
          role="img"
          aria-label={`Observatory horizon diagram for ${activeScenario.buttonLabel}: ${activeScenario.pathSummary}`}
        />
      </div>

      <div className="hero-scenario-strip" role="group" aria-label="Observatory fault trajectories">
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
          <dt>Boundary Guarantee</dt>
          <dd>{activeScenario.pathSummary}</dd>
        </div>
        <div className="hero-telemetry-cell">
          <dt>Outcome</dt>
          <dd>
            {activeScenario.terminalState} · {activeScenario.wireLatency}
          </dd>
        </div>
      </dl>
    </section>
  );
}
