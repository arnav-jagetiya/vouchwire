import { useEffect, useState } from 'react';
import { ArrowRight, Compass, FlaskConical, Send, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  listDeliveries,
  listEvents,
  type ApplicationDto,
  type DeliverySummaryDto,
  type EventSummaryDto,
  type WorkspaceDto,
  type WorkspaceRole,
} from '../../lib/api';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';

interface MeridianScenarioSpec {
  eventType: string;
  title: string;
  kind: 'fixture' | 'live-trigger';
  focus: string;
  applicationSlug: 'billing-engine' | 'identity-webhooks';
}

const MERIDIAN_SCENARIOS: MeridianScenarioSpec[] = [
  {
    eventType: 'invoice.payment_failed',
    title: 'Lease Expiry & Fenced LATE_SEND',
    kind: 'fixture',
    focus: 'Claim v1 ABANDONED + fenced LATE_SEND (504) alongside Claim v2 SUCCEEDED (200).',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'payout.settled',
    title: 'Single-Child Replay Lineage (D0 -> D1 -> D2)',
    kind: 'fixture',
    focus: 'Three-node causal replay chain across two failures into HTTP 200 recovery.',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'ledger.archived',
    title: 'Expired 24h Retry Horizon',
    kind: 'fixture',
    focus: 'Terminal RETRY_HORIZON_EXHAUSTED delivery blocking retry and replay (HTTP 409).',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'settlement.delayed',
    title: 'Live Worker Retry Now Trigger',
    kind: 'live-trigger',
    focus: 'Scheduled future retry; click Retry Now in Inspector to dispatch over TLS.',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'charge.disputed',
    title: 'Bounded Batch Replay Candidates',
    kind: 'live-trigger',
    focus: 'Terminal HTTP 503 failures eligible for endpoint batch replay.',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'invoice.legacy_sync',
    title: 'HTTP 410 Auto-Disable & System Audit',
    kind: 'fixture',
    focus: 'Upstream 410 Gone disables the endpoint automatically with reason HTTP_410.',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'audit.ssrf_probe',
    title: 'SSRF Block & Revalidation Guard',
    kind: 'fixture',
    focus: '169.254.169.254 destination blocked with SECURITY disablement.',
    applicationSlug: 'billing-engine',
  },
  {
    eventType: 'snapshot.large_export',
    title: '64 KiB Truncated Preview Boundary',
    kind: 'fixture',
    focus: '72 KiB JSON event safely bounded without raw truncation corruption.',
    applicationSlug: 'identity-webhooks',
  },
  {
    eventType: 'archive.bundle_exported',
    title: 'Binary Payload Safety Boundary',
    kind: 'fixture',
    focus: 'application/octet-stream body withheld with explicit safe omission notice.',
    applicationSlug: 'identity-webhooks',
  },
  {
    eventType: 'compliance.erased',
    title: 'Retention Purge Enforcement',
    kind: 'fixture',
    focus: 'payload_purged_at locks replay while preserving attempt audit metadata.',
    applicationSlug: 'identity-webhooks',
  },
];

const SEEDED_MERIDIAN_ID_PREFIX = '00000000-0000-4000-';

function isSeededMeridianEvent(event: EventSummaryDto): boolean {
  return event.id.toLowerCase().startsWith(SEEDED_MERIDIAN_ID_PREFIX);
}

function deliverySignal(status: string): SignalStatusKind {
  if (status === 'SUCCEEDED') return 'succeeded';
  if (status === 'FAILED') return 'failed';
  if (status === 'IN_FLIGHT') return 'in-flight';
  return 'pending';
}

export interface ReliabilityExplorerProps {
  workspace: WorkspaceDto;
  applications: ApplicationDto[];
  role: WorkspaceRole | null;
}

export function ReliabilityExplorer({ workspace, applications, role }: ReliabilityExplorerProps) {
  const isMeridianDemo = workspace.slug === 'meridian-commerce-sandbox';
  const primaryApp =
    applications.find((app) => app.slug === 'billing-engine') ?? applications[0] ?? null;

  const [meridianData, setMeridianData] = useState<{
    workspaceId: string;
    eventsByApp: Record<string, EventSummaryDto[]>;
    deliveriesByApp: Record<string, DeliverySummaryDto[]>;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isMeridianDemo || applications.length === 0) {
      return undefined;
    }
    const controller = new AbortController();
    Promise.all(
      applications.map(async (app) => {
        const [evPage, delPage] = await Promise.all([
          listEvents(workspace.id, app.id, { limit: 25 }, controller.signal),
          listDeliveries(workspace.id, app.id, { limit: 50 }, controller.signal),
        ]);
        return { appId: app.id, events: evPage.items, deliveries: delPage.items };
      }),
    )
      .then((results) => {
        if (controller.signal.aborted) return;
        const eventsByApp: Record<string, EventSummaryDto[]> = {};
        const deliveriesByApp: Record<string, DeliverySummaryDto[]> = {};
        for (const row of results) {
          eventsByApp[row.appId] = row.events;
          deliveriesByApp[row.appId] = row.deliveries;
        }
        setMeridianData({
          workspaceId: workspace.id,
          eventsByApp,
          deliveriesByApp,
          error: null,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setMeridianData({
          workspaceId: workspace.id,
          eventsByApp: {},
          deliveriesByApp: {},
          error: 'Could not load persisted Meridian scenario index.',
        });
      });

    return () => controller.abort();
  }, [isMeridianDemo, workspace.id, applications]);

  const activeMeridian = meridianData?.workspaceId === workspace.id ? meridianData : null;
  const canSendEvents = role === 'OWNER' || role === 'MAINTAINER';
  const allLoadedEvents = activeMeridian
    ? Object.entries(activeMeridian.eventsByApp).flatMap(([appId, events]) =>
        events.map((ev) => ({ appId, event: ev })),
      )
    : [];
  const allLoadedDeliveries = activeMeridian
    ? Object.values(activeMeridian.deliveriesByApp).flat()
    : [];

  const liveIngestedEvents = allLoadedEvents.filter(({ event }) => !isSeededMeridianEvent(event));

  return (
    <InstrumentSurface
      as="section"
      tone="plane"
      density="standard"
      className="explorer-section"
      ariaLabel="Workflow and forensic explorer"
    >
      <InstrumentHeader
        eyebrow="WORKFLOW & TRIAGE SHORTCUTS"
        title="Reliability Workflow Explorer"
        titleAs="h2"
        description="Jump straight into first-webhook onboarding or filter persisted deliveries by operational failure posture."
        actions={
          role ? (
            <StatusBadge tone="info">{`Role: ${role}`}</StatusBadge>
          ) : (
            <Compass size={18} aria-hidden="true" />
          )
        }
      />

      <div className="explorer-preset-grid">
        {primaryApp ? (
          <Link
            className="explorer-preset-card explorer-preset-card--primary"
            to={
              canSendEvents
                ? `/workspaces/${workspace.id}/applications/${primaryApp.id}?tab=send`
                : `/workspaces/${workspace.id}/applications/${primaryApp.id}`
            }
          >
            <div className="explorer-preset-head">
              <Send size={15} aria-hidden="true" />
              <TechnicalLabel tone="signal">FIRST WEBHOOK</TechnicalLabel>
            </div>
            <strong>
              {canSendEvents ? `Send live event to ${primaryApp.name}` : `Open ${primaryApp.name}`}
            </strong>
            <span className="vw-field-help">
              {role === 'OWNER'
                ? 'Mint a one-time API key and dispatch a real webhook into PostgreSQL + worker.'
                : role === 'MAINTAINER'
                  ? 'Run Test Ping or send a webhook using an owner-issued bearer key.'
                  : 'Read-only access: inspect endpoints, events, and deliveries.'}
            </span>
          </Link>
        ) : (
          <Link className="explorer-preset-card" to={`/workspaces/${workspace.id}`}>
            <div className="explorer-preset-head">
              <Compass size={15} aria-hidden="true" />
              <TechnicalLabel tone="signal">GETTING STARTED</TechnicalLabel>
            </div>
            <strong>Create application</strong>
            <span className="vw-field-help">
              Add an application in this workspace before registering webhook endpoints.
            </span>
          </Link>
        )}

        <Link
          className="explorer-preset-card"
          to={`/inspector?workspaceId=${workspace.id}&status=FAILED`}
        >
          <div className="explorer-preset-head">
            <ShieldAlert size={15} aria-hidden="true" />
            <TechnicalLabel tone="faint">TRIAGE FILTER</TechnicalLabel>
          </div>
          <strong>Failed Deliveries</strong>
          <span className="vw-field-help">
            Review terminal failures and eligible replay chains.
          </span>
        </Link>

        <Link
          className="explorer-preset-card"
          to={`/inspector?workspaceId=${workspace.id}&status=PENDING`}
        >
          <div className="explorer-preset-head">
            <Compass size={15} aria-hidden="true" />
            <TechnicalLabel tone="faint">RETRY QUEUE</TechnicalLabel>
          </div>
          <strong>Pending &amp; Scheduled Retries</strong>
          <span className="vw-field-help">Inspect backoff windows or trigger Retry Now.</span>
        </Link>

        <Link
          className="explorer-preset-card"
          to={`/inspector?workspaceId=${workspace.id}&errorCategory=SSRF_BLOCKED`}
        >
          <div className="explorer-preset-head">
            <ShieldAlert size={15} aria-hidden="true" />
            <TechnicalLabel tone="faint">EGRESS SECURITY</TechnicalLabel>
          </div>
          <strong>SSRF Security Blocks</strong>
          <span className="vw-field-help">Trace blocked destinations and SECURITY disables.</span>
        </Link>

        <Link
          className="explorer-preset-card"
          to={`/inspector?workspaceId=${workspace.id}&errorCategory=HTTP_410`}
        >
          <div className="explorer-preset-head">
            <Compass size={15} aria-hidden="true" />
            <TechnicalLabel tone="faint">AUTO-DISABLE</TechnicalLabel>
          </div>
          <strong>HTTP 410 Auto-Disables</strong>
          <span className="vw-field-help">Review endpoints retired after 410 Gone responses.</span>
        </Link>
      </div>

      {isMeridianDemo ? (
        <div className="explorer-demo-block">
          <HairlineDivider label="MERIDIAN DEMO SANDBOX · PERSISTED SCENARIO INDEX" />

          <div className="explorer-demo-head">
            <div>
              <TechnicalLabel tone="faint">ISOLATED DEMO WORKSPACE BOUNDARY</TechnicalLabel>
              <h3>Forensic Scenarios &amp; Live Sandbox Triggers</h3>
              <p className="vw-field-help">
                Discovered from live PostgreSQL records in <code>meridian-commerce-sandbox</code>{' '}
                (zero fabricated outcomes). Historical seeded fixtures stay clearly separated from
                newly ingested live events.
              </p>
            </div>
            <div className="explorer-badge-strip">
              <StatusBadge tone="neutral">Seeded historical fixture</StatusBadge>
              <StatusBadge tone="info">Interactive / live event</StatusBadge>
            </div>
          </div>

          {activeMeridian?.error ? (
            <p className="vw-note" role="alert">
              {activeMeridian.error}
            </p>
          ) : (
            <div className="explorer-scenario-grid">
              {MERIDIAN_SCENARIOS.map((spec) => {
                const targetApp = applications.find((a) => a.slug === spec.applicationSlug);
                const appEvents = targetApp
                  ? (activeMeridian?.eventsByApp[targetApp.id] ?? [])
                  : [];
                const appDeliveries = targetApp
                  ? (activeMeridian?.deliveriesByApp[targetApp.id] ?? [])
                  : [];
                const matchedEvent =
                  appEvents.find(
                    (ev) => ev.eventType === spec.eventType && isSeededMeridianEvent(ev),
                  ) ?? appEvents.find((ev) => ev.eventType === spec.eventType);
                const matchedDelivery = matchedEvent
                  ? appDeliveries.find((d) => d.eventId === matchedEvent.id)
                  : undefined;

                const inspectorHref = targetApp
                  ? matchedDelivery
                    ? `/inspector?workspaceId=${workspace.id}&applicationId=${targetApp.id}&deliveryId=${matchedDelivery.id}`
                    : matchedEvent
                      ? `/inspector?workspaceId=${workspace.id}&applicationId=${targetApp.id}&eventId=${matchedEvent.id}`
                      : `/inspector?workspaceId=${workspace.id}&applicationId=${targetApp.id}`
                  : `/inspector?workspaceId=${workspace.id}`;

                return (
                  <article key={spec.eventType} className="explorer-scenario-card">
                    <div className="explorer-scenario-top">
                      <StatusBadge tone={spec.kind === 'live-trigger' ? 'info' : 'neutral'}>
                        {spec.kind === 'live-trigger' ? 'Interactive trigger' : 'Seeded fixture'}
                      </StatusBadge>
                      {matchedDelivery ? (
                        <SignalStatus
                          status={deliverySignal(matchedDelivery.status)}
                          label={`${matchedDelivery.status} (${matchedDelivery.attemptCount}/${matchedDelivery.maxAttempts})`}
                          compact
                        />
                      ) : matchedEvent ? (
                        <StatusBadge tone="neutral">
                          {`${matchedEvent.deliveryCount} deliveries`}
                        </StatusBadge>
                      ) : null}
                    </div>
                    <strong>{spec.title}</strong>
                    <code>{spec.eventType}</code>
                    <p className="vw-field-help">{spec.focus}</p>
                    <Link className="text-link" to={inspectorHref}>
                      {`Open ${spec.title} in Inspector`}{' '}
                      <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                  </article>
                );
              })}
            </div>
          )}

          {liveIngestedEvents.length > 0 ? (
            <div className="explorer-live-events">
              <TechnicalLabel tone="signal">
                <FlaskConical size={13} aria-hidden="true" /> LIVE INGESTED EVENTS (
                {liveIngestedEvents.length})
              </TechnicalLabel>
              <ul className="overview-ws-list" aria-label="Newly ingested live events">
                {liveIngestedEvents.slice(0, 5).map(({ appId, event }) => {
                  const firstDel = allLoadedDeliveries.find((d) => d.eventId === event.id);
                  return (
                    <li key={event.id} className="overview-ws-item">
                      <div>
                        <strong>{event.eventType}</strong>{' '}
                        <StatusBadge tone="info">Live event</StatusBadge>{' '}
                        <span className="vw-ws-meta">{event.deliveryCount} delivery(ies)</span>
                      </div>
                      <Link
                        className="button button-small button-outline"
                        to={
                          firstDel
                            ? `/inspector?workspaceId=${workspace.id}&applicationId=${appId}&deliveryId=${firstDel.id}`
                            : `/inspector?workspaceId=${workspace.id}&applicationId=${appId}&eventId=${event.id}`
                        }
                      >
                        Trace live delivery
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </InstrumentSurface>
  );
}
