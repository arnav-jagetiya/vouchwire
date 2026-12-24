import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Edit3,
  Inbox,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  ApiClientError,
  addSubscription,
  batchReplayEndpointDeliveries,
  createApiKey,
  createEndpoint,
  deleteEndpoint,
  getApplicationSummary,
  getEventDetail,
  getPublicApiBaseUrl,
  ingestEvent,
  isForbidden,
  isSessionExpired,
  listApiKeys,
  listApplications,
  listAuditEvents,
  listEndpoints,
  listEndpointSecrets,
  listEvents,
  listMembers,
  listSubscriptions,
  pingEndpoint,
  removeSubscription,
  retireEndpointSecret,
  revokeApiKey,
  rotateApiKey,
  rotateEndpointSecret,
  updateEndpoint,
  updateEndpointStatus,
  type ApiKeyDto,
  type ApplicationDto,
  type ApplicationSummaryDto,
  type AuditEventDto,
  type DeliverySummaryDto,
  type DisableReason,
  type EndpointDto,
  type EndpointPingResultDto,
  type EventSummaryDto,
  type SecretMetadataDto,
  type SubscriptionDto,
  type UserDto,
  type WorkspaceRole,
} from '../../lib/api';
import { PageHeader } from '../../components/PageHeader';
import { RevealSecretModal } from '../../components/RevealSecretModal';
import { HourlyBucketsVisualization } from '../../components/telemetry/HourlyBucketsVisualization';
import { AccessibleTabs, type AccessibleTabItem } from '../../components/ui/AccessibleTabs';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { useSession } from '../session/session-context';
import { SecretOverlapTimeline } from './SecretOverlapTimeline';

type ConsoleTab = 'endpoints' | 'events' | 'keys' | 'audit' | 'send';

interface RevealState {
  title: string;
  label: string;
  secretValue: string;
  warning: string;
}

interface EndpointExtras {
  subscriptions: SubscriptionDto[];
  secrets: SecretMetadataDto[];
  loading: boolean;
  error: string | null;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeDisableReason(reason: DisableReason | null): string | null {
  if (reason === 'HTTP_410') {
    return 'Automatically disabled after receiver returned HTTP 410 Gone.';
  }
  if (reason === 'SECURITY') {
    return 'Automatically disabled by outbound SSRF security policy. Reactivating re-validates URL and DNS.';
  }
  if (reason === 'MANUAL') {
    return 'Disabled manually by a workspace maintainer or owner.';
  }
  return null;
}

function endpointSignalStatus(status: string): SignalStatusKind {
  if (status === 'ACTIVE') return 'succeeded';
  if (status === 'PAUSED') return 'pending';
  if (status === 'DISABLED') return 'failed';
  return 'abandoned';
}

export function ApplicationPage({ user }: { user: UserDto }) {
  const { workspaceId, applicationId } = useParams<{
    workspaceId: string;
    applicationId: string;
  }>();
  const { reportExpired } = useSession();

  const [myRole, setMyRole] = useState<WorkspaceRole | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const initialParamTab = searchParams.get('tab');
  const resolvedInitialTab: ConsoleTab =
    initialParamTab === 'events' ||
    initialParamTab === 'keys' ||
    initialParamTab === 'audit' ||
    initialParamTab === 'send'
      ? initialParamTab
      : 'endpoints';
  const [tabState, setTabState] = useState<ConsoleTab>(resolvedInitialTab);
  const canManageEndpoints = myRole === 'OWNER' || myRole === 'MAINTAINER';
  const tab: ConsoleTab = tabState === 'send' && myRole === 'VIEWER' ? 'endpoints' : tabState;
  const selectTab = useCallback(
    (next: ConsoleTab) => {
      setTabState(next);
      setSearchParams(
        (prev) => {
          const updated = new URLSearchParams(prev);
          if (next === 'endpoints') {
            updated.delete('tab');
          } else {
            updated.set('tab', next);
          }
          return updated;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [application, setApplication] = useState<ApplicationDto | null>(null);
  const [appSummary, setAppSummary] = useState<ApplicationSummaryDto | null>(null);

  const [endpoints, setEndpoints] = useState<EndpointDto[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyDto[]>([]);
  const [auditItems, setAuditItems] = useState<AuditEventDto[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | null>(null);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [debouncedAuditFilter, setDebouncedAuditFilter] = useState('');

  // Events browser state
  const [eventsItems, setEventsItems] = useState<EventSummaryDto[]>([]);
  const [eventsCursor, setEventsCursor] = useState<string | null>(null);
  const [eventsHasMore, setEventsHasMore] = useState(false);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsLoadingMore, setEventsLoadingMore] = useState(false);
  const [eventsSearch, setEventsSearch] = useState('');
  const [eventsDeliveredOnly, setEventsDeliveredOnly] = useState(false);

  const [banner, setBanner] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [reveal, setReveal] = useState<RevealState | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  // Endpoint creation, edit & ping state
  const [epName, setEpName] = useState('');
  const [epUrl, setEpUrl] = useState('');
  const [epCreating, setEpCreating] = useState(false);
  const [editingEndpointId, setEditingEndpointId] = useState<string | null>(null);
  const [editEpName, setEditEpName] = useState('');
  const [editEpUrl, setEditEpUrl] = useState('');
  const [editEpBusy, setEditEpBusy] = useState(false);
  const [pingBusyId, setPingBusyId] = useState<string | null>(null);
  const [pingResultsByEndpoint, setPingResultsByEndpoint] = useState<
    Record<string, EndpointPingResultDto>
  >({});

  // Confirm dialogs for destructive endpoint & API key mutations
  const [confirmAction, setConfirmAction] = useState<
    | { kind: 'delete-endpoint'; endpoint: EndpointDto }
    | { kind: 'rotate-key'; apiKey: ApiKeyDto }
    | { kind: 'revoke-key'; apiKey: ApiKeyDto }
    | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Per-endpoint expanded subscriptions & secrets
  const [expandedEndpointId, setExpandedEndpointId] = useState<string | null>(null);
  const [extrasByEndpoint, setExtrasByEndpoint] = useState<Record<string, EndpointExtras>>({});
  const [subDraftByEndpoint, setSubDraftByEndpoint] = useState<Record<string, string>>({});
  const [subBusy, setSubBusy] = useState(false);

  // API Key creation state
  const [keyName, setKeyName] = useState('');
  const [keyCreating, setKeyCreating] = useState(false);
  const [quickstartKeyName, setQuickstartKeyName] = useState('Quickstart producer');
  const [quickstartSubscriptions, setQuickstartSubscriptions] = useState<{
    key: string;
    wildcardEndpoints: number;
    eventTypes: string[];
  }>({ key: '', wildcardEndpoints: 0, eventTypes: [] });

  // Test Event ingestion form (client-side bearer call to public POST /api/v1/events)
  const [ingestBearerKey, setIngestBearerKey] = useState('');
  const [ingestEventType, setIngestEventType] = useState('order.created');
  const [ingestContentType, setIngestContentType] = useState('application/json');
  const [ingestIdempotencyKey, setIngestIdempotencyKey] = useState(
    () => `ui-${Date.now().toString(36)}`,
  );
  const [ingestPayload, setIngestPayload] = useState(
    '{\n  "type": "order.created",\n  "orderId": "ord_1001"\n}',
  );
  const [ingestBusy, setIngestBusy] = useState(false);
  const [refreshOutcomeBusy, setRefreshOutcomeBusy] = useState(false);
  const [lastIngested, setLastIngested] = useState<{
    eventId: string;
    duplicate: boolean;
    firstDeliveryId: string | null;
    deliveries: DeliverySummaryDto[];
  } | null>(null);

  const canManageKeys = myRole === 'OWNER';

  const triggerReload = useCallback(() => setReloadSeq((n) => n + 1), []);

  const handleApiError = useCallback(
    (error: unknown, fallback: string) => {
      if (isSessionExpired(error)) {
        reportExpired();
        return;
      }
      if (error instanceof ApiClientError) {
        setBanner({
          kind: 'error',
          text: error.correlationId
            ? `${error.message} (Ref: ${error.correlationId})`
            : error.message,
        });
      } else {
        setBanner({ kind: 'error', text: fallback });
      }
    },
    [reportExpired],
  );

  // Clear ephemeral bearer credentials, pending secret dialogs, and quickstart state whenever the
  // active workspace/application changes without a full reload.
  useEffect(() => {
    setIngestBearerKey('');
    setReveal(null);
    setLastIngested(null);
    setQuickstartKeyName('Quickstart producer');
    setQuickstartSubscriptions({ key: '', wildcardEndpoints: 0, eventTypes: [] });
  }, [workspaceId, applicationId]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedAuditFilter(auditActionFilter.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [auditActionFilter]);

  useEffect(() => {
    if (!workspaceId || !applicationId) return;
    window.localStorage.setItem('vouchwire-workspace', workspaceId);
    const controller = new AbortController();
    setLoading(true);
    setNotFound(false);
    setPageError(null);

    Promise.all([
      listApplications(workspaceId, controller.signal),
      listMembers(workspaceId, controller.signal),
      listEndpoints(workspaceId, applicationId, controller.signal),
      listApiKeys(workspaceId, applicationId, controller.signal),
      getApplicationSummary(workspaceId, applicationId, controller.signal).catch(() => null),
    ])
      .then(([apps, members, eps, keys, summary]) => {
        const matchedApp = apps.find((item) => item.id === applicationId) ?? null;
        if (!matchedApp) {
          setNotFound(true);
          return;
        }
        const member = members.find((m) => m.userId === user.id) ?? null;
        setApplication(matchedApp);
        setMyRole(member?.role ?? null);
        setEndpoints(eps);
        setApiKeys(keys);
        setAppSummary(summary);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        if (isForbidden(error) || (error instanceof ApiClientError && error.status === 404)) {
          setNotFound(true);
          return;
        }
        setPageError(
          error instanceof ApiClientError && error.message
            ? error.message
            : 'Application console could not be loaded.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [workspaceId, applicationId, user.id, reloadSeq, reportExpired]);

  // Separate effect for audit log filtering & pagination so typing in the filter never reloads endpoints/keys.
  useEffect(() => {
    if (!workspaceId || !applicationId) return;
    const controller = new AbortController();
    listAuditEvents(
      workspaceId,
      debouncedAuditFilter ? { action: debouncedAuditFilter, limit: 25 } : { limit: 25 },
      controller.signal,
    )
      .then((auditPage) => {
        setAuditItems(auditPage.items);
        setAuditCursor(auditPage.nextCursor);
        setAuditHasMore(auditPage.hasMore);
      })
      .catch(() => {
        // Initial load error surface handles session expiry or workspace unavailability.
      });
    return () => controller.abort();
  }, [workspaceId, applicationId, reloadSeq, debouncedAuditFilter]);

  // Load application events lazily when opening or filtering the Events tab.
  useEffect(() => {
    if (!workspaceId || !applicationId || tab !== 'events') return;
    const controller = new AbortController();
    setEventsLoading(true);
    listEvents(
      workspaceId,
      applicationId,
      {
        ...(eventsSearch.trim() ? { q: eventsSearch.trim() } : {}),
        ...(eventsDeliveredOnly ? { hasDeliveries: true } : {}),
        limit: 25,
      },
      controller.signal,
    )
      .then((page) => {
        setEventsItems(page.items);
        setEventsCursor(page.nextCursor);
        setEventsHasMore(page.hasMore);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) handleApiError(error, 'Could not load events.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setEventsLoading(false);
      });
    return () => controller.abort();
  }, [
    workspaceId,
    applicationId,
    tab,
    reloadSeq,
    eventsSearch,
    eventsDeliveredOnly,
    handleApiError,
  ]);

  // Discover active endpoints' subscribed event types when Send Event quickstart is active.
  const activeEndpointIdsKey = endpoints
    .filter((ep) => !ep.deleted && ep.status === 'ACTIVE')
    .map((ep) => ep.id)
    .join(',');

  useEffect(() => {
    if (tab !== 'send' || !workspaceId || !applicationId || !activeEndpointIdsKey) {
      return undefined;
    }
    const activeIds = activeEndpointIdsKey.split(',').slice(0, 8);
    const controller = new AbortController();
    Promise.all(
      activeIds.map(async (epId) => {
        try {
          return await listSubscriptions(workspaceId, applicationId, epId, controller.signal);
        } catch {
          return [] as SubscriptionDto[];
        }
      }),
    )
      .then((lists) => {
        if (controller.signal.aborted) return;
        let wildcards = 0;
        const typeSet = new Set<string>();
        for (const subs of lists) {
          if (subs.length === 0) {
            wildcards += 1;
          } else {
            for (const sub of subs) typeSet.add(sub.eventType);
          }
        }
        setQuickstartSubscriptions({
          key: activeEndpointIdsKey,
          wildcardEndpoints: wildcards,
          eventTypes: Array.from(typeSet).sort(),
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [tab, workspaceId, applicationId, activeEndpointIdsKey]);

  const resolvedQuickstartSubs =
    quickstartSubscriptions.key === activeEndpointIdsKey && activeEndpointIdsKey
      ? quickstartSubscriptions
      : { key: '', wildcardEndpoints: 0, eventTypes: [] };

  const loadEndpointExtras = useCallback(
    async (endpointId: string) => {
      if (!workspaceId || !applicationId) return;
      setExtrasByEndpoint((prev) => ({
        ...prev,
        [endpointId]: {
          subscriptions: prev[endpointId]?.subscriptions ?? [],
          secrets: prev[endpointId]?.secrets ?? [],
          loading: true,
          error: null,
        },
      }));
      try {
        const [subscriptions, secrets] = await Promise.all([
          listSubscriptions(workspaceId, applicationId, endpointId),
          listEndpointSecrets(workspaceId, applicationId, endpointId),
        ]);
        setExtrasByEndpoint((prev) => ({
          ...prev,
          [endpointId]: { subscriptions, secrets, loading: false, error: null },
        }));
      } catch (error) {
        if (isSessionExpired(error)) {
          reportExpired();
          return;
        }
        setExtrasByEndpoint((prev) => ({
          ...prev,
          [endpointId]: {
            subscriptions: prev[endpointId]?.subscriptions ?? [],
            secrets: prev[endpointId]?.secrets ?? [],
            loading: false,
            error:
              error instanceof ApiClientError
                ? error.message
                : 'Could not load subscriptions or signing secrets.',
          },
        }));
      }
    },
    [workspaceId, applicationId, reportExpired],
  );

  function toggleEndpointDetails(endpointId: string) {
    if (expandedEndpointId === endpointId) {
      setExpandedEndpointId(null);
      return;
    }
    setExpandedEndpointId(endpointId);
    void loadEndpointExtras(endpointId);
  }

  async function onCreateEndpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !applicationId) return;
    setEpCreating(true);
    setBanner(null);
    try {
      const created = await createEndpoint(workspaceId, applicationId, epName.trim(), epUrl.trim());
      setEpName('');
      setEpUrl('');
      setReveal({
        title: `Signing secret for ${created.endpoint.name}`,
        label: 'Standard Webhooks Secret',
        secretValue: created.signingSecret,
        warning:
          'Copy this signing secret now. Vouchwire stores only an encrypted copy for outbound signing and will not show this plaintext again.',
      });
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Endpoint could not be registered.');
    } finally {
      setEpCreating(false);
    }
  }

  async function onChangeEndpointStatus(
    ep: EndpointDto,
    nextStatus: 'ACTIVE' | 'PAUSED' | 'DISABLED',
  ) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    try {
      const updated = await updateEndpointStatus(
        workspaceId,
        applicationId,
        ep.id,
        nextStatus,
        nextStatus === 'DISABLED' ? 'MANUAL' : undefined,
      );
      setBanner({
        kind: 'success',
        text: `Endpoint "${updated.name}" is now ${updated.status}.`,
      });
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Endpoint status update failed.');
    }
  }

  async function onDeleteEndpoint(ep: EndpointDto) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    await deleteEndpoint(workspaceId, applicationId, ep.id);
    setBanner({ kind: 'success', text: `Endpoint "${ep.name}" soft-deleted.` });
    triggerReload();
  }

  async function onSaveEndpointEdit(ep: EndpointDto, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !applicationId) return;
    setEditEpBusy(true);
    setBanner(null);
    try {
      const updated = await updateEndpoint(workspaceId, applicationId, ep.id, {
        name: editEpName.trim(),
        url: editEpUrl.trim(),
      });
      setEditingEndpointId(null);
      setBanner({
        kind: 'success',
        text: `Endpoint "${updated.name}" updated cleanly.`,
      });
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Endpoint update failed.');
    } finally {
      setEditEpBusy(false);
    }
  }

  async function onPingEndpoint(ep: EndpointDto) {
    if (!workspaceId || !applicationId) return;
    setPingBusyId(ep.id);
    setBanner(null);
    try {
      const result = await pingEndpoint(workspaceId, applicationId, ep.id);
      setPingResultsByEndpoint((prev) => ({ ...prev, [ep.id]: result }));
      setBanner({
        kind: result.reachable ? 'success' : 'error',
        text: result.reachable
          ? `Ping succeeded for "${ep.name}": HTTP ${result.statusCode ?? 200} in ${result.latencyMs} ms.`
          : `Ping failed for "${ep.name}": ${result.errorCategory ?? 'UNREACHABLE'} (${result.latencyMs} ms).`,
      });
    } catch (error) {
      handleApiError(error, 'Endpoint connectivity ping failed.');
    } finally {
      setPingBusyId(null);
    }
  }

  async function onLoadMoreEvents() {
    if (!workspaceId || !applicationId || !eventsHasMore || !eventsCursor) return;
    setEventsLoadingMore(true);
    try {
      const page = await listEvents(workspaceId, applicationId, {
        ...(eventsSearch.trim() ? { q: eventsSearch.trim() } : {}),
        ...(eventsDeliveredOnly ? { hasDeliveries: true } : {}),
        cursor: eventsCursor,
        limit: 25,
      });
      setEventsItems((prev) => [...prev, ...page.items]);
      setEventsCursor(page.nextCursor);
      setEventsHasMore(page.hasMore);
    } catch (error) {
      handleApiError(error, 'Could not load older events.');
    } finally {
      setEventsLoadingMore(false);
    }
  }

  async function onBatchReplay(ep: EndpointDto) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    try {
      const result = await batchReplayEndpointDeliveries(workspaceId, applicationId, ep.id, {
        limit: 25,
      });
      setBanner({
        kind: 'success',
        text:
          `Batch replay queued ${result.replayedCount} failed delivery(ies) for "${ep.name}"` +
          (result.skippedUnavailableCount > 0
            ? ` (${result.skippedUnavailableCount} skipped due to expired retry horizon or purged payload).`
            : '.'),
      });
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Batch replay failed.');
    }
  }

  async function onAddSubscription(endpointId: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !applicationId) return;
    const draft = (subDraftByEndpoint[endpointId] ?? '').trim();
    if (!draft) return;
    setSubBusy(true);
    setBanner(null);
    try {
      await addSubscription(workspaceId, applicationId, endpointId, draft);
      setSubDraftByEndpoint((prev) => ({ ...prev, [endpointId]: '' }));
      await loadEndpointExtras(endpointId);
    } catch (error) {
      handleApiError(error, 'Could not add event subscription.');
    } finally {
      setSubBusy(false);
    }
  }

  async function onRemoveSubscription(endpointId: string, subscriptionId: string) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    try {
      await removeSubscription(workspaceId, applicationId, endpointId, subscriptionId);
      await loadEndpointExtras(endpointId);
    } catch (error) {
      handleApiError(error, 'Could not remove subscription.');
    }
  }

  async function onRotateEndpointSecret(ep: EndpointDto) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    try {
      const response = await rotateEndpointSecret(workspaceId, applicationId, ep.id);
      setReveal({
        title: `Rotated secret for ${ep.name}`,
        label: 'New Active Signing Secret',
        secretValue: response.signingSecret,
        warning:
          'Copy this rotated signing secret now. Previous unretired secrets remain active until explicitly retired for zero-downtime rollover.',
      });
      await loadEndpointExtras(ep.id);
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Could not rotate signing secret.');
    }
  }

  async function onRetireEndpointSecret(ep: EndpointDto, secretId: string) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    try {
      await retireEndpointSecret(workspaceId, applicationId, ep.id, secretId);
      setBanner({
        kind: 'success',
        text: `Signing secret retired on "${ep.name}". Future deliveries will omit its signature.`,
      });
      await loadEndpointExtras(ep.id);
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Could not retire signing secret.');
    }
  }

  async function createAndRevealApiKey(rawName: string, clearMainInput: boolean) {
    if (!workspaceId || !applicationId) return;
    setKeyCreating(true);
    setBanner(null);
    try {
      const created = await createApiKey(workspaceId, applicationId, rawName.trim());
      if (clearMainInput) {
        setKeyName('');
      }
      setIngestBearerKey(created.plaintextKey);
      setReveal({
        title: `API key: ${created.key.name}`,
        label: 'Bearer Ingestion Key',
        secretValue: created.plaintextKey,
        warning:
          'Store this bearer API key securely now. Only its prefix and cryptographic digest are kept after this dialog closes.',
      });
      triggerReload();
    } catch (error) {
      handleApiError(error, 'API key could not be created.');
    } finally {
      setKeyCreating(false);
    }
  }

  async function onCreateApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createAndRevealApiKey(keyName, true);
  }

  async function onQuickstartMintKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await createAndRevealApiKey(quickstartKeyName, false);
  }

  async function onRotateApiKey(key: ApiKeyDto) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    const rotated = await rotateApiKey(workspaceId, applicationId, key.id);
    setIngestBearerKey(rotated.plaintextKey);
    setReveal({
      title: `Rotated API key: ${rotated.key.name}`,
      label: 'Replacement Bearer Key',
      secretValue: rotated.plaintextKey,
      warning: `Previous key (${key.prefix}…) has been revoked. Copy this replacement token now; plaintext cannot be shown again.`,
    });
    triggerReload();
  }

  async function onRevokeApiKey(key: ApiKeyDto) {
    if (!workspaceId || !applicationId) return;
    setBanner(null);
    await revokeApiKey(workspaceId, applicationId, key.id);
    setBanner({ kind: 'success', text: `API key ${key.prefix}… revoked.` });
    triggerReload();
  }

  async function onExecuteConfirmAction() {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      if (confirmAction.kind === 'delete-endpoint') {
        await onDeleteEndpoint(confirmAction.endpoint);
      } else if (confirmAction.kind === 'rotate-key') {
        await onRotateApiKey(confirmAction.apiKey);
      } else if (confirmAction.kind === 'revoke-key') {
        await onRevokeApiKey(confirmAction.apiKey);
      }
      setConfirmAction(null);
    } catch (error) {
      setConfirmAction(null);
      handleApiError(error, 'Operation could not be completed.');
    } finally {
      setConfirmBusy(false);
    }
  }

  async function onLoadMoreAudit() {
    if (!workspaceId || !auditHasMore || !auditCursor) return;
    setAuditLoadingMore(true);
    try {
      const action = auditActionFilter.trim();
      const nextPage = await listAuditEvents(
        workspaceId,
        action ? { action, cursor: auditCursor, limit: 25 } : { cursor: auditCursor, limit: 25 },
      );
      setAuditItems((prev) => [...prev, ...nextPage.items]);
      setAuditCursor(nextPage.nextCursor);
      setAuditHasMore(nextPage.hasMore);
    } catch (error) {
      handleApiError(error, 'Could not load older audit events.');
    } finally {
      setAuditLoadingMore(false);
    }
  }

  async function onIngestTestEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !applicationId) return;
    setIngestBusy(true);
    setBanner(null);
    setLastIngested(null);
    try {
      const ingested = await ingestEvent({
        apiKey: ingestBearerKey,
        eventType: ingestEventType,
        contentType: ingestContentType,
        idempotencyKey: ingestIdempotencyKey,
        payloadText: ingestPayload,
      });
      const { eventId, duplicate } = ingested;
      let firstDeliveryId: string | null = null;
      let deliveries: DeliverySummaryDto[] = [];
      if (eventId) {
        try {
          const detail = await getEventDetail(workspaceId, applicationId, eventId);
          deliveries = detail.deliveries;
          firstDeliveryId = detail.deliveries[0]?.id ?? null;
        } catch {
          // Optional enrichment for direct jump link.
        }
      }
      setLastIngested({ eventId, duplicate, firstDeliveryId, deliveries });
      setIngestIdempotencyKey(`ui-${Date.now().toString(36)}`);
      setBanner({
        kind: 'success',
        text: duplicate
          ? `Idempotent duplicate accepted for event ${eventId}.`
          : `Event ${eventId} accepted and fanned out.`,
      });
      triggerReload();
    } catch (error) {
      if (isSessionExpired(error)) {
        reportExpired();
        return;
      }
      setBanner({
        kind: 'error',
        text:
          error instanceof ApiClientError && error.message
            ? error.message
            : 'Failed to send event to ingestion endpoint.',
      });
    } finally {
      setIngestBusy(false);
    }
  }

  async function refreshLastIngestedOutcome() {
    if (!workspaceId || !applicationId || !lastIngested?.eventId) return;
    setRefreshOutcomeBusy(true);
    try {
      const detail = await getEventDetail(workspaceId, applicationId, lastIngested.eventId);
      setLastIngested((prev) =>
        prev
          ? {
              ...prev,
              deliveries: detail.deliveries,
              firstDeliveryId: detail.deliveries[0]?.id ?? prev.firstDeliveryId,
            }
          : prev,
      );
      triggerReload();
    } catch (error) {
      handleApiError(error, 'Could not refresh delivery status.');
    } finally {
      setRefreshOutcomeBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="page">
        <h1 id="page-title">Application Console</h1>
        <div className="console-skeleton" role="status">
          <div className="skeleton-bar skeleton-bar--lg" />
          <div className="skeleton-bar" />
          <div className="skeleton-bar" />
        </div>
      </div>
    );
  }

  if (notFound || !application) {
    return (
      <div className="page">
        <h1 id="page-title">Application not found</h1>
        <div className="vw-empty-state">
          <h2>Application unavailable</h2>
          <p>
            This application either does not exist or belongs to another workspace you cannot
            access.
          </p>
          <Link to="/workspaces" className="button button-outline">
            Back to workspaces
          </Link>
        </div>
      </div>
    );
  }

  if (pageError) {
    return (
      <div className="page">
        <h1 id="page-title">Application Console</h1>
        <div className="vw-banner vw-banner--error" role="alert">
          <p>{pageError}</p>
          <button type="button" className="vw-button" onClick={triggerReload}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page page-console">
      <div className="console-back-row">
        <Link to={`/workspaces/${workspaceId}`} className="text-link">
          <ArrowLeft size={14} aria-hidden="true" /> Workspace
        </Link>
        <div className="console-back-badges">
          <SignalStatus
            status={application.enabled ? 'succeeded' : 'abandoned'}
            label={application.enabled ? 'Application Enabled' : 'Application Disabled'}
            compact
          />
          <span className="meta-pill">Role: {myRole ?? 'NONE'}</span>
        </div>
      </div>

      <PageHeader
        eyebrow="APPLICATION OPERATIONS CONSOLE"
        title={application.name}
        description={`Slug "${application.slug}" — Manage outbound webhook endpoints, signing secrets, API keys, and audit history.`}
        actions={
          <>
            <Link
              className="button button-primary"
              to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}`}
            >
              Open Delivery Inspector <ArrowRight size={15} aria-hidden="true" />
            </Link>
            <button type="button" className="button button-outline" onClick={triggerReload}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
          </>
        }
      />

      {!application.enabled ? (
        <div id="app-disabled-notice" className="vw-banner" role="status" aria-live="polite">
          <p>
            This application is disabled — new event ingestion, Test Ping, retry, and replay are
            paused until re-enabled in the workspace console. In-flight webhooks finish normally and
            queued pending deliveries remain preserved.
          </p>
        </div>
      ) : null}

      {banner ? (
        <div
          className={`vw-banner ${banner.kind === 'error' ? 'vw-banner--error' : 'vw-banner--success'}`}
          role={banner.kind === 'error' ? 'alert' : 'status'}
        >
          <p>{banner.text}</p>
        </div>
      ) : null}

      {appSummary ? (
        <InstrumentSurface
          as="section"
          tone="plane"
          density="standard"
          className="console-telemetry-band"
          ariaLabel="Application 24-hour telemetry"
        >
          <div className="console-readout-grid overview-readout-rail">
            <MetricReadout
              label="Active Endpoints"
              value={appSummary.activeEndpoints}
              unit={`of ${appSummary.activeEndpoints + appSummary.pausedEndpoints + appSummary.disabledEndpoints}`}
              tone={appSummary.disabledEndpoints > 0 ? 'failed' : 'succeeded'}
              hint={`${appSummary.pausedEndpoints} paused · ${appSummary.disabledEndpoints} disabled`}
            />
            <MetricReadout
              label="Events (24h)"
              value={appSummary.eventsLast24h}
              tone="signal"
              hint={
                appSummary.lastEventAt
                  ? `Last ingested ${formatDateTime(appSummary.lastEventAt)}`
                  : 'No events ingested yet'
              }
            />
            <MetricReadout
              label="Deliveries OK (24h)"
              value={appSummary.deliveriesLast24h.succeeded}
              unit={`/ ${appSummary.deliveriesLast24h.total}`}
              tone="succeeded"
              hint={`${appSummary.deliveriesLast24h.pending} pending · ${appSummary.deliveriesLast24h.inFlight} in flight`}
            />
            <MetricReadout
              label="Failed Deliveries (24h)"
              value={appSummary.deliveriesLast24h.failed}
              tone={appSummary.deliveriesLast24h.failed > 0 ? 'failed' : 'neutral'}
              hint="Trailing 24h rolling window"
            />
          </div>

          <HourlyBucketsVisualization
            title="Application 24h Delivery Activity"
            eyebrow="APPLICATION TELEMETRY"
            buckets={appSummary.hourlyBuckets24h}
            rolling24h={appSummary.deliveriesLast24h}
          />
        </InstrumentSurface>
      ) : null}

      <AccessibleTabs<ConsoleTab>
        label="Application console sections"
        selectedKey={tab}
        onSelectionChange={selectTab}
        items={(() => {
          const items: AccessibleTabItem<ConsoleTab>[] = [
            {
              id: 'endpoints',
              label: 'Endpoints',
              badge: endpoints.length,
              content: (
                <div className="console-grid">
                  <div className="console-main-stack">
                    {endpoints.length === 0 ? (
                      <InstrumentSurface tone="rail" density="standard" className="console-empty">
                        <Webhook size={24} aria-hidden="true" />
                        <h2>No webhook endpoints yet</h2>
                        <p>
                          Register an HTTPS destination endpoint to start fanning out ingested
                          events and inspecting deliveries.
                        </p>
                      </InstrumentSurface>
                    ) : (
                      <>
                        <div className="endpoint-ledger-head">
                          <h2 className="panel-title">Configured Endpoints</h2>
                          <div className="endpoint-ledger-summary tabular-nums">
                            <span className="meta-pill">{endpoints.length} total</span>
                            <span className="meta-pill">
                              {endpoints.filter((ep) => ep.status === 'ACTIVE').length} active
                            </span>
                            {endpoints.some((ep) => ep.status === 'PAUSED') ? (
                              <span className="meta-pill">
                                {endpoints.filter((ep) => ep.status === 'PAUSED').length} paused
                              </span>
                            ) : null}
                            {endpoints.some((ep) => ep.status === 'DISABLED') ? (
                              <span className="meta-pill">
                                {endpoints.filter((ep) => ep.status === 'DISABLED').length} disabled
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <ul className="endpoint-list">
                          {endpoints.map((ep) => {
                            const disableNote = describeDisableReason(ep.disabledReason);
                            const extras = extrasByEndpoint[ep.id];
                            const isExpanded = expandedEndpointId === ep.id;
                            const pingResult = pingResultsByEndpoint[ep.id];
                            const isEditing = editingEndpointId === ep.id;

                            return (
                              <li key={ep.id}>
                                <InstrumentSurface
                                  as="div"
                                  tone="plane"
                                  density="standard"
                                  interactive
                                  accentEdge
                                  className="endpoint-card"
                                >
                                  <div className="endpoint-card-head">
                                    <div className="endpoint-card-identity">
                                      <div className="endpoint-title-line">
                                        <strong>{ep.name}</strong>
                                        <SignalStatus
                                          status={endpointSignalStatus(ep.status)}
                                          label={ep.status}
                                          compact
                                        />
                                        {ep.disabledReason ? (
                                          <span className="reason-chip">{ep.disabledReason}</span>
                                        ) : null}
                                        {pingResult ? (
                                          <StatusBadge
                                            tone={pingResult.reachable ? 'success' : 'danger'}
                                          >
                                            {pingResult.reachable
                                              ? `Ping HTTP ${pingResult.statusCode ?? 200} (${pingResult.latencyMs}ms)`
                                              : `Ping ${pingResult.errorCategory ?? 'FAILED'} (${pingResult.latencyMs}ms)`}
                                          </StatusBadge>
                                        ) : null}
                                      </div>
                                      <code className="endpoint-url">{ep.url}</code>
                                    </div>

                                    <div className="endpoint-actions">
                                      <Link
                                        className="button button-small button-outline"
                                        to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&endpointId=${ep.id}`}
                                      >
                                        Deliveries
                                      </Link>
                                      <button
                                        type="button"
                                        className="button button-small button-outline"
                                        onClick={() => toggleEndpointDetails(ep.id)}
                                      >
                                        {isExpanded ? 'Hide secrets & subs' : 'Secrets & subs'}
                                      </button>

                                      {canManageEndpoints && !ep.deleted ? (
                                        <>
                                          <button
                                            type="button"
                                            className="button button-small button-outline"
                                            disabled={pingBusyId === ep.id || !application.enabled}
                                            aria-describedby={
                                              !application.enabled
                                                ? 'app-disabled-notice'
                                                : undefined
                                            }
                                            title={
                                              !application.enabled
                                                ? 'Enable application to run Test Ping'
                                                : undefined
                                            }
                                            onClick={() => void onPingEndpoint(ep)}
                                          >
                                            <Activity size={13} aria-hidden="true" />{' '}
                                            {pingBusyId === ep.id ? 'Pinging…' : 'Test Ping'}
                                          </button>
                                          <button
                                            type="button"
                                            className="button button-small button-outline"
                                            onClick={() => {
                                              setEditingEndpointId(isEditing ? null : ep.id);
                                              setEditEpName(ep.name);
                                              setEditEpUrl(ep.url);
                                            }}
                                          >
                                            <Edit3 size={13} aria-hidden="true" />{' '}
                                            {isEditing ? 'Close edit' : 'Edit'}
                                          </button>
                                          {ep.status === 'ACTIVE' ? (
                                            <button
                                              type="button"
                                              className="button button-small button-outline"
                                              onClick={() =>
                                                void onChangeEndpointStatus(ep, 'PAUSED')
                                              }
                                            >
                                              <Pause size={13} aria-hidden="true" /> Pause
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              className="button button-small button-outline"
                                              onClick={() =>
                                                void onChangeEndpointStatus(ep, 'ACTIVE')
                                              }
                                            >
                                              <Play size={13} aria-hidden="true" />{' '}
                                              {ep.disabledReason === 'SECURITY'
                                                ? 'Revalidate & Activate'
                                                : 'Activate'}
                                            </button>
                                          )}
                                          {ep.status === 'ACTIVE' ? (
                                            <button
                                              type="button"
                                              className="button button-small button-outline"
                                              onClick={() => void onBatchReplay(ep)}
                                            >
                                              <RotateCcw size={13} aria-hidden="true" /> Replay
                                              failures
                                            </button>
                                          ) : null}
                                          <button
                                            type="button"
                                            className="vw-button vw-button--danger"
                                            onClick={() =>
                                              setConfirmAction({
                                                kind: 'delete-endpoint',
                                                endpoint: ep,
                                              })
                                            }
                                          >
                                            <Trash2 size={13} aria-hidden="true" /> Delete
                                          </button>
                                        </>
                                      ) : null}
                                    </div>
                                  </div>

                                  {isEditing ? (
                                    <form
                                      className="vw-form vw-side-divider"
                                      onSubmit={(e) => void onSaveEndpointEdit(ep, e)}
                                      aria-busy={editEpBusy}
                                    >
                                      <div className="send-row">
                                        <div className="vw-field">
                                          <label htmlFor={`edit-ep-name-${ep.id}`}>
                                            Endpoint name
                                          </label>
                                          <input
                                            id={`edit-ep-name-${ep.id}`}
                                            value={editEpName}
                                            onChange={(e) => setEditEpName(e.target.value)}
                                            minLength={3}
                                            required
                                          />
                                        </div>
                                        <div className="vw-field">
                                          <label htmlFor={`edit-ep-url-${ep.id}`}>
                                            Destination URL (HTTPS only)
                                          </label>
                                          <input
                                            id={`edit-ep-url-${ep.id}`}
                                            type="url"
                                            value={editEpUrl}
                                            onChange={(e) => setEditEpUrl(e.target.value)}
                                            required
                                          />
                                        </div>
                                      </div>
                                      <div className="vw-inline-form">
                                        <button
                                          type="submit"
                                          className="button button-small button-primary"
                                          disabled={editEpBusy}
                                        >
                                          {editEpBusy ? 'Validating…' : 'Save endpoint'}
                                        </button>
                                        <button
                                          type="button"
                                          className="button button-small button-outline"
                                          onClick={() => setEditingEndpointId(null)}
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </form>
                                  ) : null}

                                  {disableNote ? (
                                    <div className="endpoint-disable-alert" role="note">
                                      <AlertTriangle size={15} aria-hidden="true" />
                                      <span>{disableNote}</span>
                                    </div>
                                  ) : null}

                                  {isExpanded ? (
                                    <div className="endpoint-drawer">
                                      {extras?.loading ? (
                                        <p className="vw-note" role="status">
                                          Loading subscriptions and signing secret metadata…
                                        </p>
                                      ) : extras?.error ? (
                                        <p className="vw-field-error" role="alert">
                                          {extras.error}
                                        </p>
                                      ) : (
                                        <div className="endpoint-drawer-grid">
                                          <div>
                                            <h3 className="drawer-subtitle">Event Subscriptions</h3>
                                            <p className="vw-field-help">
                                              Leave empty for wildcard-by-absence, or add{' '}
                                              <code>*</code> explicitly alongside or instead of
                                              named event types (for example{' '}
                                              <code>order.created</code>).
                                            </p>
                                            <ul className="subscription-pills">
                                              {extras?.subscriptions.length === 0 ? (
                                                <li className="sub-pill sub-pill--muted">
                                                  * (all events)
                                                </li>
                                              ) : (
                                                extras?.subscriptions.map((sub) => (
                                                  <li key={sub.id} className="sub-pill">
                                                    <code>{sub.eventType}</code>
                                                    {canManageEndpoints ? (
                                                      <button
                                                        type="button"
                                                        className="sub-remove"
                                                        aria-label={`Remove ${sub.eventType} subscription`}
                                                        onClick={() =>
                                                          void onRemoveSubscription(ep.id, sub.id)
                                                        }
                                                      >
                                                        ×
                                                      </button>
                                                    ) : null}
                                                  </li>
                                                ))
                                              )}
                                            </ul>

                                            {canManageEndpoints && !ep.deleted ? (
                                              <form
                                                className="vw-inline-form"
                                                onSubmit={(e) => void onAddSubscription(ep.id, e)}
                                              >
                                                <label
                                                  htmlFor={`sub-type-${ep.id}`}
                                                  className="sr-only"
                                                >
                                                  Event type
                                                </label>
                                                <input
                                                  id={`sub-type-${ep.id}`}
                                                  value={subDraftByEndpoint[ep.id] ?? ''}
                                                  onChange={(e) =>
                                                    setSubDraftByEndpoint((prev) => ({
                                                      ...prev,
                                                      [ep.id]: e.target.value,
                                                    }))
                                                  }
                                                  placeholder="order.created or *"
                                                  required
                                                />
                                                <button
                                                  type="submit"
                                                  className="button button-small button-outline"
                                                  disabled={subBusy}
                                                >
                                                  Add filter
                                                </button>
                                              </form>
                                            ) : null}
                                          </div>

                                          <div>
                                            <div className="drawer-heading-row">
                                              <h3 className="drawer-subtitle">Signing Secrets</h3>
                                              {canManageEndpoints && !ep.deleted ? (
                                                <button
                                                  type="button"
                                                  className="button button-small button-outline"
                                                  onClick={() => void onRotateEndpointSecret(ep)}
                                                >
                                                  Rotate secret
                                                </button>
                                              ) : null}
                                            </div>
                                            <SecretOverlapTimeline
                                              secrets={extras?.secrets ?? []}
                                              endpointId={ep.id}
                                              canManage={canManageEndpoints}
                                              auditEvents={auditItems}
                                              auditIncomplete={
                                                auditHasMore || debouncedAuditFilter !== ''
                                              }
                                              onRetire={(secretId) =>
                                                void onRetireEndpointSecret(ep, secretId)
                                              }
                                              formatDateTime={formatDateTime}
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  ) : null}
                                </InstrumentSurface>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>

                  <InstrumentSurface
                    as="section"
                    tone="rail"
                    density="standard"
                    accentEdge
                    className="console-side-form"
                    ariaLabel="Register endpoint"
                  >
                    <h2 className="panel-title">Register Endpoint</h2>
                    {canManageEndpoints ? (
                      <form className="vw-form" onSubmit={onCreateEndpoint} aria-busy={epCreating}>
                        <div className="vw-field">
                          <label htmlFor="ep-name">Endpoint name</label>
                          <input
                            id="ep-name"
                            value={epName}
                            onChange={(e) => setEpName(e.target.value)}
                            placeholder="Billing notifications"
                            required
                            minLength={3}
                          />
                        </div>
                        <div className="vw-field">
                          <label htmlFor="ep-url">Destination URL (HTTPS only)</label>
                          <input
                            id="ep-url"
                            type="url"
                            value={epUrl}
                            onChange={(e) => setEpUrl(e.target.value)}
                            placeholder="https://hooks.merchant.example/events"
                            required
                          />
                          <p className="vw-field-help">
                            Public port 443 HTTPS destinations only. Private, loopback, and metadata
                            IPs are rejected.
                          </p>
                        </div>
                        <button
                          type="submit"
                          className="button button-primary"
                          disabled={epCreating}
                        >
                          {epCreating ? 'Validating & creating…' : 'Create endpoint'}
                        </button>
                      </form>
                    ) : (
                      <p className="vw-note">
                        Read-only access ({myRole}): only workspace MAINTAINER or OWNER accounts can
                        register or modify webhook endpoints.
                      </p>
                    )}
                  </InstrumentSurface>
                </div>
              ),
            },
            {
              id: 'events',
              label: 'Events',
              badge: eventsItems.length > 0 ? eventsItems.length : undefined,
              content: (
                <InstrumentSurface
                  as="section"
                  tone="plane"
                  density="standard"
                  accentEdge
                  className="audit-panel"
                  ariaLabel="Ingested events"
                >
                  <div className="audit-toolbar">
                    <div>
                      <h2>Application Events</h2>
                      <p className="vw-field-help">
                        Filter ingested events by type prefix, search query, or fanout presence, and
                        jump straight into their delivery streams.
                      </p>
                    </div>
                    <div className="audit-filter-group">
                      <label htmlFor="events-search-filter" className="sr-only">
                        Search event type
                      </label>
                      <input
                        id="events-search-filter"
                        value={eventsSearch}
                        onChange={(e) => setEventsSearch(e.target.value)}
                        placeholder="Search event type (e.g. invoice)"
                      />
                      <label className="vw-confirm">
                        <input
                          type="checkbox"
                          checked={eventsDeliveredOnly}
                          onChange={(e) => setEventsDeliveredOnly(e.target.checked)}
                        />
                        Has deliveries only
                      </label>
                      {eventsSearch || eventsDeliveredOnly ? (
                        <button
                          type="button"
                          className="button button-small button-outline"
                          onClick={() => {
                            setEventsSearch('');
                            setEventsDeliveredOnly(false);
                          }}
                        >
                          Reset
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {eventsLoading ? (
                    <p className="vw-note" role="status">
                      Loading ingested events…
                    </p>
                  ) : eventsItems.length === 0 ? (
                    <div className="console-empty">
                      <Inbox size={22} aria-hidden="true" />
                      <h3>No matching events</h3>
                      <p>No ingested events matched the current filters.</p>
                    </div>
                  ) : (
                    <ul className="audit-list">
                      {eventsItems.map((evt) => (
                        <li key={evt.id} className="audit-row">
                          <div className="audit-row-top">
                            <code>{evt.eventType}</code>
                            <StatusBadge tone={evt.failedCount > 0 ? 'danger' : 'success'}>
                              {evt.deliveryCount}{' '}
                              {evt.deliveryCount === 1 ? 'delivery' : 'deliveries'} (
                              {evt.failedCount} failed)
                            </StatusBadge>
                            <span className="meta-pill tabular-nums">
                              {evt.payloadSizeBytes} B · {evt.contentType}
                            </span>
                            <span className="audit-time tabular-nums">
                              {formatDateTime(evt.receivedAt)}
                            </span>
                          </div>
                          <div className="audit-row-meta tabular-nums">
                            <span>
                              Event <code>{evt.id}</code>
                            </span>
                            <Link
                              className="button button-small button-outline"
                              to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&eventId=${evt.id}`}
                            >
                              Inspect deliveries
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {eventsHasMore ? (
                    <div className="pagination-row">
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={eventsLoadingMore}
                        onClick={() => void onLoadMoreEvents()}
                      >
                        {eventsLoadingMore ? 'Loading…' : 'Load older events'}
                      </button>
                    </div>
                  ) : null}
                </InstrumentSurface>
              ),
            },
            {
              id: 'keys',
              label: 'API Keys',
              badge: apiKeys.length,
              content: (
                <div className="console-grid">
                  <div className="console-main-stack">
                    {apiKeys.length === 0 ? (
                      <InstrumentSurface tone="rail" density="standard" className="console-empty">
                        <KeyRound size={24} aria-hidden="true" />
                        <h2>No ingestion API keys yet</h2>
                        <p>
                          Issue an application-scoped bearer key (<code>vwk_live_…</code>) to
                          authenticate <code>POST /api/v1/events</code> requests.
                        </p>
                      </InstrumentSurface>
                    ) : (
                      <>
                        <h2 className="sr-only">Issued API Keys</h2>
                        <ul className="endpoint-list">
                          {apiKeys.map((key) => {
                            const revoked = key.revokedAt !== null;
                            return (
                              <li key={key.id}>
                                <InstrumentSurface
                                  as="div"
                                  tone="plane"
                                  density="standard"
                                  accentEdge={!revoked}
                                  className="endpoint-card"
                                >
                                  <div className="endpoint-card-head">
                                    <div className="endpoint-card-identity">
                                      <div className="endpoint-title-line">
                                        <strong>{key.name}</strong>
                                        <SignalStatus
                                          status={revoked ? 'failed' : 'succeeded'}
                                          label={revoked ? 'REVOKED' : 'ACTIVE'}
                                          compact
                                        />
                                      </div>
                                      <div className="key-meta-line tabular-nums">
                                        <code>{key.prefix}…</code>
                                        <span>Created {formatDateTime(key.createdAt)}</span>
                                        <span>
                                          Last used{' '}
                                          {key.lastUsedAt
                                            ? formatDateTime(key.lastUsedAt)
                                            : 'never'}
                                        </span>
                                        {key.replacedByKeyId ? (
                                          <span>Replaced cleanly via rotation</span>
                                        ) : null}
                                      </div>
                                    </div>

                                    {canManageKeys && !revoked ? (
                                      <div className="endpoint-actions">
                                        <button
                                          type="button"
                                          className="button button-small button-outline"
                                          onClick={() =>
                                            setConfirmAction({ kind: 'rotate-key', apiKey: key })
                                          }
                                        >
                                          <RotateCcw size={13} aria-hidden="true" /> Rotate
                                        </button>
                                        <button
                                          type="button"
                                          className="vw-button vw-button--danger"
                                          onClick={() =>
                                            setConfirmAction({ kind: 'revoke-key', apiKey: key })
                                          }
                                        >
                                          Revoke
                                        </button>
                                      </div>
                                    ) : null}
                                  </div>
                                </InstrumentSurface>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>

                  <InstrumentSurface
                    as="section"
                    tone="rail"
                    density="standard"
                    accentEdge
                    className="console-side-form"
                    ariaLabel="Create API key"
                  >
                    <h2 className="panel-title">Create API Key</h2>
                    {canManageKeys ? (
                      <form className="vw-form" onSubmit={onCreateApiKey} aria-busy={keyCreating}>
                        <div className="vw-field">
                          <label htmlFor="api-key-name">Key label</label>
                          <input
                            id="api-key-name"
                            value={keyName}
                            onChange={(e) => setKeyName(e.target.value)}
                            placeholder="Production orders producer"
                            required
                            minLength={3}
                          />
                        </div>
                        <button
                          type="submit"
                          className="button button-primary"
                          disabled={keyCreating}
                        >
                          {keyCreating ? 'Issuing…' : 'Issue API key'}
                        </button>
                      </form>
                    ) : (
                      <p className="vw-note">
                        API key issuance, rotation, and revocation require workspace{' '}
                        <strong>OWNER</strong> permission.
                      </p>
                    )}
                  </InstrumentSurface>
                </div>
              ),
            },
            {
              id: 'audit',
              label: 'Audit Log',
              badge: `${auditItems.length}${auditHasMore ? '+' : ''}`,
              content: (
                <InstrumentSurface
                  as="section"
                  tone="plane"
                  density="standard"
                  accentEdge
                  className="audit-panel"
                  ariaLabel="Audit Log"
                >
                  <div className="audit-toolbar">
                    <div>
                      <h2>Workspace Audit History</h2>
                      <p className="vw-field-help">
                        Append-only record of operator mutations and automated <code>SYSTEM</code>{' '}
                        security or 410 disables.
                      </p>
                    </div>
                    <div className="audit-filter-group">
                      <div
                        className="audit-quick-chips"
                        role="group"
                        aria-label="Quick audit filters"
                      >
                        {[
                          { label: 'All', value: '' },
                          { label: 'Endpoints', value: 'endpoint.' },
                          { label: 'Secrets', value: 'endpoint.secret.' },
                          { label: 'API Keys', value: 'api_key.' },
                          { label: 'Deliveries', value: 'delivery.' },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            className={`filter-chip ${auditActionFilter === preset.value ? 'filter-chip--active' : ''}`}
                            aria-pressed={auditActionFilter === preset.value}
                            onClick={() => setAuditActionFilter(preset.value)}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                      <label htmlFor="audit-action-filter" className="sr-only">
                        Filter by action
                      </label>
                      <input
                        id="audit-action-filter"
                        value={auditActionFilter}
                        onChange={(e) => setAuditActionFilter(e.target.value)}
                        placeholder="Filter action (e.g. delivery.replayed)"
                      />
                    </div>
                  </div>

                  {auditItems.length === 0 ? (
                    <p className="vw-note">No matching audit events recorded yet.</p>
                  ) : (
                    <ul className="audit-list">
                      {auditItems.map((entry) => (
                        <li key={entry.id} className="audit-row">
                          <div className="audit-row-top">
                            <span
                              className={
                                entry.actorKind === 'SYSTEM'
                                  ? 'status-pill status-pill--warning'
                                  : 'status-pill status-pill--info'
                              }
                            >
                              {entry.actorKind}
                            </span>
                            <code>{entry.action}</code>
                            {entry.actorUsername ? <span>by @{entry.actorUsername}</span> : null}
                            <span className="audit-time tabular-nums">
                              {formatDateTime(entry.createdAt)}
                            </span>
                          </div>
                          <div className="audit-row-meta tabular-nums">
                            {entry.targetType ? (
                              <span>
                                Target: {entry.targetType} <code>{entry.targetId}</code>
                              </span>
                            ) : null}
                            {Object.keys(entry.metadata).length > 0 ? (
                              <code>{JSON.stringify(entry.metadata)}</code>
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {auditHasMore ? (
                    <div className="pagination-row">
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={auditLoadingMore}
                        onClick={() => void onLoadMoreAudit()}
                      >
                        {auditLoadingMore ? 'Loading…' : 'Load older audit events'}
                      </button>
                    </div>
                  ) : null}
                </InstrumentSurface>
              ),
            },
          ];

          if (canManageEndpoints) {
            items.push({
              id: 'send',
              label: 'Send Event',
              content: (
                <div className="send-stack">
                  <InstrumentSurface
                    as="section"
                    tone="rail"
                    density="standard"
                    accentEdge
                    className="quickstart-panel"
                    ariaLabel="First-webhook quickstart"
                  >
                    <div className="quickstart-head">
                      <div>
                        <TechnicalLabel tone="signal">FIRST-WEBHOOK ONBOARDING</TechnicalLabel>
                        <h2>Guided Live Delivery Setup</h2>
                      </div>
                      <StatusBadge tone="info">{`Role: ${myRole ?? 'MEMBER'}`}</StatusBadge>
                    </div>

                    <div className="quickstart-steps">
                      <div className="quickstart-step">
                        <TechnicalLabel tone="faint">
                          01 / DESTINATION &amp; SUBSCRIPTIONS
                        </TechnicalLabel>
                        <p className="vw-field-help">
                          {endpoints.filter((ep) => !ep.deleted && ep.status === 'ACTIVE').length >
                          0 ? (
                            <>
                              <strong>
                                {
                                  endpoints.filter((ep) => !ep.deleted && ep.status === 'ACTIVE')
                                    .length
                                }
                              </strong>{' '}
                              active endpoint(s) ready.
                              {resolvedQuickstartSubs.wildcardEndpoints > 0
                                ? ` ${resolvedQuickstartSubs.wildcardEndpoints} wildcard endpoint(s) accept any event type.`
                                : ''}
                            </>
                          ) : (
                            <>
                              No active HTTPS endpoints configured yet.{' '}
                              <button
                                type="button"
                                className="text-link"
                                onClick={() => selectTab('endpoints')}
                              >
                                Configure or activate an endpoint
                              </button>
                              .
                            </>
                          )}
                        </p>
                        {resolvedQuickstartSubs.eventTypes.length > 0 ? (
                          <div
                            className="quickstart-chip-row"
                            aria-label="Subscribed event type presets"
                          >
                            {resolvedQuickstartSubs.eventTypes.map((evtType) => (
                              <button
                                key={evtType}
                                type="button"
                                className={`filter-chip ${ingestEventType === evtType ? 'filter-chip--active' : ''}`}
                                onClick={() => {
                                  setIngestEventType(evtType);
                                  setIngestPayload(
                                    JSON.stringify(
                                      {
                                        type: evtType,
                                        source: 'console-quickstart',
                                        referenceId: `ref_${Date.now().toString(36)}`,
                                      },
                                      null,
                                      2,
                                    ),
                                  );
                                }}
                              >
                                {evtType}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>

                      <div className="quickstart-step">
                        <TechnicalLabel tone="faint">
                          02 / EPHEMERAL BEARER CREDENTIAL
                        </TechnicalLabel>
                        <p className="vw-field-help">
                          Vouchwire hashes API keys with SHA-256 and never displays stored keys
                          again ({apiKeys.filter((k) => k.revokedAt === null).length} active key(s)
                          issued).
                        </p>
                        {ingestBearerKey.trim() ? (
                          <div className="quickstart-key-ready">
                            <StatusBadge tone="success">
                              Key loaded in browser memory only
                            </StatusBadge>
                            <button
                              type="button"
                              className="button button-small button-outline"
                              onClick={() => setIngestBearerKey('')}
                            >
                              Clear from memory
                            </button>
                          </div>
                        ) : canManageKeys ? (
                          <form className="quickstart-mint-form" onSubmit={onQuickstartMintKey}>
                            <label htmlFor="quickstart-key-name" className="sr-only">
                              Quickstart API key label
                            </label>
                            <input
                              id="quickstart-key-name"
                              value={quickstartKeyName}
                              onChange={(e) => setQuickstartKeyName(e.target.value)}
                              minLength={3}
                              required
                            />
                            <button
                              type="submit"
                              className="button button-small button-primary"
                              disabled={keyCreating}
                            >
                              {keyCreating ? 'Issuing…' : 'Mint one-time key & prefill'}
                            </button>
                          </form>
                        ) : (
                          <p className="vw-note">
                            Issuing or rotating API keys requires workspace <strong>OWNER</strong>{' '}
                            permission. Paste an owner-issued <code>vwk_live_…</code> bearer key
                            below, or use <strong>Test Ping</strong> in the Endpoints tab.
                          </p>
                        )}
                      </div>
                    </div>

                    <HairlineDivider />

                    <CodeFrame
                      title="Equivalent cURL ingestion command"
                      language="bash"
                      code={`curl -X POST ${getPublicApiBaseUrl()}/events \\\n  -H "Content-Type: ${ingestContentType || 'application/json'}" \\\n  -H "Authorization: Bearer $VOUCHWIRE_API_KEY" \\\n  -H "X-Vouchwire-Event-Type: ${ingestEventType || 'order.created'}" \\\n  -H "Idempotency-Key: ${ingestIdempotencyKey}" \\\n  -d '${ingestPayload.replace(/\s+/g, ' ').trim()}'`}
                    />
                  </InstrumentSurface>

                  <InstrumentSurface
                    as="section"
                    tone="plane"
                    density="standard"
                    accentEdge
                    className="send-panel"
                    ariaLabel="Send Event"
                  >
                    <h2>Send Event via Ingestion API</h2>
                    <p className="vw-field-help">
                      Dispatches an authenticated bearer request directly to{' '}
                      <code>POST /api/v1/events</code> so you can inspect live fanout and recovery
                      in the Delivery Inspector.
                    </p>

                    <form
                      className="vw-form send-form"
                      onSubmit={onIngestTestEvent}
                      aria-busy={ingestBusy}
                    >
                      <div className="send-row">
                        <div className="vw-field">
                          <label htmlFor="ingest-key">Bearer API Key (vwk_live_…)</label>
                          <input
                            id="ingest-key"
                            type="password"
                            value={ingestBearerKey}
                            onChange={(e) => setIngestBearerKey(e.target.value)}
                            placeholder="Paste API key from API Keys tab"
                            required
                          />
                        </div>
                        <div className="vw-field">
                          <label htmlFor="ingest-idem">Idempotency-Key</label>
                          <input
                            id="ingest-idem"
                            value={ingestIdempotencyKey}
                            onChange={(e) => setIngestIdempotencyKey(e.target.value)}
                            required
                          />
                        </div>
                      </div>

                      <div className="send-row">
                        <div className="vw-field">
                          <label htmlFor="ingest-type">X-Vouchwire-Event-Type</label>
                          <input
                            id="ingest-type"
                            value={ingestEventType}
                            onChange={(e) => setIngestEventType(e.target.value)}
                            required
                          />
                        </div>
                        <div className="vw-field">
                          <label htmlFor="ingest-ct">Content-Type</label>
                          <input
                            id="ingest-ct"
                            value={ingestContentType}
                            onChange={(e) => setIngestContentType(e.target.value)}
                            required
                          />
                        </div>
                      </div>

                      <div className="vw-field">
                        <label htmlFor="ingest-body">Payload</label>
                        <textarea
                          id="ingest-body"
                          className="payload-textarea"
                          rows={6}
                          value={ingestPayload}
                          onChange={(e) => setIngestPayload(e.target.value)}
                          required
                        />
                      </div>

                      <div className="send-actions">
                        <button
                          type="submit"
                          className="button button-primary"
                          disabled={ingestBusy || !application.enabled}
                          aria-describedby={
                            !application.enabled ? 'app-disabled-notice' : undefined
                          }
                        >
                          <Send size={15} aria-hidden="true" />
                          {ingestBusy ? 'Ingesting…' : 'Send event'}
                        </button>
                        {lastIngested ? (
                          <>
                            <button
                              type="button"
                              className="button button-outline"
                              disabled={refreshOutcomeBusy}
                              onClick={() => void refreshLastIngestedOutcome()}
                            >
                              <RefreshCw size={14} aria-hidden="true" />
                              {refreshOutcomeBusy ? 'Refreshing…' : 'Refresh outcome'}
                            </button>
                            <Link
                              className="button button-outline"
                              to={
                                lastIngested.firstDeliveryId
                                  ? `/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&deliveryId=${lastIngested.firstDeliveryId}`
                                  : `/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&eventId=${lastIngested.eventId}`
                              }
                            >
                              <CheckCircle2 size={15} aria-hidden="true" />
                              Inspect accepted event
                            </Link>
                          </>
                        ) : null}
                      </div>
                    </form>

                    {lastIngested && lastIngested.deliveries.length > 0 ? (
                      <div className="quickstart-deliveries" aria-label="Fanned-out deliveries">
                        <TechnicalLabel tone="faint">
                          LIVE FANOUT DELIVERIES ({lastIngested.deliveries.length})
                        </TechnicalLabel>
                        <ul className="overview-ws-list">
                          {lastIngested.deliveries.map((del) => (
                            <li key={del.id} className="overview-ws-item">
                              <div>
                                <code>{del.id}</code>{' '}
                                <span className="vw-ws-meta">
                                  Attempt {del.attemptCount}/{del.maxAttempts}
                                  {del.lastStatusCode ? ` · HTTP ${del.lastStatusCode}` : ''}
                                </span>
                              </div>
                              <div className="overview-ws-links">
                                <StatusBadge
                                  tone={
                                    del.status === 'SUCCEEDED'
                                      ? 'success'
                                      : del.status === 'FAILED'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {del.status}
                                </StatusBadge>
                                <Link
                                  className="button button-small button-outline"
                                  to={`/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&deliveryId=${del.id}`}
                                >
                                  Inspect
                                </Link>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="security-note-strip">
                      <ShieldCheck size={16} aria-hidden="true" />
                      <span>
                        Your API key stays strictly client-side in this browser request and is never
                        persisted to localStorage, sessionStorage, URLs, or SPA logs.
                      </span>
                    </div>
                  </InstrumentSurface>
                </div>
              ),
            });
          }
          return items;
        })()}
      />

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.kind === 'delete-endpoint'
            ? `Delete endpoint “${confirmAction.endpoint.name}”?`
            : confirmAction?.kind === 'rotate-key'
              ? `Rotate API key “${confirmAction.apiKey.name}”?`
              : confirmAction?.kind === 'revoke-key'
                ? `Revoke API key “${confirmAction.apiKey.name}”?`
                : 'Confirm action'
        }
        description={
          confirmAction?.kind === 'delete-endpoint'
            ? 'Soft-deleting an endpoint stops future fanout and worker claims, immediately marks queued PENDING deliveries FAILED (ENDPOINT_DELETED), and keeps immutable attempt and audit history intact.'
            : confirmAction?.kind === 'rotate-key'
              ? 'Rotating issues a replacement key and immediately revokes the previous prefix.'
              : 'Revoking an API key immediately stops ingestion requests signed with it.'
        }
        confirmLabel={
          confirmAction?.kind === 'delete-endpoint'
            ? 'Delete endpoint'
            : confirmAction?.kind === 'rotate-key'
              ? 'Rotate key'
              : 'Revoke key'
        }
        busy={confirmBusy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => void onExecuteConfirmAction()}
      />

      <RevealSecretModal
        open={reveal !== null}
        title={reveal?.title ?? ''}
        label={reveal?.label ?? ''}
        secretValue={reveal?.secretValue ?? ''}
        warning={reveal?.warning ?? ''}
        onClose={() => setReveal(null)}
      />
    </div>
  );
}
