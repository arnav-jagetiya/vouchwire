import type { DeliveryAttemptDto, DeliverySummaryDto } from '../../lib/api';

export type ClaimResolutionKind =
  'succeeded' | 'failed' | 'abandoned' | 'late' | 'in-flight' | 'unrecorded';

export interface ClaimOwnershipGroup {
  key: string;
  attemptNumber: number;
  claimVersion: number;
  claimedAt: string;
  settledAt: string | null;
  resolution: ClaimResolutionKind;
  resolutionLabel: string;
  detailText: string;
  statusCode: number | null;
  latencyMs: number | null;
  errorCategory: string | null;
  leaseExpiresAt: string | null;
  claimRow: DeliveryAttemptDto | null;
  abandonedRow: DeliveryAttemptDto | null;
  lateSendRow: DeliveryAttemptDto | null;
  terminalRow: DeliveryAttemptDto | null;
  hasMissingOutcome: boolean;
  startPct: number;
  widthPct: number;
}

export interface AttemptWaterfallAnalysis {
  groups: ClaimOwnershipGroup[];
  inconsistencies: string[];
  spanStartIso: string | null;
  spanEndIso: string | null;
  spanMs: number;
}

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('.000Z', 'Z');
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—';
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return `${seconds.toFixed(seconds >= 10 ? 1 : 2)} s`;
}

export function computeUtcWindowBounds(durationMs: number): { fromIso: string; toIso: string } {
  const nowMs = Date.now();
  return {
    fromIso: new Date(nowMs - durationMs).toISOString().replace('.000Z', 'Z'),
    toIso: new Date(nowMs).toISOString().replace('.000Z', 'Z'),
  };
}

/**
 * Groups append-only attempt records deterministically by `(attemptNumber, claimVersion)`
 * ownership identity per ADR-0007 / V7 invariants, surfacing anomalies and missing outcomes
 * without fabricating crash explanations or unpersisted sub-phase timings.
 */
export function analyzeAttemptHistory(
  attempts: DeliveryAttemptDto[],
  delivery: DeliverySummaryDto,
): AttemptWaterfallAnalysis {
  if (attempts.length === 0) {
    return { groups: [], inconsistencies: [], spanStartIso: null, spanEndIso: null, spanMs: 0 };
  }

  const inconsistencies: string[] = [];
  const attemptByClaimVersion = new Map<number, Set<number>>();
  const groupedMap = new Map<string, DeliveryAttemptDto[]>();

  for (const row of attempts) {
    if (!Number.isInteger(row.attemptNumber) || row.attemptNumber < 1) {
      inconsistencies.push(
        `Record ${row.id.slice(0, 8)} carries an invalid attemptNumber (${String(row.attemptNumber)}).`,
      );
    }
    if (!Number.isInteger(row.claimVersion) || row.claimVersion < 1) {
      inconsistencies.push(
        `Record ${row.id.slice(0, 8)} carries an invalid claimVersion (${String(row.claimVersion)}).`,
      );
    }

    const versionSet = attemptByClaimVersion.get(row.claimVersion) ?? new Set<number>();
    versionSet.add(row.attemptNumber);
    attemptByClaimVersion.set(row.claimVersion, versionSet);

    const claimedMs = Date.parse(row.claimedAt);
    if (Number.isNaN(claimedMs)) {
      inconsistencies.push(
        `Attempt #${row.attemptNumber} (v${row.claimVersion}) has an unparseable claimedAt timestamp.`,
      );
    }
    if (row.finishedAt !== null) {
      const finishedMs = Date.parse(row.finishedAt);
      if (Number.isNaN(finishedMs) || (!Number.isNaN(claimedMs) && finishedMs < claimedMs)) {
        inconsistencies.push(
          `Attempt #${row.attemptNumber} (v${row.claimVersion}) finishedAt precedes or invalidates claimedAt.`,
        );
      }
    }

    const key = `${row.attemptNumber}:${row.claimVersion}`;
    const bucket = groupedMap.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      groupedMap.set(key, [row]);
    }
  }

  for (const [claimVersion, attemptNums] of attemptByClaimVersion.entries()) {
    if (attemptNums.size > 1) {
      inconsistencies.push(
        `Inconsistent ownership records: claimVersion v${claimVersion} spans multiple attempt numbers (${[...attemptNums].sort((a, b) => a - b).join(', ')}).`,
      );
    }
  }

  const sortedEntries = [...groupedMap.entries()].sort(([, aRows], [, bRows]) => {
    const a = aRows[0]!;
    const b = bRows[0]!;
    if (a.attemptNumber !== b.attemptNumber) return a.attemptNumber - b.attemptNumber;
    return a.claimVersion - b.claimVersion;
  });

  const preliminary = sortedEntries.map(([key, rows], index) => {
    const first = rows[0]!;
    const claimRow = rows.find((r) => r.outcome === 'CLAIM_RESULT') ?? null;
    const succeededRow = rows.find((r) => r.outcome === 'SUCCEEDED') ?? null;
    const failedRow = rows.find((r) => r.outcome === 'FAILED') ?? null;
    const abandonedRow = rows.find((r) => r.outcome === 'ABANDONED') ?? null;
    const lateSendRow = rows.find((r) => r.outcome === 'LATE_SEND') ?? null;
    const terminalRow = succeededRow ?? failedRow;

    if (!claimRow) {
      inconsistencies.push(
        `Attempt #${first.attemptNumber} (v${first.claimVersion}) is missing its CLAIM_RESULT ownership record.`,
      );
    }

    const claimedAt = claimRow?.claimedAt ?? first.claimedAt;
    const isLatestGroup = index === sortedEntries.length - 1;
    const isCurrentActiveInFlight =
      delivery.status === 'IN_FLIGHT' &&
      isLatestGroup &&
      first.attemptNumber === delivery.attemptCount;

    let resolution: ClaimResolutionKind;
    let resolutionLabel: string;
    let detailText: string;
    let settledAt: string | null = null;
    let statusCode: number | null = null;
    let latencyMs: number | null = null;
    let errorCategory: string | null = null;
    let hasMissingOutcome = false;

    if (terminalRow) {
      settledAt = terminalRow.finishedAt ?? terminalRow.createdAt;
      statusCode = terminalRow.statusCode;
      latencyMs = terminalRow.latencyMs;
      errorCategory = terminalRow.errorCategory;
      if (terminalRow.outcome === 'SUCCEEDED') {
        resolution = 'succeeded';
        resolutionLabel = `Delivered · HTTP ${statusCode ?? 200}`;
        detailText = `Receiver acknowledged attempt #${first.attemptNumber} (v${first.claimVersion}) in ${formatDurationMs(latencyMs)}.`;
      } else {
        resolution = 'failed';
        resolutionLabel = `Failed · ${statusCode ? `HTTP ${statusCode}` : (errorCategory ?? 'ERROR')}`;
        detailText = `${errorCategory ?? 'Attempt failed'}${latencyMs != null ? ` after ${formatDurationMs(latencyMs)}` : ''}.`;
      }
    } else if (abandonedRow) {
      resolution = 'abandoned';
      settledAt = abandonedRow.finishedAt ?? abandonedRow.createdAt;
      statusCode = lateSendRow?.statusCode ?? null;
      latencyMs = lateSendRow?.latencyMs ?? null;
      errorCategory = lateSendRow?.errorCategory ?? abandonedRow.errorCategory ?? 'LEASE_EXPIRED';
      resolutionLabel = lateSendRow
        ? 'Abandoned Lease + Fenced Late Send'
        : `Abandoned Lease · Attempt #${first.attemptNumber} (v${first.claimVersion})`;
      detailText = lateSendRow
        ? `Reaper marked expired lease ABANDONED; stale worker later reported ${lateSendRow.statusCode ? `HTTP ${lateSendRow.statusCode}` : (lateSendRow.errorCategory ?? 'LATE_SEND')} (${formatDurationMs(lateSendRow.latencyMs)}) and was fenced from mutating state.`
        : 'Worker lease expired before completion; reaper reclaimed ownership and preserved history.';
    } else if (lateSendRow) {
      resolution = 'late';
      settledAt = lateSendRow.finishedAt ?? lateSendRow.createdAt;
      statusCode = lateSendRow.statusCode;
      latencyMs = lateSendRow.latencyMs;
      errorCategory = lateSendRow.errorCategory;
      resolutionLabel = `Fenced Late Send · ${statusCode ? `HTTP ${statusCode}` : (errorCategory ?? 'LATE_SEND')}`;
      detailText = `Stale worker reported after lease loss (${formatDurationMs(latencyMs)}) without mutating delivery state.`;
    } else if (isCurrentActiveInFlight) {
      resolution = 'in-flight';
      resolutionLabel = `Active Lease · Holding v${first.claimVersion}`;
      detailText = delivery.leaseExpiresAt
        ? `Worker currently holds lease until ${formatUtcTimestamp(delivery.leaseExpiresAt)}.`
        : 'Worker holds active lease; execution in progress.';
    } else {
      resolution = 'unrecorded';
      hasMissingOutcome = true;
      resolutionLabel = 'Outcome Unrecorded';
      detailText =
        'CLAIM_RESULT is persisted, but no terminal (SUCCEEDED/FAILED) or ABANDONED record exists for this superseded ownership span.';
    }

    const startMs = Date.parse(claimedAt);
    const leaseMs =
      resolution === 'in-flight' && delivery.leaseExpiresAt
        ? Date.parse(delivery.leaseExpiresAt)
        : NaN;
    const endIso = settledAt ?? (resolution === 'in-flight' ? delivery.leaseExpiresAt : null);
    let endMs = endIso ? Date.parse(endIso) : NaN;
    if (Number.isNaN(endMs) || endMs < startMs) {
      endMs = !Number.isNaN(leaseMs) ? leaseMs : startMs + Math.max(0, latencyMs ?? 0);
    }

    return {
      key,
      attemptNumber: first.attemptNumber,
      claimVersion: first.claimVersion,
      claimedAt,
      settledAt,
      resolution,
      resolutionLabel,
      detailText,
      statusCode,
      latencyMs,
      errorCategory,
      leaseExpiresAt: resolution === 'in-flight' ? delivery.leaseExpiresAt : null,
      claimRow,
      abandonedRow,
      lateSendRow,
      terminalRow,
      hasMissingOutcome,
      startMs,
      endMs,
    };
  });

  const validStarts = preliminary.map((g) => g.startMs).filter((n) => !Number.isNaN(n));
  const validEnds = preliminary.map((g) => g.endMs).filter((n) => !Number.isNaN(n));
  const minMs = validStarts.length > 0 ? Math.min(...validStarts) : 0;
  const maxMs = validEnds.length > 0 ? Math.max(...validEnds) : minMs;
  const spanMs = Math.max(100, maxMs - minMs);

  const groups: ClaimOwnershipGroup[] = preliminary.map(({ startMs, endMs, ...rest }) => {
    const safeStart = Number.isNaN(startMs) ? minMs : startMs;
    const safeEnd = Number.isNaN(endMs) ? safeStart : Math.max(safeStart, endMs);
    const rawLeft = ((safeStart - minMs) / spanMs) * 100;
    const rawWidth = Math.max(4, ((safeEnd - safeStart) / spanMs) * 100);
    const left = Math.min(96, Math.max(0, rawLeft));
    const width = Math.min(100 - left, rawWidth);
    return {
      ...rest,
      startPct: Number(left.toFixed(2)),
      widthPct: Number(width.toFixed(2)),
    };
  });

  return {
    groups,
    inconsistencies,
    spanStartIso: validStarts.length > 0 ? formatUtcTimestamp(new Date(minMs).toISOString()) : null,
    spanEndIso: validEnds.length > 0 ? formatUtcTimestamp(new Date(maxMs).toISOString()) : null,
    spanMs: maxMs - minMs,
  };
}
