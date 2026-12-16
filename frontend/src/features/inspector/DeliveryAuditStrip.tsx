import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ApiClientError,
  isSessionExpired,
  listAuditEvents,
  type AuditEventDto,
} from '../../lib/api';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { formatUtcTimestamp } from './inspectorModel';

export interface DeliveryAuditStripProps {
  workspaceId: string;
  applicationId: string;
  deliveryId: string;
  endpointId: string;
  reloadTick: number;
  onSessionExpired: () => void;
}

interface ScopedAuditItem {
  scopeLabel: 'Delivery' | 'Endpoint';
  event: AuditEventDto;
}

const AUDIT_PAGE_LIMIT = 20;

function formatSafeAuditMetadata(metadata: Record<string, unknown>): string {
  const safeKeys = ['reason', 'replayOfDeliveryId', 'endpointStatus', 'status', 'keyVersion'];
  const parts: string[] = [];
  for (const key of safeKeys) {
    const val = metadata[key];
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      parts.push(`${key}=${String(val)}`);
    }
  }
  return parts.join(' · ');
}

/**
 * 04 · Scoped Delivery & Endpoint Audit Strip displaying a bounded workspace audit slice
 * (`limit=20` per target) with explicit truncation awareness and zero credential exposure.
 */
export function DeliveryAuditStrip({
  workspaceId,
  applicationId,
  deliveryId,
  endpointId,
  reloadTick,
  onSessionExpired,
}: DeliveryAuditStripProps) {
  const [auditState, setAuditState] = useState<{
    key: string;
    items: ScopedAuditItem[];
    truncated: boolean;
    error: string | null;
  }>({ key: '', items: [], truncated: false, error: null });

  const cacheKey = `${workspaceId}|${deliveryId}|${endpointId}|${reloadTick}`;
  const settled = auditState.key === cacheKey;
  const currentLoading = !settled;

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      listAuditEvents(
        workspaceId,
        { targetType: 'delivery', targetId: deliveryId, limit: AUDIT_PAGE_LIMIT },
        controller.signal,
      ),
      listAuditEvents(
        workspaceId,
        { targetType: 'endpoint', targetId: endpointId, limit: AUDIT_PAGE_LIMIT },
        controller.signal,
      ),
    ])
      .then(([delPage, epPage]) => {
        const merged: ScopedAuditItem[] = [
          ...delPage.items.map((event) => ({ scopeLabel: 'Delivery' as const, event })),
          ...epPage.items.map((event) => ({ scopeLabel: 'Endpoint' as const, event })),
        ].sort((a, b) => Date.parse(b.event.createdAt) - Date.parse(a.event.createdAt));

        setAuditState({
          key: cacheKey,
          items: merged,
          truncated: delPage.hasMore || epPage.hasMore,
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          onSessionExpired();
          return;
        }
        setAuditState({
          key: cacheKey,
          items: [],
          truncated: false,
          error: error instanceof ApiClientError ? error.message : 'Audit trail unavailable.',
        });
      });

    return () => controller.abort();
  }, [cacheKey, workspaceId, deliveryId, endpointId, onSessionExpired]);

  const currentError = settled ? auditState.error : null;
  const items = settled ? auditState.items : [];
  const truncated = settled ? auditState.truncated : false;

  return (
    <InstrumentSurface
      tone="plane"
      density="standard"
      className="delivery-audit-strip"
      ariaLabel="Scoped delivery and endpoint audit history"
    >
      <div className="delivery-audit-head">
        <div className="story-section-head">
          <span className="step-icon step-teal">
            <History size={15} aria-hidden="true" />
          </span>
          <div>
            <TechnicalLabel tone="faint">APPEND-ONLY AUDIT SLICE</TechnicalLabel>
            <h3>04 · Related Audit Events</h3>
          </div>
        </div>
        <Link className="text-link" to={`/workspaces/${workspaceId}/applications/${applicationId}`}>
          Open Application Audit Log
        </Link>
      </div>

      <p className="delivery-audit-caveat">
        Showing up to {AUDIT_PAGE_LIMIT} most recent audit rows for this delivery and current target
        endpoint (<code>delivery</code> / <code>endpoint</code> target IDs)
        {truncated ? ' — older entries omitted' : ''}.
      </p>

      {currentLoading ? (
        <p className="vw-note" role="status">
          Loading scoped audit records…
        </p>
      ) : currentError ? (
        <div className="vw-banner vw-banner--error" role="alert">
          <p>{currentError}</p>
        </div>
      ) : items.length === 0 ? (
        <p className="vw-note">
          No operator recovery actions or system endpoint-disable events recorded for this delivery
          or target endpoint in the loaded slice.
        </p>
      ) : (
        <ul className="delivery-audit-list">
          {items.map(({ scopeLabel, event }) => {
            const safeMeta = formatSafeAuditMetadata(event.metadata);
            const isSystemDisable =
              event.actorKind === 'SYSTEM' || event.action === 'endpoint.status.disabled';
            return (
              <li key={event.id} className="delivery-audit-row">
                <div className="delivery-audit-main">
                  <SignalStatus
                    status={isSystemDisable ? 'failed' : 'neutral'}
                    label={scopeLabel}
                    compact
                  />
                  <code>{event.action}</code>
                  <span className="delivery-audit-actor">
                    {event.actorKind === 'SYSTEM'
                      ? 'SYSTEM'
                      : event.actorUsername
                        ? `@${event.actorUsername}`
                        : event.actorKind}
                  </span>
                  {safeMeta ? <MonospaceValue tone="secondary">{safeMeta}</MonospaceValue> : null}
                </div>
                <MonospaceValue as="time" dateTime={event.createdAt} tone="faint">
                  {formatUtcTimestamp(event.createdAt)}
                </MonospaceValue>
              </li>
            );
          })}
        </ul>
      )}
    </InstrumentSurface>
  );
}
