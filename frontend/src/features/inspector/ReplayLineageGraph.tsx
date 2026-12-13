import { GitBranch } from 'lucide-react';
import type { LineageNodeDto } from '../../lib/api';

interface ReplayLineageGraphProps {
  eventType: string;
  eventId: string;
  nodes: LineageNodeDto[];
  activeDeliveryId: string;
  onSelectDelivery: (deliveryId: string) => void;
}

function nodeTone(status: string): string {
  if (status === 'SUCCEEDED') return 'lineage-node--success';
  if (status === 'FAILED') return 'lineage-node--danger';
  if (status === 'PENDING' || status === 'IN_FLIGHT') return 'lineage-node--warning';
  return 'lineage-node--neutral';
}

/**
 * Custom interactive SVG + semantic button lineage graph visualizing single-lineage replay
 * (Event -> D0 -> D1 -> D2) with zero external charting bloat.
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
    <div className="lineage-card" aria-label="Delivery replay lineage">
      <div className="lineage-header">
        <span className="micro-label">
          <GitBranch size={13} aria-hidden="true" /> DELIVERY LINEAGE ({nodes.length}{' '}
          {nodes.length === 1 ? 'delivery' : 'deliveries'})
        </span>
        <span className="lineage-hint">Select any node to switch delivery detail</span>
      </div>

      <div className="lineage-track">
        <div className="lineage-root" title={`Root event ${eventId}`}>
          <span className="lineage-tag">EVENT</span>
          <strong>{eventType}</strong>
          <code className="tabular-nums">{eventId.slice(0, 8)}</code>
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
                className={`lineage-node ${nodeTone(node.status)} ${active ? 'lineage-node--active' : ''}`}
                aria-current={active ? 'step' : undefined}
                onClick={() => onSelectDelivery(node.id)}
              >
                <span className="lineage-tag">
                  {index === 0 ? 'Origin D0' : `Replay D${index}`}
                </span>
                <strong>{node.status}</strong>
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
    </div>
  );
}
