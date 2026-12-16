/**
 * Deterministic, fail-closed build-time Evidence Manifest generator for Vouchwire.
 *
 * Parses structured verification records from docs/quality/evidence-manifest.source.json and
 * validates cross-references against docs/quality/verification.md, Flyway V*.sql migrations,
 * docs/architecture/adr/README.md, docs/security/threat-model.md, .github/workflows/ci.yml,
 * and frontend/package.json.
 *
 * Also supports Docker builds where .git/ is intentionally excluded: explicit build args
 * (VOUCHWIRE_GIT_SHA, VOUCHWIRE_GIT_COMMIT_ISO, VOUCHWIRE_GIT_DIRTY) or CI env vars
 * populate commit provenance cleanly; missing metadata is surfaced explicitly as
 * MISSING_GIT_METADATA rather than fabricated.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SHA_40_RE = /^[0-9a-f]{40}$/i;
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const VALID_ENVIRONMENTS = new Set(['local', 'hosted-ci']);
const VALID_CATEGORIES = new Set([
  'backend',
  'demo-seeder',
  'frontend',
  'e2e',
  'accessibility',
  'ci',
]);
const VALID_RESULTS = new Set(['PASS', 'PARTIAL', 'BLOCKED_SANDBOX', 'FAIL']);
const VALID_TREE_STATES = new Set(['CLEAN', 'DIRTY_UNCOMMITTED_DELTA', 'UNVERIFIED']);

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(`Evidence manifest validation failed: ${message}`);
  }
}

function readUtf8Required(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Evidence manifest validation failed: missing ${label} at ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function parseMarkdownHeadings(markdown) {
  const headings = new Set();
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (match) {
      headings.add(match[1].trim());
    }
  }
  return headings;
}

export function parseMigrationsDirectory(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Evidence manifest validation failed: missing migrations dir ${migrationsDir}`);
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^V\d+__.+\.sql$/.test(name));

  assertCondition(files.length > 0, `no V*.sql files found in ${migrationsDir}`);

  const parsed = files.map((filename) => {
    const match = filename.match(/^V(\d+)__(.+)\.sql$/);
    assertCondition(match !== null, `unexpected migration filename format: ${filename}`);
    const version = Number.parseInt(match[1], 10);
    const title = match[2].replaceAll('_', ' ');
    return { version, filename, title };
  });

  parsed.sort((a, b) => a.version - b.version);

  for (let i = 0; i < parsed.length; i++) {
    const expected = i + 1;
    assertCondition(
      parsed[i].version === expected,
      `non-contiguous Flyway migration sequence: expected V${expected} but found V${parsed[i].version}`,
    );
  }
  return parsed;
}

export function parseAdrIndex(adrReadmeMarkdown) {
  const adrs = [];
  for (const line of adrReadmeMarkdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue;
    const match = line.match(
      /^\|\s*\[(ADR-\d{4})\]\(([^)]+\.md)\)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/,
    );
    if (match) {
      adrs.push({
        id: match[1].trim(),
        file: match[2].trim(),
        status: match[3].trim(),
        decision: match[4].trim(),
      });
    } else if (/ADR-\d{4}/.test(line)) {
      throw new Error(`Evidence manifest validation failed: malformed ADR index row: ${line}`);
    }
  }
  assertCondition(adrs.length >= 1, 'no ADR rows parsed from docs/architecture/adr/README.md');
  return adrs;
}

export function parseCiJobs(ciWorkflowYaml) {
  const jobs = [];
  const lines = ciWorkflowYaml.split(/\r?\n/);
  let inJobs = false;
  let currentJob = null;

  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (inJobs && /^\S/.test(line) && !line.startsWith('#')) {
      break;
    }
    if (!inJobs) continue;

    const jobMatch = line.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
    if (jobMatch) {
      if (currentJob) jobs.push(currentJob);
      currentJob = { id: jobMatch[1], name: jobMatch[1], runsOn: 'unknown' };
      continue;
    }
    if (currentJob) {
      const nameMatch = line.match(/^    name:\s*(.+?)\s*$/);
      if (nameMatch) {
        currentJob.name = nameMatch[1].replace(/^['"]|['"]$/g, '');
      }
      const runsMatch = line.match(/^    runs-on:\s*(.+?)\s*$/);
      if (runsMatch) {
        currentJob.runsOn = runsMatch[1].replace(/^['"]|['"]$/g, '');
      }
    }
  }
  if (currentJob) jobs.push(currentJob);

  assertCondition(jobs.length >= 1, 'no CI jobs parsed from .github/workflows/ci.yml');
  return jobs;
}

function validateStructuredSource(rawJson, verificationHeadings, threatModelContent) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Evidence manifest validation failed: invalid JSON (${err.message})`);
  }

  assertCondition(parsed && typeof parsed === 'object', 'root must be a JSON object');
  assertCondition(parsed.schemaVersion === 1, `unsupported schemaVersion: ${parsed.schemaVersion}`);
  assertCondition(
    typeof parsed.repository === 'string' && parsed.repository.includes('/'),
    'repository slug must be owner/repo',
  );
  assertCondition(
    parsed.productionPosture &&
      typeof parsed.productionPosture.status === 'string' &&
      typeof parsed.productionPosture.summary === 'string' &&
      Array.isArray(parsed.productionPosture.openGates) &&
      parsed.productionPosture.openGates.length > 0,
    'productionPosture.openGates must be a non-empty array',
  );
  assertCondition(
    Array.isArray(parsed.knownLimitations) && parsed.knownLimitations.length > 0,
    'knownLimitations must be a non-empty array',
  );
  assertCondition(
    Array.isArray(parsed.records) && parsed.records.length > 0,
    'records must be a non-empty array',
  );

  for (const gate of parsed.productionPosture.openGates) {
    assertCondition(
      gate.id && gate.title && gate.detail && gate.sourceDoc,
      `openGate missing required fields: ${JSON.stringify(gate)}`,
    );
  }
  // Confirm threat-model still mentions the egress gate / deferred hardening identifiers
  assertCondition(
    threatModelContent.includes('NetworkPolicy') && threatModelContent.includes('NX-DEF-007'),
    'docs/security/threat-model.md is missing expected deployment gate anchors (NetworkPolicy / NX-DEF-007)',
  );

  const seenIds = new Set();
  for (const rec of parsed.records) {
    assertCondition(typeof rec.id === 'string' && rec.id.length > 0, 'record.id missing');
    assertCondition(!seenIds.has(rec.id), `duplicate verification record id: ${rec.id}`);
    seenIds.add(rec.id);
    assertCondition(
      typeof rec.milestone === 'string' && rec.milestone.trim().length > 0,
      `record ${rec.id} missing milestone`,
    );
    assertCondition(
      typeof rec.title === 'string' && rec.title.trim().length > 0,
      `record ${rec.id} missing title`,
    );
    assertCondition(
      VALID_CATEGORIES.has(rec.category),
      `record ${rec.id} has unsupported category: ${rec.category}`,
    );
    assertCondition(
      VALID_ENVIRONMENTS.has(rec.environment),
      `record ${rec.id} has unsupported environment: ${rec.environment}`,
    );
    assertCondition(
      typeof rec.executionBaseCommit === 'string' && SHA_40_RE.test(rec.executionBaseCommit),
      `record ${rec.id} has invalid 40-char executionBaseCommit: ${rec.executionBaseCommit}`,
    );
    assertCondition(
      typeof rec.treeStateAtExecution === 'string' && VALID_TREE_STATES.has(rec.treeStateAtExecution),
      `record ${rec.id} has invalid treeStateAtExecution: ${rec.treeStateAtExecution}`,
    );
    if (rec.committedAsCommit !== undefined && rec.committedAsCommit !== null) {
      assertCondition(
        typeof rec.committedAsCommit === 'string' && SHA_40_RE.test(rec.committedAsCommit),
        `record ${rec.id} has invalid 40-char committedAsCommit: ${rec.committedAsCommit}`,
      );
      if (rec.treeStateAtExecution === 'DIRTY_UNCOMMITTED_DELTA') {
        assertCondition(
          rec.committedAsCommit.toLowerCase() !== rec.executionBaseCommit.toLowerCase(),
          `record ${rec.id} cannot claim DIRTY_UNCOMMITTED_DELTA committedAsCommit equals executionBaseCommit`,
        );
      }
    }
    assertCondition(
      typeof rec.verifiedAt === 'string' && ISO_TS_RE.test(rec.verifiedAt),
      `record ${rec.id} has invalid ISO verifiedAt timestamp: ${rec.verifiedAt}`,
    );
    assertCondition(
      VALID_RESULTS.has(rec.result),
      `record ${rec.id} has unsupported result: ${rec.result}`,
    );
    assertCondition(
      typeof rec.executionEnvironment === 'string' && rec.executionEnvironment.length > 0,
      `record ${rec.id} missing executionEnvironment`,
    );
    assertCondition(
      typeof rec.command === 'string' && rec.command.length > 0,
      `record ${rec.id} missing command`,
    );
    assertCondition(
      typeof rec.sourceDocHeading === 'string' &&
        verificationHeadings.has(rec.sourceDocHeading.trim()),
      `record ${rec.id} references missing heading in docs/quality/verification.md: "${rec.sourceDocHeading}"`,
    );
    assertCondition(
      Array.isArray(rec.metrics) && rec.metrics.length > 0,
      `record ${rec.id} metrics must be a non-empty array`,
    );
    for (const metric of rec.metrics) {
      assertCondition(
        metric &&
          typeof metric.label === 'string' &&
          metric.label.trim().length > 0 &&
          typeof metric.value === 'string' &&
          metric.value.trim().length > 0,
        `record ${rec.id} has malformed metric entry: ${JSON.stringify(metric)}`,
      );
    }
    if (rec.environment === 'hosted-ci') {
      assertCondition(
        rec.ciRun &&
          typeof rec.ciRun.runNumber === 'number' &&
          typeof rec.ciRun.runId === 'string' &&
          typeof rec.ciRun.url === 'string' &&
          rec.ciRun.url.startsWith('https://'),
        `record ${rec.id} is hosted-ci and requires valid ciRun metadata`,
      );
    }
  }

  return parsed;
}

export function resolveBuildProvenance(repoRoot, env = process.env) {
  const hasGitDir = fs.existsSync(path.join(repoRoot, '.git'));
  const ciRunId = env.GITHUB_RUN_ID ? env.GITHUB_RUN_ID.trim() : null;
  const ciRunNumber = env.GITHUB_RUN_NUMBER ? Number.parseInt(env.GITHUB_RUN_NUMBER, 10) : null;
  const ciUrl =
    ciRunId && env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY
      ? `${env.GITHUB_SERVER_URL.replace(/\/$/, '')}/${env.GITHUB_REPOSITORY}/actions/runs/${ciRunId}`
      : null;

  if (hasGitDir) {
    try {
      const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim();
      const commitShortSha = commitSha.slice(0, 8);
      const commitIso = execFileSync('git', ['show', '-s', '--format=%cI', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim();
      const statusOut = execFileSync('git', ['status', '--short'], {
        cwd: repoRoot,
        encoding: 'utf8',
      }).trim();
      const dirtyPaths = statusOut ? statusOut.split(/\r?\n/).filter(Boolean) : [];

      return {
        buildMode: ciRunId ? 'ci-workflow' : 'local-checkout',
        provenanceStatus: 'GIT_VERIFIED',
        commitSha,
        commitShortSha,
        commitIso,
        workingTreeDirty: dirtyPaths.length > 0,
        dirtyPathCount: dirtyPaths.length,
        ciBuildContext: ciRunId ? { runId: ciRunId, runNumber: ciRunNumber, url: ciUrl } : null,
        notes:
          dirtyPaths.length > 0
            ? `Built from dirty local checkout (${dirtyPaths.length} modified/untracked path(s) on top of ${commitShortSha}).`
            : `Built from clean Git checkout at ${commitShortSha}.`,
      };
    } catch {
      // Fall through cleanly to explicit env or missing metadata reporting.
    }
  }

  const envSha = (env.VOUCHWIRE_GIT_SHA || env.GITHUB_SHA || '').trim();
  const envCommitIso = (env.VOUCHWIRE_GIT_COMMIT_ISO || '').trim() || null;
  const envDirtyRaw = (env.VOUCHWIRE_GIT_DIRTY || '').trim().toLowerCase();
  const workingTreeDirty =
    envDirtyRaw === 'true' ? true : envDirtyRaw === 'false' ? false : null;
  const buildMode = env.VOUCHWIRE_BUILD_MODE === 'docker-build' ? 'docker-build' : ciRunId ? 'ci-workflow' : 'isolated-source';

  if (envSha && SHA_40_RE.test(envSha)) {
    return {
      buildMode,
      provenanceStatus: 'EXPLICIT_BUILD_ARG',
      commitSha: envSha,
      commitShortSha: envSha.slice(0, 8),
      commitIso: envCommitIso,
      workingTreeDirty,
      dirtyPathCount: null,
      ciBuildContext: ciRunId ? { runId: ciRunId, runNumber: ciRunNumber, url: ciUrl } : null,
      notes: `Built outside .git checkout using explicit build provenance (${envSha.slice(0, 8)}).`,
    };
  }

  return {
    buildMode,
    provenanceStatus: 'MISSING_GIT_METADATA',
    commitSha: null,
    commitShortSha: null,
    commitIso: null,
    workingTreeDirty: null,
    dirtyPathCount: null,
    ciBuildContext: null,
    notes:
      'Built without .git directory or VOUCHWIRE_GIT_SHA build-arg; commit freshness cannot be verified from this bundle alone.',
  };
}

export function classifyFreshness(rec, provenance) {
  const baseShort = rec.executionBaseCommit.slice(0, 8);
  const committedShort = rec.committedAsCommit ? rec.committedAsCommit.slice(0, 8) : null;

  if (!provenance.commitSha) {
    return {
      status: 'UNKNOWN_COMMIT',
      label: `Current build commit unavailable (MISSING_GIT_METADATA); recorded atop ${baseShort} (${rec.treeStateAtExecution}).`,
      matchesCurrentHead: false,
    };
  }

  const currentSha = provenance.commitSha.toLowerCase();
  const baseMatches = rec.executionBaseCommit.toLowerCase() === currentSha;
  const committedMatches =
    Boolean(rec.committedAsCommit) && rec.committedAsCommit.toLowerCase() === currentSha;

  // Fail closed: dirty pre-commit runs can NEVER be presented as CURRENT_COMMIT ("clean build HEAD"),
  // even if the resulting commit matches the current clean build HEAD.
  if (rec.treeStateAtExecution === 'DIRTY_UNCOMMITTED_DELTA') {
    if (committedMatches) {
      return {
        status: 'DIRTY_WORKTREE',
        label: `Executed pre-commit on uncommitted delta atop ${baseShort} (later committed as ${committedShort}); NOT a clean-tree run of ${committedShort}.`,
        matchesCurrentHead: false,
      };
    }
    if (baseMatches) {
      return {
        status: 'DIRTY_WORKTREE',
        label:
          provenance.workingTreeDirty === true
            ? `Executed on uncommitted delta atop ${baseShort}; current tree also has uncommitted edits (${provenance.dirtyPathCount ?? '?'} paths).`
            : `Executed on uncommitted delta atop ${baseShort}; does not prove clean ${provenance.commitShortSha}.`,
        matchesCurrentHead: false,
      };
    }
    return {
      status: 'PRIOR_COMMIT',
      label: `Historical pre-commit run atop ${baseShort} (dirty tree${committedShort ? `, later committed as ${committedShort}` : ''}; predates ${provenance.commitShortSha}).`,
      matchesCurrentHead: false,
    };
  }

  if (rec.treeStateAtExecution !== 'CLEAN') {
    return {
      status: 'UNVERIFIED_CLEANLINESS',
      label: `Execution tree state unverified atop ${baseShort}; cannot classify as clean ${provenance.commitShortSha}.`,
      matchesCurrentHead: false,
    };
  }

  // rec.treeStateAtExecution === 'CLEAN'
  if (baseMatches) {
    if (provenance.workingTreeDirty === true) {
      return {
        status: 'DIRTY_WORKTREE',
        label: `Clean historical check at ${baseShort}; current checkout has uncommitted local edits.`,
        matchesCurrentHead: false,
      };
    }
    if (provenance.workingTreeDirty === null) {
      return {
        status: 'UNVERIFIED_CLEANLINESS',
        label: `Matches build SHA (${baseShort}) from clean historical execution; current tree cleanliness unknown.`,
        matchesCurrentHead: false,
      };
    }
    return {
      status: 'CURRENT_COMMIT',
      label: `Matches clean build HEAD (${provenance.commitShortSha}) and executed on a clean checkout.`,
      matchesCurrentHead: true,
    };
  }

  return {
    status: 'PRIOR_COMMIT',
    label: `Historical clean check at ${baseShort} (predates ${provenance.commitShortSha}).`,
    matchesCurrentHead: false,
  };
}

export function generateEvidenceManifest(repoRoot, options = {}) {
  const env = options.env ?? process.env;
  const generatedAtIso = options.generatedAtIso ?? new Date().toISOString();

  const sourcePath = path.join(repoRoot, 'docs/quality/evidence-manifest.source.json');
  const verificationDocPath = path.join(repoRoot, 'docs/quality/verification.md');
  const adrIndexPath = path.join(repoRoot, 'docs/architecture/adr/README.md');
  const threatModelPath = path.join(repoRoot, 'docs/security/threat-model.md');
  const ciWorkflowPath = path.join(repoRoot, '.github/workflows/ci.yml');
  const migrationsDir = path.join(repoRoot, 'backend/api/src/main/resources/db/migration');
  const frontendPkgPath = path.join(repoRoot, 'frontend/package.json');

  const sourceRaw = readUtf8Required(sourcePath, 'structured evidence source');
  const verificationRaw = readUtf8Required(verificationDocPath, 'verification record');
  const adrRaw = readUtf8Required(adrIndexPath, 'ADR index');
  const threatModelRaw = readUtf8Required(threatModelPath, 'threat model');
  const ciWorkflowRaw = readUtf8Required(ciWorkflowPath, 'GitHub Actions workflow');
  const frontendPkgRaw = readUtf8Required(frontendPkgPath, 'frontend package.json');

  const verificationHeadings = parseMarkdownHeadings(verificationRaw);
  const structured = validateStructuredSource(sourceRaw, verificationHeadings, threatModelRaw);
  const migrations = parseMigrationsDirectory(migrationsDir);
  const adrs = parseAdrIndex(adrRaw);
  const ciJobs = parseCiJobs(ciWorkflowRaw);
  const frontendPkg = JSON.parse(frontendPkgRaw);

  const provenance =
    options.provenance ?? resolveBuildProvenance(repoRoot, env);

  const sourceDigest = createHash('sha256')
    .update(sourceRaw)
    .update(verificationRaw)
    .update(adrRaw)
    .update(threatModelRaw)
    .update(ciWorkflowRaw)
    .update(migrations.map((m) => m.filename).join('\n'))
    .digest('hex');

  const records = structured.records.map((rec) => ({
    ...rec,
    executionBaseCommitShort: rec.executionBaseCommit.slice(0, 8),
    committedAsCommitShort: rec.committedAsCommit ? rec.committedAsCommit.slice(0, 8) : null,
    freshness: classifyFreshness(rec, provenance),
  }));

  return {
    schemaVersion: structured.schemaVersion,
    repository: structured.repository,
    generatedAtIso,
    sourceDigest,
    provenance,
    toolchain: {
      frontendVersion: frontendPkg.version,
      nodeRequirement: frontendPkg.engines?.node ?? 'unknown',
      react: frontendPkg.dependencies?.react ?? 'unknown',
      vite: frontendPkg.devDependencies?.vite ?? 'unknown',
      typescript: frontendPkg.devDependencies?.typescript ?? 'unknown',
      playwright: frontendPkg.devDependencies?.['@playwright/test'] ?? 'unknown',
    },
    schemaLedger: {
      latestMigrationVersion: migrations[migrations.length - 1].version,
      count: migrations.length,
      migrations,
    },
    adrLedger: {
      count: adrs.length,
      items: adrs,
    },
    ciWorkflow: {
      path: '.github/workflows/ci.yml',
      jobs: ciJobs,
    },
    productionPosture: structured.productionPosture,
    knownLimitations: structured.knownLimitations,
    records,
  };
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = generateEvidenceManifest(repoRoot);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(manifest, null, 2));
  } else {
    console.log(
      `evidence-manifest: schema v${manifest.schemaVersion}, ${manifest.records.length} record(s), ` +
        `V1–V${manifest.schemaLedger.latestMigrationVersion} (${manifest.schemaLedger.count} migrations), ` +
        `${manifest.adrLedger.count} ADRs, provenance=${manifest.provenance.provenanceStatus}` +
        `${manifest.provenance.commitShortSha ? ` (${manifest.provenance.commitShortSha})` : ''}, ` +
        `dirty=${manifest.provenance.workingTreeDirty}, digest=${manifest.sourceDigest.slice(0, 12)}`,
    );
  }
}
