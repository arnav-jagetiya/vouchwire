import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  FileSearch,
  Filter,
  Inbox,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Split,
  TimerReset,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import {
  ApiClientError,
  getDeliveryDetail,
  isSessionExpired,
  listApplications,
  listDeliveries,
  listEndpoints,
  listMembers,
  listWorkspaces,
  replayDelivery,
  retryDeliveryNow,
  updateEndpointStatus,
  type ApplicationDto,
  type AttemptOutcome,
  type DeliveryAttemptDto,
  type DeliveryDetailDto,
  type DeliveryStatus,
  type DeliverySummaryDto,
  type EndpointDto,
  type WorkspaceDto,
  type WorkspaceRole,
} from '../../lib/api';
import { useSession } from '../session/session-context';
import { ReplayLineageGraph } from './ReplayLineageGraph';

const STATUS_OPTIONS: Array<{ value: '' | DeliveryStatus; label: string }> = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'IN_FLIGHT', label: 'In-flight' },
  { value: 'SUCCEEDED', label: 'Succeeded' },
  { value: 'FAILED', label: 'Failed' },
];

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusPillClass(status: string): string {
  if (status === 'SUCCEEDED' || status === 'ACTIVE') return 'status-pill status-pill--success';
  if (status === 'PENDING' || status === 'IN_FLIGHT' || status === 'PAUSED') {
    return 'status-pill status-pill--warning';
  }
  if (status === 'FAILED' || status === 'DISABLED' || status === 'ABANDONED') {
    return 'status-pill status-pill--danger';
  }
  return 'status-pill status-pill--neutral';
}

function attemptOutcomeLabel(attempt: DeliveryAttemptDto): {
  title: string;
  detail: string;
  tone: string;
} {
  const outcome: AttemptOutcome = attempt.outcome;
  switch (outcome) {
    case 'CLAIM_RESULT':
      return {
        title: `Lease Claimed · Attempt #${attempt.attemptNumber} (v${attempt.claimVersion})`,
        detail: 'Worker acquired exclusive Postgres SKIP LOCKED lease.',
        tone: 'attempt-node--info',
      };
    case 'SUCCEEDED':
      return {
        title: `Delivered · HTTP ${attempt.statusCode ?? 200}`,
        detail: `Receiver acknowledged delivery in ${attempt.latencyMs ?? 0} ms.`,
        tone: 'attempt-node--success',
      };
    case 'ABANDONED':
      return {
        title: `Abandoned Lease · Attempt #${attempt.attemptNumber} (v${attempt.claimVersion})`,
        detail:
          'Worker lease expired before completion; reaper reclaimed ownership safely without erasing history.',
        tone: 'attempt-node--warning',
      };
    case 'LATE_SEND':
      return {
        title: `Fenced Late Result (${attempt.errorCategory ?? 'HTTP ' + (attempt.statusCode ?? '—')})`,
        detail:
          'Stale worker finished after losing lease ownership; fenced out from mutating delivery or endpoint state.',
        tone: 'attempt-node--warning',
      };
    case 'FAILED':
    default:
      return {
        title: `Attempt Failed · ${attempt.statusCode ? `HTTP ${attempt.statusCode}` : (attempt.errorCategory ?? 'ERROR')}`,
        detail:
          attempt.errorCategory != null
            ? `Failure category: ${attempt.errorCategory}${attempt.latencyMs != null ? ` (${attempt.latencyMs} ms)` : ''}.`
            : 'Delivery attempt did not succeed.',
        tone: 'attempt-node--danger',
      };
  }
}

export default function InspectorPage() {
  const { state: sessionState, reportExpired } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();

  const paramWorkspaceId = searchParams.get('workspaceId') ?? '';
  const paramAppId = searchParams.get('applicationId') ?? '';
  const paramEndpointId = searchParams.get('endpointId') ?? '';
  const paramStatus = (searchParams.get('status') ?? '') as '' | DeliveryStatus;
  const paramEventId = searchParams.get('eventId') ?? '';
  const paramErrorCategory = searchParams.get('errorCategory') ?? '';
  const paramDeliveryId = searchParams.get('deliveryId') ?? '';

  const [workspaces, setWorkspaces] = useState<WorkspaceDto[] | null>(null);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(
    () => paramWorkspaceId || window.localStorage.getItem('vouchwire-workspace') || '',
  );
  const [selectedAppId, setSelectedAppId] = useState<string>(paramAppId);

  const [appsState, setAppsState] = useState<{
    workspaceId: string;
    items: ApplicationDto[];
    role: WorkspaceRole | null;
  }>({ workspaceId: '', items: [], role: null });

  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [streamState, setStreamState] = useState<{
    key: string;
    endpoints: EndpointDto[];
    deliveries: DeliverySummaryDto[];
    nextCursor: string | null;
    hasMore: boolean;
    error: string | null;
  }>({ key: '', endpoints: [], deliveries: [], nextCursor: null, hasMore: false, error: null });

  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string>(paramDeliveryId);
  const [detailState, setDetailState] = useState<{
    key: string;
    detail: DeliveryDetailDto | null;
    error: string | null;
    loadedAtMs: number;
  }>({ key: '', detail: null, error: null, loadedAtMs: 0 });

  const [actionBusy, setActionBusy] = useState(false);
  const [actionBanner, setActionBanner] = useState<{
    kind: 'error' | 'success';
    text: string;
  } | null>(null);
  const [errorCategoryDraft, setErrorCategoryDraft] = useState(paramErrorCategory);
  const [copiedKey, setCopiedKey] = useState<'id' | 'payload' | 'url' | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const detailPanelRef = useRef<HTMLElement>(null);

  const userId = sessionState.kind === 'authenticated' ? sessionState.user.id : null;
  const activeDeliveryId = paramDeliveryId || selectedDeliveryId;
  const currentCursor = cursorStack[cursorStack.length - 1] ?? null;

  const applications =
    selectedWorkspaceId && appsState.workspaceId === selectedWorkspaceId ? appsState.items : [];
  const myRole =
    selectedWorkspaceId && appsState.workspaceId === selectedWorkspaceId ? appsState.role : null;
  const canRecover = myRole === 'OWNER' || myRole === 'MAINTAINER';

  const streamKey =
    selectedWorkspaceId && selectedAppId
      ? `${selectedWorkspaceId}|${selectedAppId}|${paramStatus}|${paramEndpointId}|${paramEventId}|${paramErrorCategory}|${currentCursor ?? ''}|${reloadTick}`
      : '';
  const streamReady = Boolean(streamKey) && streamState.key === streamKey;
  const listLoading = Boolean(streamKey) && !streamReady;
  const listError = streamReady ? streamState.error : null;
  const endpoints = streamReady ? streamState.endpoints : [];
  const deliveries = useMemo(
    () => (streamReady ? streamState.deliveries : []),
    [streamReady, streamState.deliveries],
  );
  const nextCursor = streamReady ? streamState.nextCursor : null;
  const hasMore = streamReady ? streamState.hasMore : false;

  const detailKey =
    selectedWorkspaceId && selectedAppId && activeDeliveryId
      ? `${selectedWorkspaceId}|${selectedAppId}|${activeDeliveryId}|${reloadTick}`
      : '';
  const detailReady = Boolean(detailKey) && detailState.key === detailKey;
  const detailLoading = Boolean(detailKey) && !detailReady;
  const detailError = detailReady ? detailState.error : null;
  const detail = detailReady ? detailState.detail : null;

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setReloadTick((n) => n + 1);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  useEffect(() => {
    if (selectedWorkspaceId) {
      window.localStorage.setItem('vouchwire-workspace', selectedWorkspaceId);
    }
  }, [selectedWorkspaceId]);

  const updateUrlParams = useCallback(
    (patch: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === null || v === '') next.delete(k);
        else next.set(k, v);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // 1. Load workspaces cleanly
  useEffect(() => {
    const controller = new AbortController();
    listWorkspaces(controller.signal)
      .then((list) => {
        setWorkspaces(list);
        const firstWorkspace = list[0];
        if (!firstWorkspace) {
          setSelectedWorkspaceId('');
          return;
        }
        setSelectedWorkspaceId((currentWs) =>
          paramWorkspaceId && list.some((w) => w.id === paramWorkspaceId)
            ? paramWorkspaceId
            : currentWs && list.some((w) => w.id === currentWs)
              ? currentWs
              : firstWorkspace.id,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setWorkspaces([]);
      });
    return () => controller.abort();
  }, [paramWorkspaceId, reportExpired]);

  // 2. Load applications + member role whenever selectedWorkspaceId changes
  useEffect(() => {
    if (!selectedWorkspaceId) {
      return undefined;
    }
    const controller = new AbortController();
    Promise.all([
      listApplications(selectedWorkspaceId, controller.signal),
      listMembers(selectedWorkspaceId, controller.signal),
    ])
      .then(([apps, members]) => {
        const role = members.find((m) => m.userId === userId)?.role ?? null;
        setAppsState({ workspaceId: selectedWorkspaceId, items: apps, role });
        const firstApp = apps[0];
        if (!firstApp) {
          setSelectedAppId('');
          return;
        }
        setSelectedAppId((currentApp) =>
          paramAppId && apps.some((a) => a.id === paramAppId)
            ? paramAppId
            : currentApp && apps.some((a) => a.id === currentApp)
              ? currentApp
              : firstApp.id,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setAppsState({ workspaceId: selectedWorkspaceId, items: [], role: null });
        setSelectedAppId('');
      });
    return () => controller.abort();
  }, [selectedWorkspaceId, paramAppId, userId, reportExpired]);

  // 3. Load endpoints & paginated deliveries when workspace/app/filters change
  useEffect(() => {
    if (!streamKey) {
      return undefined;
    }
    const controller = new AbortController();
    Promise.all([
      listEndpoints(selectedWorkspaceId, selectedAppId, controller.signal),
      listDeliveries(
        selectedWorkspaceId,
        selectedAppId,
        {
          ...(paramStatus ? { status: paramStatus } : {}),
          ...(paramEndpointId ? { endpointId: paramEndpointId } : {}),
          ...(paramEventId ? { eventId: paramEventId } : {}),
          ...(paramErrorCategory ? { errorCategory: paramErrorCategory } : {}),
          ...(currentCursor ? { cursor: currentCursor } : {}),
          limit: 25,
        },
        controller.signal,
      ),
    ])
      .then(([eps, page]) => {
        setStreamState({
          key: streamKey,
          endpoints: eps,
          deliveries: page.items,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          error: null,
        });
        const firstDelivery = page.items[0];
        if (!paramDeliveryId && firstDelivery) {
          setSelectedDeliveryId((currentDel) =>
            currentDel && page.items.some((d) => d.id === currentDel)
              ? currentDel
              : firstDelivery.id,
          );
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setStreamState({
          key: streamKey,
          endpoints: [],
          deliveries: [],
          nextCursor: null,
          hasMore: false,
          error: error instanceof ApiClientError ? error.message : 'Could not fetch deliveries.',
        });
      });

    return () => controller.abort();
  }, [
    streamKey,
    selectedWorkspaceId,
    selectedAppId,
    paramStatus,
    paramEndpointId,
    paramEventId,
    paramErrorCategory,
    currentCursor,
    paramDeliveryId,
    reportExpired,
  ]);

  // 4. Load selected delivery detail (event metadata + 64 KiB safe preview + attempts + lineage)
  useEffect(() => {
    if (!detailKey) {
      return undefined;
    }
    const controller = new AbortController();
    getDeliveryDetail(selectedWorkspaceId, selectedAppId, activeDeliveryId, controller.signal)
      .then((fetched) => {
        setDetailState({
          key: detailKey,
          detail: fetched,
          error: null,
          loadedAtMs: Date.now(),
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setDetailState({
          key: detailKey,
          detail: null,
          error: error instanceof ApiClientError ? error.message : 'Delivery detail unavailable.',
          loadedAtMs: Date.now(),
        });
      });

    return () => controller.abort();
  }, [detailKey, selectedWorkspaceId, selectedAppId, activeDeliveryId, reportExpired]);

  const statusCounts = useMemo(() => {
    const counts = { PENDING: 0, IN_FLIGHT: 0, SUCCEEDED: 0, FAILED: 0 };
    for (const d of deliveries) {
      counts[d.status] = (counts[d.status] ?? 0) + 1;
    }
    return counts;
  }, [deliveries]);

  const maxAttemptLatency = useMemo(() => {
    if (!detail) return 1;
    return Math.max(1, ...detail.attempts.map((a) => a.latencyMs ?? 0));
  }, [detail]);

  function selectDelivery(id: string) {
    setSelectedDeliveryId(id);
    setActionBanner(null);
    updateUrlParams({
      workspaceId: selectedWorkspaceId,
      applicationId: selectedAppId,
      deliveryId: id,
    });
    if (window.innerWidth <= 780) {
      window.requestAnimationFrame(() => {
        detailPanelRef.current?.focus({ preventScroll: false });
      });
    }
  }

  async function onRetryNow() {
    if (!selectedWorkspaceId || !selectedAppId || !detail) return;
    setActionBusy(true);
    setActionBanner(null);
    try {
      await retryDeliveryNow(selectedWorkspaceId, selectedAppId, detail.delivery.id);
      setActionBanner({
        kind: 'success',
        text: 'Delivery scheduled for immediate worker claim (attempt budget preserved).',
      });
      setReloadTick((n) => n + 1);
    } catch (error) {
      if (isSessionExpired(error)) {
        reportExpired();
        return;
      }
      setActionBanner({
        kind: 'error',
        text: error instanceof ApiClientError ? error.message : 'Retry request failed.',
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function onReplayDelivery() {
    if (!selectedWorkspaceId || !selectedAppId || !detail) return;
    setActionBusy(true);
    setActionBanner(null);
    try {
      const child = await replayDelivery(selectedWorkspaceId, selectedAppId, detail.delivery.id);
      setActionBanner({
        kind: 'success',
        text: `Replay delivery ${child.id.slice(0, 8)}… queued in lineage.`,
      });
      setCursorStack([null]);
      selectDelivery(child.id);
      setReloadTick((n) => n + 1);
    } catch (error) {
      if (isSessionExpired(error)) {
        reportExpired();
        return;
      }
      setActionBanner({
        kind: 'error',
        text: error instanceof ApiClientError ? error.message : 'Replay request failed.',
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function onReactivateEndpoint(endpointId: string) {
    if (!selectedWorkspaceId || !selectedAppId) return;
    setActionBusy(true);
    setActionBanner(null);
    try {
      const updated = await updateEndpointStatus(
        selectedWorkspaceId,
        selectedAppId,
        endpointId,
        'ACTIVE',
      );
      setActionBanner({
        kind: 'success',
        text: `Endpoint "${updated.name}" re-validated and reactivated (ACTIVE).`,
      });
      setReloadTick((n) => n + 1);
    } catch (error) {
      if (isSessionExpired(error)) {
        reportExpired();
        return;
      }
      setActionBanner({
        kind: 'error',
        text:
          error instanceof ApiClientError
            ? error.message
            : 'Endpoint could not pass reactivation checks.',
      });
    } finally {
      setActionBusy(false);
    }
  }

  async function copyText(key: 'id' | 'payload' | 'url', text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      globalThis.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  }

  const horizonExpired =
    detail != null && new Date(detail.delivery.retryHorizonAt).getTime() <= detailState.loadedAtMs;
  const canReplayCurrent =
    detail != null &&
    (detail.delivery.status === 'FAILED' || detail.delivery.status === 'SUCCEEDED') &&
    detail.delivery.childReplayDeliveryId === null &&
    detail.delivery.endpointStatus === 'ACTIVE' &&
    !detail.payload.purged &&
    !horizonExpired;

  return (
    <div className="page page-inspector">
      <PageHeader
        eyebrow="THE FLAGSHIP SURFACE"
        title="Delivery Inspector"
        description="Inspect ingested events, trace chronological attempt history across worker leases, and execute bounded retry or single-lineage replay recovery."
        marker="02"
        actions={
          <>
            {selectedWorkspaceId && selectedAppId ? (
              <Link
                className="button button-outline"
                to={`/workspaces/${selectedWorkspaceId}/applications/${selectedAppId}`}
              >
                Application Console <ArrowRight size={14} aria-hidden="true" />
              </Link>
            ) : null}
            <button
              type="button"
              className="button button-outline"
              aria-pressed={autoRefresh}
              onClick={() => setAutoRefresh((active) => !active)}
            >
              <Activity size={15} aria-hidden="true" />{' '}
              {autoRefresh ? 'Auto-refresh: On (5s)' : 'Auto-refresh: Off'}
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => setReloadTick((n) => n + 1)}
            >
              <RefreshCw size={15} aria-hidden="true" /> Refresh stream
            </button>
          </>
        }
      />

      {workspaces !== null && workspaces.length === 0 ? (
        <section className="panel inspector-empty-onboarding">
          <div className="empty-icon">
            <Inbox size={26} strokeWidth={1.5} aria-hidden="true" />
          </div>
          <h2>Create a workspace to start inspecting</h2>
          <p>
            Delivery Inspector reads real events, deliveries, and attempts from your workspaces. No
            workspaces exist on this account yet.
          </p>
          <Link className="button button-primary" to="/workspaces">
            Go to Workspaces <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
      ) : (
        <>
          <section className="inspector-workspace" aria-label="Delivery stream and inspector">
            <div className="inspector-toolbar inspector-toolbar--rich">
              <div className="inspector-selectors">
                <div className="toolbar-field">
                  <label htmlFor="insp-ws">Workspace</label>
                  <select
                    id="insp-ws"
                    value={selectedWorkspaceId}
                    onChange={(e) => {
                      const nextWs = e.target.value;
                      setSelectedWorkspaceId(nextWs);
                      setSelectedAppId('');
                      setSelectedDeliveryId('');
                      setCursorStack([null]);
                      window.localStorage.setItem('vouchwire-workspace', nextWs);
                      updateUrlParams({
                        workspaceId: nextWs,
                        applicationId: null,
                        endpointId: null,
                        deliveryId: null,
                      });
                    }}
                  >
                    {(workspaces ?? []).map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="toolbar-field">
                  <label htmlFor="insp-app">Application</label>
                  <select
                    id="insp-app"
                    value={selectedAppId}
                    disabled={applications.length === 0}
                    onChange={(e) => {
                      const nextApp = e.target.value;
                      setSelectedAppId(nextApp);
                      setSelectedDeliveryId('');
                      setCursorStack([null]);
                      updateUrlParams({
                        workspaceId: selectedWorkspaceId,
                        applicationId: nextApp,
                        endpointId: null,
                        deliveryId: null,
                      });
                    }}
                  >
                    {applications.length === 0 ? (
                      <option value="">No applications</option>
                    ) : (
                      applications.map((app) => (
                        <option key={app.id} value={app.id}>
                          {app.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="toolbar-field">
                  <label htmlFor="insp-ep">Endpoint</label>
                  <select
                    id="insp-ep"
                    value={paramEndpointId}
                    disabled={endpoints.length === 0}
                    onChange={(e) => {
                      setCursorStack([null]);
                      updateUrlParams({
                        workspaceId: selectedWorkspaceId,
                        applicationId: selectedAppId,
                        endpointId: e.target.value || null,
                        deliveryId: null,
                      });
                    }}
                  >
                    <option value="">All endpoints</option>
                    {endpoints.map((ep) => (
                      <option key={ep.id} value={ep.id}>
                        {ep.name} ({ep.status})
                      </option>
                    ))}
                  </select>
                </div>

                <form
                  className="toolbar-field toolbar-field--error"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setCursorStack([null]);
                    updateUrlParams({
                      workspaceId: selectedWorkspaceId,
                      applicationId: selectedAppId,
                      errorCategory: errorCategoryDraft.trim() || null,
                      deliveryId: null,
                    });
                  }}
                >
                  <label htmlFor="insp-err">Error category</label>
                  <div className="inline-filter-input">
                    <input
                      id="insp-err"
                      value={errorCategoryDraft}
                      onChange={(e) => setErrorCategoryDraft(e.target.value)}
                      placeholder="e.g. HTTP_503"
                    />
                    <button type="submit" className="button button-small button-outline">
                      <Filter size={13} aria-hidden="true" /> Apply
                    </button>
                  </div>
                </form>
              </div>

              <div
                className="status-filter-row"
                role="group"
                aria-label="Filter by delivery status"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <button
                    key={opt.label}
                    type="button"
                    className={`filter-chip ${paramStatus === opt.value ? 'filter-chip--active' : ''}`}
                    aria-pressed={paramStatus === opt.value}
                    onClick={() => {
                      setCursorStack([null]);
                      updateUrlParams({
                        workspaceId: selectedWorkspaceId,
                        applicationId: selectedAppId,
                        status: opt.value || null,
                        deliveryId: null,
                      });
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
                {paramEventId ? (
                  <button
                    type="button"
                    className="filter-chip filter-chip--active"
                    onClick={() => {
                      setCursorStack([null]);
                      updateUrlParams({ eventId: null, deliveryId: null });
                    }}
                  >
                    Event {paramEventId.slice(0, 8)}… × Clear
                  </button>
                ) : null}
              </div>
            </div>

            {deliveries.length > 0 ? (
              <div className="telemetry-strip" aria-label="Loaded stream status breakdown">
                <div className="telemetry-counts tabular-nums">
                  <span>Showing {deliveries.length} on page</span>
                  <span className="telemetry-dot telemetry-dot--success">
                    {statusCounts.SUCCEEDED} succeeded
                  </span>
                  <span className="telemetry-dot telemetry-dot--warning">
                    {statusCounts.PENDING + statusCounts.IN_FLIGHT} active
                  </span>
                  <span className="telemetry-dot telemetry-dot--danger">
                    {statusCounts.FAILED} failed
                  </span>
                </div>
                <div className="telemetry-bar" aria-hidden="true">
                  <span
                    className="telemetry-seg telemetry-seg--success"
                    style={{ width: `${(statusCounts.SUCCEEDED / deliveries.length) * 100}%` }}
                  />
                  <span
                    className="telemetry-seg telemetry-seg--warning"
                    style={{
                      width: `${((statusCounts.PENDING + statusCounts.IN_FLIGHT) / deliveries.length) * 100}%`,
                    }}
                  />
                  <span
                    className="telemetry-seg telemetry-seg--danger"
                    style={{ width: `${(statusCounts.FAILED / deliveries.length) * 100}%` }}
                  />
                </div>
              </div>
            ) : null}

            <div className="inspector-columns inspector-columns--live">
              <div className="delivery-list-panel">
                <div className="list-heading">
                  <span>DELIVERY STREAM</span>
                  <span className="count-label tabular-nums">{deliveries.length} loaded</span>
                </div>

                {listLoading ? (
                  <div className="stream-skeleton" role="status">
                    <div className="skeleton-bar" />
                    <div className="skeleton-bar" />
                    <div className="skeleton-bar" />
                  </div>
                ) : listError ? (
                  <div className="vw-banner vw-banner--error" role="alert">
                    <p>{listError}</p>
                  </div>
                ) : !selectedAppId ? (
                  <div className="empty-state">
                    <div className="empty-icon">
                      <FileSearch size={26} strokeWidth={1.5} aria-hidden="true" />
                    </div>
                    <h2>No application selected</h2>
                    <p>
                      Register an application in this workspace first to configure endpoints and
                      receive deliveries.
                    </p>
                    <Link
                      to={`/workspaces/${selectedWorkspaceId}`}
                      className="button button-outline"
                    >
                      Open Workspace
                    </Link>
                  </div>
                ) : deliveries.length === 0 ? (
                  <div className="empty-state">
                    <div className="empty-icon">
                      <FileSearch size={26} strokeWidth={1.5} aria-hidden="true" />
                    </div>
                    <h2>No matching deliveries</h2>
                    <p>
                      Ingest an event via <code>POST /api/v1/events</code> or adjust your active
                      filters to inspect deliveries here.
                    </p>
                    <Link
                      className="button button-outline"
                      to={`/workspaces/${selectedWorkspaceId}/applications/${selectedAppId}`}
                    >
                      Open Application Console
                    </Link>
                  </div>
                ) : (
                  <>
                    <ul className="stream-list" aria-label="Deliveries">
                      {deliveries.map((item, idx) => {
                        const selected = item.id === activeDeliveryId;
                        return (
                          <li
                            key={item.id}
                            className="stream-row-item"
                            style={{ '--item-index': idx } as CSSProperties}
                          >
                            <button
                              type="button"
                              className={`stream-row-button ${selected ? 'stream-row-button--selected' : ''}`}
                              aria-current={selected ? 'true' : undefined}
                              onClick={() => selectDelivery(item.id)}
                            >
                              <div className="stream-row-top">
                                <span className={statusPillClass(item.status)}>
                                  <span
                                    className={`status-dot ${item.status === 'IN_FLIGHT' ? 'status-dot--pulse' : ''}`}
                                    aria-hidden="true"
                                  />
                                  {item.status}
                                </span>
                                {item.replayOfDeliveryId ? (
                                  <span className="reason-chip">REPLAY</span>
                                ) : null}
                                <span className="stream-time tabular-nums">
                                  {formatTime(item.createdAt)}
                                </span>
                              </div>
                              <div className="stream-row-mid">
                                <code className="stream-event-type">{item.eventType}</code>
                                <span className="stream-endpoint">{item.endpointName}</span>
                              </div>
                              <div className="stream-row-bottom tabular-nums">
                                <span>
                                  {item.attemptCount}/{item.maxAttempts} attempts
                                </span>
                                {item.lastStatusCode ? (
                                  <span>HTTP {item.lastStatusCode}</span>
                                ) : null}
                                {item.lastErrorCategory ? (
                                  <span>{item.lastErrorCategory}</span>
                                ) : null}
                                {item.lastLatencyMs != null ? (
                                  <span>{item.lastLatencyMs} ms</span>
                                ) : null}
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    {(cursorStack.length > 1 || hasMore) && (
                      <div className="stream-pagination">
                        {cursorStack.length > 1 ? (
                          <button
                            type="button"
                            className="button button-small button-outline"
                            onClick={() => setCursorStack([null])}
                          >
                            Newest
                          </button>
                        ) : null}
                        {hasMore && nextCursor ? (
                          <button
                            type="button"
                            className="button button-small button-outline"
                            onClick={() => setCursorStack((prev) => [...prev, nextCursor])}
                          >
                            Older deliveries
                          </button>
                        ) : null}
                      </div>
                    )}
                  </>
                )}
              </div>

              <section
                ref={detailPanelRef}
                tabIndex={-1}
                className="inspector-detail-panel"
                aria-labelledby="detail-title"
              >
                <span className="sr-only" aria-live="polite">
                  {copiedKey === 'url'
                    ? 'Copied endpoint URL to clipboard.'
                    : copiedKey === 'id'
                      ? 'Copied delivery ID to clipboard.'
                      : copiedKey === 'payload'
                        ? 'Copied payload preview to clipboard.'
                        : ''}
                </span>
                {detailLoading ? (
                  <div className="stream-skeleton" role="status">
                    <h2 id="detail-title">Loading delivery story…</h2>
                    <div className="skeleton-bar skeleton-bar--lg" />
                    <div className="skeleton-bar" />
                  </div>
                ) : detailError ? (
                  <div className="vw-banner vw-banner--error" role="alert">
                    <h2 id="detail-title">Could not load delivery</h2>
                    <p>{detailError}</p>
                  </div>
                ) : !detail ? (
                  <div className="detail-heading">
                    <p className="micro-label">INSPECTION MODEL</p>
                    <h2 id="detail-title">Select a delivery to inspect</h2>
                    <p>
                      Choose a delivery from the stream to examine its event payload, chronological
                      worker attempts, replay lineage, and guided recovery controls.
                    </p>
                  </div>
                ) : (
                  <div className="detail-story">
                    <div className="detail-story-header">
                      <div>
                        <p className="micro-label">DELIVERY RECORD</p>
                        <h2 id="detail-title">{detail.delivery.eventType}</h2>
                        <div className="detail-id-row">
                          <code className="tabular-nums">{detail.delivery.id}</code>
                          <button
                            type="button"
                            className="copy-mini"
                            onClick={() => void copyText('id', detail.delivery.id)}
                          >
                            {copiedKey === 'id' ? (
                              <>
                                <Check size={12} aria-hidden="true" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy size={12} aria-hidden="true" /> Copy ID
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <span className={statusPillClass(detail.delivery.status)}>
                        <span className="status-dot" aria-hidden="true" />
                        {detail.delivery.status}
                      </span>
                    </div>

                    {actionBanner ? (
                      <div
                        className={`vw-banner ${actionBanner.kind === 'error' ? 'vw-banner--error' : 'vw-banner--success'}`}
                        role={actionBanner.kind === 'error' ? 'alert' : 'status'}
                      >
                        <p>{actionBanner.text}</p>
                      </div>
                    ) : null}

                    <ReplayLineageGraph
                      eventType={detail.delivery.eventType}
                      eventId={detail.delivery.eventId}
                      nodes={detail.lineage}
                      activeDeliveryId={detail.delivery.id}
                      onSelectDelivery={selectDelivery}
                    />

                    {/* 01 Event & Safe Bounded Payload */}
                    <section className="story-section" aria-label="Event metadata and payload">
                      <div className="story-section-head">
                        <span className="step-icon step-violet">
                          <Inbox size={15} aria-hidden="true" />
                        </span>
                        <h3>01 · Event & Payload</h3>
                      </div>

                      <dl className="story-meta-grid tabular-nums">
                        <div>
                          <dt>Endpoint</dt>
                          <dd className="story-url-row">
                            <span>
                              {detail.delivery.endpointName} ·{' '}
                              <code className="endpoint-url">{detail.delivery.endpointUrl}</code>
                            </span>
                            <button
                              type="button"
                              className="button button-small button-outline"
                              onClick={() => void copyText('url', detail.delivery.endpointUrl)}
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
                          </dd>
                        </div>
                        <div>
                          <dt>Content-Type</dt>
                          <dd>
                            <code>{detail.delivery.contentType}</code>
                          </dd>
                        </div>
                        <div>
                          <dt>Received</dt>
                          <dd>{formatTime(detail.delivery.receivedAt)}</dd>
                        </div>
                        <div>
                          <dt>Retry Horizon</dt>
                          <dd>
                            {formatTime(detail.delivery.retryHorizonAt)}{' '}
                            {horizonExpired ? <span className="reason-chip">EXPIRED</span> : null}
                          </dd>
                        </div>
                      </dl>

                      <div className="payload-box">
                        <div className="payload-box-head">
                          <span className="micro-label">
                            PAYLOAD PREVIEW (MAX 64 KiB
                            {detail.payload.prettyJson ? ' · JSON' : ''}
                            {detail.payload.truncated ? ' · TRUNCATED' : ''}
                            {detail.payload.binary ? ' · BINARY' : ''}
                            {detail.payload.purged ? ' · PURGED' : ''})
                          </span>
                          {detail.payload.text !== null ? (
                            <button
                              type="button"
                              className="copy-mini"
                              onClick={() => void copyText('payload', detail.payload.text ?? '')}
                            >
                              {copiedKey === 'payload' ? 'Copied' : 'Copy payload'}
                            </button>
                          ) : null}
                        </div>
                        {detail.payload.purged ? (
                          <p className="payload-notice">
                            Event payload has been purged per retention policy and can no longer be
                            displayed or replayed.
                          </p>
                        ) : detail.payload.binary ? (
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
                            <code>{detail.payload.text ?? ''}</code>
                          </pre>
                        )}
                      </div>
                    </section>

                    {/* 02 Chronological Attempt History */}
                    <section className="story-section" aria-label="Delivery attempt history">
                      <div className="story-section-head">
                        <span className="step-icon step-teal">
                          <TimerReset size={15} aria-hidden="true" />
                        </span>
                        <h3>02 · Chronological Attempts ({detail.attempts.length})</h3>
                      </div>

                      {detail.attempts.length === 0 ? (
                        <p className="vw-note">
                          No worker attempts recorded yet. Waiting for initial claim.
                        </p>
                      ) : (
                        <ol className="attempt-timeline">
                          {detail.attempts.map((attempt, idx) => {
                            const info = attemptOutcomeLabel(attempt);
                            const barPct =
                              attempt.latencyMs != null
                                ? Math.max(
                                    6,
                                    Math.round((attempt.latencyMs / maxAttemptLatency) * 100),
                                  )
                                : 0;
                            return (
                              <li
                                key={attempt.id}
                                className={`attempt-node ${info.tone}`}
                                style={{ '--item-index': idx } as CSSProperties}
                              >
                                <div className="attempt-node-head">
                                  <strong>{info.title}</strong>
                                  <span className="tabular-nums">
                                    {formatTime(attempt.finishedAt ?? attempt.claimedAt)}
                                  </span>
                                </div>
                                <p>{info.detail}</p>
                                {attempt.latencyMs != null ? (
                                  <div className="latency-meter" aria-hidden="true">
                                    <span style={{ width: `${barPct}%` }} />
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ol>
                      )}
                    </section>

                    {/* 03 Guided Recovery */}
                    <section className="story-section" aria-label="Recovery actions">
                      <div className="story-section-head">
                        <span className="step-icon step-amber">
                          <Split size={15} aria-hidden="true" />
                        </span>
                        <h3>03 · Recovery</h3>
                      </div>

                      {detail.delivery.terminalReason ? (
                        <p className="vw-note">
                          Terminal reason: <code>{detail.delivery.terminalReason}</code>
                        </p>
                      ) : null}

                      {detail.delivery.endpointStatus === 'DISABLED' ? (
                        <div className="endpoint-disable-alert" role="note">
                          <ShieldAlert size={16} aria-hidden="true" />
                          <div>
                            <strong>
                              Target endpoint is DISABLED (
                              {detail.delivery.endpointDisabledReason ?? 'UNKNOWN'})
                            </strong>
                            <p>
                              {detail.delivery.endpointDisabledReason === 'SECURITY'
                                ? 'Disabled by SSRF policy. Verify destination security before reactivating.'
                                : 'Reactivate the endpoint before retrying or replaying deliveries.'}
                            </p>
                            {canRecover ? (
                              <button
                                type="button"
                                className="button button-small button-outline"
                                disabled={actionBusy}
                                onClick={() =>
                                  void onReactivateEndpoint(detail.delivery.endpointId)
                                }
                              >
                                {detail.delivery.endpointDisabledReason === 'SECURITY'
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
                            Read-only access ({myRole ?? 'VIEWER'}): retry and replay actions
                            require <strong>MAINTAINER</strong> or <strong>OWNER</strong>.
                          </span>
                        </div>
                      ) : (
                        <div className="recovery-actions">
                          {detail.delivery.status === 'PENDING' ? (
                            <button
                              type="button"
                              className="button button-primary"
                              disabled={
                                actionBusy ||
                                detail.delivery.endpointStatus !== 'ACTIVE' ||
                                horizonExpired
                              }
                              onClick={() => void onRetryNow()}
                            >
                              <Clock3 size={15} aria-hidden="true" />
                              {actionBusy ? 'Scheduling…' : 'Retry now'}
                            </button>
                          ) : null}

                          {detail.delivery.status === 'IN_FLIGHT' ? (
                            <span className="vw-note">
                              <Activity size={14} aria-hidden="true" /> Worker holds lease until{' '}
                              {formatTime(detail.delivery.leaseExpiresAt)}.
                            </span>
                          ) : null}

                          {(detail.delivery.status === 'FAILED' ||
                            detail.delivery.status === 'SUCCEEDED') &&
                          detail.delivery.childReplayDeliveryId ? (
                            <button
                              type="button"
                              className="button button-outline"
                              onClick={() =>
                                selectDelivery(detail.delivery.childReplayDeliveryId ?? '')
                              }
                            >
                              <CheckCircle2 size={15} aria-hidden="true" /> Open child replay in
                              lineage
                            </button>
                          ) : null}

                          {(detail.delivery.status === 'FAILED' ||
                            detail.delivery.status === 'SUCCEEDED') &&
                          !detail.delivery.childReplayDeliveryId ? (
                            canReplayCurrent ? (
                              <button
                                type="button"
                                className="button button-primary"
                                disabled={actionBusy}
                                onClick={() => void onReplayDelivery()}
                              >
                                <RotateCcw size={15} aria-hidden="true" />
                                {actionBusy ? 'Queueing replay…' : 'Replay delivery'}
                              </button>
                            ) : (
                              <span className="vw-note">
                                <AlertTriangle size={14} aria-hidden="true" />{' '}
                                {horizonExpired
                                  ? 'Immutable event retry horizon expired — replay is blocked.'
                                  : detail.payload.purged
                                    ? 'Payload purged — replay unavailable.'
                                    : 'Endpoint must be ACTIVE to queue a replay.'}
                              </span>
                            )
                          ) : null}
                        </div>
                      )}
                    </section>
                  </div>
                )}
              </section>
            </div>
          </section>

          <p className="sr-only" aria-live="polite">
            {copiedKey === 'id'
              ? 'Delivery ID copied.'
              : copiedKey === 'payload'
                ? 'Payload copied.'
                : ''}
          </p>
        </>
      )}
    </div>
  );
}
