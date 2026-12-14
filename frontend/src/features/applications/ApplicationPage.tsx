import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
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
import { AccessibleTabs, type AccessibleTabItem } from '../../components/ui/AccessibleTabs';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { useSession } from '../session/session-context';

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

function statusToneClass(status: string): string {
  if (status === 'ACTIVE' || status === 'SUCCEEDED') return 'status-pill status-pill--success';
  if (status === 'PAUSED' || status === 'PENDING') return 'status-pill status-pill--warning';
  if (status === 'DISABLED' || status === 'FAILED') return 'status-pill status-pill--danger';
  return 'status-pill status-pill--neutral';
}

export function ApplicationPage({ user }: { user: UserDto }) {
  const { workspaceId, applicationId } = useParams<{
    workspaceId: string;
    applicationId: string;
  }>();
  const { reportExpired } = useSession();

  const [tab, setTab] = useState<ConsoleTab>('endpoints');
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [application, setApplication] = useState<ApplicationDto | null>(null);
  const [appSummary, setAppSummary] = useState<ApplicationSummaryDto | null>(null);
  const [myRole, setMyRole] = useState<WorkspaceRole | null>(null);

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
  const [lastIngested, setLastIngested] = useState<{
    eventId: string;
    duplicate: boolean;
    firstDeliveryId: string | null;
  } | null>(null);

  const canManageEndpoints = myRole === 'OWNER' || myRole === 'MAINTAINER';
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

  async function onCreateApiKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspaceId || !applicationId) return;
    setKeyCreating(true);
    setBanner(null);
    try {
      const created = await createApiKey(workspaceId, applicationId, keyName.trim());
      setKeyName('');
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
      if (eventId) {
        try {
          const detail = await getEventDetail(workspaceId, applicationId, eventId);
          firstDeliveryId = detail.deliveries[0]?.id ?? null;
        } catch {
          // Optional enrichment for direct jump link.
        }
      }
      setLastIngested({ eventId, duplicate, firstDeliveryId });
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
        <span className="meta-pill">Role: {myRole ?? 'NONE'}</span>
      </div>

      <PageHeader
        eyebrow="APPLICATION OPERATIONS CONSOLE"
        title={application.name}
        description={`Slug "${application.slug}" — Manage outbound webhook endpoints, signing secrets, API keys, and audit history.`}
        marker="03"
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

      {banner ? (
        <div
          className={`vw-banner ${banner.kind === 'error' ? 'vw-banner--error' : 'vw-banner--success'}`}
          role={banner.kind === 'error' ? 'alert' : 'status'}
        >
          <p>{banner.text}</p>
        </div>
      ) : null}

      {appSummary ? (
        <div className="pill-row tabular-nums" aria-label="Application 24-hour telemetry">
          <StatusBadge tone="success">Active endpoints: {appSummary.activeEndpoints}</StatusBadge>
          <StatusBadge tone="warning">Paused: {appSummary.pausedEndpoints}</StatusBadge>
          <StatusBadge tone={appSummary.disabledEndpoints > 0 ? 'danger' : 'neutral'}>
            Disabled: {appSummary.disabledEndpoints}
          </StatusBadge>
          <StatusBadge tone="info">Events 24h: {appSummary.eventsLast24h}</StatusBadge>
          <StatusBadge tone="success">
            Deliveries OK 24h: {appSummary.deliveriesLast24h.succeeded}
          </StatusBadge>
          <StatusBadge tone={appSummary.deliveriesLast24h.failed > 0 ? 'danger' : 'neutral'}>
            Failed 24h: {appSummary.deliveriesLast24h.failed}
          </StatusBadge>
        </div>
      ) : null}

      <AccessibleTabs<ConsoleTab>
        label="Application console sections"
        selectedKey={tab}
        onSelectionChange={setTab}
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
                      <div className="panel console-empty">
                        <Webhook size={24} aria-hidden="true" />
                        <h2>No webhook endpoints yet</h2>
                        <p>
                          Register an HTTPS destination endpoint to start fanning out ingested
                          events and inspecting deliveries.
                        </p>
                      </div>
                    ) : (
                      <>
                        <h2 className="sr-only">Configured Endpoints</h2>
                        <ul className="endpoint-list">
                          {endpoints.map((ep) => {
                            const disableNote = describeDisableReason(ep.disabledReason);
                            const extras = extrasByEndpoint[ep.id];
                            const isExpanded = expandedEndpointId === ep.id;
                            const activeSecretCount =
                              extras?.secrets.filter((item) => item.active).length ?? 0;
                            const pingResult = pingResultsByEndpoint[ep.id];
                            const isEditing = editingEndpointId === ep.id;

                            return (
                              <li key={ep.id} className="panel endpoint-card">
                                <div className="endpoint-card-head">
                                  <div className="endpoint-card-identity">
                                    <div className="endpoint-title-line">
                                      <strong>{ep.name}</strong>
                                      <span className={statusToneClass(ep.status)}>
                                        <span className="status-dot" aria-hidden="true" />
                                        {ep.status}
                                      </span>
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
                                          disabled={pingBusyId === ep.id}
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
                                            Empty subscriptions receive all application event types
                                            (wildcard by absence).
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
                                          <p className="vw-field-help">
                                            Active secrets co-sign deliveries during key rotation
                                            overlap. At least one active secret must remain.
                                          </p>
                                          <ul className="secret-meta-list">
                                            {extras?.secrets.map((sec) => {
                                              const isLastActive =
                                                sec.active && activeSecretCount <= 1;
                                              return (
                                                <li key={sec.id} className="secret-meta-row">
                                                  <div>
                                                    <code className="tabular-nums">
                                                      v{sec.keyVersion}
                                                    </code>{' '}
                                                    <span
                                                      className={
                                                        sec.active
                                                          ? 'status-pill status-pill--success'
                                                          : 'status-pill status-pill--neutral'
                                                      }
                                                    >
                                                      {sec.active ? 'Active' : 'Retired'}
                                                    </span>
                                                    <span className="secret-meta-date tabular-nums">
                                                      Created {formatDateTime(sec.createdAt)}
                                                      {sec.retiredAt
                                                        ? ` · Retired ${formatDateTime(sec.retiredAt)}`
                                                        : ''}
                                                    </span>
                                                  </div>
                                                  {canManageEndpoints && sec.active ? (
                                                    <div className="secret-action-group">
                                                      <button
                                                        type="button"
                                                        className="button button-small button-outline"
                                                        disabled={isLastActive}
                                                        aria-describedby={
                                                          isLastActive
                                                            ? `retire-hint-${sec.id}`
                                                            : undefined
                                                        }
                                                        title={
                                                          isLastActive
                                                            ? 'Rotate to add a new secret before retiring the last active one.'
                                                            : 'Retire this signing secret'
                                                        }
                                                        onClick={() =>
                                                          void onRetireEndpointSecret(ep, sec.id)
                                                        }
                                                      >
                                                        Retire
                                                      </button>
                                                      {isLastActive ? (
                                                        <span
                                                          id={`retire-hint-${sec.id}`}
                                                          className="secret-last-active-hint"
                                                        >
                                                          Rotate first to retire
                                                        </span>
                                                      ) : null}
                                                    </div>
                                                  ) : null}
                                                </li>
                                              );
                                            })}
                                          </ul>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>

                  <section className="panel console-side-form" aria-label="Register endpoint">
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
                  </section>
                </div>
              ),
            },
            {
              id: 'events',
              label: 'Events',
              badge: eventsItems.length > 0 ? eventsItems.length : undefined,
              content: (
                <section className="panel audit-panel" aria-label="Ingested events">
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
                              {evt.deliveryCount} deliveries ({evt.failedCount} failed)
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
                </section>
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
                      <div className="panel console-empty">
                        <KeyRound size={24} aria-hidden="true" />
                        <h2>No ingestion API keys yet</h2>
                        <p>
                          Issue an application-scoped bearer key (<code>vwk_live_…</code>) to
                          authenticate <code>POST /api/v1/events</code> requests.
                        </p>
                      </div>
                    ) : (
                      <>
                        <h2 className="sr-only">Issued API Keys</h2>
                        <ul className="endpoint-list">
                          {apiKeys.map((key) => {
                            const revoked = key.revokedAt !== null;
                            return (
                              <li key={key.id} className="panel endpoint-card">
                                <div className="endpoint-card-head">
                                  <div className="endpoint-card-identity">
                                    <div className="endpoint-title-line">
                                      <strong>{key.name}</strong>
                                      <span
                                        className={
                                          revoked
                                            ? 'status-pill status-pill--danger'
                                            : 'status-pill status-pill--success'
                                        }
                                      >
                                        <span className="status-dot" aria-hidden="true" />
                                        {revoked ? 'REVOKED' : 'ACTIVE'}
                                      </span>
                                    </div>
                                    <div className="key-meta-line tabular-nums">
                                      <code>{key.prefix}…</code>
                                      <span>Created {formatDateTime(key.createdAt)}</span>
                                      <span>
                                        Last used{' '}
                                        {key.lastUsedAt ? formatDateTime(key.lastUsedAt) : 'never'}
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
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>

                  <section className="panel console-side-form" aria-label="Create API key">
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
                  </section>
                </div>
              ),
            },
            {
              id: 'audit',
              label: 'Audit Log',
              badge: `${auditItems.length}${auditHasMore ? '+' : ''}`,
              content: (
                <section className="panel audit-panel" aria-label="Audit Log">
                  <div className="audit-toolbar">
                    <div>
                      <h2>Workspace Audit History</h2>
                      <p className="vw-field-help">
                        Append-only record of operator mutations and automated <code>SYSTEM</code>{' '}
                        security or 410 disables.
                      </p>
                    </div>
                    <div className="audit-filter-group">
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
                </section>
              ),
            },
          ];

          if (canManageEndpoints) {
            items.push({
              id: 'send',
              label: 'Send Event',
              content: (
                <section className="panel send-panel" aria-label="Send Event">
                  <h2>Send Event via Ingestion API</h2>
                  <p className="vw-field-help">
                    Dispatches an authenticated bearer request directly to{' '}
                    <code>POST /api/v1/events</code> so you can inspect live fanout and recovery in
                    the Delivery Inspector.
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
                      <button type="submit" className="button button-primary" disabled={ingestBusy}>
                        <Send size={15} aria-hidden="true" />
                        {ingestBusy ? 'Ingesting…' : 'Send event'}
                      </button>
                      {lastIngested ? (
                        <Link
                          className="button button-outline"
                          to={
                            lastIngested.firstDeliveryId
                              ? `/inspector?workspaceId=${workspaceId}&applicationId=${application.id}&deliveryId=${lastIngested.firstDeliveryId}`
                              : `/inspector?workspaceId=${workspaceId}&applicationId=${application.id}`
                          }
                        >
                          <CheckCircle2 size={15} aria-hidden="true" />
                          Inspect accepted event
                        </Link>
                      ) : null}
                    </div>
                  </form>

                  <div className="security-note-strip">
                    <ShieldCheck size={16} aria-hidden="true" />
                    <span>
                      Your API key stays strictly client-side in this browser request and is never
                      persisted or logged by the SPA.
                    </span>
                  </div>
                </section>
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
            ? 'Soft-deleting an endpoint stops future fanout and worker dispatch while keeping historical delivery traces intact.'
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
