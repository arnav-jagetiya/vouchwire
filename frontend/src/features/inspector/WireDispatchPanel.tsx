import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Inbox, Info, ShieldCheck } from 'lucide-react';
import {
  ApiClientError,
  getEventDetail,
  isSessionExpired,
  type DeliveryDetailDto,
  type EventDetailDto,
} from '../../lib/api';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { formatUtcTimestamp } from './inspectorModel';

export interface WireDispatchPanelProps {
  workspaceId: string;
  applicationId: string;
  detail: DeliveryDetailDto;
  copiedKey: 'id' | 'payload' | 'url' | null;
  onCopy: (key: 'id' | 'payload' | 'url', text: string) => void;
  onSelectDelivery: (deliveryId: string) => void;
  onSessionExpired: () => void;
}

function signalForEndpointStatus(status: string): SignalStatusKind {
  if (status === 'ACTIVE') return 'succeeded';
  if (status === 'PAUSED') return 'pending';
  if (status === 'DISABLED') return 'failed';
  return 'neutral';
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  return `${kib.toFixed(kib >= 100 ? 0 : 1)} KiB (${bytes.toLocaleString('en-US')} B)`;
}

/**
 * 01 · Event Payload & Wire Contract panel separating persisted facts, current endpoint
 * configuration, deterministic worker behavior, and ADR-0006 non-persisted data.
 * Fetches sibling event context lazily and omits raw payload SHA-256 digests.
 */
export function WireDispatchPanel({
  workspaceId,
  applicationId,
  detail,
  copiedKey,
  onCopy,
  onSelectDelivery,
  onSessionExpired,
}: WireDispatchPanelProps) {
  const { delivery, payload } = detail;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [eventState, setEventState] = useState<{
    key: string;
    data: EventDetailDto | null;
    error: string | null;
  }>({ key: '', data: null, error: null });

  const requestKey = `${workspaceId}|${applicationId}|${delivery.id}|${delivery.eventId}`;
  const contextOpen = expandedKey === requestKey;
  const settled = eventState.key === requestKey;
  const contextLoading = contextOpen && !settled;

  useEffect(() => {
    if (!contextOpen || settled) {
      return undefined;
    }

    const controller = new AbortController();

    getEventDetail(workspaceId, applicationId, delivery.eventId, controller.signal)
      .then((evt) => {
        setEventState({ key: requestKey, data: evt, error: null });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          onSessionExpired();
          return;
        }
        setEventState({
          key: requestKey,
          data: null,
          error: error instanceof ApiClientError ? error.message : 'Could not load event context.',
        });
      });

    return () => controller.abort();
  }, [
    contextOpen,
    settled,
    requestKey,
    workspaceId,
    applicationId,
    delivery.eventId,
    onSessionExpired,
  ]);

  const siblingDeliveries =
    eventState.key === requestKey && eventState.data
      ? eventState.data.deliveries.filter((item) => item.id !== delivery.id)
      : [];

  return (
    <InstrumentSurface
      tone="plane"
      density="standard"
      className="wire-dispatch-panel"
      ariaLabel="Event payload and outbound wire contract"
    >
      <div className="story-section-head">
        <span className="step-icon step-violet">
          <Inbox size={15} aria-hidden="true" />
        </span>
        <div>
          <TechnicalLabel tone="signal">WIRE &amp; PAYLOAD BOUNDARY</TechnicalLabel>
          <h3>01 · Event, Wire Contract &amp; Payload</h3>
        </div>
      </div>

      <div className="wire-truth-grid">
        <div className="wire-truth-card">
          <div className="wire-truth-card-head">
            <TechnicalLabel tone="faint">Current Endpoint Config (Live)</TechnicalLabel>
            <SignalStatus
              status={signalForEndpointStatus(delivery.endpointStatus)}
              label={delivery.endpointStatus}
              compact
            />
          </div>
          <p className="wire-truth-caveat">
            Current target configuration for recovery/next attempts; past attempts used the endpoint
            state active at dispatch time.
          </p>
          <div className="wire-kv-list">
            <div className="wire-kv-row">
              <span>Endpoint</span>
              <strong>{delivery.endpointName}</strong>
            </div>
            <div className="wire-kv-row wire-kv-row--url">
              <span>Target URL</span>
              <div className="story-url-row">
                <code className="endpoint-url">{delivery.endpointUrl}</code>
                <button
                  type="button"
                  className="button button-small button-outline"
                  onClick={() => onCopy('url', delivery.endpointUrl)}
                >
                  {copiedKey === 'url' ? (
                    <>
                      <Check size={12} aria-hidden="true" /> Copied URL
                    </>
                  ) : (
                    <>
                      <Copy size={12} aria-hidden="true" /> Copy URL
                    </>
                  )}
                </button>
              </div>
            </div>
            {delivery.endpointDisabledReason ? (
              <div className="wire-kv-row">
                <span>Disable Reason</span>
                <code>{delivery.endpointDisabledReason}</code>
              </div>
            ) : null}
          </div>
        </div>

        <div className="wire-truth-card">
          <div className="wire-truth-card-head">
            <TechnicalLabel tone="faint">
              Deterministic Dispatch &amp; Non-Persisted Data
            </TechnicalLabel>
            <StatusBadge tone="neutral">0 B BODY POLICY</StatusBadge>
          </div>
          <div className="wire-kv-list tabular-nums">
            <div className="wire-kv-row">
              <span>Method &amp; User-Agent</span>
              <MonospaceValue>POST · Vouchwire-Webhook-Worker/1.0</MonospaceValue>
            </div>
            <div className="wire-kv-row">
              <span>webhook-id</span>
              <MonospaceValue>{`msg_${delivery.id}`}</MonospaceValue>
            </div>
            <div className="wire-kv-row">
              <span>X-Vouchwire-Event-Type</span>
              <MonospaceValue>{delivery.eventType}</MonospaceValue>
            </div>
            <div className="wire-kv-row">
              <span>Content-Type (Persisted)</span>
              <MonospaceValue>{delivery.contentType}</MonospaceValue>
            </div>
            <div className="wire-kv-row">
              <span>Event Received (UTC)</span>
              <MonospaceValue as="time" dateTime={delivery.receivedAt}>
                {formatUtcTimestamp(delivery.receivedAt)}
              </MonospaceValue>
            </div>
          </div>
          <div className="wire-omission-note">
            <Info size={14} aria-hidden="true" />
            <span>
              <strong>Intentionally not stored:</strong> response bodies &amp; response headers
              (Vouchwire closes sockets after HTTP status capture), per-attempt ephemeral{' '}
              <code>webhook-timestamp</code> / <code>webhook-signature</code> strings, DNS IPs, and
              inbound producer headers.
            </span>
          </div>
        </div>
      </div>

      <div className="payload-box">
        <div className="payload-box-head">
          <span className="micro-label">
            PAYLOAD PREVIEW (MAX 64 KiB
            {payload.prettyJson ? ' · JSON' : ''}
            {payload.truncated ? ' · TRUNCATED' : ''}
            {payload.binary ? ' · BINARY' : ''}
            {payload.purged ? ' · PURGED' : ''})
          </span>
          {payload.text !== null ? (
            <button
              type="button"
              className="copy-mini"
              onClick={() => onCopy('payload', payload.text ?? '')}
            >
              {copiedKey === 'payload' ? 'Copied' : 'Copy payload'}
            </button>
          ) : null}
        </div>
        {payload.purged ? (
          <p className="payload-notice">
            Event payload has been purged per retention policy and can no longer be displayed or
            replayed.
          </p>
        ) : payload.binary ? (
          <p className="payload-notice">
            Binary or non-UTF-8 payload omitted from text preview for safety.
          </p>
        ) : (
          <pre
            className="payload-pre"
            tabIndex={0}
            role="region"
            aria-label="Event payload preview"
          >
            <code>{payload.text ?? ''}</code>
          </pre>
        )}
      </div>

      <HairlineDivider />

      <div className="wire-lazy-context">
        <button
          type="button"
          className="vw-viz-table-toggle"
          aria-expanded={contextOpen}
          onClick={() => setExpandedKey((prev) => (prev === requestKey ? null : requestKey))}
        >
          {contextOpen ? (
            <ChevronDown size={14} aria-hidden="true" />
          ) : (
            <ChevronRight size={14} aria-hidden="true" />
          )}
          <span>
            {contextOpen
              ? 'Hide root event & sibling deliveries'
              : 'Load event & sibling deliveries'}
          </span>
        </button>

        {contextOpen ? (
          <div className="wire-lazy-body">
            {contextLoading ? (
              <p className="vw-note" role="status">
                Fetching event size and sibling fanout records…
              </p>
            ) : settled && eventState.error ? (
              <div className="vw-banner vw-banner--error" role="alert">
                <p>{eventState.error}</p>
              </div>
            ) : eventState.key === requestKey && eventState.data ? (
              <div className="wire-sibling-panel">
                <div className="wire-sibling-meta tabular-nums">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>
                    Event ID <MonospaceValue>{eventState.data.id}</MonospaceValue> · Payload size{' '}
                    <strong>{formatByteSize(eventState.data.payloadSizeBytes)}</strong>
                    {eventState.data.payloadPurgedAt
                      ? ` · Purged at ${formatUtcTimestamp(eventState.data.payloadPurgedAt)}`
                      : ''}
                  </span>
                </div>
                {siblingDeliveries.length === 0 ? (
                  <p className="vw-note">No other endpoint deliveries share this root event.</p>
                ) : (
                  <ul className="wire-sibling-list" aria-label="Sibling endpoint deliveries">
                    {siblingDeliveries.map((sib) => (
                      <li key={sib.id} className="wire-sibling-row">
                        <div className="wire-sibling-info">
                          <SignalStatus
                            status={
                              sib.status === 'SUCCEEDED'
                                ? 'succeeded'
                                : sib.status === 'FAILED'
                                  ? 'failed'
                                  : sib.status === 'IN_FLIGHT'
                                    ? 'in-flight'
                                    : 'pending'
                            }
                            label={sib.status}
                            compact
                          />
                          <strong>{sib.endpointName}</strong>
                          <MonospaceValue>
                            {sib.attemptCount}/{sib.maxAttempts} attempts
                            {sib.lastStatusCode ? ` · HTTP ${sib.lastStatusCode}` : ''}
                          </MonospaceValue>
                        </div>
                        <button
                          type="button"
                          className="button button-small button-outline"
                          onClick={() => onSelectDelivery(sib.id)}
                        >
                          Inspect sibling
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </InstrumentSurface>
  );
}
