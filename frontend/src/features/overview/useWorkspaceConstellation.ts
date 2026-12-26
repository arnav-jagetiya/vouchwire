import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDeliveryDetail,
  isAbortError,
  isForbidden,
  isSessionExpired,
  listAuditEvents,
  listDeliveries,
  type ApplicationDto,
  type AuditEventDto,
  type DeliveryDetailDto,
  type DeliverySummaryDto,
} from '../../lib/api';

export interface ConstellationDeliveryItem {
  applicationId: string;
  applicationName: string;
  delivery: DeliverySummaryDto;
}

export interface ConstellationStage {
  id: string;
  label: string;
  kind: 'recorded' | 'derived' | 'unavailable';
  timestamp: string | null;
  detail: string;
}

export interface ConstellationState {
  workspaceId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  items: ConstellationDeliveryItem[];
  selectedId: string | null;
  selectedDetail: DeliveryDetailDto | null;
  selectedAudit: AuditEventDto[];
  lastUpdatedAt: string | null;
  stale: boolean;
  errorMessage: string | null;
}

const POLL_INTERVAL_MS = 15_000;

/**
 * Derives the 8-stage lifecycle summary strictly from authoritative DTOs without
 * inventing timestamps or claiming transitions that lack recorded evidence.
 */
export function deriveConstellationStages(
  delivery: DeliverySummaryDto,
  detail: DeliveryDetailDto | null,
  auditEvents: AuditEventDto[],
): ConstellationStage[] {
  const attempts = detail?.attempts ?? [];
  const firstAttempt = attempts[0] ?? null;
  const latestAttempt = attempts.length > 0 ? attempts[attempts.length - 1]! : null;
  const retryAudit = auditEvents.find((a) => a.action.includes('RETRY'));
  const replayAudit = auditEvents.find((a) => a.action.includes('REPLAY'));

  const stages: ConstellationStage[] = [
    {
      id: 'received',
      label: 'Event received',
      kind: 'recorded',
      timestamp: delivery.receivedAt,
      detail: `${delivery.eventType} (${delivery.eventId})`,
    },
    {
      id: 'validated',
      label: 'Validation',
      kind: 'derived',
      timestamp: delivery.receivedAt,
      detail: 'Accepted on ingest (atomic schema & idempotency invariant)',
    },
    {
      id: 'queued',
      label: 'Queueing',
      kind: 'recorded',
      timestamp: delivery.createdAt,
      detail:
        delivery.status === 'PENDING' && delivery.nextAttemptAt
          ? `Queued for ${delivery.nextAttemptAt}`
          : 'Initial delivery record persisted',
    },
    {
      id: 'claimed',
      label: 'Worker claim',
      kind: delivery.claimedAt || firstAttempt ? 'recorded' : 'unavailable',
      timestamp: delivery.claimedAt ?? firstAttempt?.claimedAt ?? null,
      detail: firstAttempt
        ? `claimVersion=${firstAttempt.claimVersion}`
        : delivery.claimedAt
          ? `Lease until ${delivery.leaseExpiresAt ?? 'unknown'}`
          : 'Not yet claimed by a worker',
    },
    {
      id: 'attempt',
      label: 'Delivery attempt',
      kind: delivery.attemptCount > 0 || attempts.length > 0 ? 'recorded' : 'unavailable',
      timestamp: latestAttempt?.claimedAt ?? null,
      detail: latestAttempt
        ? `Attempt ${latestAttempt.attemptNumber} · ${latestAttempt.outcome}${latestAttempt.latencyMs != null ? ` (${latestAttempt.latencyMs} ms)` : ''}`
        : delivery.attemptCount > 0
          ? `${delivery.attemptCount} of ${delivery.maxAttempts} attempts recorded`
          : 'No attempt recorded yet',
    },
    {
      id: 'outcome',
      label: 'Success / failure',
      kind:
        delivery.status === 'SUCCEEDED' || delivery.status === 'FAILED'
          ? 'recorded'
          : 'unavailable',
      timestamp: latestAttempt?.finishedAt ?? null,
      detail:
        delivery.status === 'SUCCEEDED'
          ? `SUCCEEDED (${delivery.lastStatusCode != null ? `HTTP ${delivery.lastStatusCode}` : 'OK'})`
          : delivery.status === 'FAILED'
            ? `FAILED (${delivery.terminalReason ?? delivery.lastErrorCategory ?? 'Terminal'})`
            : `Current state: ${delivery.status}`,
    },
  ];

  // Retry stage: distinguish scheduled, attempted, exhausted, or none
  if (delivery.status === 'FAILED' && delivery.attemptCount >= delivery.maxAttempts) {
    stages.push({
      id: 'retry',
      label: 'Retry',
      kind: 'recorded',
      timestamp: latestAttempt?.finishedAt ?? null,
      detail: `Retry exhausted (${delivery.attemptCount}/${delivery.maxAttempts})`,
    });
  } else if (delivery.status === 'PENDING' && delivery.nextAttemptAt && delivery.attemptCount > 0) {
    stages.push({
      id: 'retry',
      label: 'Retry',
      kind: 'recorded',
      timestamp: delivery.nextAttemptAt,
      detail: `Retry scheduled for ${delivery.nextAttemptAt}`,
    });
  } else if (delivery.attemptCount > 1 || retryAudit) {
    stages.push({
      id: 'retry',
      label: 'Retry',
      kind: 'recorded',
      timestamp: retryAudit?.createdAt ?? latestAttempt?.claimedAt ?? null,
      detail: retryAudit
        ? `Manual retry (${retryAudit.action})`
        : `Retry attempted (${delivery.attemptCount}/${delivery.maxAttempts})`,
    });
  } else {
    stages.push({
      id: 'retry',
      label: 'Retry',
      kind: 'unavailable',
      timestamp: null,
      detail: 'No retry scheduled or recorded',
    });
  }

  // Replay stage: authoritative lineage or audit only
  const lineageCount = detail?.lineage?.length ?? 0;
  if (
    delivery.replayOfDeliveryId ||
    delivery.childReplayDeliveryId ||
    lineageCount > 1 ||
    replayAudit
  ) {
    stages.push({
      id: 'replay',
      label: 'Replay',
      kind: 'recorded',
      timestamp: replayAudit?.createdAt ?? null,
      detail: delivery.childReplayDeliveryId
        ? `Replayed to ${delivery.childReplayDeliveryId}`
        : delivery.replayOfDeliveryId
          ? `Replay of ${delivery.replayOfDeliveryId}`
          : `${lineageCount} lineage nodes recorded`,
    });
  } else {
    stages.push({
      id: 'replay',
      label: 'Replay',
      kind: 'unavailable',
      timestamp: null,
      detail: 'No replay lineage recorded',
    });
  }

  return stages;
}

/**
 * Bounded, visibility-aware workspace activity hook for the Console Live Event Constellation.
 * Stops polling on 401/403, pauses when hidden, and fetches detail/audit only for the selected item.
 */
export function useWorkspaceConstellation(
  workspaceId: string,
  applications: ApplicationDto[],
): {
  state: ConstellationState;
  selectDelivery: (deliveryId: string) => void;
  refresh: () => void;
} {
  const [state, setState] = useState<ConstellationState>({
    workspaceId: null,
    status: 'idle',
    items: [],
    selectedId: null,
    selectedDetail: null,
    selectedAudit: [],
    lastUpdatedAt: null,
    stale: false,
    errorMessage: null,
  });

  const authBlockedRef = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const prevWorkspaceRef = useRef<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const selectDelivery = useCallback((deliveryId: string) => {
    selectedIdRef.current = deliveryId;
    setState((prev) => ({
      ...prev,
      selectedId: deliveryId,
      selectedDetail: null,
      selectedAudit: [],
    }));
  }, []);

  const refresh = useCallback(() => {
    authBlockedRef.current = false;
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (!workspaceId || applications.length === 0) {
      return undefined;
    }

    authBlockedRef.current = false;
    if (prevWorkspaceRef.current !== workspaceId) {
      prevWorkspaceRef.current = workspaceId;
      selectedIdRef.current = null;
    }
    const appsToQuery = applications.slice(0, 3);
    let activeController: AbortController | null = null;

    async function loadRecent(isInitial: boolean) {
      if (authBlockedRef.current) return;
      if (document.visibilityState === 'hidden' && !isInitial) {
        setState((prev) =>
          prev.workspaceId === workspaceId && prev.items.length > 0
            ? { ...prev, stale: true }
            : prev,
        );
        return;
      }

      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;

      if (isInitial) {
        setState((prev) =>
          prev.workspaceId === workspaceId
            ? { ...prev, status: prev.items.length > 0 ? prev.status : 'loading' }
            : {
                workspaceId,
                status: 'loading',
                items: [],
                selectedId: null,
                selectedDetail: null,
                selectedAudit: [],
                lastUpdatedAt: null,
                stale: false,
                errorMessage: null,
              },
        );
      }

      try {
        const results = await Promise.all(
          appsToQuery.map(async (app) => {
            const page = await listDeliveries(workspaceId, app.id, { limit: 6 }, controller.signal);
            return page.items.map((delivery) => ({
              applicationId: app.id,
              applicationName: app.name,
              delivery,
            }));
          }),
        );
        if (controller.signal.aborted) return;

        const merged = results
          .flat()
          .sort((a, b) => b.delivery.receivedAt.localeCompare(a.delivery.receivedAt))
          .slice(0, 8);

        const nextSelected =
          merged.find((m) => m.delivery.id === selectedIdRef.current)?.delivery.id ??
          merged[0]?.delivery.id ??
          null;
        selectedIdRef.current = nextSelected;

        setState((prev) => ({
          ...prev,
          workspaceId,
          status: merged.length > 0 ? 'ready' : 'empty',
          items: merged,
          selectedId: nextSelected,
          lastUpdatedAt: new Date().toISOString(),
          stale: false,
          errorMessage: null,
        }));
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        if (isSessionExpired(err) || isForbidden(err)) {
          authBlockedRef.current = true;
        }
        setState((prev) => {
          const sameWorkspace = prev.workspaceId === workspaceId;
          const hasItems = sameWorkspace && prev.items.length > 0;
          return {
            workspaceId,
            status: hasItems ? prev.status : 'error',
            items: hasItems ? prev.items : [],
            selectedId: hasItems ? prev.selectedId : null,
            selectedDetail: hasItems ? prev.selectedDetail : null,
            selectedAudit: hasItems ? prev.selectedAudit : [],
            lastUpdatedAt: hasItems ? prev.lastUpdatedAt : null,
            stale: hasItems,
            errorMessage: 'Recent workspace activity could not be refreshed.',
          };
        });
      }
    }

    void loadRecent(true);

    const intervalId = window.setInterval(() => {
      void loadRecent(false);
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadRecent(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      activeController?.abort();
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [workspaceId, applications, refreshTick]);

  // Fetch delivery detail and audit only when a specific delivery is selected
  useEffect(() => {
    const selected = state.items.find((item) => item.delivery.id === state.selectedId);
    if (!workspaceId || !selected) return undefined;

    const controller = new AbortController();
    Promise.all([
      getDeliveryDetail(
        workspaceId,
        selected.applicationId,
        selected.delivery.id,
        controller.signal,
      ),
      listAuditEvents(
        workspaceId,
        { targetType: 'DELIVERY', targetId: selected.delivery.id, limit: 10 },
        controller.signal,
      ).catch(() => ({ items: [] as AuditEventDto[] })),
    ])
      .then(([detail, auditPage]) => {
        if (controller.signal.aborted) return;
        setState((prev) =>
          prev.selectedId === selected.delivery.id
            ? { ...prev, selectedDetail: detail, selectedAudit: auditPage.items }
            : prev,
        );
      })
      .catch(() => {
        // Detail enrichment failure leaves summary stages intact without fabricating data
      });

    return () => controller.abort();
  }, [workspaceId, state.selectedId, state.items]);

  const effectiveState: ConstellationState =
    !workspaceId || applications.length === 0
      ? {
          workspaceId: workspaceId || null,
          status: workspaceId ? 'empty' : 'idle',
          items: [],
          selectedId: null,
          selectedDetail: null,
          selectedAudit: [],
          lastUpdatedAt: null,
          stale: false,
          errorMessage: null,
        }
      : state.workspaceId !== workspaceId
        ? {
            workspaceId,
            status: 'loading',
            items: [],
            selectedId: null,
            selectedDetail: null,
            selectedAudit: [],
            lastUpdatedAt: null,
            stale: false,
            errorMessage: null,
          }
        : state;

  return { state: effectiveState, selectDelivery, refresh };
}
