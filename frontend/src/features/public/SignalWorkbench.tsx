import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronLeft, KeyRound, Play, RotateCcw, ShieldAlert } from 'lucide-react';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { DualLensToggle, type LensMode } from '../../components/ui/DualLensToggle';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker } from '../../components/ui/TimelineMarker';
import {
  TrackHorizonDiagram,
  type TrackHorizonNode,
  type TrackLane,
  type TrackNodeKind,
  type TrackTone,
} from '../../components/ui/TrackHorizonDiagram';
import { MOTION_DURATION_MS, animateElement, runViewTransition } from '../../lib/motion';
import { ObservatoryIsometricStage } from './ObservatoryIsometricStage';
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
  selectedScenarioId?: WorkbenchScenarioId;
  initialStepsVisible?: number;
  compactHeader?: boolean;
  showDisclaimer?: boolean;
  enableEventTypeEditor?: boolean;
  tactileScrubber?: boolean;
  lens?: LensMode;
  onLensChange?: (mode: LensMode) => void;
  onScenarioSelect?: (scenarioId: WorkbenchScenarioId) => void;
}

const DEFAULT_STAGE_STEP = 1;

function mapStatusToTrackTone(status: WorkbenchScenario['stages'][number]['status']): TrackTone {
  switch (status) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'in-flight':
      return 'in-flight';
    case 'pending':
    case 'late':
      return 'warning';
    case 'abandoned':
      return 'warning';
    default:
      return 'neutral';
  }
}

function mapStageToNodeKind(
  scenarioId: WorkbenchScenarioId,
  index: number,
): { kind: TrackNodeKind; lane: TrackLane } {
  if (index === 0) return { kind: 'origin', lane: 'main' };
  if (index === 1) {
    if (scenarioId === 'lease_reaper_late_send') return { kind: 'siding', lane: 'siding' };
    return { kind: 'claim', lane: 'main' };
  }
  if (index === 2) {
    if (scenarioId === 'ssrf_block') return { kind: 'bumper', lane: 'main' };
    if (scenarioId === 'lease_reaper_late_send') return { kind: 'fence', lane: 'siding' };
    if (scenarioId === 'http_410_disable') return { kind: 'bumper', lane: 'main' };
    return { kind: 'claim', lane: 'main' };
  }
  if (scenarioId === 'ssrf_block' || scenarioId === 'http_410_disable') {
    return { kind: 'bumper', lane: 'main' };
  }
  return { kind: 'terminal', lane: 'main' };
}

function replacePayloadEventType(payload: string, nextEventType: string): string {
  const safe = nextEventType.trim() || 'invoice.payment_failed';
  return payload.replace(/"eventType":\s*"[^"]*"/, `"eventType": ${JSON.stringify(safe)}`);
}

export function SignalWorkbench({
  scenarios = WORKBENCH_SCENARIOS,
  initialScenarioId = '200_pinned_tls',
  selectedScenarioId,
  initialStepsVisible,
  compactHeader = false,
  showDisclaimer = true,
  enableEventTypeEditor = false,
  tactileScrubber = false,
  lens,
  onLensChange,
  onScenarioSelect,
}: SignalWorkbenchProps) {
  const defaultScenario = scenarios.find((s) => s.id === initialScenarioId) ?? scenarios[0]!;
  const [internalScenarioId, setInternalScenarioId] = useState<WorkbenchScenarioId>(
    defaultScenario.id,
  );
  const effectiveScenarioId = selectedScenarioId ?? internalScenarioId;
  const [signingMode, setSigningMode] = useState<'single' | 'rotation'>('single');
  const [stepsByScenario, setStepsByScenario] = useState<
    Partial<Record<WorkbenchScenarioId, number>>
  >({});
  const [customEventTypes, setCustomEventTypes] = useState<
    Partial<Record<WorkbenchScenarioId, string>>
  >({});
  const [activeStageId, setActiveStageId] = useState<string>('endpoint');
  const [internalLens, setInternalLens] = useState<LensMode>('machine');
  const [signatureHeader, setSignatureHeader] = useState<string>('Computing HMAC-SHA256…');
  const stageGridRef = useRef<HTMLDivElement | null>(null);
  const eventTypeInputId = useId();

  const effectiveLens = lens ?? internalLens;
  const setEffectiveLens = onLensChange ?? setInternalLens;

  const scenario = scenarios.find((s) => s.id === effectiveScenarioId) ?? defaultScenario;
  const visibleSteps = stepsByScenario[scenario.id] ?? initialStepsVisible ?? scenario.steps.length;
  const customEventType = customEventTypes[scenario.id] ?? scenario.eventType;
  const activeEventType = enableEventTypeEditor ? customEventType : scenario.eventType;
  const effectivePayload = useMemo(
    () =>
      enableEventTypeEditor && customEventType.trim() !== ''
        ? replacePayloadEventType(scenario.payload, customEventType)
        : scenario.payload,
    [enableEventTypeEditor, customEventType, scenario.payload],
  );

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
      effectivePayload,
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
  }, [effectivePayload, scenario.webhookId, scenario.timestamp, signingMode]);

  const horizonNodes: TrackHorizonNode[] = useMemo(
    () =>
      scenario.stages.map((stage, index) => {
        const { kind, lane } = mapStageToNodeKind(scenario.id, index);
        return {
          id: stage.stageKey,
          label: stage.title,
          kind,
          lane,
          tone: mapStatusToTrackTone(stage.status),
          statusText: stage.statusLabel,
          detail: `${stage.subtitle} — ${stage.detail}`,
        };
      }),
    [scenario.id, scenario.stages],
  );

  function handleSelectScenario(nextId: WorkbenchScenarioId) {
    const nextScenario = scenarios.find((s) => s.id === nextId) ?? defaultScenario;
    onScenarioSelect?.(nextId);
    void runViewTransition(() => {
      setInternalScenarioId(nextId);
      setStepsByScenario((prev) => ({
        ...prev,
        [nextId]: initialStepsVisible ?? nextScenario.steps.length,
      }));
      setActiveStageId('endpoint');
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

  function handleStepPrev() {
    setStepsByScenario((prev) => ({
      ...prev,
      [scenario.id]: Math.max(1, visibleSteps - 1),
    }));
  }

  function handleStepNext() {
    setStepsByScenario((prev) => ({
      ...prev,
      [scenario.id]: Math.min(scenario.steps.length, visibleSteps + 1),
    }));
  }

  function handleResetSteps() {
    setStepsByScenario((prev) => ({
      ...prev,
      [scenario.id]: initialStepsVisible ?? DEFAULT_STAGE_STEP,
    }));
    setCustomEventTypes((prev) => {
      const next = { ...prev };
      delete next[scenario.id];
      return next;
    });
    setActiveStageId('producer');
  }

  const wireTitle =
    signingMode === 'rotation' ? 'Secret rotation (dual v1)' : 'Single active secret';

  const wireCode = [
    `POST ${scenario.targetUrl} HTTP/1.1`,
    `Content-Type: application/json`,
    `webhook-id: ${scenario.webhookId}`,
    `webhook-timestamp: ${scenario.timestamp}`,
    `webhook-signature: ${signatureHeader}`,
    `X-Vouchwire-Event-Type: ${activeEventType || scenario.eventType}`,
    `# Simulated Target IP Resolution: ${scenario.resolvedIp}`,
    ``,
    effectivePayload,
  ].join('\n');

  const scenarioButtons = (
    <div
      className={tactileScrubber ? 'wb-filmstrip-bar' : 'playground-presets'}
      role="group"
      aria-label="Workbench scenario selector"
    >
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
  );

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
          <StatusBadge tone="warning">Simulated Sandbox · Zero Live Secrets</StatusBadge>
        </div>
      ) : null}

      <InstrumentHeader
        eyebrow="LIVE SIGNAL WORKBENCH"
        title="Producer to Customer Endpoint Pipeline"
        titleAs="h2"
        description="Select a failure or recovery scenario to trace lease ownership, public-network DNS pinning, fenced finalisation, and synchronized Standard Webhooks headers."
        actions={
          <div className="wb-controls-right">
            <span className="wb-step-counter tabular-nums">
              Step {visibleSteps} / {scenario.steps.length}
            </span>
            <button
              type="button"
              className="vw-button vw-button--sm vw-button--ghost"
              disabled={visibleSteps <= 1}
              onClick={handleStepPrev}
            >
              <ChevronLeft size={14} aria-hidden="true" /> Previous step
            </button>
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

      {tactileScrubber ? (
        <div className="wb-filmstrip-dock" aria-label="Scenario filmstrip scrubber">
          <TechnicalLabel tone="faint">
            05 Tactile Scenarios · Select to switch track
          </TechnicalLabel>
          {scenarioButtons}
        </div>
      ) : (
        scenarioButtons
      )}

      {/* Interactive Isometric Pipeline + TrackHorizonDiagram + Stage Summary Strip */}
      <div className="wb-pipeline-wrap" ref={stageGridRef}>
        <ObservatoryIsometricStage
          scenarioId={scenario.id}
          visibleSteps={visibleSteps}
          totalSteps={scenario.steps.length}
        />
        <TrackHorizonDiagram
          eyebrow={`Simulated Signal Trace · ${scenario.label}`}
          title={`Producer -> Ingest -> Worker -> ${scenario.stages[3].title}`}
          subtitle={scenario.summary}
          statusLabel={scenario.stages[3].statusLabel}
          nodes={horizonNodes}
          activeNodeId={activeStageId}
          onSelectNode={setActiveStageId}
          showTimelineToggle
        />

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
            <div className="wb-explain-controls">
              <DualLensToggle
                value={effectiveLens}
                onChange={setEffectiveLens}
                label="Workbench explanation lens"
                size="sm"
              />
              <MonospaceValue as="span" tone="secondary">
                {scenario.resolvedIp}
              </MonospaceValue>
            </div>
          </div>

          <p className="wb-summary">
            {effectiveLens === 'human' ? scenario.summary : activeOutcome.securityDecision}
          </p>

          <div className="wb-security-callout">
            <ShieldAlert size={16} color="var(--signal)" aria-hidden="true" />
            <div>
              <TechnicalLabel tone="faint">
                {effectiveLens === 'human'
                  ? 'Safety Posture & Outcome'
                  : 'Policy & Fencing Decision'}
              </TechnicalLabel>
              <p>{effectiveLens === 'human' ? scenario.securityNote : activeOutcome.detail}</p>
              <p className="wb-security-note">
                {effectiveLens === 'human'
                  ? `Active outcome: ${activeOutcome.outcome} (${activeOutcome.endpointState})`
                  : scenario.securityNote}
              </p>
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
                <p className="page-subtitle">
                  {effectiveLens === 'human' ? step.detail : step.securityDecision}
                </p>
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

          {enableEventTypeEditor ? (
            <div className="wb-event-editor">
              <label htmlFor={eventTypeInputId} className="wb-event-editor-label">
                <span>Simulated eventType</span>
                <span className="wb-event-editor-hint">Re-signs WebCrypto HMAC live</span>
              </label>
              <input
                id={eventTypeInputId}
                type="text"
                className="wb-event-editor-input"
                maxLength={64}
                value={customEventType}
                onChange={(event) => {
                  const nextVal = event.target.value;
                  setCustomEventTypes((prev) => ({ ...prev, [scenario.id]: nextVal }));
                }}
                placeholder={scenario.eventType}
              />
            </div>
          ) : null}

          <CodeFrame title={wireTitle} language="http" code={wireCode} />
          <p className="wb-wire-footnote">
            Simulated browser signature only (no webhook is dispatched): HMAC-SHA256 over{' '}
            <code>webhook-id.webhook-timestamp.payload</code> using Base64-decoded sandbox{' '}
            <code>whsec_</code> secrets in browser WebCrypto. Zero live secrets exist on this page.
          </p>
        </aside>
      </div>
    </InstrumentSurface>
  );
}
