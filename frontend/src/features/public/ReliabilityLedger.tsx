import { useEffect, useId, useRef, useState } from 'react';
import type { LensMode } from '../../components/ui/DualLensToggle';
import { DualLensToggle } from '../../components/ui/DualLensToggle';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker } from '../../components/ui/TimelineMarker';

export type LedgerChapterId = 'outbox' | 'fencing' | 'iana_tls' | 'single_child';

interface LedgerChapter {
  id: LedgerChapterId;
  numeral: string;
  eyebrow: string;
  fixtureBadge: string;
  title: string;
  humanSummary: string;
  humanOutcome: string;
  problem: string;
  mechanism: string;
  failureMode: string;
  whyItMatters: string;
  statusLabel: string;
  stageSummary: string;
}

const CHAPTERS: readonly [LedgerChapter, ...LedgerChapter[]] = [
  {
    id: 'outbox',
    numeral: '01',
    eyebrow: 'CHAPTER 01 / ATOMIC PERSISTENCE',
    fixtureBadge: 'Simulated Fixture · evt_invoice_9921 -> dlv_01JFM99210',
    title: 'Transactional Outbox Ingest',
    humanSummary:
      'Your producer sends one webhook once; PostgreSQL persists both the event and every active subscription delivery together before answering 202 Accepted.',
    humanOutcome:
      'Crash-safe ingestion with duplicate-payload detection (409 on payload mismatch, idempotent 202 replay when identical).',
    problem:
      'Dual-writing between application state and an asynchronous queue loses webhooks or emits phantom events when transactions roll back.',
    mechanism:
      'POST /api/v1/events commits nexora.event (received_at = now(), retry_horizon_at = now() + make_interval(secs => 86400)), event_idempotency, and PENDING deliveries (max_attempts = 8) inside one PostgreSQL transaction.',
    failureMode:
      'Reusing an idempotency key with altered payload bytes triggers HTTP 409 IDEMPOTENCY_KEY_REUSED; identical replays return HTTP 202 with the original event ID cleanly.',
    whyItMatters:
      'Every accepted webhook has durable delivery rows committed before any producer sees 202 Accepted.',
    statusLabel: '1-Tx Commit Guarantee',
    stageSummary: 'PG TX (now()): event + retry_horizon (+86,400s) + dlv_01JFM99210 (0/8) -> 202',
  },
  {
    id: 'fencing',
    numeral: '02',
    eyebrow: 'CHAPTER 02 / CONCURRENCY SAFETY',
    fixtureBadge: 'Simulated Fixture · DemoSeeder Scenario 3 Offsets',
    title: 'Fenced SKIP LOCKED Leases',
    humanSummary:
      'If Worker A hangs past its 60-second lease, a lease reaper safely frees the job for Worker B and fences Worker A out so late errors can never overwrite Worker B’s 200 OK.',
    humanOutcome:
      'Complete chronological provenance: Worker A’s stale 504 stays visible on a fenced LATE_SEND siding beside Worker B’s HTTP 200.',
    problem:
      'When a delivery worker stalls past its lease deadline, a second worker can claim the delivery, letting the stalled worker corrupt newer recovery state on late completion.',
    mechanism:
      'Workers claim due rows via FOR UPDATE SKIP LOCKED while incrementing claim_version. After the 60s default lease (DELIVERY_LEASE:60s) expires, Lease Reaper appends (1, 1, ABANDONED, LEASE_EXPIRED) at 14:01:00Z (+60s) and resets the delivery to PENDING.',
    failureMode:
      'At 14:01:50Z (+110s), Worker A records LATE_SEND HTTP 504 (seeded LATE_SEND latency 65,000 ms, distinct from wall-clock elapsed offset). DeliveryFinaliser fencing (status=IN_FLIGHT AND claim_version=? AND lease_expires_at > clock_timestamp()) matches 0 rows and records immutable LATE_SEND (LATE_RESULT_IGNORED).',
    whyItMatters:
      'Worker B records CLAIM_RESULT (2, 2) at 14:02:00.000Z and completes SUCCEEDED (HTTP 200 at 14:02:00.051Z; seeded attempt latency 51 ms) with complete append-only provenance.',
    statusLabel: 'Optimistic Epoch Guard',
    stageSummary: 'FENCE: status=IN_FLIGHT AND claim_version=? -> 0 rows mutated on stale v1',
  },
  {
    id: 'iana_tls',
    numeral: '03',
    eyebrow: 'CHAPTER 03 / EGRESS SECURITY',
    fixtureBadge: 'Primary 93.184.216.34 vs Isolated evt_ssrf_probe_09',
    title: 'Positive IANA Allocation + TLS Pinning',
    humanSummary:
      'Before any outbound socket opens, DNS answers must fall inside public unicast IANA ranges—blocking cloud metadata IPs like 169.254.169.254 before a single packet leaves.',
    humanOutcome:
      'DNS-rebinding and redirect SSRF probes halt pre-socket in 3 ms and auto-disable only the offending endpoint.',
    problem:
      'Denylists of private CIDRs leak unallocated/reserved space, while separate DNS lookup and HTTP client calls create DNS-rebinding TOCTOU and 3xx redirect bypasses.',
    mechanism:
      'Bounded Netty DNS resolves A and AAAA records with hard deadlines, verifies every IP against positive IANA IPv4/IPv6 allocation CSV snapshots and special-purpose exclusions, pins the exact IP onto the TCP socket with TLS SNI preserved, and forbids redirects.',
    failureMode:
      'Separate security fixture evt_ssrf_probe_09 (https://rebind-probe.example/hook -> 169.254.169.254) aborts pre-socket (3 ms, FAILED SSRF_BLOCKED), transitions ep_ssrf_probe to DISABLED (SECURITY), and appends a SYSTEM audit event.',
    whyItMatters:
      'Primary dlv_01JFM99210 validates 93.184.216.34, sends oldest-first v1 co-signatures, and stores 0B response bodies (ADR-0006).',
    statusLabel: 'Default-Deny Egress',
    stageSummary: 'NETTY + IANA CSV: 93.184.216.34 PIN OK · 169.254.169.254 BLOCKED PRE-SOCKET',
  },
  {
    id: 'single_child',
    numeral: '04',
    eyebrow: 'CHAPTER 04 / DETERMINISTIC RECOVERY',
    fixtureBadge: 'Alternate Simulated Recovery Fixture · evt_payout_reconcile_9940',
    title: 'Single-Child Recovery',
    humanSummary:
      'Once an exhausted delivery is replayed within its immutable retention horizon, Vouchwire spawns at most one child delivery and locks out duplicate storm clicks.',
    humanOutcome:
      'Deterministic 1-to-1 replay chain D0 -> D1 enforcing original retry deadlines without infinite retry loops.',
    problem:
      'Concurrent manual retries or batch replay storms spawn overlapping recovery trees, trigger duplicate customer side effects, or extend beyond retention windows.',
    mechanism:
      'In this separate recovery fixture, origin D0 (dlv_01JFM99400, custom seeded max_attempts = 3) exhausts 3/3 attempts (ATTEMPTS_EXHAUSTED). While dbNow < immutable retryHorizonAt and endpoint is ACTIVE, OperationsService.replayDelivery locks D0 and mints at most one child D1 (dlv_01JFM99401).',
    failureMode:
      'Unique partial index uq_delivery_replay_child rejects duplicate replays with 409 DELIVERY_ALREADY_REPLAYED; expired horizons fail deterministically as RETRY_HORIZON_EXHAUSTED.',
    whyItMatters:
      'D1 starts at attempt_count = 0 with OperationsService.DEFAULT_MAX_ATTEMPTS = 8 and inherits parent retryHorizonAt without extending the deadline.',
    statusLabel: 'Deterministic Lineage',
    stageSummary: 'REPLAY: D0 (3/3 FAILED) -> uq_delivery_replay_child -> D1 (0/8)',
  },
];

function ChapterDiagram({ activeId }: { activeId: LedgerChapterId }) {
  if (activeId === 'outbox') {
    return (
      <svg
        viewBox="0 0 640 310"
        className="ledger-diagram-svg"
        role="img"
        aria-label="Transactional Outbox Ingest diagram showing HTTP 202 committing both event and delivery rows inside a single PostgreSQL transaction"
      >
        <line x1="20" y1="64" x2="620" y2="64" stroke="var(--hairline-rule)" strokeWidth="1" />
        <line x1="20" y1="264" x2="620" y2="264" stroke="var(--hairline-rule)" strokeWidth="1" />

        <g fontFamily="var(--font-mono)" fontSize="12">
          <rect
            x="24"
            y="122"
            width="148"
            height="72"
            rx="4"
            fill="var(--bg-surface)"
            stroke="var(--conduit-muted)"
            strokeWidth="1.5"
          />
          <text x="98" y="152" textAnchor="middle" fill="var(--text-primary)">
            POST /v1/events
          </text>
          <text x="98" y="174" textAnchor="middle" fill="var(--text-faint)" fontSize="11">
            Idempotency-Key
          </text>

          <path
            d="M172 158 L208 158"
            fill="none"
            stroke="var(--conduit-active)"
            strokeWidth="2.2"
          />

          <rect
            x="208"
            y="92"
            width="286"
            height="136"
            rx="4"
            fill="var(--bg-canvas)"
            stroke="var(--conduit-active)"
            strokeWidth="2"
          />
          <text x="226" y="120" fill="var(--signal)" fontWeight="600">
            SINGLE POSTGRESQL TX (now())
          </text>
          <text x="226" y="148" fill="var(--text-primary)" fontSize="11">
            1. event + horizon (+86,400s)
          </text>
          <text x="226" y="172" fill="var(--text-primary)" fontSize="11">
            2. dlv_01JFM99210 (PENDING, 0/8)
          </text>
          <text x="226" y="198" fill="var(--text-faint)" fontSize="10">
            SHA-256 fingerprint · 14:00:00Z
          </text>

          <path
            d="M494 158 L520 158"
            fill="none"
            stroke="var(--chart-succeeded)"
            strokeWidth="2.2"
          />

          <rect
            x="520"
            y="122"
            width="98"
            height="72"
            rx="4"
            fill="var(--bg-surface)"
            stroke="var(--chart-succeeded)"
            strokeWidth="1.5"
          />
          <text x="569" y="152" textAnchor="middle" fill="var(--status-success)" fontWeight="600">
            202 TX
          </text>
          <text x="569" y="174" textAnchor="middle" fill="var(--text-secondary)" fontSize="11">
            Claim v1
          </text>
        </g>
      </svg>
    );
  }

  if (activeId === 'fencing') {
    return (
      <svg
        viewBox="0 0 640 310"
        className="ledger-diagram-svg"
        role="img"
        aria-label="Fenced SKIP LOCKED Leases diagram showing Reaper reclaiming an expired 60s claim_version=1 lease while Worker B completes claim_version=2 and stale Worker A LATE_SEND is fenced"
      >
        <line x1="20" y1="64" x2="620" y2="64" stroke="var(--hairline-rule)" strokeWidth="1" />
        <line x1="20" y1="184" x2="620" y2="184" stroke="var(--hairline-rule)" strokeWidth="1" />
        <line x1="20" y1="278" x2="620" y2="278" stroke="var(--hairline-rule)" strokeWidth="1" />

        <g fontFamily="var(--font-mono)" fontSize="11">
          <text x="28" y="48" fill="var(--text-faint)">
            T+0s (14:00:00Z) · WORKER A CLAIM v1 · 60s Lease (DELIVERY_LEASE:60s)
          </text>

          <rect
            x="28"
            y="88"
            width="210"
            height="64"
            rx="4"
            fill="var(--bg-surface)"
            stroke="var(--status-warning)"
            strokeWidth="1.5"
          />
          <text x="44" y="114" fill="var(--status-warning)" fontWeight="600">
            Worker A (v1) STALLED
          </text>
          <text x="44" y="136" fill="var(--text-secondary)">
            Reaper 14:01:00Z → ABANDONED
          </text>

          <path
            d="M238 120 L282 120"
            fill="none"
            stroke="var(--status-danger)"
            strokeWidth="2"
            strokeDasharray="4 4"
          />
          <line
            x1="284"
            y1="84"
            x2="284"
            y2="156"
            stroke="var(--status-danger)"
            strokeWidth="2.5"
          />

          <rect
            x="298"
            y="88"
            width="314"
            height="64"
            rx="4"
            fill="var(--bg-canvas)"
            stroke="var(--status-danger)"
            strokeWidth="1.5"
          />
          <text x="314" y="114" fill="var(--status-danger)" fontWeight="600">
            14:01:50Z (+110s) · LATE_SEND 504
          </text>
          <text x="314" y="136" fill="var(--text-faint)">
            Seeded 65,000 ms latency · Fenced: 0 rows
          </text>

          <text x="28" y="206" fill="var(--status-success)" fontWeight="600">
            14:02:00.000Z CLAIM v2 → 14:02:00.051Z SUCCEEDED
          </text>
          <rect
            x="28"
            y="218"
            width="584"
            height="48"
            rx="4"
            fill="var(--bg-surface)"
            stroke="var(--chart-succeeded)"
            strokeWidth="2"
          />
          <text x="44" y="247" fill="var(--status-success)" fontWeight="600">
            Worker B CLAIM_RESULT (v2) → HTTP 200 (seeded 51 ms)
          </text>
        </g>
      </svg>
    );
  }

  if (activeId === 'iana_tls') {
    return (
      <svg
        viewBox="0 0 640 310"
        className="ledger-diagram-svg"
        role="img"
        aria-label="Positive IANA Allocation and TLS Pinning diagram showing Netty A/AAAA checks before socket pin and SNI preservation"
      >
        <line x1="20" y1="54" x2="620" y2="54" stroke="var(--hairline-rule)" strokeWidth="1" />
        <line x1="20" y1="276" x2="620" y2="276" stroke="var(--hairline-rule)" strokeWidth="1" />

        <g fontFamily="var(--font-mono)" fontSize="11">
          <rect
            x="24"
            y="100"
            width="182"
            height="72"
            rx="4"
            fill="var(--bg-surface)"
            stroke="var(--conduit-active)"
            strokeWidth="1.5"
          />
          <text x="40" y="128" fill="var(--signal)" fontWeight="600">
            Netty DNS + IANA CSV
          </text>
          <text x="40" y="150" fill="var(--text-secondary)">
            Wait A + AAAA families
          </text>

          <path
            d="M206 122 L252 122"
            fill="none"
            stroke="var(--chart-succeeded)"
            strokeWidth="2.2"
          />
          <rect
            x="252"
            y="84"
            width="364"
            height="70"
            rx="4"
            fill="var(--bg-canvas)"
            stroke="var(--chart-succeeded)"
            strokeWidth="2"
          />
          <text x="268" y="112" fill="var(--status-success)" fontWeight="600">
            93.184.216.34 · Public Unicast ALLOW
          </text>
          <text x="268" y="134" fill="var(--text-secondary)">
            IP pinned · SNI host preserved · HTTP 200
          </text>

          <path
            d="M206 150 L228 224 L252 224"
            fill="none"
            stroke="var(--status-danger)"
            strokeWidth="2.2"
          />
          <rect
            x="252"
            y="188"
            width="364"
            height="70"
            rx="4"
            fill="var(--bg-canvas)"
            stroke="var(--status-danger)"
            strokeWidth="2"
          />
          <text x="268" y="216" fill="var(--status-danger)" fontWeight="600">
            evt_ssrf_probe_09 → 169.254.169.254 BLOCK
          </text>
          <text x="268" y="238" fill="var(--text-secondary)">
            3 ms pre-socket abort · Endpoint DISABLED (SECURITY)
          </text>
        </g>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 640 310"
      className="ledger-diagram-svg"
      role="img"
      aria-label="Single-Child Recovery diagram illustrating bounded exhaustion D0 minting at most one replay child D1 while preserving immutable retry_horizon_at"
    >
      <line x1="20" y1="64" x2="620" y2="64" stroke="var(--hairline-rule)" strokeWidth="1" />
      <line x1="20" y1="274" x2="620" y2="274" stroke="var(--hairline-rule)" strokeWidth="1" />

      <g fontFamily="var(--font-mono)" fontSize="11">
        <text x="28" y="48" fill="var(--accent)" fontWeight="600">
          Alternate Simulated Recovery Fixture · evt_payout_reconcile_9940
        </text>

        <rect
          x="28"
          y="92"
          width="234"
          height="78"
          rx="4"
          fill="var(--bg-surface)"
          stroke="var(--status-danger)"
          strokeWidth="2"
        />
        <text x="44" y="118" fill="var(--status-danger)" fontWeight="600">
          Origin D0 · dlv_01JFM99400
        </text>
        <text x="44" y="139" fill="var(--text-primary)">
          3/3 ATTEMPTS_EXHAUSTED (500)
        </text>
        <text x="44" y="158" fill="var(--text-faint)" fontSize="10">
          Seeded custom cap · within horizon
        </text>

        <path
          d="M262 132 C310 132, 320 216, 358 216"
          fill="none"
          stroke="var(--conduit-active)"
          strokeWidth="2.4"
          strokeDasharray="6 4"
        />
        <text x="282" y="116" fill="var(--signal)" fontSize="10">
          uq_delivery_replay_child (max 1)
        </text>

        <rect
          x="358"
          y="178"
          width="256"
          height="82"
          rx="4"
          fill="var(--bg-canvas)"
          stroke="var(--conduit-active)"
          strokeWidth="2"
        />
        <text x="374" y="204" fill="var(--signal)" fontWeight="600">
          Child D1 · dlv_01JFM99401
        </text>
        <text x="374" y="226" fill="var(--text-primary)">
          PENDING · attempt 0 / 8 (DEFAULT)
        </text>
        <text x="374" y="246" fill="var(--text-faint)" fontSize="10">
          Inherits 2026-12-16T11:00:00Z horizon
        </text>
      </g>
    </svg>
  );
}

export interface ReliabilityLedgerProps {
  lens?: LensMode;
  onLensChange?: (mode: LensMode) => void;
}

export function ReliabilityLedger({ lens, onLensChange }: ReliabilityLedgerProps = {}) {
  const [activeId, setActiveId] = useState<LedgerChapterId>('fencing');
  const [internalLens, setInternalLens] = useState<LensMode>('machine');
  const effectiveLens = lens ?? internalLens;
  const setEffectiveLens = onLensChange ?? setInternalLens;
  const articleRefs = useRef<Partial<Record<LedgerChapterId, HTMLLIElement | null>>>({});
  const headingId = useId();
  const activeChapter = CHAPTERS.find((item) => item.id === activeId) ?? CHAPTERS[0];

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        const nextId = visible?.target.getAttribute('data-chapter-id') as
          LedgerChapterId | undefined;
        if (nextId) {
          setActiveId(nextId);
        }
      },
      { rootMargin: '-25% 0px -35% 0px', threshold: [0.05, 0.25, 0.5] },
    );

    for (const chapter of CHAPTERS) {
      const node = articleRefs.current[chapter.id];
      if (node) observer.observe(node);
    }

    return () => observer.disconnect();
  }, []);

  function handleSelectChapter(id: LedgerChapterId) {
    setActiveId(id);
    const node = articleRefs.current[id];
    if (!node || typeof node.scrollIntoView !== 'function') return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  }

  return (
    <section className="ledger-section" aria-labelledby={headingId}>
      <InstrumentHeader
        eyebrow="EDITORIAL RELIABILITY LEDGER"
        title="How Vouchwire Protects Every Delivery Invariant"
        titleId={headingId}
        editorial
        description="Four architectural boundaries that hold under concurrent worker crashes, slow receivers, DNS rebinding attacks, and operator replay storms."
        actions={
          lens === undefined ? (
            <DualLensToggle
              value={effectiveLens}
              onChange={setEffectiveLens}
              label="Ledger explanation lens"
              size="sm"
            />
          ) : undefined
        }
      />

      <div className="ledger-layout">
        <ol className="ledger-chapters" aria-label="Reliability architecture chapters">
          {CHAPTERS.map((chapter) => {
            const isActive = chapter.id === activeId;
            return (
              <li
                key={chapter.id}
                ref={(el) => {
                  articleRefs.current[chapter.id] = el;
                }}
                data-chapter-id={chapter.id}
                className={`ledger-chapter${isActive ? ' ledger-chapter--active' : ''}`}
              >
                <div className="ledger-chapter-head">
                  <button
                    type="button"
                    className="ledger-chapter-trigger"
                    aria-pressed={isActive}
                    onClick={() => handleSelectChapter(chapter.id)}
                  >
                    <span className="editorial-display ledger-numeral">{chapter.numeral}</span>
                    <span className="ledger-chapter-heading-copy">
                      <TechnicalLabel tone={isActive ? 'signal' : 'faint'}>
                        {chapter.eyebrow}
                      </TechnicalLabel>
                      <span className="ledger-chapter-title-text">{chapter.title}</span>
                    </span>
                  </button>
                  <TimelineMarker kind="horizon" label={chapter.statusLabel} size="sm" />
                </div>

                <div className="ledger-fixture-meta">{chapter.fixtureBadge}</div>

                {effectiveLens === 'human' ? (
                  <dl className="ledger-spec-grid">
                    <div>
                      <dt>How It Works</dt>
                      <dd>{chapter.humanSummary}</dd>
                    </div>
                    <div>
                      <dt>Guaranteed Effect</dt>
                      <dd>{chapter.humanOutcome}</dd>
                    </div>
                  </dl>
                ) : (
                  <dl className="ledger-spec-grid">
                    <div>
                      <dt>Failure Mode</dt>
                      <dd>{chapter.problem}</dd>
                    </div>
                    <div>
                      <dt>Mechanism</dt>
                      <dd>{chapter.mechanism}</dd>
                    </div>
                    <div>
                      <dt>Fence / Guardrail</dt>
                      <dd>{chapter.failureMode}</dd>
                    </div>
                    <div>
                      <dt>Verified Outcome</dt>
                      <dd>{chapter.whyItMatters}</dd>
                    </div>
                  </dl>
                )}

                {/* Reduced-motion fallback: explicit inline diagram directly inside active chapter */}
                <div className="ledger-reduced-inline">
                  <ChapterDiagram activeId={chapter.id} />
                </div>
              </li>
            );
          })}
        </ol>

        <InstrumentSurface
          as="aside"
          tone="plane"
          density="standard"
          accentEdge
          ariaLabel="Active reliability architecture diagram"
          className="ledger-stage-sticky"
        >
          <div className="ledger-stage-head">
            <TechnicalLabel tone="signal">{activeChapter.eyebrow}</TechnicalLabel>
            <SignalStatus status="succeeded" label={activeChapter.statusLabel} compact />
          </div>
          <p className="ledger-stage-fixture">{activeChapter.fixtureBadge}</p>

          <div className="ledger-diagram-frame">
            <ChapterDiagram activeId={activeId} />
          </div>

          <p className="ledger-stage-caption">{activeChapter.stageSummary}</p>
        </InstrumentSurface>
      </div>
    </section>
  );
}
