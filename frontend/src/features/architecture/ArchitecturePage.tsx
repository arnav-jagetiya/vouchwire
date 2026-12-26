import {
  ArrowUpRight,
  Braces,
  Check,
  Database,
  GitBranch,
  Layers3,
  LockKeyhole,
  Palette,
  Server,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';

const layers = [
  {
    icon: Smartphone,
    label: 'Boundary 01',
    title: 'Event Ingestion & Authorization',
    text: 'Tenant-scoped workspace credentials, payload schema checks, and atomic idempotency enforcement.',
    color: 'violet',
  },
  {
    icon: Braces,
    label: 'Boundary 02',
    title: 'Versioned Delivery Contract',
    text: 'Stable operational schemas, correlated error envelopes, and zero plaintext secret re-exposure.',
    color: 'teal',
  },
  {
    icon: Server,
    label: 'Boundary 03',
    title: 'Leased Delivery & Claim Fencing',
    text: 'Concurrent worker leasing with 60s expiry recovery and monotonic claim fencing against stale results.',
    color: 'amber',
  },
  {
    icon: Database,
    label: 'Boundary 04',
    title: 'Immutable History & Replay Store',
    text: 'Append-only attempt records, bounded retry horizons, and strict single-child replay lineage.',
    color: 'blue',
  },
];

export default function ArchitecturePage() {
  return (
    <div className="page page-architecture">
      <PageHeader
        eyebrow="THE SYSTEM UNDER THE SURFACE"
        title="Designed for trust"
        description="Vouchwire’s foundation makes boundaries visible—from a browser preference to a database-backed readiness probe."
        actions={
          <a
            className="button button-quiet"
            href="https://github.com/arnav-jagetiya/vouchwire"
            target="_blank"
            rel="noreferrer"
          >
            Repository <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        }
      />
      <section className="architecture-stack" aria-label="Three-level architecture">
        <div className="stack-line" aria-hidden="true" />
        {layers.map(({ icon: Icon, label, title, text, color }, index) => (
          <article className={`architecture-layer layer-${color}`} key={title}>
            <span className="layer-index">0{index + 1}</span>
            <span className="layer-icon">
              <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
            </span>
            <div>
              <p className="micro-label">{label}</p>
              <h2>{title}</h2>
              <p>{text}</p>
            </div>
            <Check className="layer-check" size={17} aria-hidden="true" />
          </article>
        ))}
      </section>
      <section className="architecture-grid section-block">
        <div className="contract-card panel">
          <div className="panel-heading">
            <div>
              <p className="micro-label">CONTRACT FOUNDATION</p>
              <h2>Errors with a way home.</h2>
            </div>
            <Braces size={20} aria-hidden="true" />
          </div>
          <p className="panel-muted">
            Every API failure follows a stable envelope. Correlation IDs connect a safe client
            response to a sanitized server log.
          </p>
          <pre className="code-block" aria-label="Example API error response" tabIndex={0}>
            <code>{`{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields require attention.",
    "correlationId": "…",
    "details": [
      { "field": "name", "reason": "must not be blank" }
    ]
  }
}`}</code>
          </pre>
          <Link className="text-link" to="/inspector">
            See the inspector model <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <div className="security-card panel">
          <div className="panel-heading">
            <div>
              <p className="micro-label">NON-NEGOTIABLES</p>
              <h2>Quietly rigorous.</h2>
            </div>
            <LockKeyhole size={20} aria-hidden="true" />
          </div>
          <ul className="security-list">
            <li>
              <ShieldCheck size={17} aria-hidden="true" />
              <span>Tenant isolation belongs at the authoritative query boundary.</span>
            </li>
            <li>
              <GitBranch size={17} aria-hidden="true" />
              <span>Retry continues. Replay creates. History stays immutable.</span>
            </li>
            <li>
              <Layers3 size={17} aria-hidden="true" />
              <span>Persistence entities never bind directly to request bodies.</span>
            </li>
            <li>
              <Sparkles size={17} aria-hidden="true" />
              <span>At-least-once delivery is explicit, never disguised as exactly-once.</span>
            </li>
          </ul>
          <div className="security-note">
            <Palette size={15} aria-hidden="true" />
            <span>
              Vouchwire’s design system makes the same operational rigor legible across Solar Ember
              (default), Abyssal Aurora, and Glacier themes.
            </span>
          </div>
        </div>
      </section>
      <section className="architecture-footer-callout">
        <div>
          <p className="micro-label">PLATFORM INVARIANTS</p>
          <h2>Built for durable, auditable event operations.</h2>
          <p>
            Leased worker dispatch, positive destination allowlists, single-child replay lineage,
            and zero-byte response non-disclosure enforce reliability at every boundary.
          </p>
        </div>
        <div className="page-actions">
          <Link className="button button-quiet" to="/evidence">
            Evidence centre <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
          <Link className="button button-quiet" to="/docs">
            Technical docs
          </Link>
          <Link className="button button-primary" to="/console">
            Back to overview <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}
