export interface EvidenceManifestProvenance {
  buildMode: 'local-checkout' | 'ci-workflow' | 'docker-build' | 'isolated-source';
  provenanceStatus: 'GIT_VERIFIED' | 'EXPLICIT_BUILD_ARG' | 'MISSING_GIT_METADATA';
  commitSha: string | null;
  commitShortSha: string | null;
  commitIso: string | null;
  workingTreeDirty: boolean | null;
  dirtyPathCount: number | null;
  ciBuildContext: { runId: string; runNumber: number | null; url: string | null } | null;
  notes: string;
}

export interface EvidenceFreshness {
  status:
    | 'CURRENT_COMMIT'
    | 'DIRTY_WORKTREE'
    | 'UNVERIFIED_CLEANLINESS'
    | 'PRIOR_COMMIT'
    | 'UNKNOWN_COMMIT';
  label: string;
  matchesCurrentHead: boolean;
}

export type ExecutionTreeState = 'CLEAN' | 'DIRTY_UNCOMMITTED_DELTA' | 'UNVERIFIED';

export interface EvidenceRecord {
  id: string;
  milestone: string;
  title: string;
  category: 'backend' | 'demo-seeder' | 'frontend' | 'e2e' | 'accessibility' | 'ci';
  environment: 'local' | 'hosted-ci';
  executionBaseCommit: string;
  executionBaseCommitShort: string;
  treeStateAtExecution: ExecutionTreeState;
  committedAsCommit?: string;
  committedAsCommitShort: string | null;
  verifiedAt: string;
  executionEnvironment: string;
  command: string;
  result: 'PASS' | 'PARTIAL' | 'BLOCKED_SANDBOX' | 'FAIL';
  sourceDocHeading: string;
  metrics: Array<{ label: string; value: string }>;
  qualifications?: string;
  ciRun?: { runNumber: number; runId: string; url: string };
  freshness: EvidenceFreshness;
}

export interface EvidenceManifest {
  schemaVersion: number;
  repository: string;
  generatedAtIso: string;
  sourceDigest: string;
  provenance: EvidenceManifestProvenance;
  toolchain: {
    frontendVersion: string;
    nodeRequirement: string;
    react: string;
    vite: string;
    typescript: string;
    playwright: string;
  };
  schemaLedger: {
    latestMigrationVersion: number;
    count: number;
    migrations: Array<{ version: number; filename: string; title: string }>;
  };
  adrLedger: {
    count: number;
    items: Array<{ id: string; file: string; status: string; decision: string }>;
  };
  ciWorkflow: {
    path: string;
    jobs: Array<{ id: string; name: string; runsOn: string }>;
  };
  productionPosture: {
    status: string;
    summary: string;
    openGates: Array<{ id: string; title: string; detail: string; sourceDoc: string }>;
  };
  knownLimitations: Array<{ id: string; area: string; statement: string }>;
  records: EvidenceRecord[];
}

/**
 * Selects the newest evidence record matching predicate by verifiedAt timestamp.
 * Ignores records with missing or unparseable timestamps without assuming array order.
 */
export function selectLatestRecord(
  records: ReadonlyArray<EvidenceRecord> | null | undefined,
  predicate: (record: EvidenceRecord) => boolean,
): EvidenceRecord | null {
  if (!Array.isArray(records) || records.length === 0) {
    return null;
  }
  let best: EvidenceRecord | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const record of records) {
    if (!record || !predicate(record)) continue;
    const parsedMs =
      typeof record.verifiedAt === 'string' ? Date.parse(record.verifiedAt) : Number.NaN;
    if (!Number.isFinite(parsedMs)) continue;
    if (parsedMs >= bestMs) {
      bestMs = parsedMs;
      best = record;
    }
  }
  return best;
}
