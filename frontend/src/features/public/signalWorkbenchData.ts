import type { SignalStatusKind } from '../../components/ui/SignalStatus';
import type { TimelineMarkerKind } from '../../components/ui/TimelineMarker';

export type WorkbenchScenarioId =
  | '200_pinned_tls'
  | '429_503_backoff'
  | 'http_410_disable'
  | 'ssrf_block'
  | 'lease_reaper_late_send';

export interface WorkbenchStageState {
  stageKey: 'producer' | 'ingest' | 'worker' | 'endpoint';
  title: string;
  subtitle: string;
  status: SignalStatusKind;
  statusLabel: string;
  detail: string;
}

export interface WorkbenchTransitionStep {
  claimVersion: number;
  title: string;
  outcome: string;
  status: SignalStatusKind;
  marker: TimelineMarkerKind;
  deliveryState: string;
  endpointState: string;
  securityDecision: string;
  detail: string;
}

export interface WorkbenchScenario {
  id: WorkbenchScenarioId;
  label: string;
  shortLabel: string;
  targetUrl: string;
  resolvedIp: string;
  eventType: string;
  webhookId: string;
  timestamp: string;
  payload: string;
  summary: string;
  securityNote: string;
  stages: [WorkbenchStageState, WorkbenchStageState, WorkbenchStageState, WorkbenchStageState];
  steps: WorkbenchTransitionStep[];
}

export const WORKBENCH_SCENARIOS: WorkbenchScenario[] = [
  {
    id: '200_pinned_tls',
    label: '200 Pinned TLS',
    shortLabel: '200 Pinned TLS',
    targetUrl: 'https://hooks.acme-billing.example/v1/webhooks',
    resolvedIp: '93.184.216.34 (IANA Public Unicast)',
    eventType: 'invoice.payment_failed',
    webhookId: 'msg_01JFM99210',
    timestamp: '1765807200',
    payload:
      '{\n  "eventType": "invoice.payment_failed",\n  "invoiceId": "inv_9921",\n  "amountMinor": 12900,\n  "currency": "USD"\n}',
    summary:
      'PostgreSQL 202 fanout creates dlv_01JFM99210 (max_attempts=8); Worker B claims (attempt 2, claim_version=2) at 14:02:00.000Z, pins 93.184.216.34 onto TLS 1.3, and completes HTTP 200 at 14:02:00.051Z (51 ms seeded latency).',
    securityNote:
      'DNS resolves strictly before TCP connect, socket connects directly to pinned IP with hostname preserved for TLS SNI, and HTTP 3xx redirects remain disabled.',
    stages: [
      {
        stageKey: 'producer',
        title: 'Producer App',
        subtitle: 'POST /v1/events',
        status: 'succeeded',
        statusLabel: 'Signed Ingest',
        detail: 'evt_invoice_9921 idempotency key & SHA-256 fingerprint accepted',
      },
      {
        stageKey: 'ingest',
        title: 'Vouchwire Ingest + Fanout',
        subtitle: 'PostgreSQL Tx',
        status: 'succeeded',
        statusLabel: '202 Committed',
        detail: 'now() event + retry_horizon (+86,400s) + dlv_01JFM99210 committed atomically',
      },
      {
        stageKey: 'worker',
        title: 'Leased Worker + IANA DNS Pin',
        subtitle: 'claim_version=2',
        status: 'succeeded',
        statusLabel: 'Pinned TLS 1.3',
        detail: '93.184.216.34 validated & pinned prior to connect (60s lease)',
      },
      {
        stageKey: 'endpoint',
        title: 'Customer Endpoint',
        subtitle: 'HTTP 200 OK · 51 ms',
        status: 'succeeded',
        statusLabel: 'Delivered',
        detail:
          'Worker B claim 14:02:00.000Z -> HTTP 200 at 14:02:00.051Z (51 ms seeded); 0B body (ADR-0006)',
      },
    ],
    steps: [
      {
        claimVersion: 1,
        title: 'Transactional ingest + atomic SKIP LOCKED claim',
        outcome: 'LEASE_ACQUIRED',
        status: 'in-flight',
        marker: 'claim',
        deliveryState: 'IN_FLIGHT',
        endpointState: 'ACTIVE',
        securityDecision:
          'Netty DNS resolves 93.184.216.34; IpAddressPolicy passes positive IANA check.',
        detail: 'attempt_count=1, claim_version=1, default worker lease=60s (DELIVERY_LEASE:60s).',
      },
      {
        claimVersion: 2,
        title: 'Pinned TLS 1.3 POST + Standard Webhooks HMAC-SHA256',
        outcome: 'SUCCEEDED (200)',
        status: 'succeeded',
        marker: 'succeeded',
        deliveryState: 'SUCCEEDED',
        endpointState: 'ACTIVE',
        securityDecision: 'Connected socket peer matches pinned IP; TLS SNI & SAN verified.',
        detail:
          'Worker B claim_version=2 records CLAIM_RESULT at 14:02:00.000Z and completes HTTP 200 at 14:02:00.051Z (51 ms seeded latency) without persisting response bodies (ADR-0006).',
      },
    ],
  },
  {
    id: '429_503_backoff',
    label: '429/503 Backoff',
    shortLabel: '429/503 Backoff',
    targetUrl: 'https://hooks.partner-crm.example/ingest',
    resolvedIp: '198.51.100.24 -> simulated public peer',
    eventType: 'customer.updated',
    webhookId: 'msg_0196f8a2d110',
    timestamp: '1771072215',
    payload:
      '{\n  "eventType": "customer.updated",\n  "customerId": "cus_2041",\n  "plan": "team"\n}',
    summary:
      'Transient HTTP 503 and HTTP 429 responses remain retryable with jittered exponential backoff inside event.retry_horizon_at while the endpoint remains ACTIVE.',
    securityNote:
      'Only HTTP 410 Gone and dispatch-time SSRF violations disable endpoints; ordinary 4xx/5xx throttling preserves endpoint ACTIVE status.',
    stages: [
      {
        stageKey: 'producer',
        title: 'Producer App',
        subtitle: 'POST /v1/events',
        status: 'succeeded',
        statusLabel: 'Accepted 202',
        detail: 'retry_horizon_at fixed immutably on event',
      },
      {
        stageKey: 'ingest',
        title: 'Vouchwire Ingest + Fanout',
        subtitle: 'PostgreSQL Tx',
        status: 'pending',
        statusLabel: 'Backoff Armed',
        detail: 'next_attempt_at scheduled by RetryPolicy',
      },
      {
        stageKey: 'worker',
        title: 'Leased Worker + IANA DNS Pin',
        subtitle: 'claim_version=1..3',
        status: 'in-flight',
        statusLabel: 'Bounded Retry',
        detail: 'Fresh DNS lookup & IP check per claim attempt',
      },
      {
        stageKey: 'endpoint',
        title: 'Customer Endpoint',
        subtitle: '503 -> 429 -> 200',
        status: 'succeeded',
        statusLabel: 'Recovered',
        detail: 'Endpoint stayed ACTIVE throughout backoff window',
      },
    ],
    steps: [
      {
        claimVersion: 1,
        title: 'Attempt 1 fails with HTTP 503 Service Unavailable',
        outcome: 'RETRY_SCHEDULED',
        status: 'pending',
        marker: 'failed',
        deliveryState: 'PENDING',
        endpointState: 'ACTIVE',
        securityDecision:
          'Pinned connection completed; bounded status classification triggers retry.',
        detail: 'RetryPolicy schedules attempt 2 with jittered backoff; endpoint stays ACTIVE.',
      },
      {
        claimVersion: 2,
        title: 'Attempt 2 rate-limited with HTTP 429 Too Many Requests',
        outcome: 'RETRY_SCHEDULED',
        status: 'pending',
        marker: 'failed',
        deliveryState: 'PENDING',
        endpointState: 'ACTIVE',
        securityDecision: 'Non-410 4xx status remains retryable inside event.retry_horizon_at.',
        detail:
          'attempt_count=2 recorded in append-only history; next_attempt_at advances cleanly.',
      },
      {
        claimVersion: 3,
        title: 'Attempt 3 succeeds with HTTP 200 OK',
        outcome: 'SUCCEEDED (200)',
        status: 'succeeded',
        marker: 'succeeded',
        deliveryState: 'SUCCEEDED',
        endpointState: 'ACTIVE',
        securityDecision: 'Fresh claim re-validates destination before socket open.',
        detail: 'Delivery terminalises as SUCCEEDED with complete 3-attempt ledger provenance.',
      },
    ],
  },
  {
    id: 'ssrf_block',
    label: '169.254.169.254 SSRF Block',
    shortLabel: '169.254.169.254 SSRF',
    targetUrl: 'https://rebind-probe.example/hook',
    resolvedIp: '169.254.169.254 (Link-Local Metadata — BLOCKED)',
    eventType: 'audit.ssrf_probe',
    webhookId: 'msg_01JFMS009',
    timestamp: '1765803000',
    payload: '{\n  "eventType": "audit.ssrf_probe",\n  "target": "cloud-metadata-blocked"\n}',
    summary:
      'Isolated security fixture evt_ssrf_probe_09 (dlv_01JFMS009): DNS resolves 169.254.169.254 at dispatch time. Positive IANA policy aborts pre-socket (3 ms), terminalises the delivery, and sets ep_ssrf_probe DISABLED (SECURITY).',
    securityNote:
      'Separate endpoint isolation: blocked endpoints never retry or transition to SUCCEEDED until revalidated.',
    stages: [
      {
        stageKey: 'producer',
        title: 'Producer App',
        subtitle: 'POST /v1/events',
        status: 'succeeded',
        statusLabel: 'Accepted 202',
        detail: 'evt_ssrf_probe_09 stored durably before worker dispatch',
      },
      {
        stageKey: 'ingest',
        title: 'Vouchwire Ingest + Fanout',
        subtitle: 'PostgreSQL Tx',
        status: 'neutral',
        statusLabel: 'Dispatched',
        detail: 'Isolated endpoint ep_ssrf_probe queued for dispatch',
      },
      {
        stageKey: 'worker',
        title: 'Leased Worker + IANA DNS Pin',
        subtitle: 'Policy Enforced',
        status: 'failed',
        statusLabel: 'SSRF Blocked',
        detail: '169.254.169.254 rejected prior to TCP connect (3 ms)',
      },
      {
        stageKey: 'endpoint',
        title: 'Isolated Endpoint',
        subtitle: 'DISABLED (SECURITY)',
        status: 'failed',
        statusLabel: 'Auto-Disabled',
        detail: 'Zero bytes written over wire; SYSTEM audit emitted',
      },
    ],
    steps: [
      {
        claimVersion: 1,
        title: 'Connection-time NIO DNS resolution rejects link-local IP',
        outcome: 'SSRF_BLOCKED',
        status: 'failed',
        marker: 'failed',
        deliveryState: 'FAILED',
        endpointState: 'DISABLED (SECURITY)',
        securityDecision:
          'IpAddressPolicy denies 169.254.169.254 before socket allocation; zero outbound packets sent.',
        detail:
          'IpAddressPolicy rejects 169.254.169.254 (3 ms pre-socket abort). ep_ssrf_probe becomes DISABLED (SECURITY); SYSTEM audit recorded.',
      },
      {
        claimVersion: 1,
        title: 'Operator revalidation gate prior to reactivation',
        outcome: 'REVALIDATION_REQUIRED',
        status: 'pending',
        marker: 'horizon',
        deliveryState: 'FAILED',
        endpointState: 'DISABLED (SECURITY)',
        securityDecision:
          'Reactivation runs fresh Netty A/AAAA resolution and rejects if private/reserved space persists.',
        detail:
          'Operator reactivation re-runs full DNS & SSRF validation before returning to ACTIVE.',
      },
    ],
  },
  {
    id: 'lease_reaper_late_send',
    label: 'Lease Reaper -> LATE_SEND',
    shortLabel: 'Reaper -> LATE_SEND',
    targetUrl: 'https://hooks.acme-billing.example/v1/webhooks',
    resolvedIp: '93.184.216.34 (IANA Public Unicast)',
    eventType: 'invoice.payment_failed',
    webhookId: 'msg_01JFM99210',
    timestamp: '1765807200',
    payload:
      '{\n  "eventType": "invoice.payment_failed",\n  "invoiceId": "inv_9921",\n  "amountMinor": 12900,\n  "currency": "USD"\n}',
    summary:
      'Worker A claims dlv_01JFM99210 (v1) at 14:00:00Z and stalls past the 60s lease. Reaper writes ABANDONED at +60s (14:01:00Z). Stale HTTP 504 arrives at 14:01:50Z (+110s, seeded LATE_SEND latency 65,000 ms) and matches 0 delivery rows. Worker B claims v2 at 14:02:00.000Z and completes HTTP 200 at 14:02:00.051Z (51 ms seeded latency).',
    securityNote:
      'DeliveryFinaliser fencing (status=IN_FLIGHT AND claim_version=? AND lease_expires_at > clock_timestamp()) prevents stale v1 from mutating PENDING or claim v2 rows.',
    stages: [
      {
        stageKey: 'producer',
        title: 'Producer App',
        subtitle: 'POST /v1/events',
        status: 'succeeded',
        statusLabel: 'Accepted 202',
        detail: 'evt_invoice_9921 durable before worker stall (14:00:00Z)',
      },
      {
        stageKey: 'ingest',
        title: 'Vouchwire Ingest + Reaper',
        subtitle: '60s Lease Reaped',
        status: 'abandoned',
        statusLabel: 'Reaped v1 (+60s)',
        detail: 'ABANDONED (LEASE_EXPIRED) at 14:01:00Z -> reset PENDING',
      },
      {
        stageKey: 'worker',
        title: 'Worker A (v1) vs Worker B (v2)',
        subtitle: 'Fenced Update',
        status: 'late',
        statusLabel: 'v1 LATE_SEND',
        detail: '14:01:50Z (+110s) LATE_SEND 504 (seeded 65,000 ms) fenced: 0 rows',
      },
      {
        stageKey: 'endpoint',
        title: 'Customer Endpoint',
        subtitle: 'HTTP 200 (v2 · 51 ms)',
        status: 'succeeded',
        statusLabel: 'v2 Succeeded',
        detail: 'Worker B claims v2 at 14:02:00.000Z -> HTTP 200 at 14:02:00.051Z (51 ms seeded)',
      },
    ],
    steps: [
      {
        claimVersion: 1,
        title: 'Worker A stalls past 60s lease; Reaper abandons v1 (14:01:00Z)',
        outcome: 'ABANDONED',
        status: 'abandoned',
        marker: 'abandoned',
        deliveryState: 'PENDING',
        endpointState: 'ACTIVE',
        securityDecision:
          'Lease reaper resets IN_FLIGHT -> PENDING under optimistic version check and inserts ABANDONED (LEASE_EXPIRED).',
        detail:
          'Reaper appends (1, 1, ABANDONED) at +60s and clears lease_expires_at for Worker B.',
      },
      {
        claimVersion: 1,
        title:
          'Stale Worker A returns HTTP 504 (seeded 65,000 ms LATE_SEND) at 14:01:50Z -> fenced before Worker B v2 HTTP 200 (51 ms)',
        outcome: 'LATE_SEND (fenced)',
        status: 'late',
        marker: 'late',
        deliveryState: 'SUCCEEDED (claim v2)',
        endpointState: 'ACTIVE',
        securityDecision:
          'Fenced UPDATE (status=IN_FLIGHT AND claim_version=?) matches 0 rows; Worker B claims v2 at 14:02:00.000Z and completes HTTP 200 at 14:02:00.051Z (51 ms seeded).',
        detail:
          'uq_delivery_attempt_outcome stores LATE_SEND (1, 1) beside ABANDONED while claim v2 SUCCEEDED remains authoritative.',
      },
    ],
  },
];

export const HTTP_410_SCENARIO: WorkbenchScenario = {
  id: 'http_410_disable',
  label: 'HTTP 410 auto-disable',
  shortLabel: 'HTTP 410 Gone',
  targetUrl: 'https://deprecated-sink.example/hooks',
  resolvedIp: '93.184.216.34 (IANA Public Unicast)',
  eventType: 'order.created',
  webhookId: 'msg_0196f8a2g410',
  timestamp: '1771072260',
  payload:
    '{\n  "eventType": "order.created",\n  "orderId": "ord_7102",\n  "status": "confirmed"\n}',
  summary:
    'HTTP 410 Gone terminalises the delivery and disables the endpoint under ENDPOINT_DISABLED_HTTP_410 while recording a SYSTEM audit event.',
  securityNote:
    'DeliveryFinaliser acquires endpoint lock before updating delivery status and skips disablement on stale claim_version.',
  stages: [
    {
      stageKey: 'producer',
      title: 'Producer App',
      subtitle: 'POST /v1/events',
      status: 'succeeded',
      statusLabel: 'Accepted 202',
      detail: 'Event durably persisted',
    },
    {
      stageKey: 'ingest',
      title: 'Vouchwire Ingest + Fanout',
      subtitle: 'PostgreSQL Tx',
      status: 'neutral',
      statusLabel: 'Dispatched',
      detail: 'Claimed for outbound POST',
    },
    {
      stageKey: 'worker',
      title: 'Leased Worker + IANA DNS Pin',
      subtitle: 'claim_version=1',
      status: 'failed',
      statusLabel: 'Terminal 410',
      detail: 'No retries scheduled after HTTP 410 Gone',
    },
    {
      stageKey: 'endpoint',
      title: 'Customer Endpoint',
      subtitle: 'DISABLED (HTTP_410)',
      status: 'failed',
      statusLabel: 'Auto-Disabled',
      detail: 'SYSTEM audit recorded cleanly',
    },
  ],
  steps: [
    {
      claimVersion: 1,
      title: 'Claim & dispatch HTTPS request',
      outcome: 'LEASE_ACQUIRED',
      status: 'in-flight',
      marker: 'claim',
      deliveryState: 'IN_FLIGHT',
      endpointState: 'ACTIVE',
      securityDecision: 'Destination verified active and public prior to socket write.',
      detail: 'Endpoint is ACTIVE during dispatch claim.',
    },
    {
      claimVersion: 1,
      title: 'Receiver returns HTTP 410 Gone',
      outcome: 'ENDPOINT_DISABLED_HTTP_410',
      status: 'failed',
      marker: 'failed',
      deliveryState: 'FAILED',
      endpointState: 'DISABLED (HTTP_410)',
      securityDecision: 'HTTP 410 is the sole HTTP status that auto-disables an endpoint.',
      detail:
        'DeliveryFinaliser locks endpoint row before delivery row, marks endpoint DISABLED (HTTP_410), and writes SYSTEM audit.',
    },
  ],
};

export const SANDBOX_ACTIVE_SECRET = 'whsec_U2ltQWN0aXZlV2ViaG9va1NlY3JldFYyMDAwMDAwMDA';
export const SANDBOX_PREVIOUS_SECRET = 'whsec_U2ltUHJldmlvdXNXZWJob29rU2VjcmV0VjEwMDAwMDAwMA';

export interface PreviewHourlyBucket {
  bucketStart: string;
  label: string;
  pending: number;
  inFlight: number;
  succeeded: number;
  failed: number;
}

export const PREVIEW_FIXTURE_CAPTURED_AT = '2026-12-15T13:42:00Z';

/**
 * 24 contiguous rolling UTC-hour preview fixture rows ending at the truncated UTC hour of
 * `PREVIEW_FIXTURE_CAPTURED_AT` (`2026-12-14T14:00:00Z` .. `2026-12-15T13:00:00Z`), matching
 * backend `HourlyDeliveryBucketView` (`bucketStart`, `pending`, `inFlight`, `succeeded`, `failed`).
 */
export const PREVIEW_HOURLY_BUCKETS_24H: PreviewHourlyBucket[] = [
  {
    bucketStart: '2026-12-14T14:00:00Z',
    label: '14:00Z',
    pending: 3,
    inFlight: 1,
    succeeded: 441,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T15:00:00Z',
    label: '15:00Z',
    pending: 4,
    inFlight: 2,
    succeeded: 429,
    failed: 1,
  },
  {
    bucketStart: '2026-12-14T16:00:00Z',
    label: '16:00Z',
    pending: 2,
    inFlight: 1,
    succeeded: 398,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T17:00:00Z',
    label: '17:00Z',
    pending: 1,
    inFlight: 0,
    succeeded: 356,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T18:00:00Z',
    label: '18:00Z',
    pending: 2,
    inFlight: 1,
    succeeded: 318,
    failed: 1,
  },
  {
    bucketStart: '2026-12-14T19:00:00Z',
    label: '19:00Z',
    pending: 1,
    inFlight: 0,
    succeeded: 284,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T20:00:00Z',
    label: '20:00Z',
    pending: 0,
    inFlight: 0,
    succeeded: 236,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T21:00:00Z',
    label: '21:00Z',
    pending: 1,
    inFlight: 0,
    succeeded: 198,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T22:00:00Z',
    label: '22:00Z',
    pending: 0,
    inFlight: 1,
    succeeded: 174,
    failed: 0,
  },
  {
    bucketStart: '2026-12-14T23:00:00Z',
    label: '23:00Z',
    pending: 3,
    inFlight: 2,
    succeeded: 162,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T00:00:00Z',
    label: '00:00Z',
    pending: 1,
    inFlight: 0,
    succeeded: 142,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T01:00:00Z',
    label: '01:00Z',
    pending: 0,
    inFlight: 0,
    succeeded: 128,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T02:00:00Z',
    label: '02:00Z',
    pending: 2,
    inFlight: 0,
    succeeded: 114,
    failed: 1,
  },
  {
    bucketStart: '2026-12-15T03:00:00Z',
    label: '03:00Z',
    pending: 0,
    inFlight: 0,
    succeeded: 96,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T04:00:00Z',
    label: '04:00Z',
    pending: 1,
    inFlight: 0,
    succeeded: 108,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T05:00:00Z',
    label: '05:00Z',
    pending: 0,
    inFlight: 0,
    succeeded: 135,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T06:00:00Z',
    label: '06:00Z',
    pending: 3,
    inFlight: 1,
    succeeded: 194,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T07:00:00Z',
    label: '07:00Z',
    pending: 2,
    inFlight: 1,
    succeeded: 248,
    failed: 1,
  },
  {
    bucketStart: '2026-12-15T08:00:00Z',
    label: '08:00Z',
    pending: 4,
    inFlight: 1,
    succeeded: 312,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T09:00:00Z',
    label: '09:00Z',
    pending: 5,
    inFlight: 2,
    succeeded: 368,
    failed: 1,
  },
  {
    bucketStart: '2026-12-15T10:00:00Z',
    label: '10:00Z',
    pending: 4,
    inFlight: 1,
    succeeded: 410,
    failed: 2,
  },
  {
    bucketStart: '2026-12-15T11:00:00Z',
    label: '11:00Z',
    pending: 6,
    inFlight: 2,
    succeeded: 492,
    failed: 0,
  },
  {
    bucketStart: '2026-12-15T12:00:00Z',
    label: '12:00Z',
    pending: 11,
    inFlight: 3,
    succeeded: 538,
    failed: 3,
  },
  {
    bucketStart: '2026-12-15T13:00:00Z',
    label: '13:00Z',
    pending: 5,
    inFlight: 1,
    succeeded: 325,
    failed: 1,
  },
];

/**
 * Decodes a `whsec_`-prefixed Base64 secret into raw key bytes cleanly, matching backend
 * `StandardWebhookSigner.decodeSecret(...)`.
 */
export function decodeWebhookSecret(secret: string): Uint8Array<ArrayBuffer> {
  const body = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  const padded = body.padEnd(Math.ceil(body.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function encodeUnpaddedBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, '');
}

/**
 * Produces one `v1,<base64-without-padding>` signature matching Standard Webhooks and
 * `StandardWebhookSigner.java`: HMAC-SHA256 over `${webhookId}.${ts}.${payloadText}` using
 * the decoded `whsec_` key bytes.
 */
export async function computeSimulatedSignatureHeader(
  secretText: string,
  payloadText: string,
  webhookId: string,
  ts: string,
): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    return 'v1,(WebCrypto-unavailable-in-test-env)';
  }
  const keyBytes = decodeWebhookSecret(secretText);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const body = new TextEncoder().encode(`${webhookId}.${ts}.${payloadText}`);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, body);
  return `v1,${encodeUnpaddedBase64(sig)}`;
}

/**
 * Produces space-delimited Standard Webhooks v1 signatures across multiple active secrets,
 * matching `StandardWebhookSigner.signAll(...)`.
 */
export async function computeSimulatedSignatureSet(
  secrets: string[],
  payloadText: string,
  webhookId: string,
  ts: string,
): Promise<string> {
  const parts = await Promise.all(
    secrets.map((secret) => computeSimulatedSignatureHeader(secret, payloadText, webhookId, ts)),
  );
  return parts.join(' ');
}
