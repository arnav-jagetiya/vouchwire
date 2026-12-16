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
    label: 'Experience',
    title: 'React + TypeScript',
    text: 'Feature routes, shared primitives, and a centralized API client.',
    color: 'violet',
  },
  {
    icon: Braces,
    label: 'Contract',
    title: '/api/v1',
    text: 'Allowlisted DTOs and safe, correlated error envelopes.',
    color: 'teal',
  },
  {
    icon: Server,
    label: 'Application',
    title: 'Modular monolith',
    text: 'Clear domain ownership without premature distributed complexity.',
    color: 'amber',
  },
  {
    icon: Database,
    label: 'Authority',
    title: 'PostgreSQL + Flyway',
    text: 'Forward-only migrations and a durable system of record.',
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
        marker="03"
        actions={
          <a
            className="button button-quiet"
            href="https://github.com/arnav-jagetiya/nexora"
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
              Aurora Instrument tokens make the same rigor visible in Light, Dark, and System themes
              across Abyssal and Glacier grounds.
            </span>
          </div>
        </div>
      </section>
      <section className="architecture-footer-callout">
        <div>
          <p className="micro-label">PLATFORM INVARIANTS</p>
          <h2>Built for durable, auditable event operations.</h2>
          <p>
            Leased worker dispatch, IANA SSRF enforcement, single-child replay lineage, and live
            event inspection operate together across PostgreSQL and Vouchwire APIs.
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
