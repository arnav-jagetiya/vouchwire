import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { generateEvidenceManifest } from './generate-evidence-manifest.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeFixtureRepo() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-evidence-'));
  fs.mkdirSync(path.join(tmp, 'docs/quality'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'docs/architecture/adr'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'docs/security'), { recursive: true });
  fs.mkdirSync(path.join(tmp, '.github/workflows'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'backend/api/src/main/resources/db/migration'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'frontend'), { recursive: true });

  fs.copyFileSync(
    path.join(REPO_ROOT, 'docs/quality/evidence-manifest.source.json'),
    path.join(tmp, 'docs/quality/evidence-manifest.source.json'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'docs/quality/verification.md'),
    path.join(tmp, 'docs/quality/verification.md'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'docs/architecture/adr/README.md'),
    path.join(tmp, 'docs/architecture/adr/README.md'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'docs/security/threat-model.md'),
    path.join(tmp, 'docs/security/threat-model.md'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, '.github/workflows/ci.yml'),
    path.join(tmp, '.github/workflows/ci.yml'),
  );
  fs.copyFileSync(
    path.join(REPO_ROOT, 'frontend/package.json'),
    path.join(tmp, 'frontend/package.json'),
  );
  for (const file of fs.readdirSync(
    path.join(REPO_ROOT, 'backend/api/src/main/resources/db/migration'),
  )) {
    fs.copyFileSync(
      path.join(REPO_ROOT, 'backend/api/src/main/resources/db/migration', file),
      path.join(tmp, 'backend/api/src/main/resources/db/migration', file),
    );
  }
  return tmp;
}

describe('generateEvidenceManifest', () => {
  it('validates real repo sources and keeps CI #11 separate from Batch A 1b514895', () => {
    const manifest = generateEvidenceManifest(REPO_ROOT);

    assert.equal(manifest.schemaVersion, 1);
    assert.ok(manifest.schemaLedger.latestMigrationVersion >= 12);
    assert.ok(manifest.adrLedger.count >= 9);
    assert.ok(manifest.ciWorkflow.jobs.length >= 4);

    const hostedCi = manifest.records.find((r) => r.id === 'hosted-ci-run-11');
    const batchABackend = manifest.records.find((r) => r.id === 'batch-a-backend-reactor');
    assert.equal(hostedCi?.executionBaseCommit, 'f199d630b24d737d7f876806076d5b16383e44ce');
    assert.equal(hostedCi?.treeStateAtExecution, 'CLEAN');
    assert.equal(batchABackend?.executionBaseCommit, 'f199d630b24d737d7f876806076d5b16383e44ce');
    assert.equal(batchABackend?.treeStateAtExecution, 'DIRTY_UNCOMMITTED_DELTA');
    assert.equal(batchABackend?.committedAsCommit, '1b514895ebdeca3cd3b42573a17949c8cd1218a0');
    assert.equal(hostedCi?.freshness.status, 'PRIOR_COMMIT');
  });

  it('never classifies pre-commit dirty Batch A records as CURRENT_COMMIT even on a clean 1b514895 build', () => {
    const tmp = makeFixtureRepo();
    try {
      const cleanBatchABuild = generateEvidenceManifest(tmp, {
        env: {
          VOUCHWIRE_BUILD_MODE: 'docker-build',
          VOUCHWIRE_GIT_SHA: '1b514895ebdeca3cd3b42573a17949c8cd1218a0',
          VOUCHWIRE_GIT_DIRTY: 'false',
        },
      });
      const batchA = cleanBatchABuild.records.find((r) => r.id === 'batch-a-backend-reactor');
      assert.notEqual(batchA?.freshness.status, 'CURRENT_COMMIT');
      assert.equal(batchA?.freshness.status, 'DIRTY_WORKTREE');
      assert.equal(batchA?.freshness.matchesCurrentHead, false);
      assert.match(batchA?.freshness.label ?? '', /NOT a clean-tree run of 1b514895/i);

      const cleanCiHeadBuild = generateEvidenceManifest(tmp, {
        env: {
          VOUCHWIRE_BUILD_MODE: 'ci-workflow',
          VOUCHWIRE_GIT_SHA: 'f199d630b24d737d7f876806076d5b16383e44ce',
          VOUCHWIRE_GIT_DIRTY: 'false',
        },
      });
      const hostedCi = cleanCiHeadBuild.records.find((r) => r.id === 'hosted-ci-run-11');
      assert.equal(hostedCi?.freshness.status, 'CURRENT_COMMIT');
      assert.equal(hostedCi?.freshness.matchesCurrentHead, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('surfaces MISSING_GIT_METADATA cleanly in isolated build containers and handles UNVERIFIED execution tree state', () => {
    const tmp = makeFixtureRepo();
    try {
      const missingMeta = generateEvidenceManifest(tmp, { env: {} });
      assert.equal(missingMeta.provenance.provenanceStatus, 'MISSING_GIT_METADATA');
      assert.equal(missingMeta.provenance.commitSha, null);
      assert.ok(missingMeta.records.every((r) => r.freshness.status === 'UNKNOWN_COMMIT'));

      // Explicitly mark a record's execution tree state UNVERIFIED and confirm clean build fails closed.
      const sourcePath = path.join(tmp, 'docs/quality/evidence-manifest.source.json');
      const parsed = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
      parsed.records[0].treeStateAtExecution = 'UNVERIFIED';
      fs.writeFileSync(sourcePath, JSON.stringify(parsed, null, 2));

      const unverifiedBuild = generateEvidenceManifest(tmp, {
        env: {
          VOUCHWIRE_BUILD_MODE: 'docker-build',
          VOUCHWIRE_GIT_SHA: 'f199d630b24d737d7f876806076d5b16383e44ce',
          VOUCHWIRE_GIT_DIRTY: 'false',
        },
      });
      assert.equal(unverifiedBuild.records[0].freshness.status, 'UNVERIFIED_CLEANLINESS');
      assert.equal(unverifiedBuild.records[0].freshness.matchesCurrentHead, false);

      // Missing treeStateAtExecution fails closed during schema validation.
      delete parsed.records[0].treeStateAtExecution;
      fs.writeFileSync(sourcePath, JSON.stringify(parsed, null, 2));
      assert.throws(() => generateEvidenceManifest(tmp, { env: {} }), /invalid treeStateAtExecution/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects dirty checkouts visibly when uncommitted edits exist', () => {
    const tmp = makeFixtureRepo();
    try {
      execFileSync('git', ['init'], { cwd: tmp });
      execFileSync('git', ['config', 'user.email', 'test@vouchwire.local'], { cwd: tmp });
      execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmp });
      execFileSync('git', ['add', '.'], { cwd: tmp });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: tmp });

      const clean = generateEvidenceManifest(tmp, { env: {} });
      assert.equal(clean.provenance.workingTreeDirty, false);

      fs.writeFileSync(path.join(tmp, 'UNTRACKED_NOTE.txt'), 'dirty\n');
      const dirty = generateEvidenceManifest(tmp, { env: {} });
      assert.equal(dirty.provenance.workingTreeDirty, true);
      assert.equal(dirty.provenance.dirtyPathCount, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('fails closed on missing verification headings, migration gaps, or malformed ADR rows', () => {
    const tmpMissingHeading = makeFixtureRepo();
    try {
      fs.writeFileSync(path.join(tmpMissingHeading, 'docs/quality/verification.md'), '# Empty\n');
      assert.throws(() => generateEvidenceManifest(tmpMissingHeading, { env: {} }), /missing heading/i);
    } finally {
      fs.rmSync(tmpMissingHeading, { recursive: true, force: true });
    }

    const tmpBadMigration = makeFixtureRepo();
    try {
      fs.rmSync(
        path.join(
          tmpBadMigration,
          'backend/api/src/main/resources/db/migration/V11__telemetry_and_filter_indexes.sql',
        ),
      );
      assert.throws(
        () => generateEvidenceManifest(tmpBadMigration, { env: {} }),
        /non-contiguous Flyway migration sequence/i,
      );
    } finally {
      fs.rmSync(tmpBadMigration, { recursive: true, force: true });
    }

    const tmpBadAdr = makeFixtureRepo();
    try {
      fs.appendFileSync(
        path.join(tmpBadAdr, 'docs/architecture/adr/README.md'),
        '| broken ADR-9999 row without link |\n',
      );
      assert.throws(() => generateEvidenceManifest(tmpBadAdr, { env: {} }), /malformed ADR index row/i);
    } finally {
      fs.rmSync(tmpBadAdr, { recursive: true, force: true });
    }
  });
});
