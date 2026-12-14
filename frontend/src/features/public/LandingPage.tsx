import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, GitBranch, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { StatusBadge } from '../../components/ui/StatusBadge';

const SIGNATURE_MODES = {
  single: {
    label: 'Single active secret',
    eventType: 'invoice.paid',
    webhookId: 'msg_0196f8a2c41e',
    timestamp: '1771072200',
    signatureHeader: 'v1,K9x2mQ4vB7pN8wR3tY6uI1oP5aS8dF0gH2jK4lM6nB=',
    payload:
      '{\n  "eventType": "invoice.paid",\n  "invoiceId": "in_9042",\n  "amountMinor": 4900\n}',
  },
  rotation: {
    label: 'Secret rotation (dual v1)',
    eventType: 'subscription.past_due',
    webhookId: 'msg_0196f8a2f903',
    timestamp: '1771072245',
    signatureHeader:
      'v1,R4tG8yH2nM6qW1zX5cV9bN3mK7pL0jH4gF8dS2aQ= v1,P7oI3uY9tR5eW1qA4sD6fG8hJ2kL0zX4cV6bN8mM=',
    payload:
      '{\n  "eventType": "subscription.past_due",\n  "subscriptionId": "sub_4481",\n  "attempt": 1\n}',
  },
} as const;

export default function LandingPage() {
  const [mode, setMode] = useState<'single' | 'rotation'>('single');
  const active = SIGNATURE_MODES[mode];

  const headerSnippet = [
    `POST https://webhooks.customer.example/events HTTP/1.1`,
    `Content-Type: application/json`,
    `webhook-id: ${active.webhookId}`,
    `webhook-timestamp: ${active.timestamp}`,
    `webhook-signature: ${active.signatureHeader}`,
    `X-Vouchwire-Event-Type: ${active.eventType}`,
    ``,
    active.payload,
  ].join('\n');

  return (
    <PublicLayout>
      <section className="public-hero">
        <div className="public-hero-copy">
          <StatusBadge tone="info">Outbound-First Event Operations</StatusBadge>
          <h1 id="page-title" tabIndex={-1}>
            Every event accounted for. Every delivery understood.
          </h1>
          <p className="public-lede">
            Vouchwire guarantees durable PostgreSQL ingestion, fenced lease workers, connection-time
            SSRF enforcement, and replay lineage so webhook failures never disappear into silent
            queues.
          </p>
          <div className="public-cta-row">
            <Link to="/playground" className="vw-button">
              Try delivery simulator <ArrowRight size={15} aria-hidden="true" />
            </Link>
            <Link to="/docs" className="vw-button vw-button--ghost">
              Read technical docs
            </Link>
            <Link to="/register" className="vw-button vw-button--ghost">
              Create account
            </Link>
          </div>
        </div>

        <aside className="public-proof-panel" aria-label="Signed webhook dispatch preview">
          <div className="public-proof-head">
            <span className="eyebrow">
              <span className="eyebrow-line" aria-hidden="true" />
              STANDARD WEBHOOKS DISPATCH
            </span>
            <div className="playground-presets" role="group" aria-label="Signature preview mode">
              <button
                type="button"
                className={`playground-preset-btn${mode === 'single' ? ' playground-preset-btn--active' : ''}`}
                aria-pressed={mode === 'single'}
                onClick={() => setMode('single')}
              >
                Single secret
              </button>
              <button
                type="button"
                className={`playground-preset-btn${mode === 'rotation' ? ' playground-preset-btn--active' : ''}`}
                aria-pressed={mode === 'rotation'}
                onClick={() => setMode('rotation')}
              >
                Dual-secret rotation
              </button>
            </div>
          </div>

          <svg
            viewBox="0 0 460 72"
            className="public-signal-svg"
            role="img"
            aria-label="Ingest transaction feeds fenced worker dispatch and append-only attempt ledger"
          >
            <rect
              x="4"
              y="14"
              width="126"
              height="44"
              rx="10"
              fill="var(--bg-inset)"
              stroke="var(--border-interactive)"
            />
            <text
              x="67"
              y="40"
              textAnchor="middle"
              fill="var(--text-primary)"
              fontSize="12"
              fontFamily="var(--font-mono)"
            >
              202 + Fanout
            </text>
            <line
              x1="130"
              y1="36"
              x2="167"
              y2="36"
              stroke="var(--signal)"
              strokeWidth="2"
              strokeDasharray="4 4"
            />
            <rect
              x="167"
              y="14"
              width="126"
              height="44"
              rx="10"
              fill="var(--accent-soft)"
              stroke="var(--accent)"
            />
            <text
              x="230"
              y="40"
              textAnchor="middle"
              fill="var(--text-primary)"
              fontSize="12"
              fontFamily="var(--font-mono)"
            >
              Claim + Pin IP
            </text>
            <line
              x1="293"
              y1="36"
              x2="330"
              y2="36"
              stroke="var(--accent)"
              strokeWidth="2"
              strokeDasharray="4 4"
            />
            <rect
              x="330"
              y="14"
              width="126"
              height="44"
              rx="10"
              fill="var(--status-success-tint)"
              stroke="var(--status-success)"
            />
            <text
              x="393"
              y="40"
              textAnchor="middle"
              fill="var(--text-primary)"
              fontSize="12"
              fontFamily="var(--font-mono)"
            >
              Immutable Trace
            </text>
          </svg>

          <CodeFrame title={active.label} language="http" code={headerSnippet} />
        </aside>
      </section>

      <section aria-labelledby="pillars-heading">
        <div className="public-section-head">
          <h2 id="pillars-heading">Engineered for provable webhook reliability</h2>
          <p>
            Every security check, claim transition, and replay link is enforced inside PostgreSQL
            and shared core network policy — never left to silent best effort.
          </p>
        </div>

        <div className="public-feature-grid" style={{ marginTop: 'var(--space-5)' }}>
          <article className="public-card">
            <ShieldCheck size={20} color="var(--signal)" aria-hidden="true" />
            <h3>Positive IANA SSRF Defense</h3>
            <p>
              Non-blocking Netty DNS checks every A/AAAA record against positive IANA IPv4/IPv6
              allocations, pins validated IPs onto the socket, preserves TLS SNI, and blocks 3xx
              redirects.
            </p>
          </article>

          <article className="public-card">
            <Lock size={20} color="var(--accent)" aria-hidden="true" />
            <h3>Fenced Leases &amp; Late Sends</h3>
            <p>
              Workers increment claim_version on every lease claim. Reaped leases record immutable{' '}
              <code>ABANDONED</code> attempts and isolate stale completions as{' '}
              <code>LATE_SEND</code>.
            </p>
          </article>

          <article className="public-card">
            <GitBranch size={20} color="var(--status-info)" aria-hidden="true" />
            <h3>Single-Child Replay Lineage</h3>
            <p>
              Failed deliveries replay inside the immutable event retry horizon as deterministic{' '}
              <code>D0 → D1 → D2</code> chains, preventing concurrent double-replay fanout.
            </p>
          </article>
        </div>
      </section>

      <section aria-labelledby="pipeline-heading">
        <div className="public-section-head">
          <h2 id="pipeline-heading">How one webhook flows from API call to verified trace</h2>
          <p>
            No separate broker required in B0–B4: transactional fanout, leased workers, and forensic
            inspection share one auditable source of truth.
          </p>
        </div>

        <div className="public-architecture-strip" style={{ marginTop: 'var(--space-5)' }}>
          <div className="public-step-card">
            <span className="public-step-num">01 / INGEST</span>
            <h3>Idempotent fanout</h3>
            <p>
              API keys rate-limit early, verify request fingerprints, preserve Content-Type, and
              insert subscribed deliveries in one transaction.
            </p>
          </div>
          <div className="public-step-card">
            <span className="public-step-num">02 / CLAIM</span>
            <h3>Leased execution</h3>
            <p>
              Bounded worker pools claim due rows with <code>SKIP LOCKED</code> and enforce retry
              horizons before dispatch.
            </p>
          </div>
          <div className="public-step-card">
            <span className="public-step-num">03 / DISPATCH</span>
            <h3>Signed &amp; pinned HTTPS</h3>
            <p>
              Active AES-GCM secrets sign each attempt with Standard Webhooks headers over fresh TLS
              1.3/1.2 sockets.
            </p>
          </div>
          <div className="public-step-card">
            <span className="public-step-num">04 / RECOVER</span>
            <h3>Inspect &amp; replay</h3>
            <p>
              Operators inspect bounded payload previews, attempt outcomes, and audit records, then
              retry or replay safely.
            </p>
          </div>
        </div>
      </section>

      <section className="public-card" aria-label="Next steps">
        <div className="panel-head-inline">
          <div>
            <h2>Walk through failures in your browser or spin up the Compose stack</h2>
            <p className="page-subtitle">
              Test retry windows, HTTP 410 disablement, and fenced late sends interactively without
              requiring backend credentials.
            </p>
          </div>
          <div className="public-cta-row">
            <Link to="/playground" className="vw-button">
              <RefreshCw size={15} aria-hidden="true" /> Launch Simulator
            </Link>
            <Link to="/docs/overview" className="vw-button vw-button--ghost">
              Architecture Docs
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
