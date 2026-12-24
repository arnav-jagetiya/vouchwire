export type LandingScenarioId = 'fenced' | 'clean' | 'backoff' | 'ssrf' | 'replay';

export interface LandingScenario {
  id: LandingScenarioId;
  index: string;
  railLabel: string;
  title: string;
  outcomeLabel: string;
  tone: 'succeeded' | 'warning' | 'danger' | 'replay';
  summary: string;
  meta: string;
  recessed?: {
    left: string;
    right: string;
  };
  workerOwnership: string;
  wireContractLines: string[];
}

export const LANDING_SCENARIOS: readonly LandingScenario[] = [
  {
    id: 'fenced',
    index: '01',
    railLabel: 'Fenced recovery',
    title: 'invoice.payment_failed',
    outcomeLabel: '200 OK · 51 ms',
    tone: 'succeeded',
    summary:
      "Worker A stalled past its 60-second lease. Worker B took ownership at 14:02:00.000Z and delivered HTTP 200 in 51 ms while Worker A's late response (65,000 ms) was fenced beneath.",
    meta: 'evt_invoice_9921 -> dlv_01JFM99210 · 93.184.216.34 · Pinned TLS',
    recessed: {
      left: 'v1 (Worker A)',
      right: 'FENCED · LATE_SEND',
    },
    workerOwnership:
      'Claim #2 (claim_version=2) acquired at 14:02:00.000Z and completed HTTP 200 at 14:02:00.051Z. Claim #1 (v1) expired at 14:01:00.000Z and was fenced.',
    wireContractLines: [
      'webhook-id: msg_01JFM99210',
      'webhook-signature: v1,k9X2pQ... v2,m4T8rL...',
      'egress: 93.184.216.34 (TLS 1.3 SNI pinned · 0 B body)',
    ],
  },
  {
    id: 'clean',
    index: '02',
    railLabel: 'Clean delivery',
    title: 'invoice.payment_failed',
    outcomeLabel: '200 OK · 51 ms',
    tone: 'succeeded',
    summary:
      'Accepted atomically in PostgreSQL, verified against positive IANA unicast rules, signed with Standard Webhooks HMAC-SHA256 headers, and delivered on the first attempt.',
    meta: 'msg_01JFM99210 · 93.184.216.34 · Pinned TLS',
    workerOwnership:
      'Claim #1 (claim_version=1) completed cleanly with 51 ms endpoint latency and zero response-body persistence (ADR-0006).',
    wireContractLines: [
      'webhook-id: msg_01JFM99210',
      'webhook-signature: v1,k9X2pQ...',
      'egress: 93.184.216.34 (redirects disabled)',
    ],
  },
  {
    id: 'backoff',
    index: '03',
    railLabel: '429 backoff',
    title: 'customer.updated',
    outcomeLabel: '429 BACKOFF · +30s',
    tone: 'warning',
    summary:
      'Downstream endpoint throttled with HTTP 429. Delivery schedules jittered exponential backoff inside immutable event.retry_horizon_at while keeping the endpoint ACTIVE.',
    meta: 'msg_0196f8a2d110 · Endpoint ACTIVE · Retry scheduled',
    workerOwnership:
      'Attempt #1 received HTTP 429 (118 ms). Attempt #2 scheduled +30s without disabling healthy sibling endpoints.',
    wireContractLines: [
      'webhook-id: msg_0196f8a2d110',
      'webhook-signature: v1,p2W7nZ...',
      'policy: RETRYABLE · endpoint remains ACTIVE',
    ],
  },
  {
    id: 'ssrf',
    index: '04',
    railLabel: 'SSRF blocked',
    title: 'audit.ssrf_probe',
    outcomeLabel: 'SSRF_BLOCKED · 0 B SENT',
    tone: 'danger',
    summary:
      'Destination resolved to 169.254.169.254 (link-local). Connection was halted before any TCP socket opened and the endpoint was auto-disabled pending revalidation.',
    meta: 'msg_01JFMSSRF09 · 169.254.169.254 · Pre-socket halt',
    workerOwnership:
      'Rejected during positive IANA IPv4/IPv6 check before connect(). Zero bytes sent; endpoint transitioned to REVALIDATION_REQUIRED.',
    wireContractLines: [
      'NO WIRE DISPATCH · 0 B TRANSMITTED',
      'gate: IpAddressPolicy (169.254.169.254 rejected pre-socket)',
    ],
  },
  {
    id: 'replay',
    index: '05',
    railLabel: 'Replay D1',
    title: 'invoice.retry_exhausted · D1',
    outcomeLabel: 'CHILD D1 · 200 OK',
    tone: 'replay',
    summary:
      'Parent delivery D0 exhausted its retry budget. Controlled replay minted one traceable child delivery D1 (uq_delivery_replay_child), which delivered cleanly.',
    meta: 'D0 -> D1 · Single-child lineage',
    recessed: {
      left: 'Parent D0 (3/3)',
      right: 'IMMUTABLE · PRESERVED',
    },
    workerOwnership:
      'Child D1 Claim #1 completed HTTP 200 in 44 ms. Parent D0 attempt history remains immutable and preserved.',
    wireContractLines: [
      'webhook-id: msg_01JFMREPLAY1',
      'replay-parent: dlv_01JFM_D0',
      'constraint: uq_delivery_replay_child (max 1 child)',
    ],
  },
];
