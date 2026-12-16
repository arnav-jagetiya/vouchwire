import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { PublicLayout } from '../../components/PublicLayout';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { ensureEditorialFontsLoaded } from '../../lib/editorial-fonts';
import { HeroSignalVisual } from './HeroSignalVisual';
import { ProductPreviews } from './ProductPreviews';
import { ReliabilityLedger } from './ReliabilityLedger';
import { SignalWorkbench } from './SignalWorkbench';
import { WORKBENCH_SCENARIOS } from './signalWorkbenchData';

const ARCHITECTURAL_GUARANTEES = [
  'PostgreSQL 1-Tx Outbox',
  'Positive IANA IPv4/IPv6 CSV Gate',
  'ADR-0006 0B Response Persistence',
  'AES-256-GCM Secret Rotation',
  'Standard Webhooks v1 Co-Signing',
  'WCAG 2.2 AA Semantic Parity',
] as const;

const DOC_PATHWAYS = [
  {
    to: '/docs/overview',
    code: '01 / ARCHITECTURE',
    title: 'System Overview',
    summary: 'Outbox durability, SKIP LOCKED claim loops, and lease reaper lifecycle.',
  },
  {
    to: '/docs/signing',
    code: '02 / CRYPTOGRAPHY',
    title: 'Standard Webhooks Signing',
    summary: 'Base64 whsec_ secrets, webhook-id.timestamp.payload HMAC-SHA256, and overlap.',
  },
  {
    to: '/docs/ssrf-and-egress',
    code: '03 / EGRESS SECURITY',
    title: 'SSRF & IP Pinning Model',
    summary: 'Bounded Netty DNS, IANA CSV snapshots, socket pinning, and SNI verification.',
  },
  {
    to: '/docs/reliability-and-replay',
    code: '04 / RECOVERY',
    title: 'Reliability & Replay',
    summary: 'Immutable retry_horizon_at windows, uq_delivery_replay_source, and fencing.',
  },
  {
    to: '/evidence',
    code: '05 / EVIDENCE',
    title: 'Engineering Evidence Centre',
    summary: 'Commit-pinned verification results, Flyway V1–V12 ledger, ADRs, and open gates.',
  },
] as const;

export default function LandingPage() {
  useEffect(() => {
    void ensureEditorialFontsLoaded().catch(() => undefined);
  }, []);

  return (
    <PublicLayout>
      {/* 1. Open-Canvas Hero Split + Optical Prism Focal Signature */}
      <section className="public-hero public-hero--signal">
        <div className="public-hero-copy">
          <div className="hero-eyebrow-line">
            <span className="hero-eyebrow-dot" aria-hidden="true" />
            <TechnicalLabel tone="signal">Outbound-First Event Operations</TechnicalLabel>
          </div>

          <h1 id="page-title" tabIndex={-1}>
            Every event accounted for. Every <em className="editorial-display">delivery</em>{' '}
            understood.
          </h1>

          <p className="public-lede">
            Vouchwire pairs durable PostgreSQL outbox ingestion with fenced <code>SKIP LOCKED</code>{' '}
            leases, positive IANA DNS pinning, and single-child replay lineage—turning opaque
            webhook failures into inspectable operational truth.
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

        <div className="public-hero-visual">
          <HeroSignalVisual />
        </div>
      </section>

      {/* 2. Unboxed 4-Invariant Datum Ribbon introducing canonical evt_invoice_9921 */}
      <section className="hero-invariants-rail" aria-label="Core Vouchwire reliability invariants">
        <dl className="hero-datum-grid">
          <div className="hero-datum-cell">
            <dt>
              <TechnicalLabel tone="faint">01 / Outbox</TechnicalLabel>
            </dt>
            <dd>
              <MonospaceValue as="span" tone="primary">
                1-Tx HTTP 202 + Fanout
              </MonospaceValue>
            </dd>
          </div>
          <div className="hero-datum-cell">
            <dt>
              <TechnicalLabel tone="faint">02 / Fencing</TechnicalLabel>
            </dt>
            <dd>
              <MonospaceValue as="span" tone="primary">
                claim_version + LATE_SEND
              </MonospaceValue>
            </dd>
          </div>
          <div className="hero-datum-cell">
            <dt>
              <TechnicalLabel tone="faint">03 / Egress</TechnicalLabel>
            </dt>
            <dd>
              <MonospaceValue as="span" tone="primary">
                Positive IANA + TLS Pin
              </MonospaceValue>
            </dd>
          </div>
          <div className="hero-datum-cell">
            <dt>
              <TechnicalLabel tone="faint">04 / Recovery</TechnicalLabel>
            </dt>
            <dd>
              <MonospaceValue as="span" tone="primary">
                D0 -&gt; D1 Single Child
              </MonospaceValue>
            </dd>
          </div>
        </dl>

        <div className="signal-spine-rule" aria-hidden="true">
          <span>CONTINUOUS SIGNAL SPINE · EVT_INVOICE_9921</span>
          <hr />
          <span>WORKBENCH → LEDGER → PREVIEWS</span>
        </div>
      </section>

      {/* 3. Client-Side Interactive Signal Workbench */}
      <SignalWorkbench scenarios={WORKBENCH_SCENARIOS} initialScenarioId="200_pinned_tls" />

      {/* 4. Scroll-Driven Sticky Reliability Ledger */}
      <ReliabilityLedger />

      {/* 5. Open-Canvas Product Previews (Preview Fixtures) */}
      <ProductPreviews />

      {/* 6. Engineering Credibility & Documentation Index */}
      <section
        className="public-colophon-section"
        aria-label="Architecture and documentation index"
      >
        <div className="colophon-bar">
          <TechnicalLabel tone="faint">Verified Architecture Foundations</TechnicalLabel>
          <ul className="colophon-list">
            {ARCHITECTURAL_GUARANTEES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <nav className="doc-pathways-grid" aria-label="Technical documentation guides">
          {DOC_PATHWAYS.map((doc) => (
            <Link key={doc.to} to={doc.to} className="doc-pathway-item">
              <TechnicalLabel tone="signal">{doc.code}</TechnicalLabel>
              <strong className="doc-pathway-title">{doc.title}</strong>
              <span className="doc-pathway-desc">{doc.summary}</span>
            </Link>
          ))}
        </nav>
      </section>

      {/* 7. Open Horizon Closing Call to Action */}
      <InstrumentSurface
        as="section"
        tone="plane"
        density="spacious"
        accentEdge
        ariaLabel="Next steps"
        className="closing-horizon-cta"
      >
        <div className="panel-head-inline">
          <div>
            <h2>Walk through failures in your browser or spin up the Compose stack</h2>
            <p className="page-subtitle">
              Test retry backoff, 169.254.169.254 SSRF containment, HTTP 410 auto-disablement, and
              fenced late sends interactively without backend credentials.
            </p>
          </div>
          <div className="public-cta-row">
            <Link to="/playground" className="vw-button">
              <RefreshCw size={15} aria-hidden="true" /> Launch Simulator
            </Link>
            <Link to="/evidence" className="vw-button vw-button--ghost">
              Engineering Evidence
            </Link>
            <Link to="/docs/overview" className="vw-button vw-button--ghost">
              Architecture Docs
            </Link>
          </div>
        </div>
      </InstrumentSurface>
    </PublicLayout>
  );
}
