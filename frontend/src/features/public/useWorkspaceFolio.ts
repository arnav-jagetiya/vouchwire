import { useEffect, useState } from 'react';
import {
  listApplications,
  listDeliveries,
  listWorkspaces,
  type ApplicationDto,
  type DeliverySummaryDto,
  type WorkspaceDto,
} from '../../lib/api';
import type { LandingScenario } from './landingScenarios';

export type WorkspaceFolioState =
  | { kind: 'anonymous' }
  | { kind: 'loading' }
  | { kind: 'empty-workspace' }
  | { kind: 'empty-application'; workspace: WorkspaceDto }
  | { kind: 'empty-delivery'; workspace: WorkspaceDto; application: ApplicationDto }
  | {
      kind: 'ready';
      workspace: WorkspaceDto;
      application: ApplicationDto;
      delivery: DeliverySummaryDto;
      scenario: LandingScenario;
    }
  | { kind: 'unavailable' };

function mapDeliveryToScenario(
  delivery: DeliverySummaryDto,
  workspaceName: string,
  applicationName: string,
): LandingScenario {
  const tone: LandingScenario['tone'] =
    delivery.status === 'SUCCEEDED'
      ? 'succeeded'
      : delivery.status === 'FAILED'
        ? delivery.lastErrorCategory === 'SSRF_BLOCKED'
          ? 'danger'
          : 'warning'
        : delivery.replayOfDeliveryId
          ? 'replay'
          : 'warning';

  const statusText =
    delivery.lastStatusCode != null
      ? `HTTP ${delivery.lastStatusCode}`
      : (delivery.lastErrorCategory ?? delivery.status);
  const latencyText =
    delivery.lastLatencyMs != null
      ? `${delivery.lastLatencyMs} ms`
      : `${delivery.attemptCount}/${delivery.maxAttempts} attempts`;

  const lineageNote = delivery.childReplayDeliveryId
    ? `Replayed to child ${delivery.childReplayDeliveryId}`
    : delivery.replayOfDeliveryId
      ? `Replay child of ${delivery.replayOfDeliveryId}`
      : 'Single-delivery lineage intact';

  const scenarioId: LandingScenario['id'] =
    delivery.status === 'SUCCEEDED'
      ? 'clean'
      : delivery.lastErrorCategory === 'SSRF_BLOCKED'
        ? 'ssrf'
        : delivery.replayOfDeliveryId || delivery.childReplayDeliveryId
          ? 'replay'
          : 'backoff';

  return {
    id: scenarioId,
    index: 'LIVE',
    railLabel: delivery.eventType,
    title: delivery.eventType,
    tone,
    outcomeLabel: `${delivery.status} · ${latencyText}`,
    summary: `Latest recorded delivery in ${workspaceName} / ${applicationName}. ${lineageNote}.`,
    meta: `${delivery.eventId} -> ${delivery.id} · ${statusText}`,
    workerOwnership: `Attempt ${delivery.attemptCount} of ${delivery.maxAttempts} (${delivery.endpointStatus} endpoint).`,
    wireContractLines: [
      `Event ID: ${delivery.eventId}`,
      `Delivery ID: ${delivery.id}`,
      `Outcome: ${delivery.status} (${statusText})`,
      `Lineage: ${lineageNote}`,
    ],
  };
}

/**
 * Loads the RBAC-scoped latest delivery for authenticated visitors on `/`.
 * Never fetches payloads, secrets, or cross-tenant data, and never polls.
 */
export function useWorkspaceFolio(authenticated: boolean): WorkspaceFolioState {
  const [state, setState] = useState<WorkspaceFolioState>({ kind: 'loading' });

  useEffect(() => {
    if (!authenticated) {
      return undefined;
    }

    const controller = new AbortController();

    async function load() {
      const workspaces = await listWorkspaces(controller.signal);
      if (controller.signal.aborted) return;
      if (workspaces.length === 0) {
        setState({ kind: 'empty-workspace' });
        return;
      }

      const savedId = window.localStorage.getItem('vouchwire-workspace') ?? '';
      const workspace = workspaces.find((w) => w.id === savedId) ?? workspaces[0];
      if (!workspace) {
        setState({ kind: 'empty-workspace' });
        return;
      }

      const applications = await listApplications(workspace.id, controller.signal);
      if (controller.signal.aborted) return;
      if (applications.length === 0) {
        setState({ kind: 'empty-application', workspace });
        return;
      }

      const candidates = await Promise.all(
        applications.map(async (app) => {
          const page = await listDeliveries(workspace.id, app.id, { limit: 1 }, controller.signal);
          return { app, delivery: page.items[0] ?? null };
        }),
      );
      if (controller.signal.aborted) return;

      let newest: { app: ApplicationDto; delivery: DeliverySummaryDto } | null = null;
      let newestMs = -Infinity;
      for (const candidate of candidates) {
        if (!candidate.delivery) continue;
        const ts = Date.parse(candidate.delivery.createdAt || candidate.delivery.receivedAt);
        const score = Number.isNaN(ts) ? 0 : ts;
        if (!newest || score > newestMs) {
          newest = { app: candidate.app, delivery: candidate.delivery };
          newestMs = score;
        }
      }

      if (newest) {
        setState({
          kind: 'ready',
          workspace,
          application: newest.app,
          delivery: newest.delivery,
          scenario: mapDeliveryToScenario(newest.delivery, workspace.name, newest.app.name),
        });
        return;
      }

      const firstApp = applications[0];
      if (firstApp) {
        setState({ kind: 'empty-delivery', workspace, application: firstApp });
      }
    }

    void load().catch(() => {
      if (!controller.signal.aborted) {
        setState({ kind: 'unavailable' });
      }
    });

    return () => controller.abort();
  }, [authenticated]);

  return authenticated ? state : { kind: 'anonymous' };
}
