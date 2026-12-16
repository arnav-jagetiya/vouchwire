import type { AuditEventDto, SecretMetadataDto } from '../../lib/api';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus } from '../../components/ui/SignalStatus';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { TimelineMarker } from '../../components/ui/TimelineMarker';

export interface SecretOverlapTimelineProps {
  secrets: SecretMetadataDto[];
  endpointId: string;
  canManage: boolean;
  auditEvents?: AuditEventDto[];
  auditIncomplete?: boolean;
  onRetire: (secretId: string) => void;
  formatDateTime: (iso: string | null | undefined) => string;
}

const SECRET_AUDIT_ACTIONS = new Set([
  'endpoint.created',
  'endpoint.secret.rotated',
  'endpoint.secret.retired',
]);

export function SecretOverlapTimeline({
  secrets,
  endpointId,
  canManage,
  auditEvents = [],
  auditIncomplete = false,
  onRetire,
  formatDateTime,
}: SecretOverlapTimelineProps) {
  if (secrets.length === 0) {
    return (
      <div className="secret-overlap-empty" role="status">
        No signing secret metadata returned for this endpoint.
      </div>
    );
  }

  // OutboundHttpDeliveryExecutor queries non-retired secrets ordered created_at ASC, id ASC
  // so StandardWebhookSigner.signAll emits oldest-first `v1,... v1,...` signatures.
  const activeOldestFirst = secrets
    .filter((s) => s.active)
    .slice()
    .sort((a, b) => {
      const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return a.id.localeCompare(b.id);
    });

  const activeSignOrderById = new Map<string, number>();
  activeOldestFirst.forEach((sec, index) => activeSignOrderById.set(sec.id, index + 1));

  const newestActiveId = activeOldestFirst[activeOldestFirst.length - 1]?.id ?? null;
  const activeCount = activeOldestFirst.length;
  const inOverlap = activeCount > 1;

  // Timeline axis anchored strictly to persisted createdAt / retiredAt bounds (never fake retiresAt).
  const timestamps = secrets
    .flatMap((s) => [Date.parse(s.createdAt), s.retiredAt ? Date.parse(s.retiredAt) : Number.NaN])
    .filter((ms) => Number.isFinite(ms));
  const minMs = timestamps.length > 0 ? Math.min(...timestamps) : 0;
  const maxObservedMs = timestamps.length > 0 ? Math.max(...timestamps) : minMs + 1;
  const spanMs = Math.max(60_000, maxObservedMs - minMs);
  const scaleLeftPct = (ms: number) => Math.max(0, Math.min(82, ((ms - minMs) / spanMs) * 82));

  const matchingAuditSlice = auditEvents.filter(
    (entry) => entry.targetId === endpointId && SECRET_AUDIT_ACTIONS.has(entry.action),
  );

  return (
    <InstrumentSurface
      as="div"
      tone="rail"
      density="compact"
      ariaLabel="Signing secret rotation lifecycle"
      className="secret-overlap-panel"
    >
      <div className="secret-overlap-head">
        <div className="secret-overlap-title-group">
          <TechnicalLabel tone={inOverlap ? 'signal' : 'faint'}>
            Secret Lifecycle &amp; Co-Signing Overlap
          </TechnicalLabel>
          <p className="vw-field-help">
            {inOverlap
              ? `${activeCount} non-retired secrets currently co-sign outbound deliveries oldest-first (Sign #1 -> Sign #${activeCount}) so receivers can verify both keys before you retire an older version.`
              : 'All non-retired secrets remain active indefinitely (no automatic expiry). Rotate to introduce a second co-signing key before retiring.'}
          </p>
        </div>
        <SignalStatus
          status={activeCount === 0 ? 'failed' : inOverlap ? 'in-flight' : 'succeeded'}
          label={
            activeCount === 0
              ? 'No active secret'
              : inOverlap
                ? `${activeCount} Co-signing Overlap`
                : '1 Active (Locked)'
          }
          compact
        />
      </div>

      {inOverlap ? (
        <div className="secret-cosign-order" role="note">
          <TechnicalLabel tone="faint">Outbound webhook-signature order</TechnicalLabel>
          <MonospaceValue as="span" tone="signal">
            {activeOldestFirst.map((sec, i) => `v${sec.keyVersion} (Sign #${i + 1})`).join('  +  ')}
          </MonospaceValue>
        </div>
      ) : null}

      <ul className="secret-meta-list" aria-label="Endpoint signing secret versions">
        {secrets.map((sec) => {
          const signOrder = activeSignOrderById.get(sec.id);
          const isNewestActive = sec.id === newestActiveId;
          const isLastActive = sec.active && activeCount <= 1;
          const startMs = Date.parse(sec.createdAt);
          const leftPct = Number.isFinite(startMs) ? scaleLeftPct(startMs) : 0;
          const endPct = sec.retiredAt ? scaleLeftPct(Date.parse(sec.retiredAt)) : 98;
          const widthPct = Math.max(8, endPct - leftPct);

          const roleLabel = !sec.active
            ? 'Retired'
            : inOverlap
              ? isNewestActive
                ? 'Active (Newest)'
                : 'Active (Co-signing)'
              : 'Active';

          return (
            <li key={sec.id} className="secret-meta-row">
              <div className="secret-row-main">
                <div className="secret-row-header">
                  <div className="secret-row-badges">
                    <code className="tabular-nums">v{sec.keyVersion}</code>{' '}
                    <span
                      className={
                        sec.active
                          ? 'status-pill status-pill--success'
                          : 'status-pill status-pill--neutral'
                      }
                    >
                      {sec.active ? 'Active' : 'Retired'}
                    </span>
                    {sec.active && inOverlap ? (
                      <span className="meta-pill tabular-nums">
                        Sign #{signOrder} · {roleLabel}
                      </span>
                    ) : null}
                  </div>

                  <span className="secret-meta-date tabular-nums">
                    Created {formatDateTime(sec.createdAt)}
                    {sec.retiredAt
                      ? ` · Retired ${formatDateTime(sec.retiredAt)}`
                      : ' · Unretired (active until manually retired)'}
                  </span>
                </div>

                <div className="secret-lifespan-track" aria-hidden="true">
                  <span
                    className={`secret-lifespan-bar${
                      sec.active
                        ? inOverlap
                          ? ' secret-lifespan-bar--overlap'
                          : ' secret-lifespan-bar--active'
                        : ' secret-lifespan-bar--retired'
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                </div>
              </div>

              {canManage && sec.active ? (
                <div className="secret-action-group">
                  <button
                    type="button"
                    className="button button-small button-outline"
                    disabled={isLastActive}
                    aria-describedby={isLastActive ? `retire-hint-${sec.id}` : undefined}
                    title={
                      isLastActive
                        ? 'Rotate to add a new secret before retiring the last active one.'
                        : 'Retire this signing secret'
                    }
                    onClick={() => onRetire(sec.id)}
                  >
                    Retire
                  </button>
                  {isLastActive ? (
                    <span id={`retire-hint-${sec.id}`} className="secret-last-active-hint">
                      Rotate first to retire
                    </span>
                  ) : (
                    <span className="secret-last-active-hint">Eligible to retire</span>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <HairlineDivider />

      <div className="secret-audit-history">
        <div className="secret-audit-head">
          <TechnicalLabel tone="faint">Secret Rotation Audit Events</TechnicalLabel>
          {auditIncomplete ? (
            <span className="secret-last-active-hint">
              Showing events from loaded workspace audit slice only (additional history may exist).
            </span>
          ) : null}
        </div>
        {matchingAuditSlice.length === 0 ? (
          <p className="secret-last-active-hint">
            No endpoint secret rotation audit records in the currently loaded workspace slice.
          </p>
        ) : (
          <ul className="secret-audit-list">
            {matchingAuditSlice.slice(0, 6).map((evt) => (
              <li key={evt.id} className="secret-audit-row">
                <TimelineMarker
                  kind={
                    evt.action === 'endpoint.secret.retired'
                      ? 'abandoned'
                      : evt.action === 'endpoint.secret.rotated'
                        ? 'claim'
                        : 'origin'
                  }
                  label={evt.action}
                  timestamp={evt.createdAt}
                  displayTimestamp={formatDateTime(evt.createdAt)}
                  size="sm"
                />
                {evt.actorUsername ? (
                  <span className="secret-last-active-hint">by @{evt.actorUsername}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </InstrumentSurface>
  );
}
