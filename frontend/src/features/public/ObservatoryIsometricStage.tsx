import { useEffect, useRef } from 'react';
import { useTheme } from '../../lib/theme-context';
import { prefersReducedMotion } from '../../lib/motion';
import type { WorkbenchScenarioId } from './signalWorkbenchData';

export interface ObservatoryIsometricStageProps {
  scenarioId: WorkbenchScenarioId;
  visibleSteps: number;
  totalSteps: number;
}

/**
 * Round 4.2 Abyssal Observatory 5-stage isometric delivery pipeline canvas.
 * Communicates backoff coils, SSRF pre-socket containment, and LATE_SEND fencing visually
 * while honoring prefers-reduced-motion and Obsidian Dark / Porcelain White tokens.
 */
export function ObservatoryIsometricStage({
  scenarioId,
  visibleSteps,
  totalSteps,
}: ObservatoryIsometricStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();

  const ssrf = scenarioId === 'ssrf_block';
  const isTerminal = visibleSteps >= Math.max(1, totalSteps);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = prefersReducedMotion();
    let rafId = 0;
    let cancelled = false;
    const startTime = performance.now();
    const ANIM_DURATION_MS = 650;
    const stepRatio = Math.min(1, Math.max(0.25, visibleSteps / Math.max(1, totalSteps)));

    const draw = (animFrac: number) => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 760;
      const ch = canvas.clientHeight || 280;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(ch * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, ch);

      const cs = getComputedStyle(document.documentElement);
      const cyan = cs.getPropertyValue('--role-cyan').trim() || '#22D3EE';
      const emerald = cs.getPropertyValue('--role-emerald').trim() || '#34D399';
      const amber = cs.getPropertyValue('--role-amber').trim() || '#FBBF24';
      const crimson = cs.getPropertyValue('--role-crimson').trim() || '#FB7185';
      const ink = cs.getPropertyValue('--text-primary').trim() || '#F4F6FA';
      const elev = cs.getPropertyValue('--bg-surface').trim() || '#111722';
      const sec = cs.getPropertyValue('--bg-inset').trim() || '#171E29';

      const fenced = scenarioId === 'lease_reaper_late_send';
      const backoff = scenarioId === '429_503_backoff';
      const gone = scenarioId === 'http_410_disable';

      const pts = [0, 1, 2, 3, 4].map((i) => ({
        x: w * 0.12 + i * (w * 0.19),
        y: ch * 0.66 - i * (ch * 0.09),
      }));
      const end = ssrf ? 2 : 4;

      // Primary delivery beam (with sinusoidal coil for 429/503 backoff)
      ctx.strokeStyle = ssrf ? crimson : backoff ? amber : gone ? crimson : emerald;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i <= end; i += 1) {
        if (backoff && i === 3) {
          for (let k = 0; k <= 28; k += 1) {
            const p = k / 28;
            const bx = pts[2]!.x + (pts[3]!.x - pts[2]!.x) * p;
            const by = pts[2]!.y + (pts[3]!.y - pts[2]!.y) * p + Math.sin(p * Math.PI * 6) * 18;
            ctx.lineTo(bx, by);
          }
        } else {
          ctx.lineTo(pts[i]!.x, pts[i]!.y);
        }
      }
      ctx.stroke();

      // Fenced Worker A shunt arc
      if (fenced) {
        ctx.strokeStyle = amber;
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(pts[1]!.x, pts[1]!.y);
        ctx.quadraticCurveTo(pts[2]!.x + 24, pts[1]!.y + 72, pts[4]!.x, pts[4]!.y + 68);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = amber;
        ctx.font = '11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('STALE v1 FENCED -> LATE_SEND', pts[2]!.x + 24, pts[1]!.y + 66);
      }

      // SSRF pre-socket containment blade
      if (ssrf) {
        ctx.strokeStyle = crimson;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(pts[2]!.x + 48, pts[2]!.y - 46);
        ctx.lineTo(pts[2]!.x + 48, pts[2]!.y + 46);
        ctx.stroke();
        ctx.fillStyle = crimson;
        ctx.font = 'bold 11px "IBM Plex Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText('0 B PRE-SOCKET WALL', pts[2]!.x + 58, pts[2]!.y + 4);
      }

      const titles = ['01 INGEST', '02 LEASE', '03 SSRF GATE', '04 DISPATCH', '05 OUTCOME'];
      const subs = [
        'Accepted',
        fenced ? 'v1 -> v2' : 'Claim v1',
        ssrf ? 'DENY 169.254' : 'Pin 93.184',
        backoff ? 'Coil +15s' : ssrf ? 'Halted' : 'TLS 1.3',
        ssrf ? '0 B Trap' : gone ? '410 Off' : backoff ? 'Pending' : '200 OK',
      ];

      pts.forEach((p, i) => {
        const halted = ssrf && i > 2;
        const col =
          i === 0
            ? cyan
            : (ssrf && i === 2) || gone
              ? crimson
              : (fenced && i === 1) || backoff
                ? amber
                : emerald;
        const rx = Math.min(44, w * 0.085);
        const ry = Math.min(20, w * 0.04);
        const dp = 12;

        ctx.save();
        ctx.globalAlpha = halted ? 0.35 : 1;
        ctx.fillStyle = elev;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - ry);
        ctx.lineTo(p.x + rx, p.y);
        ctx.lineTo(p.x, p.y + ry);
        ctx.lineTo(p.x - rx, p.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = sec;
        ctx.beginPath();
        ctx.moveTo(p.x - rx, p.y);
        ctx.lineTo(p.x, p.y + ry);
        ctx.lineTo(p.x, p.y + ry + dp);
        ctx.lineTo(p.x - rx, p.y + dp);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p.x + rx, p.y);
        ctx.lineTo(p.x, p.y + ry);
        ctx.lineTo(p.x, p.y + ry + dp);
        ctx.lineTo(p.x + rx, p.y + dp);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = ink;
        ctx.font = 'bold 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(titles[i]!, p.x, p.y - ry - 18);
        ctx.fillStyle = col;
        ctx.font = '10px "IBM Plex Mono", monospace';
        ctx.fillText(subs[i]!, p.x, p.y - ry - 5);
        ctx.restore();
      });

      // Deterministic, scenario-synchronized signal marker (stops cleanly at target/terminal state)
      const progressFrac = stepRatio * animFrac;
      let px: number;
      let py: number;
      if (ssrf && progressFrac >= 0.95) {
        px = pts[2]!.x + 38;
        py = pts[2]!.y - 3;
      } else {
        const pr = progressFrac * end;
        const seg = Math.min(end - 1, Math.floor(pr));
        const frac = pr - seg;
        px = pts[seg]!.x + (pts[seg + 1]!.x - pts[seg]!.x) * frac;
        py =
          backoff && seg === 2
            ? pts[seg]!.y +
              (pts[seg + 1]!.y - pts[seg]!.y) * frac +
              Math.sin(frac * Math.PI * 6) * 18
            : pts[seg]!.y + (pts[seg + 1]!.y - pts[seg]!.y) * frac;
      }

      const markerColor = ssrf || gone ? crimson : backoff ? amber : emerald;
      ctx.fillStyle = markerColor;
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();

      // Terminal / settled state halo
      if (animFrac >= 1) {
        ctx.strokeStyle = markerColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(px, py, 9.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      if (cancelled) return;
      if (reduced || document.visibilityState === 'hidden') {
        draw(1);
        return;
      }
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / ANIM_DURATION_MS);
      const eased = 1 - Math.pow(1 - t, 3);
      draw(eased);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    if (reduced) {
      draw(1);
    } else {
      draw(0.05);
      rafId = requestAnimationFrame(tick);
    }

    const onResize = () => draw(1);
    window.addEventListener('resize', onResize);
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [scenarioId, visibleSteps, totalSteps, resolvedTheme, ssrf]);

  return (
    <div className="wb-isometric-stage">
      <canvas
        ref={canvasRef}
        className="wb-isometric-canvas"
        data-scenario={scenarioId}
        data-terminal={isTerminal ? 'true' : 'false'}
        role="img"
        aria-label={`Isometric 5-stage delivery visualization for ${scenarioId} (${visibleSteps} of ${totalSteps} steps)`}
      />
    </div>
  );
}
