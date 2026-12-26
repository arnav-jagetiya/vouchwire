import { lazy, Suspense, useCallback, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { StatusBadge, type StatusTone } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import type { ApplicationDto, DeliverySummaryDto } from '../../lib/api';
import { prefersReducedMotion } from '../../lib/motion';
import { useTheme } from '../../lib/theme-context';
import { AttestedConduitStage } from '../public/AttestedConduitStage';
import type { LandingScenario } from '../public/landingScenarios';
import { deriveConstellationStages, useWorkspaceConstellation } from './useWorkspaceConstellation';

const AttestedConduit3D = lazy(() =>
  import('../public/AttestedConduit3D').then((m) => ({ default: m.AttestedConduit3D })),
);

function toneForDelivery(delivery: DeliverySummaryDto): LandingScenario['tone'] {
  if (delivery.status === 'SUCCEEDED') return 'succeeded';
  if (delivery.status === 'FAILED') {
    return delivery.lastErrorCategory === 'SSRF_BLOCKED' ? 'danger' : 'warning';
  }
  return delivery.replayOfDeliveryId || delivery.childReplayDeliveryId ? 'replay' : 'warning';
}

function badgeToneForDelivery(delivery: DeliverySummaryDto): StatusTone {
  if (delivery.status === 'SUCCEEDED') return 'success';
  if (delivery.status === 'FAILED') return 'danger';
  if (delivery.status === 'IN_FLIGHT') return 'info';
  return 'warning';
}

function formatUtcCompact(iso: string | null): string {
  if (!iso) return '—';
  return iso.replace('T', ' ').replace('.000Z', 'Z');
}

export function LiveEventConstellation({
  workspaceId,
  workspaceName,
  applications,
}: {
  workspaceId: string;
  workspaceName: string;
  applications: ApplicationDto[];
}) {
  const { resolvedTheme } = useTheme();
  const { state, selectDelivery, refresh } = useWorkspaceConstellation(workspaceId, applications);
  const [webglFailed, setWebglFailed] = useState(false);
  const handleFallback = useCallback(() => setWebglFailed(true), []);

  const selectedItem =
    state.items.find((item) => item.delivery.id === state.selectedId) ?? state.items[0] ?? null;
  const activeTone: LandingScenario['tone'] = selectedItem
    ? toneForDelivery(selectedItem.delivery)
    : 'warning';
  const activePathways = activeTone === 'replay' ? [1] : activeTone === 'warning' ? [0] : [0, 1];
  const stages = selectedItem
    ? deriveConstellationStages(
        selectedItem.delivery,
        state.selectedDetail?.delivery.id === selectedItem.delivery.id
          ? state.selectedDetail
          : null,
        state.selectedAudit,
      )
    : [];

  return (
    <InstrumentSurface
      as="section"
      tone="instrument"
      density="spacious"
      className="vw-constellation-panel"
      ariaLabelledBy="live-constellation-heading"
    >
      <InstrumentHeader
        eyebrow="LIVE EVENT CONSTELLATION"
        title={`Recent activity in ${workspaceName}`}
        titleId="live-constellation-heading"
        titleAs="h2"
        actions={
          <div className="vw-constellation-actions">
            {state.stale ? <StatusBadge tone="warning">Stale</StatusBadge> : null}
            {state.lastUpdatedAt ? (
              <MonospaceValue as="span" tone="faint" className="vw-constellation-updated">
                Updated {formatUtcCompact(state.lastUpdatedAt)}
              </MonospaceValue>
            ) : null}
            <button type="button" className="button button-small button-outline" onClick={refresh}>
              <RefreshCw size={13} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {state.status === 'loading' ? (
        <LoadingSkeleton lines={4} label="Loading recent workspace activity" />
      ) : state.status === 'error' ? (
        <div className="vw-banner vw-banner--error" role="alert">
          <p>{state.errorMessage ?? 'Workspace activity could not be loaded.'}</p>
        </div>
      ) : state.status === 'empty' || !selectedItem ? (
        <div className="overview-ws-empty">
          <div>
            <strong>No live deliveries recorded yet</strong>
            <p className="vw-note" style={{ marginTop: 4 }}>
              Ingest an event or send a Test Ping from an application to observe live delivery
              stages here.
            </p>
          </div>
          <Link className="button button-small button-outline" to={`/workspaces/${workspaceId}`}>
            Open workspace <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <div className="vw-constellation-grid">
          <div className="vw-constellation-visual">
            <div className="vw-constellation-stage" aria-hidden="true">
              {webglFailed ? (
                <AttestedConduitStage tone={activeTone} />
              ) : (
                <Suspense fallback={<AttestedConduitStage tone={activeTone} />}>
                  <AttestedConduit3D
                    theme={resolvedTheme}
                    tone={activeTone}
                    lifecycleStep={stages.filter((s) => s.kind === 'recorded').length}
                    playing={!prefersReducedMotion()}
                    activePathways={activePathways}
                    onFallback={handleFallback}
                  />
                </Suspense>
              )}
            </div>

            <div className="vw-constellation-selected">
              <div className="vw-constellation-selected-head">
                <TechnicalLabel tone="signal">SELECTED DELIVERY</TechnicalLabel>
                <StatusBadge tone={badgeToneForDelivery(selectedItem.delivery)}>
                  {selectedItem.delivery.status}
                </StatusBadge>
              </div>
              <p className="vw-constellation-event">
                <strong>{selectedItem.delivery.eventType}</strong>{' '}
                <MonospaceValue as="code" tone="faint">
                  {selectedItem.delivery.id}
                </MonospaceValue>
              </p>

              <ol
                className="vw-constellation-stages"
                aria-label="Recorded delivery lifecycle stages"
              >
                {stages.map((stage) => (
                  <li
                    key={stage.id}
                    className={`vw-constellation-stage-row vw-constellation-stage-row--${stage.kind}`}
                  >
                    <span className="vw-constellation-stage-label">{stage.label}</span>
                    <span className="vw-constellation-stage-detail">{stage.detail}</span>
                    <span className="vw-constellation-stage-meta mono">
                      {stage.kind === 'derived'
                        ? 'DERIVED'
                        : stage.timestamp
                          ? formatUtcCompact(stage.timestamp)
                          : 'NOT RECORDED'}
                    </span>
                  </li>
                ))}
              </ol>

              <Link
                className="text-link"
                to={`/inspector?workspaceId=${workspaceId}&applicationId=${selectedItem.applicationId}&deliveryId=${selectedItem.delivery.id}`}
              >
                Open in Delivery Inspector <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="vw-constellation-feed">
            <TechnicalLabel tone="faint">RECENT DELIVERIES ({state.items.length})</TechnicalLabel>
            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {`Selected ${selectedItem.delivery.eventType} (${selectedItem.delivery.status}) in ${selectedItem.applicationName}`}
            </div>
            <ul className="vw-constellation-list" aria-label="Recent workspace deliveries">
              {state.items.map((item) => {
                const selected = item.delivery.id === selectedItem.delivery.id;
                return (
                  <li key={item.delivery.id}>
                    <button
                      type="button"
                      className={`vw-constellation-item${selected ? ' vw-constellation-item--active' : ''}`}
                      aria-pressed={selected}
                      onClick={() => selectDelivery(item.delivery.id)}
                    >
                      <div className="vw-constellation-item-top">
                        <strong>{item.delivery.eventType}</strong>
                        <StatusBadge tone={badgeToneForDelivery(item.delivery)}>
                          {item.delivery.status}
                        </StatusBadge>
                      </div>
                      <div className="vw-constellation-item-meta mono">
                        <span>{item.applicationName}</span>
                        <span>
                          {item.delivery.attemptCount}/{item.delivery.maxAttempts} attempts
                        </span>
                        {item.delivery.lastLatencyMs != null ? (
                          <span>{item.delivery.lastLatencyMs} ms</span>
                        ) : null}
                        <span>{formatUtcCompact(item.delivery.receivedAt)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </InstrumentSurface>
  );
}
