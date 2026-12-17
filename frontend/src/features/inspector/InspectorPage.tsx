import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Check,
  Copy,
  FileSearch,
  Filter,
  Inbox,
  RefreshCw,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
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
  type DeliveryDetailDto,
  type DeliveryStatus,
  type DeliverySummaryDto,
  type EndpointDto,
  type WorkspaceDto,
  type WorkspaceRole,
} from '../../lib/api';
import { animateElement, MOTION_DURATION_MS, runViewTransition } from '../../lib/motion';
import { useSession } from '../session/session-context';
import { DeliveryAuditStrip } from './DeliveryAuditStrip';
import { ExecutionWaterfall } from './ExecutionWaterfall';
import { computeUtcWindowBounds, formatDurationMs, formatUtcTimestamp } from './inspectorModel';
import { RecoveryPanel } from './RecoveryPanel';
import { ReplayLineageGraph } from './ReplayLineageGraph';
import { WireDispatchPanel } from './WireDispatchPanel';

const STATUS_OPTIONS: Array<{ value: '' | DeliveryStatus; label: string }> = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'IN_FLIGHT', label: 'In-flight' },
  { value: 'SUCCEEDED', label: 'Succeeded' },
  { value: 'FAILED', label: 'Failed' },
];

type WindowPreset = '' | '1h' | '24h' | '7d' | 'custom';

const WINDOW_PRESETS: Array<{ value: WindowPreset; label: string; ms?: number }> = [
  { value: '', label: 'All time' },
  { value: '1h', label: 'Last 1h UTC', ms: 3_600_000 },
  { value: '24h', label: 'Last 24h UTC', ms: 86_400_000 },
  { value: '7d', label: 'Last 7d UTC', ms: 7 * 86_400_000 },
];

function signalStatusForDelivery(status: DeliveryStatus): SignalStatusKind {
  if (status === 'SUCCEEDED') return 'succeeded';
  if (status === 'FAILED') return 'failed';
  if (status === 'IN_FLIGHT') return 'in-flight';
  return 'pending';
}

function toUtcInputString(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16);
}

function parseUtcInputToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate =
    trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}:00Z`;
  const ms = Date.parse(candidate);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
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
  const paramFrom = searchParams.get('from') ?? '';
  const paramTo = searchParams.get('to') ?? '';
  const paramWindowPreset = (searchParams.get('window') ??
    (paramFrom || paramTo ? 'custom' : '')) as WindowPreset;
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
  const [fromDraft, setFromDraft] = useState(() => toUtcInputString(paramFrom));
  const [toDraft, setToDraft] = useState(() => toUtcInputString(paramTo));
  const [windowError, setWindowError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'id' | 'payload' | 'url' | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(false);

  const detailPanelRef = useRef<HTMLElement>(null);
  const detailStoryRef = useRef<HTMLDivElement>(null);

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
      ? `${selectedWorkspaceId}|${selectedAppId}|${paramStatus}|${paramEndpointId}|${paramEventId}|${paramErrorCategory}|${paramFrom}|${paramTo}|${currentCursor ?? ''}|${reloadTick}`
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
  const activeDetailId = detail?.delivery.id ?? null;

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

  useEffect(() => {
    if (!activeDetailId || !detailStoryRef.current) return undefined;
    const anim = animateElement(
      detailStoryRef.current,
      [
        { opacity: 0.72, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: MOTION_DURATION_MS.micro },
    );
    return () => anim?.cancel();
  }, [activeDetailId]);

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
          ...(paramFrom ? { from: paramFrom } : {}),
          ...(paramTo ? { to: paramTo } : {}),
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
    paramFrom,
    paramTo,
    currentCursor,
    paramDeliveryId,
    reportExpired,
  ]);

  // 4. Load selected delivery detail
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

  function selectDelivery(id: string) {
    if (!id) return;
    void runViewTransition(() => {
      setSelectedDeliveryId(id);
      setActionBanner(null);
      updateUrlParams({
        workspaceId: selectedWorkspaceId,
        applicationId: selectedAppId,
        deliveryId: id,
      });
    });
    if (window.innerWidth <= 780) {
      window.requestAnimationFrame(() => {
        detailPanelRef.current?.focus({ preventScroll: false });
      });
    }
  }

  function applyWindowPreset(preset: WindowPreset, durationMs?: number) {
    setWindowError(null);
    setCursorStack([null]);
    if (!preset || !durationMs) {
      setFromDraft('');
      setToDraft('');
      updateUrlParams({ window: null, from: null, to: null, deliveryId: null });
      return;
    }
    const { fromIso, toIso } = computeUtcWindowBounds(durationMs);
    setFromDraft(toUtcInputString(fromIso));
    setToDraft(toUtcInputString(toIso));
    updateUrlParams({ window: preset, from: fromIso, to: toIso, deliveryId: null });
  }

  function applyCustomTimeWindow() {
    const parsedFrom = fromDraft.trim() ? parseUtcInputToIso(fromDraft) : null;
    const parsedTo = toDraft.trim() ? parseUtcInputToIso(toDraft) : null;
    if (fromDraft.trim() && !parsedFrom) {
      setWindowError('Start time must be a valid UTC timestamp.');
      return;
    }
    if (toDraft.trim() && !parsedTo) {
      setWindowError('End time must be a valid UTC timestamp.');
      return;
    }
    if (parsedFrom && parsedTo && Date.parse(parsedFrom) > Date.parse(parsedTo)) {
      setWindowError('Start time must not be later than end time.');
      return;
    }
    setWindowError(null);
    setCursorStack([null]);
    updateUrlParams({
      window: parsedFrom || parsedTo ? 'custom' : null,
      from: parsedFrom,
      to: parsedTo,
      deliveryId: null,
    });
  }

  async function onRetryNow() {
    if (!selectedWorkspaceId || !selectedAppId || !detail) return;
    setActionBusy(true);
    setActionBanner(null);
    try {
      await retryDeliveryNow(selectedWorkspaceId, selectedAppId, detail.delivery.id);
      setActionBanner({
        kind: 'success',
        text: "Delivery scheduled for immediate worker claim; the worker's next claim consumes an ordinary attempt within configured attempt limits.",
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

  const handleCopy = useCallback(async (key: 'id' | 'payload' | 'url', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      globalThis.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setCopiedKey(null);
    }
  }, []);

  const horizonExpired =
    detail != null && new Date(detail.delivery.retryHorizonAt).getTime() <= detailState.loadedAtMs;

  return (
    <div className="page page-inspector">
      <PageHeader
        eyebrow="SIGNAL LOOM / FORENSIC WORKBENCH"
        title="Delivery Inspector"
        description="Trace ingested webhook events, inspect (attemptNumber, claimVersion) worker lease execution, verify wire boundaries, and perform controlled recovery."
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
        <InstrumentSurface
          tone="rail"
          density="spacious"
          accentEdge
          className="inspector-empty-onboarding"
        >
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
        </InstrumentSurface>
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
                      maxLength={120}
                      onChange={(e) => setErrorCategoryDraft(e.target.value)}
                      placeholder="e.g. HTTP_503"
                    />
                    <button type="submit" className="button button-small button-outline">
                      <Filter size={13} aria-hidden="true" /> Apply
                    </button>
                  </div>
                </form>
              </div>

              <div className="inspector-filter-bars">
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

                <div
                  className="status-filter-row"
                  role="group"
                  aria-label="Filter by UTC creation window"
                >
                  {WINDOW_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className={`filter-chip ${paramWindowPreset === preset.value ? 'filter-chip--active' : ''}`}
                      aria-pressed={paramWindowPreset === preset.value}
                      onClick={() => applyWindowPreset(preset.value, preset.ms)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <form
                className="inspector-utc-range"
                onSubmit={(e) => {
                  e.preventDefault();
                  applyCustomTimeWindow();
                }}
              >
                <div className="toolbar-field">
                  <label htmlFor="insp-from">From (UTC)</label>
                  <input
                    id="insp-from"
                    type="datetime-local"
                    value={fromDraft}
                    onChange={(e) => setFromDraft(e.target.value)}
                  />
                </div>
                <div className="toolbar-field">
                  <label htmlFor="insp-to">To (UTC)</label>
                  <input
                    id="insp-to"
                    type="datetime-local"
                    value={toDraft}
                    onChange={(e) => setToDraft(e.target.value)}
                  />
                </div>
                <div className="inspector-utc-actions">
                  <button type="submit" className="button button-small button-outline">
                    Apply UTC range
                  </button>
                  {paramFrom || paramTo ? (
                    <button
                      type="button"
                      className="button button-small button-quiet"
                      onClick={() => applyWindowPreset('')}
                    >
                      Clear UTC window
                    </button>
                  ) : null}
                </div>
              </form>
              {windowError ? (
                <p className="vw-banner vw-banner--error" role="alert">
                  {windowError}
                </p>
              ) : null}
            </div>

            {deliveries.length > 0 ? (
              <div className="telemetry-strip" aria-label="Current loaded page status breakdown">
                <div className="telemetry-counts tabular-nums">
                  <TechnicalLabel tone="faint">
                    Current Page Breakdown ({deliveries.length} of max 25)
                  </TechnicalLabel>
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
                                <SignalStatus
                                  status={signalStatusForDelivery(item.status)}
                                  label={item.status}
                                  compact
                                />
                                {item.replayOfDeliveryId ? (
                                  <StatusBadge tone="neutral">REPLAY</StatusBadge>
                                ) : null}
                                <MonospaceValue
                                  as="time"
                                  dateTime={item.createdAt}
                                  tone="faint"
                                  className="stream-time"
                                >
                                  {formatUtcTimestamp(item.createdAt)}
                                </MonospaceValue>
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
                                  <span>{formatDurationMs(item.lastLatencyMs)}</span>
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
                    <TechnicalLabel tone="faint">INSPECTION MODEL</TechnicalLabel>
                    <h2 id="detail-title">Select a delivery to inspect</h2>
                    <p>
                      Choose a delivery from the stream to examine its event payload, wire dispatch
                      contract, grouped (attemptNumber, claimVersion) waterfall, replay lineage, and
                      guided recovery controls.
                    </p>
                  </div>
                ) : (
                  <div ref={detailStoryRef} className="detail-story">
                    <InstrumentSurface tone="plane" density="standard" accentEdge>
                      <div className="detail-story-header">
                        <div>
                          <TechnicalLabel tone="signal">DELIVERY RECORD</TechnicalLabel>
                          <h2 id="detail-title" className="detail-event-heading">
                            {detail.delivery.eventType}
                          </h2>
                          <div className="detail-id-row">
                            <MonospaceValue>{detail.delivery.id}</MonospaceValue>
                            <button
                              type="button"
                              className="copy-mini"
                              onClick={() => void handleCopy('id', detail.delivery.id)}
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
                            {detail.delivery.replayOfDeliveryId ? (
                              <StatusBadge tone="neutral">REPLAY CHILD</StatusBadge>
                            ) : null}
                          </div>
                        </div>
                        <SignalStatus
                          status={signalStatusForDelivery(detail.delivery.status)}
                          label={detail.delivery.status}
                        />
                      </div>

                      <div className="inspector-identity-grid overview-readout-rail">
                        <MetricReadout
                          label="Attempt Budget"
                          value={`${detail.delivery.attemptCount}/${detail.delivery.maxAttempts}`}
                          unit="claims"
                          tone={
                            detail.delivery.status === 'FAILED'
                              ? 'failed'
                              : detail.delivery.status === 'SUCCEEDED'
                                ? 'succeeded'
                                : 'neutral'
                          }
                          hint={`Created ${formatUtcTimestamp(detail.delivery.createdAt)}`}
                        />
                        <MetricReadout
                          label={
                            horizonExpired ||
                            detail.delivery.terminalReason === 'RETRY_HORIZON_EXHAUSTED'
                              ? 'Horizon Exhausted'
                              : 'Retry Horizon Deadline'
                          }
                          value={formatUtcTimestamp(detail.delivery.retryHorizonAt)}
                          tone={horizonExpired ? 'failed' : 'neutral'}
                          hint="Immutable event expiration boundary"
                        />
                        <MetricReadout
                          label="Schedule / Lease"
                          value={
                            detail.delivery.status === 'IN_FLIGHT'
                              ? formatUtcTimestamp(detail.delivery.leaseExpiresAt)
                              : detail.delivery.status === 'PENDING'
                                ? formatUtcTimestamp(detail.delivery.nextAttemptAt)
                                : formatUtcTimestamp(detail.delivery.updatedAt)
                          }
                          tone={
                            detail.delivery.status === 'IN_FLIGHT'
                              ? 'in-flight'
                              : detail.delivery.status === 'PENDING'
                                ? 'pending'
                                : 'neutral'
                          }
                          hint={
                            detail.delivery.status === 'IN_FLIGHT'
                              ? 'Active worker lease expiry'
                              : detail.delivery.status === 'PENDING'
                                ? 'Next scheduled claim time'
                                : 'Last state update (UTC)'
                          }
                        />
                        <MetricReadout
                          label="Last Attempt Signal"
                          value={
                            detail.delivery.lastStatusCode != null
                              ? `HTTP ${detail.delivery.lastStatusCode}`
                              : (detail.delivery.lastErrorCategory ?? detail.delivery.status)
                          }
                          tone={
                            detail.delivery.status === 'SUCCEEDED'
                              ? 'succeeded'
                              : detail.delivery.status === 'FAILED'
                                ? 'failed'
                                : 'neutral'
                          }
                          hint={
                            detail.delivery.lastLatencyMs != null
                              ? `Round-trip ${formatDurationMs(detail.delivery.lastLatencyMs)}`
                              : (detail.delivery.terminalReason ?? 'No HTTP status recorded')
                          }
                        />
                      </div>
                    </InstrumentSurface>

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

                    <WireDispatchPanel
                      workspaceId={selectedWorkspaceId}
                      applicationId={selectedAppId}
                      detail={detail}
                      copiedKey={copiedKey}
                      onCopy={(k, text) => void handleCopy(k, text)}
                      onSelectDelivery={selectDelivery}
                      onSessionExpired={reportExpired}
                    />

                    <ExecutionWaterfall delivery={detail.delivery} attempts={detail.attempts} />

                    <RecoveryPanel
                      detail={detail}
                      myRole={myRole}
                      canRecover={canRecover}
                      actionBusy={actionBusy}
                      horizonExpired={horizonExpired}
                      applicationEnabled={
                        applications.find((a) => a.id === selectedAppId)?.enabled ?? true
                      }
                      onRetryNow={onRetryNow}
                      onReplayDelivery={onReplayDelivery}
                      onReactivateEndpoint={onReactivateEndpoint}
                      onSelectDelivery={selectDelivery}
                    />

                    <DeliveryAuditStrip
                      workspaceId={selectedWorkspaceId}
                      applicationId={selectedAppId}
                      deliveryId={detail.delivery.id}
                      endpointId={detail.delivery.endpointId}
                      reloadTick={reloadTick}
                      onSessionExpired={reportExpired}
                    />
                  </div>
                )}
              </section>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
