import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CircleAlert,
  Clock3,
  Database,
  Eye,
  Layers,
  RefreshCw,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { useReadiness } from '../../lib/useReadiness';
import {
  getWorkspaceSummary,
  listWorkspaces,
  type WorkspaceDto,
  type WorkspaceSummaryDto,
} from '../../lib/api';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';

const principles = [
  {
    number: '01',
    icon: Eye,
    title: 'Observe',
    description: 'A clear record of what happened, from the first event to the latest attempt.',
    tone: 'violet',
  },
  {
    number: '02',
    icon: Waves,
    title: 'Understand',
    description:
      'Context that turns a failed delivery into a useful next action—not another dead end.',
    tone: 'teal',
  },
  {
    number: '03',
    icon: ShieldCheck,
    title: 'Recover',
    description:
      'Deliberate recovery paths that preserve evidence and make every operation explainable.',
    tone: 'amber',
  },
];

export default function OverviewPage() {
  const { state, refresh } = useReadiness();
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[] | null>(null);
  const [selectedWsId, setSelectedWsId] = useState<string>('');
  const [summaryResult, setSummaryResult] = useState<{
    workspaceId: string;
    data: WorkspaceSummaryDto | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then((list) => {
        setWorkspaces(list);
        const saved = window.localStorage.getItem('vouchwire-workspace') ?? '';
        const match = list.find((item) => item.id === saved) ?? list[0];
        if (match) setSelectedWsId(match.id);
      })
      .catch(() => {
        if (!controller.signal.aborted) setWorkspaces([]);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedWsId) return undefined;
    const controller = new AbortController();
    getWorkspaceSummary(selectedWsId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setSummaryResult({ workspaceId: selectedWsId, data: result });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSummaryResult({ workspaceId: selectedWsId, data: null });
        }
      });
    return () => controller.abort();
  }, [selectedWsId]);

  const summary =
    selectedWsId && summaryResult?.workspaceId === selectedWsId ? summaryResult.data : null;
  const summaryLoading = Boolean(selectedWsId) && summaryResult?.workspaceId !== selectedWsId;
  return (
    <div className="page page-overview">
      <PageHeader
        eyebrow="WEBHOOK RELIABILITY / EVENT OPERATIONS"
        title="Clarity for every delivery"
        description="Vouchwire gives teams the evidence to know what happened, the context to understand what went wrong, and the confidence to recover well."
        marker="01"
        actions={
          <>
            <Link className="button button-primary" to="/inspector">
              Open the inspector <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="button button-quiet" to="/architecture">
              View architecture <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </>
        }
      />
      <section className="overview-hero-grid" aria-label="Foundation status">
        <div className="hero-signal-panel panel-glow">
          <div className="signal-topline">
            <span className="signal-pulse" /> LIVE FOUNDATION SIGNAL{' '}
            <span className="signal-code">VW–001</span>
          </div>
          <div className="signal-visual" aria-hidden="true">
            <div className="signal-grid" />
            <div className="signal-orbit orbit-one" />
            <div className="signal-orbit orbit-two" />
            <div className="signal-orbit orbit-three" />
            <div className="signal-core">
              <span>VW</span>
            </div>
            <div className="signal-beam beam-one" />
            <div className="signal-beam beam-two" />
          </div>
          <div className="signal-bottomline">
            <span>PostgreSQL-backed readiness</span>
            <span className="signal-line" />
            <span>v0.1.0</span>
          </div>
        </div>
        <div className="readiness-panel panel">
          <div className="panel-heading">
            <div>
              <p className="micro-label">SYSTEM CHECK</p>
              <h2>Readiness, without the theater.</h2>
            </div>
            <Database size={20} aria-hidden="true" />
          </div>
          <p className="panel-muted">
            A live request to the API’s readiness probe. No synthetic uptime. No placeholder
            telemetry.
          </p>
          {state.kind === 'loading' ? (
            <div className="readiness-state" role="status">
              <RefreshCw className="spin" size={20} aria-hidden="true" />
              <strong>Checking the API boundary</strong>
              <span>Waiting for a response from /actuator/health/readiness.</span>
            </div>
          ) : null}
          {state.kind === 'error' ? (
            <div className="readiness-state readiness-error" role="alert">
              <CircleAlert size={20} aria-hidden="true" />
              <strong>Readiness is unavailable</strong>
              <span>{state.message}</span>
              {state.correlationId ? <code>Correlation: {state.correlationId}</code> : null}
            </div>
          ) : null}
          {state.kind === 'ready' ? (
            <div
              className={`readiness-state ${state.data.status === 'UP' ? 'readiness-ok' : 'readiness-error'}`}
              role="status"
            >
              {state.data.status === 'UP' ? (
                <Check size={20} aria-hidden="true" />
              ) : (
                <CircleAlert size={20} aria-hidden="true" />
              )}
              <strong>
                {state.data.status === 'UP'
                  ? 'The API is ready'
                  : `The API is ${state.data.status.toLowerCase()}`}
              </strong>
              <span>
                Response status: {state.data.status}. Database status:{' '}
                {state.data.components?.db?.status ?? 'reported by the readiness group'}.
              </span>
            </div>
          ) : null}
          <button className="button button-small button-outline" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" /> Check again
          </button>
          <div className="readiness-footnote">
            <Clock3 size={13} aria-hidden="true" /> Bounded, explicit, and safe to inspect.
          </div>
        </div>
      </section>
      <section
        className="overview-workspace-pulse panel"
        aria-label="Workspace operations jump links"
      >
        <div className="panel-heading">
          <div>
            <p className="micro-label">EVENT OPERATIONS</p>
            <h2>Workspaces & Live Telemetry</h2>
          </div>
          {workspaces && workspaces.length > 1 ? (
            <div className="audit-filter-group">
              <label htmlFor="overview-ws-select" className="sr-only">
                Telemetry workspace
              </label>
              <select
                id="overview-ws-select"
                value={selectedWsId}
                onChange={(event) => {
                  setSelectedWsId(event.target.value);
                  window.localStorage.setItem('vouchwire-workspace', event.target.value);
                }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <Layers size={18} aria-hidden="true" />
          )}
        </div>
        {workspaces === null ? (
          <LoadingSkeleton lines={3} label="Loading workspace telemetry" />
        ) : workspaces.length === 0 ? (
          <div className="overview-ws-empty">
            <div>
              <strong>First-Webhook Onboarding Checklist</strong>
              <ol className="vw-note" style={{ marginTop: 8, paddingLeft: 18 }}>
                <li>Create a workspace tenant for isolation.</li>
                <li>Register an application and HTTPS webhook endpoint.</li>
                <li>Issue an API key and test connectivity via Test Ping.</li>
                <li>Ingest an event and trace attempts in Delivery Inspector.</li>
              </ol>
            </div>
            <Link className="button button-outline" to="/workspaces">
              Create your first workspace <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        ) : (
          <>
            {summaryLoading && !summary ? (
              <LoadingSkeleton lines={2} label="Loading workspace metrics" />
            ) : summary ? (
              <div className="page">
                {summary.disabledSecurityEndpoints > 0 || summary.disabledHttp410Endpoints > 0 ? (
                  <div className="endpoint-disable-alert" role="status">
                    <CircleAlert size={16} aria-hidden="true" />
                    <div>
                      <strong>
                        {summary.disabledSecurityEndpoints + summary.disabledHttp410Endpoints}{' '}
                        disabled endpoint(s) need review
                      </strong>{' '}
                      ({summary.disabledSecurityEndpoints} SECURITY,{' '}
                      {summary.disabledHttp410Endpoints} HTTP 410)
                    </div>
                  </div>
                ) : null}
                <div className="pill-row tabular-nums">
                  <StatusBadge tone="info">
                    Apps {summary.activeApplicationCount}/{summary.applicationCount}
                  </StatusBadge>
                  <StatusBadge tone="success">
                    Endpoints active {summary.activeEndpoints}/{summary.totalEndpoints}
                  </StatusBadge>
                  <StatusBadge tone="neutral">Events 24h: {summary.eventsLast24h}</StatusBadge>
                  <StatusBadge tone="success">
                    Succeeded 24h: {summary.deliveriesLast24h.succeeded}
                  </StatusBadge>
                  <StatusBadge tone={summary.deliveriesLast24h.failed > 0 ? 'danger' : 'neutral'}>
                    Failed 24h: {summary.deliveriesLast24h.failed}
                  </StatusBadge>
                </div>
                {(summary.attentionDeliveries ?? []).length > 0 ? (
                  <ul className="overview-ws-list" aria-label="Deliveries needing attention">
                    {(summary.attentionDeliveries ?? []).map((item) => (
                      <li key={item.id} className="overview-ws-item">
                        <div>
                          <strong>{item.eventType}</strong>{' '}
                          <span className="vw-ws-meta">
                            {item.applicationName} → {item.endpointName} ({item.attemptCount}/
                            {item.maxAttempts})
                          </span>
                        </div>
                        <div className="overview-ws-links">
                          <StatusBadge tone={item.status === 'FAILED' ? 'danger' : 'warning'}>
                            {item.lastErrorCategory ?? item.status}
                          </StatusBadge>
                          <Link
                            className="button button-small button-outline"
                            to={`/inspector?workspaceId=${summary.workspaceId}&applicationId=${item.applicationId}&deliveryId=${item.id}`}
                          >
                            Inspect
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
            <ul className="overview-ws-list">
              {workspaces.slice(0, 6).map((ws) => (
                <li key={ws.id} className="overview-ws-item">
                  <div>
                    <strong>{ws.name}</strong> <code>{ws.slug}</code>
                  </div>
                  <div className="overview-ws-links">
                    <Link
                      className="button button-small button-outline"
                      to={`/workspaces/${ws.id}`}
                    >
                      Applications
                    </Link>
                    <Link
                      className="button button-small button-outline"
                      to={`/inspector?workspaceId=${ws.id}`}
                    >
                      Inspector
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="section-block" aria-labelledby="principles-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">
              <span className="eyebrow-line" />
              THE OPERATING PRINCIPLE
            </p>
            <h2 id="principles-title">Evidence is the interface.</h2>
          </div>
          <span className="section-index">02 / 04</span>
        </div>
        <div className="principle-grid">
          {principles.map(({ number, icon: Icon, title, description, tone }) => (
            <article className={`principle-card principle-${tone}`} key={title}>
              <div className="principle-card-top">
                <span className="card-number">{number}</span>
                <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
              </div>
              <h3>
                {title}
                <span className="title-period">.</span>
              </h3>
              <p>{description}</p>
              <span className="card-accent" />
            </article>
          ))}
        </div>
      </section>
      <section className="foundation-strip" aria-labelledby="foundation-title">
        <div>
          <p className="micro-label">PLATFORM FOUNDATION</p>
          <h2 id="foundation-title">Every invariant stays inspectable.</h2>
          <p>
            Versioned contracts, bounded Netty DNS pinning, leased delivery workers, and a WCAG 2.2
            AA Aurora Instrument interface.
          </p>
        </div>
        <div className="foundation-tags">
          <span>Java 21</span>
          <span>React + TypeScript</span>
          <span>PostgreSQL</span>
          <span>WCAG-minded</span>
        </div>
        <Link
          className="round-link"
          to="/architecture"
          aria-label="Read the architecture foundation"
        >
          <ArrowRight size={20} aria-hidden="true" />
        </Link>
      </section>
    </div>
  );
}
