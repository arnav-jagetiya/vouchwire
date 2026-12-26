import type { LandingScenario } from './landingScenarios';

export interface ConduitLifecycleStage {
  index: number;
  stepNumber: string;
  shortLabel: string;
  badgeLabel: string;
  outcomeLabel: string;
  tone: LandingScenario['tone'];
  eventType: string;
  summary: string;
  eventId: string;
  deliveryId: string;
  workerTransition: string;
  lineageSummary: string;
  lineageActiveNode: number;
  activePathways: readonly number[];
}

export const CONDUIT_LIFECYCLE_STAGES: readonly ConduitLifecycleStage[] = [
  {
    index: 0,
    stepNumber: '01',
    shortLabel: '01 · Event Ingested',
    badgeLabel: 'DEMO · 01 INGESTED',
    outcomeLabel: 'QUEUED · PENDING',
    tone: 'warning',
    eventType: 'invoice.payment_failed',
    summary:
      'Business event accepted idempotently into durable storage; initial delivery record queued for dispatch.',
    eventId: 'evt_invoice_9921',
    deliveryId: 'dlv_01JFM99210',
    workerTransition: 'v0 queued -> awaiting worker',
    lineageSummary: 'D0 queued · Awaiting lease',
    lineageActiveNode: 0,
    activePathways: [0],
  },
  {
    index: 1,
    stepNumber: '02',
    shortLabel: '02 · Worker A Claims',
    badgeLabel: 'DEMO · 02 CLAIMED',
    outcomeLabel: 'IN_FLIGHT · LEASE 60s',
    tone: 'warning',
    eventType: 'invoice.payment_failed',
    summary:
      'Worker A acquires fenced lease (claimVersion=1) and initiates pinned TLS to endpoint.',
    eventId: 'evt_invoice_9921',
    deliveryId: 'dlv_01JFM99210',
    workerTransition: 'v1 (Worker A) -> TLS in flight',
    lineageSummary: 'D0 in flight · Worker A lease v1',
    lineageActiveNode: 1,
    activePathways: [0],
  },
  {
    index: 2,
    stepNumber: '03',
    shortLabel: '03 · Lease Expired & Fenced',
    badgeLabel: 'DEMO · 03 FENCED',
    outcomeLabel: 'FENCED · LATE_SEND',
    tone: 'danger',
    eventType: 'invoice.payment_failed',
    summary:
      'Worker A stalls past its 60s lease; stale response is fenced as LATE_SEND without corrupting state.',
    eventId: 'evt_invoice_9921',
    deliveryId: 'dlv_01JFM99210',
    workerTransition: 'v1 (Worker A) -> fenced (LATE_SEND)',
    lineageSummary: 'v1 fenced -> Re-claim eligible',
    lineageActiveNode: 2,
    activePathways: [0, 1],
  },
  {
    index: 3,
    stepNumber: '04',
    shortLabel: '04 · Worker B Recovers',
    badgeLabel: 'DEMO · 04 DELIVERED',
    outcomeLabel: '200 OK · 51 ms',
    tone: 'succeeded',
    eventType: 'invoice.payment_failed',
    summary:
      'Worker B recovers ownership with claimVersion=2 and delivers the event cleanly in 51 ms.',
    eventId: 'evt_invoice_9921',
    deliveryId: 'dlv_01JFM99210',
    workerTransition: 'v1 (Worker A) -> v2 (Worker B)',
    lineageSummary: 'v1 fenced -> v2 200 OK',
    lineageActiveNode: 3,
    activePathways: [0, 1],
  },
  {
    index: 4,
    stepNumber: '05',
    shortLabel: '05 · History & Lineage Intact',
    badgeLabel: 'DEMO · 05 AUDIT INTACT',
    outcomeLabel: 'AUDIT INTACT',
    tone: 'replay',
    eventType: 'invoice.payment_failed',
    summary:
      'Immutable attempt history preserved; single-child replay lineage (D0 -> D1) remains verifiable.',
    eventId: 'evt_invoice_9921',
    deliveryId: 'dlv_01JFM99210',
    workerTransition: 'v1 + v2 preserved -> D1 ready',
    lineageSummary: 'D0 -> D1 · Audit intact',
    lineageActiveNode: 3,
    activePathways: [1],
  },
];
