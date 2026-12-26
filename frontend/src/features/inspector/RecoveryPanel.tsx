import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  LockKeyhole,
  RotateCcw,
  ShieldAlert,
  Split,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import type { DeliveryDetailDto, WorkspaceRole } from '../../lib/api';
import { formatUtcTimestamp } from './inspectorModel';

export interface RecoveryPanelProps {
  detail: DeliveryDetailDto;
  myRole: WorkspaceRole | null;
  canRecover: boolean;
  actionBusy: boolean;
  horizonExpired: boolean;
  applicationEnabled?: boolean;
  onRetryNow: () => Promise<void>;
  onReplayDelivery: () => Promise<void>;
  onReactivateEndpoint: (endpointId: string) => Promise<void>;
  onSelectDelivery: (deliveryId: string) => void;
}

/**
 * 03 · Guided Recovery panel respecting Retry Now single-click behavior, ConfirmDialog guards
 * on Replay & Endpoint Reactivation, immutable retryHorizonAt semantics, and VIEWER restrictions.
 */
export function RecoveryPanel({
  detail,
  myRole,
  canRecover,
  actionBusy,
  horizonExpired,
  applicationEnabled = true,
  onRetryNow,
  onReplayDelivery,
  onReactivateEndpoint,
  onSelectDelivery,
}: RecoveryPanelProps) {
  const { delivery, payload } = detail;
  const [confirmKind, setConfirmKind] = useState<'replay' | 'reactivate' | null>(null);

  const isTerminal = delivery.status === 'FAILED' || delivery.status === 'SUCCEEDED';
  const retryAttemptsExhausted = delivery.attemptCount >= delivery.maxAttempts;
  const canRetryPending =
    applicationEnabled &&
    delivery.status === 'PENDING' &&
    delivery.endpointStatus === 'ACTIVE' &&
    !retryAttemptsExhausted &&
    !horizonExpired;

  const canReplayCurrent =
    applicationEnabled &&
    isTerminal &&
    delivery.childReplayDeliveryId === null &&
    delivery.endpointStatus === 'ACTIVE' &&
    !payload.purged &&
    !horizonExpired;

  const horizonLabel =
    horizonExpired || delivery.terminalReason === 'RETRY_HORIZON_EXHAUSTED'
      ? 'Horizon Exhausted'
      : 'Retry Horizon Deadline';

  return (
    <InstrumentSurface
      tone="rail"
      density="standard"
      accentEdge
      className="recovery-panel"
      ariaLabel="Recovery actions"
    >
      <div className="story-section-head">
        <span className="step-icon step-amber">
          <Split size={15} aria-hidden="true" />
        </span>
        <div>
          <TechnicalLabel tone="signal">BOUNDED RECOVERY</TechnicalLabel>
          <h3>03 · Recovery</h3>
        </div>
      </div>

      <div className="recovery-facts tabular-nums">
        {delivery.terminalReason ? (
          <div className="recovery-fact-chip">
            <TechnicalLabel tone="faint">Terminal Reason</TechnicalLabel>
            <code>{delivery.terminalReason}</code>
          </div>
        ) : null}
        <div className="recovery-fact-chip">
          <TechnicalLabel tone="faint">{horizonLabel}</TechnicalLabel>
          <div className="recovery-horizon-row">
            <MonospaceValue as="time" dateTime={delivery.retryHorizonAt}>
              {formatUtcTimestamp(delivery.retryHorizonAt)}
            </MonospaceValue>
            {horizonExpired || delivery.terminalReason === 'RETRY_HORIZON_EXHAUSTED' ? (
              <StatusBadge tone="danger">Horizon Exhausted</StatusBadge>
            ) : (
              <StatusBadge tone="neutral">Immutable Deadline</StatusBadge>
            )}
          </div>
        </div>
      </div>

      {!applicationEnabled ? (
        <div className="endpoint-disable-alert" role="note" id="inspector-app-disabled-note">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>Application is disabled (APPLICATION_DISABLED)</strong>
            <p>
              Retry and replay actions are paused while the parent application is disabled.
              Re-enable the application in the workspace console to resume recovery.
            </p>
          </div>
        </div>
      ) : null}

      {delivery.endpointStatus === 'DELETED' ? (
        <div className="endpoint-disable-alert" role="note">
          <ShieldAlert size={16} aria-hidden="true" />
          <div>
            <strong>Target endpoint is DELETED (ENDPOINT_DELETED)</strong>
            <p>
              This endpoint has been soft-deleted. Queued pending deliveries are terminalized as
              ENDPOINT_DELETED and retries, replays, or reactivation are no longer permitted.
            </p>
          </div>
        </div>
      ) : null}

      {delivery.endpointStatus === 'DISABLED' ? (
        <div className="endpoint-disable-alert" role="note">
          <ShieldAlert size={16} aria-hidden="true" />
          <div>
            <strong>
              Target endpoint is DISABLED ({delivery.endpointDisabledReason ?? 'UNKNOWN'})
            </strong>
            <p>
              {delivery.endpointDisabledReason === 'SECURITY'
                ? 'Auto-disabled by dispatch-time SSRF policy. Confirm destination ownership and public DNS eligibility before reactivating.'
                : delivery.endpointDisabledReason === 'HTTP_410'
                  ? 'Auto-disabled because destination returned HTTP 410 Gone. Verify the receiver URL before reactivating.'
                  : 'Endpoint is currently DISABLED. Reactivate it to ACTIVE before retrying or replaying deliveries.'}
            </p>
            {canRecover ? (
              <button
                type="button"
                className="button button-small button-outline"
                disabled={actionBusy}
                onClick={() => setConfirmKind('reactivate')}
              >
                {delivery.endpointDisabledReason === 'SECURITY'
                  ? 'Revalidate & Reactivate Endpoint'
                  : 'Reactivate Endpoint'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {!canRecover ? (
        <div className="role-guard-note">
          <LockKeyhole size={15} aria-hidden="true" />
          <span>
            Read-only access ({myRole ?? 'VIEWER'}): retry and replay actions require{' '}
            <strong>MAINTAINER</strong> or <strong>OWNER</strong>.
          </span>
        </div>
      ) : (
        <div className="recovery-actions-block">
          {delivery.status === 'PENDING' ? (
            <div className="recovery-action-row">
              <button
                type="button"
                className="button button-primary"
                disabled={actionBusy || !canRetryPending}
                aria-describedby={!applicationEnabled ? 'inspector-app-disabled-note' : undefined}
                onClick={() => void onRetryNow()}
              >
                <Clock3 size={15} aria-hidden="true" />
                {actionBusy ? 'Scheduling…' : 'Retry Now'}
              </button>
              <p className="recovery-consequence-note">
                {!canRetryPending
                  ? !applicationEnabled
                    ? 'Parent application is disabled — recovery is paused until re-enabled.'
                    : horizonExpired
                      ? 'Immutable retry horizon has elapsed — pending delivery can no longer be claimed.'
                      : retryAttemptsExhausted
                        ? `Maximum delivery attempts (${delivery.attemptCount}/${delivery.maxAttempts}) have already been exhausted.`
                        : delivery.endpointStatus === 'DELETED'
                          ? 'Target endpoint is DELETED — delivery cannot be retried.'
                          : `Target endpoint is ${delivery.endpointStatus}; endpoint must be ACTIVE to claim.`
                  : `Immediate trigger sets next_attempt_at to now. The worker's subsequent claim consumes an ordinary attempt (${delivery.attemptCount + 1}/${delivery.maxAttempts}); existing attempt limits and retryHorizonAt remain enforced.`}
              </p>
            </div>
          ) : null}

          {delivery.status === 'IN_FLIGHT' ? (
            <p className="recovery-consequence-note">
              <Activity size={14} aria-hidden="true" /> Worker holds an exclusive lease until{' '}
              <MonospaceValue as="time" dateTime={delivery.leaseExpiresAt ?? ''}>
                {formatUtcTimestamp(delivery.leaseExpiresAt)}
              </MonospaceValue>
              . Retry and replay remain locked while in flight.
            </p>
          ) : null}

          {isTerminal && delivery.childReplayDeliveryId ? (
            <div className="recovery-action-row">
              <button
                type="button"
                className="button button-outline"
                onClick={() => onSelectDelivery(delivery.childReplayDeliveryId ?? '')}
              >
                <CheckCircle2 size={15} aria-hidden="true" /> Open child replay in lineage
              </button>
              <p className="recovery-consequence-note">
                Single-lineage replay already exists (<code>uq_delivery_replay_child</code>).
                Inspect or replay from the latest child delivery.
              </p>
            </div>
          ) : null}

          {isTerminal && !delivery.childReplayDeliveryId ? (
            canReplayCurrent ? (
              <div className="recovery-action-row">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={actionBusy}
                  onClick={() => setConfirmKind('replay')}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  {actionBusy ? 'Queueing replay…' : 'Replay delivery'}
                </button>
                <p className="recovery-consequence-note">
                  Queues one new linked child delivery (
                  <code>attempt 0/{delivery.maxAttempts}</code>) against current endpoint URL while
                  inheriting the original <code>event.retry_horizon_at</code> deadline.
                </p>
              </div>
            ) : (
              <p className="recovery-consequence-note">
                <AlertTriangle size={14} aria-hidden="true" />{' '}
                {!applicationEnabled
                  ? 'Parent application is disabled — replay is blocked until re-enabled.'
                  : horizonExpired
                    ? 'Immutable event retry horizon expired — replay is blocked.'
                    : payload.purged
                      ? 'Payload purged — replay unavailable.'
                      : delivery.endpointStatus === 'DELETED'
                        ? 'Target endpoint is DELETED — replay is permanently unavailable.'
                        : `Target endpoint is ${delivery.endpointStatus} — endpoint must be ACTIVE to queue a replay.`}
              </p>
            )
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={confirmKind === 'replay'}
        tone="primary"
        busy={actionBusy}
        title="Queue single-lineage replay delivery?"
        description={`This creates one new child delivery (replay_of_delivery_id = ${delivery.id.slice(0, 8)}…) targeting currently ACTIVE endpoint "${delivery.endpointName}" (${delivery.endpointUrl}). The child begins at 0/${delivery.maxAttempts} attempts and inherits the immutable Retry Horizon Deadline (${formatUtcTimestamp(delivery.retryHorizonAt)}). Duplicate replays on the same parent are blocked atomically.`}
        confirmLabel="Queue replay delivery"
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => {
          setConfirmKind(null);
          void onReplayDelivery();
        }}
      />

      <ConfirmDialog
        open={confirmKind === 'reactivate'}
        tone="primary"
        busy={actionBusy}
        title={
          delivery.endpointDisabledReason === 'SECURITY'
            ? 'Revalidate SSRF policy and reactivate endpoint?'
            : 'Reactivate disabled endpoint to ACTIVE?'
        }
        description={
          delivery.endpointDisabledReason === 'SECURITY'
            ? `Vouchwire will synchronously run URL syntax, DNS resolution, and public-network SSRF validation for "${delivery.endpointName}" (${delivery.endpointUrl}). If valid, future ingested events and queued replays will dispatch to this endpoint again.`
            : `Vouchwire will validate and restore "${delivery.endpointName}" (${delivery.endpointUrl}) to ACTIVE so future deliveries and replays can be claimed by workers.`
        }
        confirmLabel={
          delivery.endpointDisabledReason === 'SECURITY'
            ? 'Revalidate & Reactivate'
            : 'Reactivate Endpoint'
        }
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => {
          setConfirmKind(null);
          void onReactivateEndpoint(delivery.endpointId);
        }}
      />
    </InstrumentSurface>
  );
}
