import { GitBranch } from 'lucide-react';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker, type TimelineMarkerKind } from '../../components/ui/TimelineMarker';
import type { DeliveryStatus, LineageNodeDto } from '../../lib/api';

interface ReplayLineageGraphProps {
  eventType: string;
  eventId: string;
  nodes: LineageNodeDto[];
  activeDeliveryId: string;
  onSelectDelivery: (deliveryId: string) => void;
}

function signalKind(status: DeliveryStatus): SignalStatusKind {
  if (status === 'SUCCEEDED') return 'succeeded';
  if (status === 'FAILED') return 'failed';
  if (status === 'IN_FLIGHT') return 'in-flight';
  return 'pending';
}

function markerKind(status: DeliveryStatus, index: number): TimelineMarkerKind {
  if (status === 'SUCCEEDED') return 'succeeded';
  if (status === 'FAILED') return 'failed';
  if (status === 'IN_FLIGHT') return 'claim';
  return index === 0 ? 'origin' : 'horizon';
}

/**
 * Signal Loom interactive single-lineage topology strip (Event -> D0 -> D1 -> ...) using
 * TimelineMarker + SignalStatus inside a horizontally scrollable container up to SQL depth 50.
 */
export function ReplayLineageGraph({
  eventType,
  eventId,
  nodes,
  activeDeliveryId,
  onSelectDelivery,
}: ReplayLineageGraphProps) {
  if (nodes.length === 0) return null;

  return (
    <InstrumentSurface
      tone="rail"
      density="compact"
      className="lineage-card"
      ariaLabel="Delivery replay lineage"
    >
      <div className="lineage-header">
        <div className="lineage-title-row">
          <GitBranch size={14} aria-hidden="true" />
          <TechnicalLabel tone="signal">
            DELIVERY LINEAGE ({nodes.length} {nodes.length === 1 ? 'delivery' : 'deliveries'})
          </TechnicalLabel>
        </div>
        <span className="lineage-hint">
          Single-child replay chain (<code>uq_delivery_replay_child</code>) — select a node to
          inspect
        </span>
      </div>

      <div className="lineage-track" role="region" aria-label="Replay chain nodes">
        <div className="lineage-root" title={`Root event ${eventId}`}>
          <TimelineMarker kind="origin" label="ROOT EVENT" size="sm" />
          <strong className="lineage-event-name">{eventType}</strong>
          <MonospaceValue tone="faint">
            {eventId.length > 20 ? `${eventId.slice(0, 18)}…` : eventId}
          </MonospaceValue>
        </div>

        {nodes.map((node, index) => {
          const active = node.id === activeDeliveryId;
          return (
            <div key={node.id} className="lineage-step">
              <svg
                className="lineage-connector"
                width="36"
                height="24"
                viewBox="0 0 36 24"
                aria-hidden="true"
              >
                <path className="lineage-connector-path" d="M 2 12 H 28" />
                <path className="lineage-connector-arrow" d="M 24 7 L 31 12 L 24 17" />
              </svg>
              <button
                type="button"
                className={`lineage-node ${active ? 'lineage-node--active' : ''}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => onSelectDelivery(node.id)}
              >
                <div className="lineage-node-top">
                  <TimelineMarker
                    kind={markerKind(node.status, index)}
                    label={index === 0 ? 'Origin D0' : `Replay D${index}`}
                    size="sm"
                  />
                  <SignalStatus status={signalKind(node.status)} label={node.status} compact />
                </div>
                <span className="lineage-node-meta tabular-nums">
                  {node.attemptCount}/{node.maxAttempts} attempts
                  {node.lastStatusCode ? ` · HTTP ${node.lastStatusCode}` : ''}
                  {!node.lastStatusCode && node.lastErrorCategory
                    ? ` · ${node.lastErrorCategory}`
                    : ''}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </InstrumentSurface>
  );
}
