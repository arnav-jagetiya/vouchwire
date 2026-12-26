import { useContext, useEffect, useState } from 'react';
import { ArrowRight, Check, CircleAlert, Clock3, Database, Layers, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';
import { HourlyBucketsVisualization } from '../../components/telemetry/HourlyBucketsVisualization';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import {
  ApiClientError,
  getWorkspaceSummary,
  listApplications,
  listMembers,
  listWorkspaces,
  type ApplicationDto,
  type WorkspaceDto,
  type WorkspaceRole,
  type WorkspaceSummaryDto,
} from '../../lib/api';
import { SessionContext } from '../session/session-context';
import { useReadiness } from '../../lib/useReadiness';
import { LiveEventConstellation } from './LiveEventConstellation';
import { ReliabilityExplorer } from './ReliabilityExplorer';

export default function OverviewPage() {
  const sessionCtx = useContext(SessionContext);
  const currentUserId =
    sessionCtx?.state.kind === 'authenticated' ? sessionCtx.state.user.id : null;
  const { state, refresh } = useReadiness();
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[] | null>(null);
  const [workspacesError, setWorkspacesError] = useState<string | null>(null);
  const [selectedWsId, setSelectedWsId] = useState<string>('');
  const [wsContext, setWsContext] = useState<{
    workspaceId: string;
    applications: ApplicationDto[];
    role: WorkspaceRole | null;
  } | null>(null);
  const [summaryResult, setSummaryResult] = useState<{
    workspaceId: string;
    data: WorkspaceSummaryDto | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then((list) => {
        setWorkspacesError(null);
        setWorkspaces(list);
        const saved = window.localStorage.getItem('vouchwire-workspace') ?? '';
        const match = list.find((item) => item.id === saved) ?? list[0];
        if (match) setSelectedWsId(match.id);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setWorkspaces([]);
        setWorkspacesError(
          err instanceof ApiClientError && err.message
            ? err.message
            : 'Workspace list could not be loaded.',
        );
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedWsId) return undefined;
    const controller = new AbortController();
    getWorkspaceSummary(selectedWsId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setSummaryResult({ workspaceId: selectedWsId, data: result, error: null });
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setSummaryResult({
            workspaceId: selectedWsId,
            data: null,
            error:
              err instanceof ApiClientError && err.message
                ? err.message
                : 'Workspace telemetry could not be loaded.',
          });
        }
      });
    return () => controller.abort();
  }, [selectedWsId]);

  useEffect(() => {
    if (!selectedWsId) return undefined;
    const controller = new AbortController();
    Promise.all([
      listApplications(selectedWsId, controller.signal).catch(() => [] as ApplicationDto[]),
      listMembers(selectedWsId, controller.signal).catch(() => []),
    ])
      .then(([apps, members]) => {
        if (controller.signal.aborted) return;
        const member = members.find((m) => m.userId === currentUserId) ?? null;
        setWsContext({
          workspaceId: selectedWsId,
          applications: apps,
          role: member?.role ?? null,
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [selectedWsId, currentUserId]);

  const activeWorkspace = workspaces?.find((item) => item.id === selectedWsId) ?? null;
  const activeWsApps = wsContext?.workspaceId === selectedWsId ? wsContext.applications : [];
  const activeWsRole = wsContext?.workspaceId === selectedWsId ? wsContext.role : null;

  const activeSummary =
    selectedWsId && summaryResult?.workspaceId === selectedWsId ? summaryResult : null;
  const summary = activeSummary?.data ?? null;
  const summaryError = activeSummary?.error ?? null;
  const summaryLoading = Boolean(selectedWsId) && activeSummary === null;

  const totalDisabledEndpoints = summary
    ? summary.disabledSecurityEndpoints +
      summary.disabledHttp410Endpoints +
      summary.disabledManualEndpoints
    : 0;

  return (
    <div className="page page-overview">
      <PageHeader
        eyebrow="WEBHOOK RELIABILITY / EVENT OPERATIONS"
        title="Clarity for every delivery"
        description="Operational overview of workspace delivery outcomes, endpoint health, and API readiness."
        actions={
          <>
            <Link className="button button-primary" to="/inspector">
              Open the inspector <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="button button-quiet" to="/workspaces">
              Manage workspaces <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </>
        }
      />

      {activeWorkspace ? (
        <div className="overview-context-bar" aria-label="Active workspace context">
          <div className="overview-context-identity">
            <TechnicalLabel tone="signal">ACTIVE TENANT</TechnicalLabel>
            <strong>{activeWorkspace.name}</strong>
            <MonospaceValue as="code" tone="faint">
              {activeWorkspace.slug}
            </MonospaceValue>
            {activeWsRole ? (
              <span className="meta-pill tabular-nums">Role: {activeWsRole}</span>
            ) : null}
          </div>
          <div className="overview-context-actions">
            <span className="meta-pill tabular-nums">
              {activeWsApps.length} {activeWsApps.length === 1 ? 'application' : 'applications'}
            </span>
            <Link
              className="button button-small button-outline"
              to={`/workspaces/${activeWorkspace.id}`}
            >
              Manage workspace
            </Link>
            <Link
              className="button button-small button-outline"
              to={`/inspector?workspaceId=${activeWorkspace.id}`}
            >
              Workspace traces
            </Link>
          </div>
        </div>
      ) : null}

      <section className="overview-command-grid" aria-label="Operational command surface">
        <InstrumentSurface
          as="div"
          tone="plane"
          density="standard"
          accentEdge
          className="overview-telemetry-card"
        >
          <InstrumentHeader
            eyebrow="LIVE WORKSPACE TELEMETRY"
            title="Delivery Outcomes & Endpoint Posture"
            titleAs="h2"
            description="Workspace delivery lifecycle counts and 24-hour UTC activity buckets."
            actions={
              workspaces && workspaces.length > 1 ? (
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
              )
            }
          />

          {workspaces === null ? (
            <LoadingSkeleton lines={4} label="Loading workspace telemetry" />
          ) : workspacesError ? (
            <div className="vw-banner vw-banner--error" role="alert">
              <p>{workspacesError}</p>
            </div>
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
            <div className="overview-metrics-stack">
              {activeWorkspace &&
              (activeWsApps.length === 0 ||
                (summary && (summary.totalEndpoints === 0 || summary.eventsLast24h === 0))) ? (
                <div className="overview-ws-empty" aria-label="Onboarding next step">
                  <div>
                    <strong>
                      {activeWsApps.length === 0
                        ? 'Next: Register your first application'
                        : summary && summary.totalEndpoints === 0
                          ? 'Next: Configure an HTTPS endpoint & API key'
                          : 'Next: Send your first webhook & inspect delivery'}
                    </strong>
                    <p className="vw-note" style={{ marginTop: 4 }}>
                      {activeWsApps.length === 0
                        ? `Workspace ${activeWorkspace.name} is ready. Create an application to hold your endpoints and API keys.`
                        : summary && summary.totalEndpoints === 0
                          ? `Application ${activeWsApps[0]?.name ?? ''} is ready. Add an HTTPS endpoint, reveal its signing secret, and mint an API key.`
                          : 'Use Test Ping or send an event with your API key, then trace attempts in Delivery Inspector.'}
                    </p>
                  </div>
                  {activeWsRole !== 'VIEWER' ? (
                    <Link
                      className="button button-small button-outline"
                      to={
                        activeWsApps.length === 0
                          ? `/workspaces/${activeWorkspace.id}`
                          : summary && summary.totalEndpoints === 0
                            ? `/workspaces/${activeWorkspace.id}/applications/${activeWsApps[0]?.id ?? ''}`
                            : `/inspector?workspaceId=${activeWorkspace.id}`
                      }
                    >
                      {activeWsApps.length === 0
                        ? 'Create application'
                        : summary && summary.totalEndpoints === 0
                          ? 'Configure endpoint & key'
                          : 'Open Delivery Inspector'}{' '}
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
              ) : null}

              {summary &&
              (summary.disabledSecurityEndpoints > 0 || summary.disabledHttp410Endpoints > 0) ? (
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

              {summaryError ? (
                <div className="vw-banner vw-banner--error" role="alert">
                  <p>{summaryError}</p>
                </div>
              ) : null}

              {summary ? (
                <div className="overview-readout-grid overview-readout-rail">
                  <MetricReadout
                    label="Events (24h)"
                    value={summary.eventsLast24h}
                    tone="signal"
                    hint={`Apps active ${summary.activeApplicationCount}/${summary.applicationCount}`}
                  />
                  <MetricReadout
                    label="Succeeded (24h)"
                    value={summary.deliveriesLast24h.succeeded}
                    unit={`/ ${summary.deliveriesLast24h.total}`}
                    tone="succeeded"
                    hint="Rolling 24h confirmed 2xx"
                  />
                  <MetricReadout
                    label="Pending / Active"
                    value={`${summary.deliveriesLast24h.pending} / ${summary.deliveriesLast24h.inFlight}`}
                    tone="pending"
                    hint="Pending retry & in-flight lease"
                  />
                  <MetricReadout
                    label="Failed / Endpoints"
                    value={summary.deliveriesLast24h.failed}
                    unit={`ep ${summary.activeEndpoints}/${summary.totalEndpoints}`}
                    tone={
                      summary.deliveriesLast24h.failed > 0 || totalDisabledEndpoints > 0
                        ? 'failed'
                        : 'neutral'
                    }
                    hint={`${summary.pausedEndpoints} paused · ${totalDisabledEndpoints} disabled`}
                  />
                </div>
              ) : null}

              {!summaryError ? (
                <HourlyBucketsVisualization
                  title="Workspace 24h Delivery Activity"
                  eyebrow="WORKSPACE UTC TELEMETRY"
                  buckets={summary?.hourlyBuckets24h}
                  rolling24h={summary?.deliveriesLast24h}
                  loading={summaryLoading}
                />
              ) : null}
            </div>
          )}
        </InstrumentSurface>

        <InstrumentSurface
          as="div"
          tone="rail"
          density="standard"
          accentEdge
          className="readiness-panel"
        >
          <div className="panel-heading">
            <div>
              <TechnicalLabel tone="faint">SERVICE READINESS</TechnicalLabel>
              <h2>API &amp; Database Readiness</h2>
            </div>
            <Database size={20} aria-hidden="true" />
          </div>
          <p className="panel-muted">
            Live API and database readiness check—independent of customer webhook endpoint
            reachability or delivery throughput.
          </p>
          {state.kind === 'loading' ? (
            <div className="readiness-state" role="status">
              <RefreshCw className="spin" size={20} aria-hidden="true" />
              <strong>Checking service readiness</strong>
              <span>Waiting for API and database readiness response.</span>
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
          <button type="button" className="button button-small button-outline" onClick={refresh}>
            <RefreshCw size={14} aria-hidden="true" /> Check again
          </button>
          <div className="readiness-footnote">
            <Clock3 size={13} aria-hidden="true" /> API/DB probe only; see Delivery Outcomes for
            customer dispatch status.
          </div>
        </InstrumentSurface>
      </section>

      {summary && (summary.attentionDeliveries ?? []).length > 0 ? (
        <InstrumentSurface
          as="section"
          tone="plane"
          density="standard"
          accentEdge
          ariaLabel="Deliveries needing attention"
        >
          <InstrumentHeader
            eyebrow="REQUIRES OPERATOR REVIEW"
            title="Attention Deliveries"
            titleAs="h2"
            description="Recent failed or retry-bound deliveries requiring payload inspection or replay inside their event retry horizon."
          />
          <HairlineDivider />
          <ul className="overview-ws-list" aria-label="Attention deliveries list">
            {summary.attentionDeliveries.map((item) => (
              <li key={item.id} className="overview-ws-item">
                <div className="overview-item-lead">
                  <div className="overview-item-title">
                    <strong>{item.eventType}</strong>
                    <MonospaceValue as="code" tone="faint">
                      {item.id}
                    </MonospaceValue>
                  </div>
                  <span className="vw-ws-meta tabular-nums">
                    {item.applicationName} → {item.endpointName} ({item.attemptCount}/
                    {item.maxAttempts}){item.lastStatusCode ? ` · HTTP ${item.lastStatusCode}` : ''}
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
        </InstrumentSurface>
      ) : null}

      {activeWorkspace ? (
        <ReliabilityExplorer
          workspace={activeWorkspace}
          applications={activeWsApps}
          role={activeWsRole}
        />
      ) : null}

      {workspaces && workspaces.length > 0 ? (
        <InstrumentSurface
          as="section"
          tone="rail"
          density="standard"
          ariaLabel="Workspace directory"
        >
          <InstrumentHeader
            eyebrow="TENANT DIRECTORY"
            title="Accessible Workspaces"
            titleAs="h2"
            actions={
              <Link className="button button-small button-outline" to="/workspaces">
                Manage workspaces
              </Link>
            }
          />
          <HairlineDivider />
          <ul className="overview-ws-list">
            {workspaces.slice(0, 6).map((ws) => (
              <li key={ws.id} className="overview-ws-item">
                <div>
                  <strong>{ws.name}</strong>{' '}
                  <MonospaceValue as="code" tone="faint">
                    {ws.slug}
                  </MonospaceValue>
                </div>
                <div className="overview-ws-links">
                  <Link className="button button-small button-outline" to={`/workspaces/${ws.id}`}>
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
        </InstrumentSurface>
      ) : null}

      {activeWorkspace ? (
        <LiveEventConstellation
          workspaceId={activeWorkspace.id}
          workspaceName={activeWorkspace.name}
          applications={activeWsApps}
        />
      ) : null}

      <InstrumentSurface
        as="section"
        tone="plane"
        density="compact"
        ariaLabelledBy="foundation-title"
        className="overview-foundation-bar"
      >
        <div className="overview-foundation-copy">
          <TechnicalLabel tone="faint">DELIVERY GUARANTEES</TechnicalLabel>
          <h2 id="foundation-title">Built for accountable webhook delivery.</h2>
          <p className="panel-muted">
            Transactional event ingestion, fenced worker leases, public-network SSRF protection, and
            zero-downtime secret rotation.
          </p>
        </div>
        <div className="overview-foundation-actions">
          <Link className="button button-small button-outline" to="/evidence">
            Engineering evidence <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <Link
            className="button button-small button-outline"
            to="/architecture"
            aria-label="Read the system architecture"
          >
            System architecture <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </InstrumentSurface>
    </div>
  );
}
