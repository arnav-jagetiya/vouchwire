import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, GitBranch, ShieldAlert } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { ensureEditorialFontsLoaded } from '../../lib/editorial-fonts';
import { EditorialIndexRail } from './EditorialIndexRail';
import { EventFolio } from './EventFolio';
import { LANDING_SCENARIOS, type LandingScenarioId } from './landingScenarios';
import { RecoveryChronology } from './RecoveryChronology';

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
    code: 'POSTURE · NOT_DEPLOYED',
    tone: 'warning' as const,
    summary:
      'Pre-production status is disclosed explicitly—never obscured behind synthetic uptime or traffic claims.',
  },
  {
    code: 'VERIFICATION · COMMIT-PINNED',
    tone: 'succeeded' as const,
    summary:
      'Every backend, frontend, and Playwright verification record is pinned to its exact commit and tree state.',
  },
  {
    code: 'GUARANTEE · AT-LEAST-ONCE',
    tone: 'neutral' as const,
    summary:
      'Claim-version fencing prevents stale worker corruption in Vouchwire’s ledger while preserving full attempt history.',
  },
] as const;

export default function LandingPage() {
  const [scenarioId, setScenarioId] = useState<LandingScenarioId>('fenced');
  const [egressProbe, setEgressProbe] = useState<EgressProbeTarget>('ssrf');
  const [replayTriggered, setReplayTriggered] = useState(false);

  const panelId = useId();
  const getTabId = (id: LandingScenarioId) => `${panelId}-tab-${id}`;

  useEffect(() => {
    void ensureEditorialFontsLoaded().catch(() => undefined);
  }, []);

  const activeScenario =
    LANDING_SCENARIOS.find((item) => item.id === scenarioId) ?? LANDING_SCENARIOS[0];
  if (!activeScenario) {
    return null;
  }

  return (
    <PublicLayout>
      {/* Sections 1 & 2 — Hero, Architectural Event Folio & Editorial Index Rail */}
      <section className="r06-hero-space" aria-label="Interactive webhook event demonstration">
        <div className="r06-hero-top">
          <h1 id="page-title" tabIndex={-1} className="r06-h1-lead">
            Every event <em className="editorial-display">accounted for</em>. Every{' '}
            <em className="editorial-display">delivery</em> understood.
          </h1>
          <p className="r06-hero-aside">
            Know what happened on the wire, understand why a stalled worker was fenced, and recover
            with confidence across every outbound webhook delivery.
          </p>
        </div>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {`Scenario ${activeScenario.index}: ${activeScenario.railLabel} — ${activeScenario.outcomeLabel}`}
        </div>

        <EventFolio
          key={activeScenario.id}
          scenario={activeScenario}
          panelId={panelId}
          tabId={getTabId(activeScenario.id)}
        />

        <div className="r06-hero-bottom">
          <EditorialIndexRail
            scenarios={LANDING_SCENARIOS}
            activeId={activeScenario.id}
            onSelect={setScenarioId}
            getTabId={getTabId}
            panelId={panelId}
          />
          <p className="r06-h1-tail" aria-hidden="true">
            for on <em className="editorial-display">the wire.</em>
          </p>
        </div>
      </section>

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
                  ? 'Replay simulated: Parent D0 history preserved untouched; single child D1 created (uq_delivery_replay_child) and delivered HTTP 200 (44 ms).'
                  : 'Parent delivery D0 preserves every failed attempt immutably. Triggering Replay creates at most one traceable child delivery D1.'}
              </span>
            </div>
            <p className="r06-polarity-note">
              Simulated lineage preview—uq_delivery_replay_child enforces a single child per parent
              inside PostgreSQL.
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
              <Link to="/evidence" className="vw-button vw-button--ghost r06-cta-ghost">
                Inspect Verification Ledger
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

      {/* Section 6 — Engineering Trust & Provenance */}
      <section
        id="evidence-trust"
        className="r06-sec-band"
        aria-labelledby="evidence-trust-heading"
      >
        <div className="r06-sec-head-row">
          <h2 id="evidence-trust-heading" className="r06-sec-h2">
            Honest pre-production provenance.
          </h2>
          <Link to="/evidence" className="text-link">
            Inspect Engineering Evidence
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
