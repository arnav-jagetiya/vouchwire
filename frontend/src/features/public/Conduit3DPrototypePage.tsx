import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle2, GitBranch, Pause, Play } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { prefersReducedMotion } from '../../lib/motion';
import { useTheme } from '../../lib/theme-context';
import type { CardTargetAnchors } from './AttestedConduit3D';
import { AttestedConduitStage } from './AttestedConduitStage';
import { CONDUIT_LIFECYCLE_STAGES } from './conduitLifecycle';

const AttestedConduit3D = lazy(() =>
  import('./AttestedConduit3D').then((m) => ({ default: m.AttestedConduit3D })),
);

const LINEAGE_NODES = [
  { x: 16, y: 20, label: 'D0' },
  { x: 64, y: 20, label: 'v1' },
  { x: 112, y: 20, label: 'v2' },
  { x: 164, y: 20, label: 'D1' },
] as const;

/**
 * Isolated prototype route (/proto/conduit-3d) uniting the transparent brilliant-cut
 * 3D Attested Conduit with physically anchored 3D pathways and synchronized lifecycle cards.
 */
export default function Conduit3DPrototypePage() {
  const { resolvedTheme } = useTheme();
  const [stepIndex, setStepIndex] = useState(3);
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  const [webglFailed, setWebglFailed] = useState(false);
  const [cardTargets, setCardTargets] = useState<CardTargetAnchors | null>(null);

  const stageColRef = useRef<HTMLDivElement>(null);
  const folioCardRef = useRef<HTMLElement>(null);
  const lineageCardRef = useRef<HTMLElement>(null);

  const stage = CONDUIT_LIFECYCLE_STAGES[stepIndex] ?? CONDUIT_LIFECYCLE_STAGES[3]!;
  const handleFallback = useCallback(() => setWebglFailed(true), []);

  useEffect(() => {
    if (!playing || prefersReducedMotion()) return undefined;
    const id = window.setInterval(() => {
      setStepIndex((prev) => (prev + 1) % CONDUIT_LIFECYCLE_STAGES.length);
    }, 2200);
    return () => window.clearInterval(id);
  }, [playing]);

  const recomputeTargets = useCallback(() => {
    const stageEl = stageColRef.current;
    const folioEl = folioCardRef.current;
    const lineageEl = lineageCardRef.current;
    if (!stageEl || !folioEl || !lineageEl) return;

    const sRect = stageEl.getBoundingClientRect();
    const fRect = folioEl.getBoundingClientRect();
    const lRect = lineageEl.getBoundingClientRect();
    if (sRect.width === 0 || sRect.height === 0) return;

    const isStacked = lRect.top >= fRect.bottom - 4;
    const next: CardTargetAnchors = {
      isStacked,
      stageWidth: Math.round(sRect.width),
      folioPort: {
        x: Math.round((fRect.left - sRect.left + fRect.width * 0.5) * 10) / 10,
        y: Math.round((fRect.top - sRect.top) * 10) / 10,
      },
      folioTopRight: {
        x: Math.round((fRect.right - sRect.left) * 10) / 10,
        y: Math.round((fRect.top - sRect.top) * 10) / 10,
      },
      lineagePort: {
        x: Math.round((lRect.left - sRect.left + lRect.width * (isStacked ? 0.85 : 0.5)) * 10) / 10,
        y: Math.round((lRect.top - sRect.top) * 10) / 10,
      },
      gutterX: Math.min(Math.round(sRect.width) - 8, Math.round(fRect.right - sRect.left) + 12),
    };
    setCardTargets(next);
  }, []);

  useLayoutEffect(() => {
    let raf = 0;
    const scheduleRecompute = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => recomputeTargets());
    };
    recomputeTargets();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleRecompute()) : null;
    if (ro) {
      if (stageColRef.current) ro.observe(stageColRef.current);
      if (folioCardRef.current) ro.observe(folioCardRef.current);
      if (lineageCardRef.current) ro.observe(lineageCardRef.current);
    }
    window.addEventListener('resize', scheduleRecompute);
    return () => {
      window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', scheduleRecompute);
    };
  }, [recomputeTargets, resolvedTheme, stepIndex]);

  return (
    <PublicLayout>
      <div className="vw-hero-stage" style={{ minHeight: 'calc(100vh - 56px)' }}>
        <section className="r06-hero-space" aria-label="3D Attested Conduit event intelligence">
          <div className="vw-hero-grid vw-proto-grid">
            <div className="vw-hero-editorial">
              <div className="vw-hero-eyebrow mono">
                <span className="vw-hero-eyebrow-dot" aria-hidden="true" />
                <span>OUTBOUND WEBHOOK RELIABILITY · {resolvedTheme.toUpperCase()}</span>
              </div>
              <h1 id="page-title" tabIndex={-1} className="r06-h1-lead">
                Every event <em className="editorial-display">accounted for</em>. Every{' '}
                <em className="editorial-display">delivery</em> understood.
              </h1>
              <p className="r06-hero-aside">
                Know what happened on the wire, understand why a stalled worker was fenced, and
                recover with confidence.
              </p>

              <div className="vw-proto-controls" role="group" aria-label="Delivery lifecycle steps">
                <button
                  type="button"
                  className="r06-ala-btn"
                  onClick={() => setPlaying((p) => !p)}
                  aria-pressed={playing}
                >
                  {playing ? (
                    <Pause size={13} aria-hidden="true" />
                  ) : (
                    <Play size={13} aria-hidden="true" />
                  )}
                  <span>{playing ? 'Pause cycle' : 'Play cycle'}</span>
                </button>
                {CONDUIT_LIFECYCLE_STAGES.map((item) => (
                  <button
                    key={item.stepNumber}
                    type="button"
                    className={`r06-ala-btn${item.index === stepIndex ? ' r06-ala-btn--active' : ''}`}
                    onClick={() => {
                      setPlaying(false);
                      setStepIndex(item.index);
                    }}
                  >
                    {item.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <div
              ref={stageColRef}
              className="vw-proto-conduit-col"
              data-lifecycle-step={stepIndex}
              data-lifecycle-tone={stage.tone}
              data-folio-target-x={cardTargets?.folioPort.x ?? ''}
              data-folio-target-y={cardTargets?.folioPort.y ?? ''}
              data-lineage-target-x={cardTargets?.lineagePort.x ?? ''}
              data-lineage-target-y={cardTargets?.lineagePort.y ?? ''}
            >
              <div className="vw-proto-3d-layer" aria-hidden="true">
                {webglFailed ? (
                  <AttestedConduitStage tone={stage.tone} />
                ) : (
                  <Suspense fallback={<AttestedConduitStage tone={stage.tone} />}>
                    <AttestedConduit3D
                      theme={resolvedTheme}
                      tone={stage.tone}
                      lifecycleStep={stepIndex}
                      playing={playing}
                      activePathways={stage.activePathways}
                      cardTargets={cardTargets}
                      onFallback={handleFallback}
                    />
                  </Suspense>
                )}
              </div>

              <div className="vw-proto-crystal-spacer" aria-hidden="true" />

              <div className="vw-floating-panels vw-proto-panels">
                <article
                  ref={folioCardRef}
                  className="r06-folio-frame vw-proto-event-card"
                  aria-label="Interactive demonstration event panel"
                >
                  <span
                    className={`vw-proto-port-socket vw-proto-port-socket--${stage.tone}`}
                    aria-hidden="true"
                  />
                  <div className="r06-folio-content">
                    <div className="r06-folio-head">
                      <span className="vw-lineage-badge mono">{stage.badgeLabel}</span>
                      <span className={`r06-folio-outcome r06-folio-outcome--${stage.tone} mono`}>
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>{stage.outcomeLabel}</span>
                      </span>
                    </div>
                    <h2 className="r06-folio-event">{stage.eventType}</h2>
                    <p className="r06-folio-summary">{stage.summary}</p>
                    <div className="r06-folio-bar">
                      <span className="r06-folio-meta mono">
                        {stage.eventId} -&gt; {stage.deliveryId} · {stage.workerTransition}
                      </span>
                    </div>
                  </div>
                </article>

                <aside
                  ref={lineageCardRef}
                  className="vw-lineage-panel vw-proto-lineage-card"
                  aria-label="Replay lineage summary"
                >
                  <span
                    className={`vw-proto-port-socket vw-proto-port-socket--lineage vw-proto-port-socket--${stage.tone}`}
                    aria-hidden="true"
                  />
                  <div className="vw-lineage-head">
                    <span className="vw-lineage-title">
                      <GitBranch size={14} aria-hidden="true" />
                      <span>Replay Lineage</span>
                    </span>
                    <span className="vw-lineage-badge mono">DEMO</span>
                  </div>
                  <p className="vw-lineage-summary mono">{stage.lineageSummary}</p>
                  <svg
                    className="vw-lineage-graph"
                    viewBox="0 0 180 40"
                    aria-hidden="true"
                    data-testid="replay-lineage-graph"
                  >
                    <line x1="16" y1="20" x2="164" y2="20" className="vw-lineage-track" />
                    {LINEAGE_NODES.map((node, idx) => {
                      const active = idx <= stage.lineageActiveNode;
                      const current = idx === stage.lineageActiveNode;
                      return (
                        <g key={node.label}>
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={current ? 5.5 : 4}
                            className={`vw-lineage-dot${active ? ' vw-lineage-dot--active' : ''}${current ? ` vw-lineage-dot--${stage.tone}` : ''}`}
                          />
                        </g>
                      );
                    })}
                  </svg>
                  <div className="vw-lineage-foot mono">
                    {stage.eventId} -&gt; {stage.deliveryId}
                  </div>
                </aside>
              </div>
            </div>
          </div>
        </section>
      </div>
    </PublicLayout>
  );
}
