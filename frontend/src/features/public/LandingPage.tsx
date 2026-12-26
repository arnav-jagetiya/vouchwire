import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, GitBranch, ShieldAlert } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { ensureEditorialFontsLoaded } from '../../lib/editorial-fonts';
import { prefersReducedMotion } from '../../lib/motion';
import { useTheme } from '../../lib/theme-context';
import { SessionContext } from '../session/session-context';
import type { CardTargetAnchors } from './AttestedConduit3D';
import { AttestedConduitStage } from './AttestedConduitStage';

const AttestedConduit3D = lazy(() =>
  import('./AttestedConduit3D').then((m) => ({ default: m.AttestedConduit3D })),
);
import { EditorialIndexRail } from './EditorialIndexRail';
import { EventFolio } from './EventFolio';
import { HeroOpticalBackdrop } from './HeroOpticalBackdrop';
import { LANDING_SCENARIOS, type LandingScenarioId } from './landingScenarios';
import { RecoveryChronology } from './RecoveryChronology';
import { ReplayLineagePreview } from './ReplayLineagePreview';
import { useWorkspaceFolio } from './useWorkspaceFolio';

type EgressProbeTarget = 'ssrf' | 'public';

const PRODUCT_SURFACES = [
  {
    name: 'Playground',
    to: '/playground',
    description:
      'Five interactive failure scenarios with client-side WebCrypto Standard Webhooks signing.',
  },
  {
    name: 'Operations Console',
    to: '/console',
    description:
      'Workspace, endpoint, dual-active secret rotation, and 24-hour UTC delivery telemetry.',
  },
  {
    name: 'Delivery Inspector',
    to: '/inspector',
    description:
      'Chronological attempt waterfall, wire contract, retry controls, and confirmed D0 -> D1 replay.',
  },
  {
    name: 'Documentation',
    to: '/docs',
    description:
      'Technical guides covering Standard Webhooks signing, retry horizons, and egress rules.',
  },
] as const;

const PROVENANCE_ITEMS = [
  {
    code: 'SIGNING · STANDARD WEBHOOKS',
    tone: 'succeeded' as const,
    summary:
      'Every outbound delivery is signed with HMAC-SHA256 headers and supports zero-downtime dual-active secret rotation.',
  },
  {
    code: 'EGRESS · PRE-SOCKET GUARDRAILS',
    tone: 'warning' as const,
    summary:
      'Private networks, loopback addresses, and cloud metadata endpoints are blocked before opening outbound sockets.',
  },
  {
    code: 'LINEAGE · AT-LEAST-ONCE & REPLAY',
    tone: 'neutral' as const,
    summary:
      'Claim-version fencing prevents stale worker overwrites while preserving immutable attempt history and traceable replay.',
  },
] as const;

export default function LandingPage() {
  const { resolvedTheme } = useTheme();
  const sessionCtx = useContext(SessionContext);
  const authenticated = sessionCtx?.state.kind === 'authenticated';
  const folioState = useWorkspaceFolio(authenticated);
  const [scenarioId, setScenarioId] = useState<LandingScenarioId>('fenced');
  const [egressProbe, setEgressProbe] = useState<EgressProbeTarget>('ssrf');
  const [replayTriggered, setReplayTriggered] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [cardTargets, setCardTargets] = useState<CardTargetAnchors | null>(null);

  const panelId = useId();
  const getTabId = (id: LandingScenarioId) => `${panelId}-tab-${id}`;
  const stageRef = useRef<HTMLDivElement>(null);
  const observatoryRef = useRef<HTMLDivElement>(null);
  const folioWrapRef = useRef<HTMLDivElement>(null);
  const lineageWrapRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const handleWebglFallback = useCallback(() => setWebglFailed(true), []);

  useEffect(() => {
    void ensureEditorialFontsLoaded().catch(() => undefined);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  function handleStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || prefersReducedMotion() || !stageRef.current) {
      return;
    }
    const rect = stageRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      if (!stageRef.current) return;
      stageRef.current.style.setProperty('--vw-px', nx.toFixed(3));
      stageRef.current.style.setProperty('--vw-py', ny.toFixed(3));
    });
  }

  function handleStagePointerLeave() {
    if (!stageRef.current) return;
    stageRef.current.style.setProperty('--vw-px', '0');
    stageRef.current.style.setProperty('--vw-py', '0');
  }

  const demoScenario =
    LANDING_SCENARIOS.find((item) => item.id === scenarioId) ?? LANDING_SCENARIOS[0];
  const activeScenario = folioState.kind === 'ready' ? folioState.scenario : demoScenario;

  const recomputeTargets = useCallback(() => {
    const stageEl = observatoryRef.current;
    const folioEl = folioWrapRef.current;
    const lineageEl = lineageWrapRef.current;
    if (!stageEl || !folioEl || !lineageEl) return;

    const sRect = stageEl.getBoundingClientRect();
    const fRect = folioEl.getBoundingClientRect();
    const lRect = lineageEl.getBoundingClientRect();
    if (sRect.width === 0 || sRect.height === 0) return;

    const isStacked = lRect.top >= fRect.bottom - 4;
    setCardTargets({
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
    });
  }, []);

  useLayoutEffect(() => {
    recomputeTargets();
    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => recomputeTargets()) : null;
    if (ro) {
      if (observatoryRef.current) ro.observe(observatoryRef.current);
      if (folioWrapRef.current) ro.observe(folioWrapRef.current);
      if (lineageWrapRef.current) ro.observe(lineageWrapRef.current);
    }
    window.addEventListener('resize', recomputeTargets);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recomputeTargets);
    };
  }, [recomputeTargets, resolvedTheme, folioState.kind, activeScenario?.id]);

  if (!demoScenario || !activeScenario) {
    return null;
  }
  const activePathways =
    activeScenario.tone === 'replay' ? [1] : activeScenario.tone === 'warning' ? [0] : [0, 1];

  return (
    <PublicLayout>
      {/* Sections 1 & 2 — Attested Observatory Hero, Centerpiece & Floating Panels */}
      <div
        ref={stageRef}
        className="vw-hero-stage"
        onPointerMove={handleStagePointerMove}
        onPointerLeave={handleStagePointerLeave}
      >
        <HeroOpticalBackdrop />
        <section className="r06-hero-space" aria-label="Interactive webhook event demonstration">
          <div className="vw-hero-grid">
            <div className="vw-hero-editorial">
              <div className="vw-hero-eyebrow mono">
                <span className="vw-hero-eyebrow-dot" aria-hidden="true" />
                <span>
                  {folioState.kind === 'ready'
                    ? `LIVE WORKSPACE · ${folioState.workspace.name.toUpperCase()}`
                    : 'OUTBOUND WEBHOOK RELIABILITY'}
                </span>
              </div>

              <h1 id="page-title" tabIndex={-1} className="r06-h1-lead">
                Every event <em className="editorial-display">accounted for</em>. Every{' '}
                <em className="editorial-display">delivery</em> understood.
              </h1>

              <p className="r06-hero-aside">
                Know what happened on the wire, understand why a stalled worker was fenced, and
                recover with confidence across every outbound webhook delivery.
              </p>

              <div className="r06-hero-actions">
                {authenticated ? (
                  <>
                    <Link to="/console" className="r06-hero-cta r06-hero-cta--primary">
                      <span>Open Operations Console</span>
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                    <Link to="/playground" className="r06-hero-cta r06-hero-cta--secondary">
                      <span>Open Live Playground</span>
                    </Link>
                  </>
                ) : (
                  <>
                    <Link to="/playground" className="r06-hero-cta r06-hero-cta--primary">
                      <span>Open Live Playground</span>
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                    <Link to="/docs" className="r06-hero-cta r06-hero-cta--secondary">
                      <span>Read Documentation</span>
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  </>
                )}
              </div>

              {folioState.kind === 'anonymous' ? (
                <div className="vw-hero-rail-wrap">
                  <EditorialIndexRail
                    scenarios={LANDING_SCENARIOS}
                    activeId={activeScenario.id}
                    onSelect={setScenarioId}
                    getTabId={getTabId}
                    panelId={panelId}
                  />
                </div>
              ) : folioState.kind === 'ready' ? (
                <div className="vw-hero-rail-wrap">
                  <Link
                    to={`/inspector?workspaceId=${folioState.workspace.id}&applicationId=${folioState.application.id}&deliveryId=${folioState.delivery.id}`}
                    className="r06-detail-toggle"
                  >
                    <span>Inspect live delivery in Delivery Inspector</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </div>
              ) : null}
            </div>

            <div ref={observatoryRef} className="vw-hero-observatory vw-proto-conduit-col">
              <div className="vw-proto-3d-layer" aria-hidden="true">
                {webglFailed ? (
                  <AttestedConduitStage tone={activeScenario.tone} />
                ) : (
                  <Suspense fallback={<AttestedConduitStage tone={activeScenario.tone} />}>
                    <AttestedConduit3D
                      theme={resolvedTheme}
                      tone={activeScenario.tone}
                      lifecycleStep={Number(activeScenario.index) || 0}
                      playing={!prefersReducedMotion()}
                      activePathways={activePathways}
                      cardTargets={cardTargets}
                      onFallback={handleWebglFallback}
                    />
                  </Suspense>
                )}
              </div>

              <div className="vw-proto-crystal-spacer" aria-hidden="true" />

              <div className="sr-only" aria-live="polite" aria-atomic="true">
                {`Scenario ${activeScenario.index}: ${activeScenario.railLabel} — ${activeScenario.outcomeLabel}`}
              </div>

              <div className="vw-floating-panels vw-proto-panels">
                <div ref={folioWrapRef} className="vw-floating-primary">
                  <span
                    className={`vw-proto-port-socket vw-proto-port-socket--${activeScenario.tone}`}
                    aria-hidden="true"
                  />
                  {folioState.kind === 'loading' ? (
                    <div className="r06-folio-band" role="status" aria-live="polite">
                      <div className="r06-folio-frame">
                        <div className="r06-folio-content">
                          <p className="r06-folio-summary">Loading latest workspace event…</p>
                        </div>
                      </div>
                    </div>
                  ) : folioState.kind === 'empty-workspace' ? (
                    <div className="r06-folio-band">
                      <div className="r06-folio-frame">
                        <div className="r06-folio-content">
                          <h2 className="r06-folio-event">No workspace events yet</h2>
                          <p className="r06-folio-summary">
                            Create your first workspace in the Operations Console to register
                            applications, configure HTTPS endpoints, and inspect real deliveries.
                          </p>
                          <div className="r06-folio-bar">
                            <Link to="/workspaces" className="r06-detail-toggle">
                              Create your first workspace{' '}
                              <ArrowRight size={14} aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : folioState.kind === 'empty-application' ||
                    folioState.kind === 'empty-delivery' ? (
                    <div className="r06-folio-band">
                      <div className="r06-folio-frame">
                        <div className="r06-folio-content">
                          <h2 className="r06-folio-event">
                            {folioState.kind === 'empty-application'
                              ? `${folioState.workspace.name}: register an application`
                              : `${folioState.workspace.name}: awaiting first webhook delivery`}
                          </h2>
                          <p className="r06-folio-summary">
                            {folioState.kind === 'empty-application'
                              ? 'Add an application and HTTPS webhook endpoint to begin tracking live deliveries.'
                              : `No deliveries recorded yet in ${folioState.application.name}. Send a test ping or ingest an event to populate this folio.`}
                          </p>
                          <div className="r06-folio-bar">
                            <Link
                              to={
                                folioState.kind === 'empty-application'
                                  ? `/workspaces/${folioState.workspace.id}`
                                  : `/workspaces/${folioState.workspace.id}/applications/${folioState.application.id}`
                              }
                              className="r06-detail-toggle"
                            >
                              Continue setup in Console <ArrowRight size={14} aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : folioState.kind === 'unavailable' ? (
                    <div className="r06-folio-band" role="status">
                      <div className="r06-folio-frame">
                        <div className="r06-folio-content">
                          <h2 className="r06-folio-event">Workspace telemetry unavailable</h2>
                          <p className="r06-folio-summary">
                            Live workspace events could not be loaded right now. Open the Operations
                            Console to verify session and workspace status.
                          </p>
                          <div className="r06-folio-bar">
                            <Link to="/console" className="r06-detail-toggle">
                              Open Operations Console <ArrowRight size={14} aria-hidden="true" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <EventFolio
                      key={`${folioState.kind}-${activeScenario.id}`}
                      scenario={activeScenario}
                      panelId={panelId}
                      tabId={getTabId(activeScenario.id)}
                    />
                  )}
                </div>

                <div ref={lineageWrapRef} className="vw-lineage-wrap">
                  <span
                    className={`vw-proto-port-socket vw-proto-port-socket--lineage vw-proto-port-socket--${activeScenario.tone}`}
                    aria-hidden="true"
                  />
                  <ReplayLineagePreview
                    scenario={activeScenario}
                    liveDelivery={folioState.kind === 'ready' ? folioState.delivery : null}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Section 3 — Fenced Recovery Chronology */}
      <RecoveryChronology />

      {/* Section 4 — Polarity-Inverted Capabilities & Differentiators */}
      <section
        id="capabilities"
        className="r06-polarity-band"
        aria-label="Pre-socket egress protection and replay lineage"
      >
        <div className="r06-polarity-inner">
          <div className="r06-polarity-col">
            <span className="r06-polarity-kicker mono">A · PRE-SOCKET EGRESS PROTECTION</span>
            <h2 className="r06-polarity-h2">Private networks halted at zero bytes.</h2>
            <div
              className={`r06-egress-readout r06-egress-readout--${egressProbe} mono`}
              role="status"
              aria-live="polite"
            >
              {egressProbe === 'ssrf' ? (
                <>
                  <ShieldAlert size={16} aria-hidden="true" />
                  <span>169.254.169.254 -&gt; SSRF_BLOCKED (0 B SENT · ENDPOINT DISABLED)</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>
                    93.184.216.34 -&gt; PUBLIC IP VERIFIED · PINNED TLS 1.3 (200 OK · 51 ms)
                  </span>
                </>
              )}
            </div>
            <p className="r06-polarity-note">
              Simulated client-side demonstration only—no sockets are opened and no network requests
              leave your browser.
            </p>
            <div className="r06-polarity-actions">
              <button
                type="button"
                className={`r06-ala-btn${egressProbe === 'ssrf' ? ' r06-ala-btn--active' : ''}`}
                aria-pressed={egressProbe === 'ssrf'}
                onClick={() => setEgressProbe('ssrf')}
              >
                Probe 169.254.169.254
              </button>
              <button
                type="button"
                className={`r06-ala-btn${egressProbe === 'public' ? ' r06-ala-btn--active' : ''}`}
                aria-pressed={egressProbe === 'public'}
                onClick={() => setEgressProbe('public')}
              >
                Probe 93.184.216.34
              </button>
            </div>
          </div>

          <div className="r06-polarity-col">
            <span className="r06-polarity-kicker mono">B · REPLAY LINEAGE</span>
            <h2 className="r06-polarity-h2">Immutable history, one child replay.</h2>
            <div className="r06-replay-readout" role="status" aria-live="polite">
              <GitBranch size={16} aria-hidden="true" />
              <span>
                {replayTriggered
                  ? 'Replay simulated: Parent D0 history preserved untouched; single traceable child D1 created and delivered HTTP 200 (44 ms).'
                  : 'Parent delivery D0 preserves every failed attempt immutably. Triggering Replay creates at most one traceable child delivery D1.'}
              </span>
            </div>
            <p className="r06-polarity-note">
              Simulated lineage preview—a uniqueness constraint enforces a single child replay per
              parent delivery.
            </p>
            <div className="r06-polarity-actions">
              <button
                type="button"
                className={`r06-ala-btn${replayTriggered ? ' r06-ala-btn--active' : ''}`}
                aria-pressed={replayTriggered}
                onClick={() => setReplayTriggered((prev) => !prev)}
              >
                {replayTriggered ? 'Reset D0 -> D1 preview' : 'Simulate Replay D0 -> D1'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5 — Playground & Product Surface Entry */}
      <section
        id="playground-entry"
        className="r06-sec-band"
        aria-labelledby="playground-entry-heading"
      >
        <h2 id="playground-entry-heading" className="r06-sec-h2">
          Simulate safely before wiring production traffic.
        </h2>
        <div className="r06-split-editorial">
          <div>
            <p className="r06-sec-copy">
              The Playground runs entirely in your browser with simulated fixtures and WebCrypto
              Standard Webhooks signatures. No live credentials are exposed and no outbound
              production requests are made.
            </p>
            <div className="r06-cta-row">
              <Link to="/playground" className="vw-button r06-cta-main">
                <span>Open Live Playground</span>
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
              <Link to="/docs" className="vw-button vw-button--ghost r06-cta-ghost">
                Read Documentation
              </Link>
            </div>
          </div>

          <ul className="r06-sys-rows" aria-label="Vouchwire product surfaces">
            {PRODUCT_SURFACES.map((surface) => (
              <li key={surface.to} className="r06-sys-row">
                <Link to={surface.to} className="r06-sys-link">
                  <strong>{surface.name}</strong>
                  <span>{surface.description}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Section 6 — Product Trust & Delivery Guarantees */}
      <section
        id="evidence-trust"
        className="r06-sec-band"
        aria-labelledby="evidence-trust-heading"
      >
        <div className="r06-sec-head-row">
          <h2 id="evidence-trust-heading" className="r06-sec-h2">
            Built for accountable event delivery.
          </h2>
          <Link to="/docs" className="text-link">
            Read Technical Documentation
          </Link>
        </div>

        <div className="r06-prov-strip">
          {PROVENANCE_ITEMS.map((item) => (
            <article key={item.code} className="r06-prov-cell">
              <div className={`r06-prov-code r06-prov-code--${item.tone} mono`}>{item.code}</div>
              <p className="r06-prov-copy">{item.summary}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Section 7 — Final Conversion */}
      <section id="final-cta" className="r06-sec-close" aria-labelledby="final-cta-heading">
        <h2 id="final-cta-heading" className="r06-close-h2">
          Deliver with proof, not guesswork.
        </h2>
        <div className="r06-cta-row">
          <Link to="/playground" className="vw-button r06-cta-main">
            <span>Open Live Playground</span>
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
          <Link to="/docs" className="vw-button vw-button--ghost r06-cta-ghost">
            Read Documentation
          </Link>
        </div>
      </section>
    </PublicLayout>
  );
}
