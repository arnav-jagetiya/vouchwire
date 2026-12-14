import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Play, RotateCcw } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { StatusBadge, type StatusTone } from '../../components/ui/StatusBadge';

type ScenarioId =
  '200_ok' | 'retry_recovery' | 'http_410_disable' | 'ssrf_blocked' | 'lease_late_send';

interface SimStep {
  claimVersion: number;
  title: string;
  outcome: string;
  tone: StatusTone;
  endpointState: string;
  deliveryState: string;
  detail: string;
}

interface SimScenario {
  id: ScenarioId;
  label: string;
  targetUrl: string;
  eventType: string;
  summary: string;
  steps: SimStep[];
}

const FIRST_SCENARIO: SimScenario = {
  id: '200_ok',
  label: '200 OK delivery',
  targetUrl: 'https://hooks.acme-billing.example/v1/events',
  eventType: 'invoice.paid',
  summary:
    'Single atomic worker claim resolves a public IANA IP, signs payload, and receives HTTP 200.',
  steps: [
    {
      claimVersion: 1,
      title: 'Atomic SKIP LOCKED claim',
      outcome: 'LEASE_ACQUIRED',
      tone: 'info',
      endpointState: 'ACTIVE',
      deliveryState: 'IN_FLIGHT',
      detail: 'attempt_count increments to 1, claim_version=1, lease_expires_at = now + 30s.',
    },
    {
      claimVersion: 1,
      title: 'Pinned TLS 1.3 POST + HMAC-SHA256',
      outcome: 'SUCCEEDED (200)',
      tone: 'success',
      endpointState: 'ACTIVE',
      deliveryState: 'SUCCEEDED',
      detail:
        'Fenced finalisation verifies claim_version=1 and records SUCCEEDED without response body buffering.',
    },
  ],
};

const SCENARIOS: SimScenario[] = [
  FIRST_SCENARIO,
  {
    id: 'retry_recovery',
    label: '503 → 429 → 200 recovery',
    targetUrl: 'https://hooks.partner-crm.example/ingest',
    eventType: 'customer.updated',
    summary:
      'Transient 503 and 429 responses remain retryable until the downstream recovers before retry_horizon_at.',
    steps: [
      {
        claimVersion: 1,
        title: 'Attempt 1 fails with HTTP 503',
        outcome: 'RETRY_SCHEDULED',
        tone: 'warning',
        endpointState: 'ACTIVE',
        deliveryState: 'PENDING',
        detail: 'RetryPolicy schedules attempt 2 with jittered backoff; endpoint stays ACTIVE.',
      },
      {
        claimVersion: 2,
        title: 'Attempt 2 rate-limited with HTTP 429',
        outcome: 'RETRY_SCHEDULED',
        tone: 'warning',
        endpointState: 'ACTIVE',
        deliveryState: 'PENDING',
        detail:
          'Non-410 4xx responses are retryable inside retry_horizon_at; endpoint stays ACTIVE.',
      },
      {
        claimVersion: 3,
        title: 'Attempt 3 succeeds with HTTP 200',
        outcome: 'SUCCEEDED (200)',
        tone: 'success',
        endpointState: 'ACTIVE',
        deliveryState: 'SUCCEEDED',
        detail: 'Delivery completes cleanly with full 3-attempt immutable timeline.',
      },
    ],
  },
  {
    id: 'http_410_disable',
    label: 'HTTP 410 auto-disable',
    targetUrl: 'https://deprecated-sink.example/hooks',
    eventType: 'order.created',
    summary:
      'HTTP 410 Gone terminalises the delivery and disables the endpoint under ENDPOINT_DISABLED_HTTP_410.',
    steps: [
      {
        claimVersion: 1,
        title: 'Claim & dispatch HTTPS request',
        outcome: 'LEASE_ACQUIRED',
        tone: 'info',
        endpointState: 'ACTIVE',
        deliveryState: 'IN_FLIGHT',
        detail: 'Endpoint is ACTIVE during dispatch claim.',
      },
      {
        claimVersion: 1,
        title: 'Receiver returns HTTP 410 Gone',
        outcome: 'ENDPOINT_DISABLED_HTTP_410',
        tone: 'danger',
        endpointState: 'DISABLED (HTTP_410)',
        deliveryState: 'FAILED',
        detail:
          'DeliveryFinaliser locks endpoint row before delivery row, marks endpoint DISABLED (HTTP_410), and writes SYSTEM audit.',
      },
    ],
  },
  {
    id: 'ssrf_blocked',
    label: '169.254.169.254 SSRF block',
    targetUrl: 'https://metadata-rebind.example/latest',
    eventType: 'token.issued',
    summary:
      'DNS rebinds to cloud metadata link-local IP at dispatch time; Netty DNS rejects before socket connect.',
    steps: [
      {
        claimVersion: 1,
        title: 'Connection-time NIO DNS inspection',
        outcome: 'SSRF_BLOCKED',
        tone: 'danger',
        endpointState: 'DISABLED (SECURITY)',
        deliveryState: 'FAILED',
        detail:
          'IpAddressPolicy rejects 169.254.169.254. Endpoint becomes DISABLED (SECURITY); SYSTEM audit event recorded.',
      },
      {
        claimVersion: 1,
        title: 'Safe reactivation gate',
        outcome: 'REVALIDATION_REQUIRED',
        tone: 'warning',
        endpointState: 'DISABLED (SECURITY)',
        deliveryState: 'FAILED',
        detail:
          'Operator reactivation re-runs full DNS & SSRF validation before returning to ACTIVE.',
      },
    ],
  },
  {
    id: 'lease_late_send',
    label: 'Lease expiry + LATE_SEND',
    targetUrl: 'https://slow-receiver.example/webhook',
    eventType: 'settlement.posted',
    summary:
      'Reaper reclaims an expired lease as ABANDONED while the late worker outcome is isolated as LATE_SEND.',
    steps: [
      {
        claimVersion: 1,
        title: 'Worker A stalls past lease_expires_at',
        outcome: 'ABANDONED',
        tone: 'warning',
        endpointState: 'ACTIVE',
        deliveryState: 'PENDING',
        detail:
          'Lease reaper inserts ABANDONED for claim_version=1 and resets delivery to PENDING for Worker B.',
      },
      {
        claimVersion: 1,
        title: 'Worker A wakes late with stale claim_version=1',
        outcome: 'LATE_SEND (fenced)',
        tone: 'neutral',
        endpointState: 'ACTIVE',
        deliveryState: 'SUCCEEDED (claim v2)',
        detail:
          'Fenced UPDATE matches 0 rows for v1; uq_delivery_attempt_outcome allows LATE_SEND beside ABANDONED without corrupting claim v2.',
      },
    ],
  },
];

async function signSimulatedPayload(
  secretText: string,
  payloadText: string,
  webhookId: string,
  ts: number,
) {
  if (!globalThis.crypto?.subtle) {
    return 'v1,(WebCrypto-unavailable-in-test-env)';
  }
  const keyBytes = new TextEncoder().encode(secretText);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const body = new TextEncoder().encode(`${webhookId}.${ts}.${payloadText}`);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, body);
  const bytes = new Uint8Array(sig);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `v1,${btoa(binary)}`;
}

export default function PlaygroundPage() {
  const [scenarioId, setScenarioId] = useState<ScenarioId>('200_ok');
  const [visibleSteps, setVisibleSteps] = useState<number>(1);
  const [signatureHeader, setSignatureHeader] = useState<string>('Computing HMAC-SHA256…');

  const scenario = SCENARIOS.find((item) => item.id === scenarioId) ?? FIRST_SCENARIO;
  const currentSteps = scenario.steps.slice(0, visibleSteps);

  useEffect(() => {
    let active = true;
    const samplePayload = JSON.stringify({ eventType: scenario.eventType, simulated: true });
    void signSimulatedPayload(
      'sim_demo_secret_material',
      samplePayload,
      'msg_sim_0196f8',
      1771072200,
    )
      .then((value) => {
        if (active) setSignatureHeader(value);
      })
      .catch(() => {
        if (active) setSignatureHeader('v1,simulated_signature');
      });
    return () => {
      active = false;
    };
  }, [scenario.eventType]);

  function selectScenario(next: ScenarioId) {
    setScenarioId(next);
    setVisibleSteps(1);
  }

  return (
    <PublicLayout>
      <section className="playground-notice" role="note" aria-label="Simulation disclaimer">
        <div className="panel-head-inline">
          <AlertTriangle size={18} color="var(--status-warning)" aria-hidden="true" />
          <div>
            <strong>Client-Side Simulation Only</strong> — All state transitions run locally in your
            browser. No real HTTP sockets are opened and no PostgreSQL rows are modified. Run{' '}
            <code>compose.demo.yaml</code> for live isolated execution.
          </div>
        </div>
        <StatusBadge tone="warning">Simulated Sandbox</StatusBadge>
      </section>

      <header className="page-header-copy">
        <p className="page-eyebrow">INTERACTIVE RELIABILITY WALKTHROUGH</p>
        <h1 id="page-title" tabIndex={-1}>
          Delivery Playground
        </h1>
        <p className="page-subtitle">
          Step through Vouchwire claim fencing, retry horizons, HTTP 410 termination, and SSRF
          disablement with live browser-computed Standard Webhooks headers.
        </p>
      </header>

      <div className="playground-presets" role="group" aria-label="Simulation scenarios">
        {SCENARIOS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`playground-preset-btn${
              item.id === scenario.id ? ' playground-preset-btn--active' : ''
            }`}
            aria-pressed={item.id === scenario.id}
            onClick={() => selectScenario(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <section className="playground-grid">
        <article className="public-card">
          <h2>Scenario configuration</h2>
          <p>{scenario.summary}</p>
          <CodeFrame
            title="Simulated outbound request headers"
            language="http"
            code={[
              `POST ${scenario.targetUrl}`,
              `X-Vouchwire-Event-Type: ${scenario.eventType}`,
              `webhook-id: msg_sim_0196f8`,
              `webhook-timestamp: 1771072200`,
              `webhook-signature: ${signatureHeader}`,
            ].join('\n')}
          />
          <div className="public-cta-row">
            <button
              type="button"
              className="vw-button"
              disabled={visibleSteps >= scenario.steps.length}
              onClick={() => setVisibleSteps((count) => Math.min(scenario.steps.length, count + 1))}
            >
              <Play size={15} aria-hidden="true" /> Step next transition
            </button>
            <button
              type="button"
              className="vw-button vw-button--ghost"
              onClick={() => setVisibleSteps(1)}
            >
              <RotateCcw size={15} aria-hidden="true" /> Reset timeline
            </button>
          </div>
        </article>

        <section aria-label="Simulated delivery timeline">
          <ol className="playground-timeline" aria-live="polite">
            {currentSteps.map((step, index) => (
              <li key={`${scenario.id}-${index}`} className="playground-event">
                <div className="playground-event-head">
                  <strong>
                    Step {index + 1}: {step.title}
                  </strong>
                  <StatusBadge tone={step.tone}>{step.outcome}</StatusBadge>
                </div>
                <p className="page-subtitle">{step.detail}</p>
                <div className="pill-row">
                  <span className="meta-pill tabular-nums">claim_version={step.claimVersion}</span>
                  <span className="meta-pill">delivery={step.deliveryState}</span>
                  <span className="meta-pill">endpoint={step.endpointState}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="vw-note" style={{ marginTop: 'var(--space-4)' }}>
            Ready to inspect real persisted deliveries?{' '}
            <Link to="/docs/reliability-and-replay" className="text-link">
              Read the replay specification
            </Link>
            .
          </p>
        </section>
      </section>
    </PublicLayout>
  );
}
