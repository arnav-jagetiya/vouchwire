import {
  ArrowRight,
  ChevronDown,
  CircleDashed,
  FileSearch,
  Filter,
  Inbox,
  Info,
  LockKeyhole,
  RotateCcw,
  Split,
  TimerReset,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';

export default function InspectorPage() {
  return (
    <div className="page page-inspector">
      <PageHeader
        eyebrow="THE FLAGSHIP SURFACE"
        title="Delivery Inspector"
        description="A focused workspace for following an event, reading its attempts, and choosing a recovery path with the full story in view."
        marker="02"
        actions={
          <span className="outline-badge">
            <span className="badge-dot" /> Foundation preview
          </span>
        }
      />
      <div className="preview-notice">
        <Info size={17} aria-hidden="true" />
        <p>
          <strong>This surface is intentionally honest.</strong> Event intake and delivery records
          arrive in a later approved batch. The layout below demonstrates the inspection model—not
          live telemetry.
        </p>
        <Link to="/architecture" className="text-link">
          Why this boundary <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
      <section className="inspector-workspace" aria-label="Delivery Inspector foundation preview">
        <div className="inspector-toolbar">
          <div className="toolbar-path">
            <Inbox size={17} aria-hidden="true" />
            <span>Deliveries</span>
            <span className="toolbar-slash">/</span>
            <strong>All activity</strong>
          </div>
          <div className="toolbar-actions">
            <button className="button button-small button-outline" disabled>
              <Filter size={14} aria-hidden="true" /> Filters{' '}
              <span className="disabled-note">Soon</span>
            </button>
            <button className="button button-small button-outline" disabled>
              <RotateCcw size={14} aria-hidden="true" /> Refresh
            </button>
          </div>
        </div>
        <div className="inspector-columns">
          <div className="delivery-list-panel">
            <div className="list-heading">
              <span>DELIVERY STREAM</span>
              <span className="count-label">0 records</span>
            </div>
            <div className="empty-state">
              <div className="empty-icon">
                <FileSearch size={28} strokeWidth={1.5} aria-hidden="true" />
              </div>
              <h2>No deliveries to inspect.</h2>
              <p>
                When event intake is enabled, each delivery will appear here with a traceable
                history and a clear next action.
              </p>
              <span className="empty-state-caption">
                <CircleDashed size={14} aria-hidden="true" /> Waiting for the event operations batch
              </span>
            </div>
          </div>
          <aside className="inspector-detail-panel" aria-labelledby="detail-title">
            <div className="detail-heading">
              <p className="micro-label">INSPECTION MODEL</p>
              <h2 id="detail-title">One event. The whole story.</h2>
              <p>
                Every detail view will keep the original event, its attempts, and recovery
                operations connected.
              </p>
            </div>
            <ol className="inspection-steps">
              <li>
                <span className="step-icon step-violet">
                  <Inbox size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Event</strong>
                  <p>What was received, when, and under which tenant boundary.</p>
                </div>
                <span className="step-number">01</span>
              </li>
              <li>
                <span className="step-icon step-teal">
                  <TimerReset size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Attempts</strong>
                  <p>What was tried, what responded, and where the evidence lives.</p>
                </div>
                <span className="step-number">02</span>
              </li>
              <li>
                <span className="step-icon step-amber">
                  <Split size={16} aria-hidden="true" />
                </span>
                <div>
                  <strong>Recovery</strong>
                  <p>Retry the same delivery or replay into a distinct operation.</p>
                </div>
                <span className="step-number">03</span>
              </li>
            </ol>
            <div className="detail-security">
              <LockKeyhole size={15} aria-hidden="true" />
              <span>
                Tenant-safe by design.
                <br />
                Nothing hidden behind a button.
              </span>
            </div>
          </aside>
        </div>
      </section>
      <section className="inspector-explainer" aria-labelledby="recovery-title">
        <div>
          <p className="eyebrow">
            <span className="eyebrow-line" />A DISTINCTION THAT MATTERS
          </p>
          <h2 id="recovery-title">Retry is not replay.</h2>
        </div>
        <details>
          <summary>
            <span>
              <RotateCcw size={16} aria-hidden="true" /> Retry continues an existing delivery.
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            Retry preserves the delivery identity and adds another attempt to its immutable history.
            It is the operation for continuing work already accepted.
          </p>
        </details>
        <details>
          <summary>
            <span>
              <Split size={16} aria-hidden="true" /> Replay creates a distinct operation.
            </span>
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>
            Replay intentionally creates new delivery records. The original evidence remains
            untouched, so recovery never rewrites the past.
          </p>
        </details>
      </section>
    </div>
  );
}
