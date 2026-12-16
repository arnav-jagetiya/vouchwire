import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, KeyRound, Play, RotateCcw, ShieldAlert } from 'lucide-react';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker } from '../../components/ui/TimelineMarker';
import { MOTION_DURATION_MS, animateElement, runViewTransition } from '../../lib/motion';
import {
  SANDBOX_ACTIVE_SECRET,
  SANDBOX_PREVIOUS_SECRET,
  WORKBENCH_SCENARIOS,
  computeSimulatedSignatureSet,
  type WorkbenchScenario,
  type WorkbenchScenarioId,
} from './signalWorkbenchData';

export interface SignalWorkbenchProps {
  scenarios?: WorkbenchScenario[];
  initialScenarioId?: WorkbenchScenarioId;
  initialStepsVisible?: number;
  compactHeader?: boolean;
  showDisclaimer?: boolean;
  onScenarioSelect?: (scenarioId: WorkbenchScenarioId) => void;
}

const DEFAULT_STAGE_STEP = 1;

function stageStrokeColor(status: WorkbenchScenario['stages'][number]['status']): string {
  switch (status) {
    case 'succeeded':
      return 'var(--chart-succeeded)';
    case 'failed':
      return 'var(--chart-failed)';
    case 'in-flight':
      return 'var(--chart-in-flight)';
    case 'pending':
    case 'late':
      return 'var(--chart-pending)';
    case 'abandoned':
      return 'var(--chart-abandoned)';
    default:
      return 'var(--chart-series-line)';
  }
}

export function SignalWorkbench({
  scenarios = WORKBENCH_SCENARIOS,
  initialScenarioId = '200_pinned_tls',
  initialStepsVisible,
  compactHeader = false,
  showDisclaimer = true,
  onScenarioSelect,
}: SignalWorkbenchProps) {
  const defaultScenario = scenarios.find((s) => s.id === initialScenarioId) ?? scenarios[0]!;
  const [scenarioId, setScenarioId] = useState<WorkbenchScenarioId>(defaultScenario.id);
  const [signingMode, setSigningMode] = useState<'single' | 'rotation'>('single');
  const [visibleSteps, setVisibleSteps] = useState<number>(
    initialStepsVisible ?? defaultScenario.steps.length,
  );
  const [signatureHeader, setSignatureHeader] = useState<string>('Computing HMAC-SHA256…');
  const stageGridRef = useRef<HTMLDivElement | null>(null);

  const scenario = scenarios.find((s) => s.id === scenarioId) ?? defaultScenario;
  const shownSteps = scenario.steps.slice(0, visibleSteps);
  const activeOutcome = shownSteps[shownSteps.length - 1] ?? scenario.steps[0]!;

  useEffect(() => {
    let mounted = true;
    const activeSecrets =
      signingMode === 'rotation'
        ? [SANDBOX_ACTIVE_SECRET, SANDBOX_PREVIOUS_SECRET]
        : [SANDBOX_ACTIVE_SECRET];

    void computeSimulatedSignatureSet(
      activeSecrets,
      scenario.payload,
      scenario.webhookId,
      scenario.timestamp,
    )
      .then((header) => {
        if (mounted) {
          setSignatureHeader(header);
        }
      })
      .catch(() => {
        if (mounted) {
          setSignatureHeader(
            signingMode === 'rotation'
              ? 'v1,sim_primary_sig_v2 v1,sim_secondary_sig_v1'
              : 'v1,sim_primary_sig_v2',
          );
        }
      });

    return () => {
      mounted = false;
    };
  }, [scenario.payload, scenario.webhookId, scenario.timestamp, signingMode]);

  function handleSelectScenario(nextId: WorkbenchScenarioId) {
    const nextScenario = scenarios.find((s) => s.id === nextId) ?? defaultScenario;
    onScenarioSelect?.(nextId);
    void runViewTransition(() => {
      setScenarioId(nextId);
      setVisibleSteps(initialStepsVisible ?? nextScenario.steps.length);
    });
    animateElement(
      stageGridRef.current,
      [
        { opacity: 0.72, transform: 'translateY(4px)' },
        { opacity: 1, transform: 'translateY(0px)' },
      ],
      { duration: MOTION_DURATION_MS.state },
    );
  }

  function handleStepNext() {
    setVisibleSteps((count) => Math.min(scenario.steps.length, count + 1));
  }

  function handleResetSteps() {
    setVisibleSteps(initialStepsVisible ?? DEFAULT_STAGE_STEP);
  }

  const wireTitle =
    signingMode === 'rotation' ? 'Secret rotation (dual v1)' : 'Single active secret';

  const wireCode = [
    `POST ${scenario.targetUrl} HTTP/1.1`,
    `Content-Type: application/json`,
    `webhook-id: ${scenario.webhookId}`,
    `webhook-timestamp: ${scenario.timestamp}`,
    `webhook-signature: ${signatureHeader}`,
    `X-Vouchwire-Event-Type: ${scenario.eventType}`,
    `# Simulated Target IP Resolution: ${scenario.resolvedIp}`,
    ``,
    scenario.payload,
  ].join('\n');

  return (
    <InstrumentSurface
      as="section"
      tone="plane"
      density={compactHeader ? 'standard' : 'spacious'}
      accentEdge
      ariaLabel="Public Live Signal Workbench"
      className="wb-shell"
    >
      {showDisclaimer ? (
        <div className="wb-disclaimer" role="note" aria-label="Client-side simulation disclosure">
          <div className="wb-disclaimer-copy">
            <AlertTriangle size={16} color="var(--status-warning)" aria-hidden="true" />
            <span>
              <strong>Client-Side Simulation Only</strong> — Scenario states and WebCrypto
              HMAC-SHA256 signatures run locally in your browser. Zero outbound sockets are opened
              and zero live production metrics are shown.
            </span>
          </div>
          <StatusBadge tone="warning">Simulated Sandbox</StatusBadge>
        </div>
      ) : null}

      <InstrumentHeader
        eyebrow="LIVE SIGNAL WORKBENCH"
        title="Producer to Customer Endpoint Pipeline"
        titleAs="h2"
        description="Select a failure or recovery scenario to trace lease ownership, positive IANA DNS pinning, fenced finalisation, and synchronized Standard Webhooks headers."
        actions={
          <div className="wb-controls-right">
            <button
              type="button"
              className="vw-button vw-button--sm"
              disabled={visibleSteps >= scenario.steps.length}
              onClick={handleStepNext}
            >
              <Play size={14} aria-hidden="true" /> Step next transition
            </button>
            <button
              type="button"
              className="vw-button vw-button--sm vw-button--ghost"
              onClick={handleResetSteps}
            >
              <RotateCcw size={14} aria-hidden="true" /> Reset timeline
            </button>
          </div>
        }
      />

      <div className="playground-presets" role="group" aria-label="Workbench scenario selector">
        {scenarios.map((item) => {
          const active = item.id === scenario.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`playground-preset-btn${active ? ' playground-preset-btn--active' : ''}`}
              aria-pressed={active}
              onClick={() => handleSelectScenario(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Interactive 4-stage Signal Pipeline */}
      <div className="wb-pipeline-wrap" ref={stageGridRef}>
        <svg
          viewBox="0 0 886 76"
          className="wb-pipeline-svg"
          role="img"
          aria-label={`Simulated signal trace for ${scenario.label}: Producer to Vouchwire Ingest + Fanout to Leased Worker + IANA DNS Pin to Customer Endpoint`}
        >
          {scenario.stages.map((stage, index) => {
            const boxWidth = 188;
            const gap = 42;
            const x = index * (boxWidth + gap) + 4;
            const stroke = stageStrokeColor(stage.status);
            const hasConnector = index < scenario.stages.length - 1;
            const blockedEdge = scenario.id === 'ssrf_block' && index === 2;

            return (
              <g key={stage.stageKey}>
                <rect
                  x={x}
                  y="10"
                  width={boxWidth}
                  height="56"
                  rx="6"
                  fill="var(--bg-ledger)"
                  stroke={stroke}
                  strokeWidth="1.5"
                />
                <text
                  x={x + 12}
                  y="30"
                  fill="var(--text-secondary)"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                  letterSpacing="0.08em"
                >
                  {`0${index + 1} / ${stage.stageKey.toUpperCase()}`}
                </text>
                <text
                  x={x + 12}
                  y="49"
                  fill="var(--text-primary)"
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="var(--font-sans)"
                >
                  {stage.statusLabel}
                </text>
                {hasConnector ? (
                  <line
                    x1={x + boxWidth + 4}
                    y1="38"
                    x2={x + boxWidth + gap - 4}
                    y2="38"
                    stroke={blockedEdge ? 'var(--chart-failed)' : stroke}
                    strokeWidth="2"
                    strokeDasharray={blockedEdge ? '3 3' : '5 4'}
                    className={blockedEdge ? 'wb-connector-blocked' : 'wb-connector-flow'}
                  />
                ) : null}
              </g>
            );
          })}
        </svg>

        <ol className="wb-stage-grid" aria-label="Pipeline stage breakdown">
          {scenario.stages.map((stage) => (
            <li key={stage.stageKey} className="wb-stage-card">
              <div className="wb-stage-head">
                <div>
                  <TechnicalLabel tone="faint">{stage.subtitle}</TechnicalLabel>
                  <h3 className="wb-stage-title">{stage.title}</h3>
                </div>
                <SignalStatus status={stage.status} label={stage.statusLabel} compact />
              </div>
              <p className="wb-stage-detail">{stage.detail}</p>
            </li>
          ))}
        </ol>
      </div>

      <HairlineDivider label="Synchronized Wire & State Ledger" />

      <div className="wb-split-grid">
        <div className="wb-explain-panel">
          <div className="wb-explain-head">
            <TechnicalLabel tone="signal">Scenario Analysis</TechnicalLabel>
            <MonospaceValue as="span" tone="secondary">
              {scenario.resolvedIp}
            </MonospaceValue>
          </div>
          <p className="wb-summary">{scenario.summary}</p>

          <div className="wb-security-callout">
            <ShieldAlert size={16} color="var(--signal)" aria-hidden="true" />
            <div>
              <TechnicalLabel tone="faint">Policy &amp; Fencing Decision</TechnicalLabel>
              <p>{activeOutcome.securityDecision}</p>
              <p className="wb-security-note">{scenario.securityNote}</p>
            </div>
          </div>

          <ol
            className="playground-timeline"
            aria-live="polite"
            aria-label="Simulated state transitions"
          >
            {shownSteps.map((step, index) => (
              <li key={`${scenario.id}-step-${index}`} className="playground-event">
                <div className="playground-event-head">
                  <strong>
                    Step {index + 1}: {step.title}
                  </strong>
                  <SignalStatus status={step.status} label={step.outcome} compact />
                </div>
                <p className="page-subtitle">{step.detail}</p>
                <div className="pill-row">
                  <TimelineMarker
                    kind={step.marker}
                    label={`claim_version=${step.claimVersion}`}
                    size="sm"
                  />
                  <span className="meta-pill">delivery={step.deliveryState}</span>
                  <span className="meta-pill">endpoint={step.endpointState}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <aside className="wb-wire-panel" aria-label="Synchronized Standard Webhooks wire preview">
          <div className="public-proof-head">
            <TechnicalLabel tone="signal">
              <KeyRound size={12} aria-hidden="true" /> Standard Webhooks Wire
            </TechnicalLabel>
            <div className="playground-presets" role="group" aria-label="Signature preview mode">
              <button
                type="button"
                className={`playground-preset-btn${signingMode === 'single' ? ' playground-preset-btn--active' : ''}`}
                aria-pressed={signingMode === 'single'}
                onClick={() => setSigningMode('single')}
              >
                Single secret
              </button>
              <button
                type="button"
                className={`playground-preset-btn${signingMode === 'rotation' ? ' playground-preset-btn--active' : ''}`}
                aria-pressed={signingMode === 'rotation'}
                onClick={() => setSigningMode('rotation')}
              >
                Dual-secret rotation
              </button>
            </div>
          </div>
          <CodeFrame title={wireTitle} language="http" code={wireCode} />
          <p className="wb-wire-footnote">
            Simulated browser signature only (no webhook is dispatched): HMAC-SHA256 over{' '}
            <code>webhook-id.webhook-timestamp.payload</code> using Base64-decoded sandbox{' '}
            <code>whsec_</code> secrets in browser WebCrypto.
          </p>
        </aside>
      </div>
    </InstrumentSurface>
  );
}
