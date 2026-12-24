import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CircleAlert, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import builtManifest from 'virtual:vouchwire-evidence';
import { PublicLayout } from '../../components/PublicLayout';
import { CodeFrame } from '../../components/ui/CodeFrame';
import { HairlineDivider } from '../../components/ui/HairlineDivider';
import { InstrumentHeader } from '../../components/ui/InstrumentHeader';
import { InstrumentSurface } from '../../components/ui/InstrumentSurface';
import { MetricReadout } from '../../components/ui/MetricReadout';
import { MonospaceValue } from '../../components/ui/MonospaceValue';
import { SignalStatus, type SignalStatusKind } from '../../components/ui/SignalStatus';
import { StatusBadge, type StatusTone } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { ensureEditorialFontsLoaded } from '../../lib/editorial-fonts';
import {
  selectLatestRecord,
  type EvidenceFreshness,
  type EvidenceManifest,
  type EvidenceRecord,
} from './evidenceTypes';

type FilterCategory = 'all' | EvidenceRecord['category'];

const FILTER_OPTIONS: Array<{ id: FilterCategory; label: string }> = [
  { id: 'all', label: 'All records' },
  { id: 'backend', label: 'Backend Maven' },
  { id: 'demo-seeder', label: 'Demo Seeder' },
  { id: 'frontend', label: 'Frontend & Audits' },
  { id: 'e2e', label: 'E2E & 200% Zoom' },
  { id: 'ci', label: 'Hosted CI' },
  { id: 'accessibility', label: 'Assistive Tech' },
];

function signalForResult(result: EvidenceRecord['result']): SignalStatusKind {
  if (result === 'PASS') return 'succeeded';
  if (result === 'BLOCKED_SANDBOX' || result === 'PARTIAL') return 'abandoned';
  return 'failed';
}

function toneForFreshness(freshness: EvidenceFreshness['status']): StatusTone {
  if (freshness === 'CURRENT_COMMIT') return 'success';
  if (freshness === 'DIRTY_WORKTREE' || freshness === 'UNVERIFIED_CLEANLINESS') return 'warning';
  if (freshness === 'PRIOR_COMMIT') return 'info';
  return 'danger';
}

function treeStateLabel(state: EvidenceRecord['treeStateAtExecution']): string {
  if (state === 'CLEAN') return 'CLEAN (clean git checkout)';
  if (state === 'DIRTY_UNCOMMITTED_DELTA') {
    return 'DIRTY_UNCOMMITTED_DELTA (uncommitted edits atop base commit)';
  }
  return 'UNVERIFIED (execution tree state unknown)';
}

function toneForTreeState(state: EvidenceRecord['treeStateAtExecution']): StatusTone {
  if (state === 'CLEAN') return 'success';
  if (state === 'DIRTY_UNCOMMITTED_DELTA') return 'warning';
  return 'danger';
}

export function EvidenceCentreView({ manifest }: { manifest: EvidenceManifest }) {
  const [category, setCategory] = useState<FilterCategory>('all');

  useEffect(() => {
    void ensureEditorialFontsLoaded().catch(() => undefined);
  }, []);

  const filteredRecords = useMemo(() => {
    if (category === 'all') return manifest.records;
    return manifest.records.filter((rec) => rec.category === category);
  }, [category, manifest.records]);

  const { provenance, schemaLedger, adrLedger, ciWorkflow, productionPosture } = manifest;
  const latestHostedCi = selectLatestRecord(
    manifest.records,
    (r) => r.environment === 'hosted-ci' && Boolean(r.ciRun),
  );
  const latestLocalBackend = selectLatestRecord(
    manifest.records,
    (r) => r.category === 'backend' && r.environment === 'local',
  );

  const dirtyCheckout = provenance.workingTreeDirty === true;
  const missingGit = provenance.provenanceStatus === 'MISSING_GIT_METADATA';

  return (
    <PublicLayout>
      <section className="evidence-hero">
        <div className="hero-eyebrow-line">
          <span className="hero-eyebrow-dot" aria-hidden="true" />
          <TechnicalLabel tone="signal">
            COMMIT-PINNED VERIFICATION LEDGER · NOT LIVE MONITORING
          </TechnicalLabel>
        </div>

        <h1 id="page-title" tabIndex={-1}>
          Every verification claim pinned to its <em className="editorial-display">provenance</em>.
        </h1>

        <p className="public-lede">
          Generated directly from structured verification metadata, Flyway{' '}
          <code>V1–V{schemaLedger.latestMigrationVersion}</code> SQL files,{' '}
          <code>docs/architecture/adr/README.md</code>, and <code>.github/workflows/ci.yml</code>.
          Historical runs and open pre-production gates are shown verbatim without simulated metrics
          or release claims.
        </p>

        {dirtyCheckout || missingGit ? (
          <div className="evidence-provenance-alert" role="status">
            <CircleAlert size={18} aria-hidden="true" />
            <div>
              <strong>
                {missingGit
                  ? 'Missing Git commit metadata in build container'
                  : `Built from dirty local checkout (${provenance.dirtyPathCount ?? 'multiple'} uncommitted paths)`}
              </strong>
              <p>
                {provenance.notes} Records below show their exact verified commit SHA and freshness
                relative to this build.
              </p>
            </div>
          </div>
        ) : null}

        <div className="evidence-readout-grid" aria-label="Build provenance metrics">
          <MetricReadout
            label="Build Commit"
            value={provenance.commitShortSha ?? 'UNAVAILABLE'}
            tone={missingGit ? 'failed' : dirtyCheckout ? 'pending' : 'signal'}
            hint={`${provenance.buildMode} · ${provenance.provenanceStatus}${provenance.commitIso ? ` · ${provenance.commitIso}` : ''}`}
          />
          <MetricReadout
            label="Checkout Hygiene"
            value={
              provenance.workingTreeDirty === true
                ? `DIRTY (${provenance.dirtyPathCount ?? '?'})`
                : provenance.workingTreeDirty === false
                  ? 'CLEAN'
                  : 'UNVERIFIED'
            }
            tone={
              provenance.workingTreeDirty === false
                ? 'succeeded'
                : provenance.workingTreeDirty === true
                  ? 'pending'
                  : 'failed'
            }
            hint={`Manifest generated ${manifest.generatedAtIso}`}
          />
          <MetricReadout
            label="Schema & ADRs"
            value={`V1–V${schemaLedger.latestMigrationVersion} / ${adrLedger.count}`}
            tone="neutral"
            hint={`Source digest ${manifest.sourceDigest.slice(0, 12)}`}
          />
          <MetricReadout
            label="Production Posture"
            value={productionPosture.status}
            tone="failed"
            hint={`${productionPosture.openGates.length} mandatory open deployment gates`}
          />
        </div>
      </section>

      <HairlineDivider label="ENVIRONMENT SEPARATION" />

      <section className="evidence-posture-grid" aria-label="Environment and provenance separation">
        <InstrumentSurface as="article" tone="plane" density="standard" accentEdge>
          <InstrumentHeader
            eyebrow="LOCAL VERIFICATION"
            title="Workstation & Testcontainers"
            titleAs="h2"
          />
          <p className="vw-field-help">
            Latest local backend verification ran atop{' '}
            <MonospaceValue as="code" tone="signal">
              {latestLocalBackend?.executionBaseCommitShort ?? 'N/A'}
            </MonospaceValue>{' '}
            (
            {latestLocalBackend?.treeStateAtExecution === 'DIRTY_UNCOMMITTED_DELTA'
              ? 'uncommitted delta'
              : (latestLocalBackend?.treeStateAtExecution ?? 'unknown')}
            {latestLocalBackend?.committedAsCommitShort
              ? `; committed later as ${latestLocalBackend.committedAsCommitShort}`
              : ''}
            ) at{' '}
            <MonospaceValue as="span" tone="secondary">
              {latestLocalBackend?.verifiedAt ?? 'N/A'}
            </MonospaceValue>
            . Executed locally on Windows 11 with real PostgreSQL 17.12 containers; never conflated
            with remote CI.
          </p>
          <div className="evidence-badge-row">
            <StatusBadge tone="info">Local Testcontainers</StatusBadge>
            <StatusBadge tone={dirtyCheckout ? 'warning' : 'success'}>
              {dirtyCheckout ? 'Uncommitted local delta' : 'Clean build tree'}
            </StatusBadge>
          </div>
        </InstrumentSurface>

        <InstrumentSurface as="article" tone="plane" density="standard" accentEdge>
          <InstrumentHeader
            eyebrow="HOSTED GITHUB ACTIONS CI"
            title="Remote Workflow Status"
            titleAs="h2"
          />
          <p className="vw-field-help">
            {latestHostedCi?.ciRun ? (
              <>
                Last recorded workflow run was CI #{latestHostedCi.ciRun.runNumber} on commit{' '}
                <MonospaceValue as="code" tone="signal">
                  {latestHostedCi.executionBaseCommitShort}
                </MonospaceValue>{' '}
                ({latestHostedCi.verifiedAt}). Does <strong>not</strong> assert green hosted CI for
                subsequent commits ({provenance.commitShortSha ?? 'current build'}).
              </>
            ) : (
              'No hosted CI run metadata recorded.'
            )}
          </p>
          <p className="vw-field-help">
            Configured jobs in <code>{ciWorkflow.path}</code>:{' '}
            {ciWorkflow.jobs.map((job) => `${job.name} (${job.runsOn})`).join(', ')}.
          </p>
          {latestHostedCi?.ciRun ? (
            <a
              className="text-link"
              href={latestHostedCi.ciRun.url}
              target="_blank"
              rel="noreferrer"
            >
              View CI Run #{latestHostedCi.ciRun.runNumber} (
              {latestHostedCi.executionBaseCommitShort}){' '}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          ) : null}
        </InstrumentSurface>

        <InstrumentSurface as="article" tone="rail" density="standard">
          <InstrumentHeader
            eyebrow="DOCKER BUILD PROVENANCE"
            title="Container Build Isolation"
            titleAs="h2"
          />
          <p className="vw-field-help">
            Multi-stage builds use repository-root context with strictly scoped doc/migration copies
            and never embed <code>.git</code> into build or Nginx runtime layers.
          </p>
          <ul className="evidence-compact-list">
            <li>
              <strong>Build mode:</strong> <code>{provenance.buildMode}</code>
            </li>
            <li>
              <strong>Provenance source:</strong> <code>{provenance.provenanceStatus}</code>
            </li>
            <li>
              <strong>Frontend toolchain:</strong> React {manifest.toolchain.react} · Vite{' '}
              {manifest.toolchain.vite} · TS {manifest.toolchain.typescript}
            </li>
          </ul>
        </InstrumentSurface>

        <InstrumentSurface as="article" tone="rail" density="standard" accentEdge>
          <InstrumentHeader
            eyebrow="PRODUCTION POSTURE"
            title={productionPosture.status}
            titleAs="h2"
          />
          <p className="vw-field-help">{productionPosture.summary}</p>
          <ul className="evidence-compact-list">
            {productionPosture.openGates.slice(0, 4).map((gate) => (
              <li key={gate.id}>
                <strong>{gate.id}:</strong> {gate.title}
              </li>
            ))}
          </ul>
        </InstrumentSurface>
      </section>

      <section className="evidence-section" aria-label="Chain-of-custody trunk and delta horizon">
        <div className="evidence-custody-map">
          <div className="evidence-custody-head">
            <TechnicalLabel tone="signal">CHAIN-OF-CUSTODY HORIZON</TechnicalLabel>
            <MonospaceValue as="span" tone="secondary">
              {filteredRecords.filter((r) => r.treeStateAtExecution === 'CLEAN').length} CLEAN ·{' '}
              {
                filteredRecords.filter((r) => r.treeStateAtExecution === 'DIRTY_UNCOMMITTED_DELTA')
                  .length
              }{' '}
              DIRTY DELTA
            </MonospaceValue>
          </div>
          <svg
            viewBox="0 0 960 170"
            className="evidence-custody-svg"
            role="img"
            aria-label="Clean CI mainline versus dirty uncommitted delta verification lineage"
          >
            <text
              x="12"
              y="34"
              fill="var(--role-emerald)"
              fontFamily="monospace"
              fontSize="10.5"
              fontWeight="700"
            >
              CLEAN MAINLINE (CI)
            </text>
            <text
              x="12"
              y="136"
              fill="var(--role-amber)"
              fontFamily="monospace"
              fontSize="10.5"
              fontWeight="700"
            >
              DIRTY DELTA (LOCAL)
            </text>
            <line
              x1="150"
              y1="44"
              x2="920"
              y2="44"
              stroke="var(--role-emerald)"
              strokeWidth="2.4"
            />
            <path
              d="M 220 44 C 275 44, 290 124, 360 124 L 480 124 C 540 124, 555 44, 610 44"
              fill="none"
              stroke="var(--role-amber)"
              strokeWidth="2"
              strokeDasharray="6 4"
            />
            <path
              d="M 610 44 C 660 44, 675 124, 745 124 L 845 124 C 885 124, 900 44, 920 44"
              fill="none"
              stroke="var(--role-amber)"
              strokeWidth="2"
              strokeDasharray="6 4"
            />
            {filteredRecords.slice(0, 6).map((rec, idx) => {
              const x = 180 + idx * 140;
              const isClean = rec.treeStateAtExecution === 'CLEAN';
              const y = isClean ? 44 : 124;
              const col = isClean ? 'var(--role-emerald)' : 'var(--role-amber)';
              return (
                <g key={rec.id}>
                  <circle
                    cx={x}
                    cy={y}
                    r="6.5"
                    fill="var(--bg-surface)"
                    stroke={col}
                    strokeWidth="2.5"
                  />
                  <text
                    x={x}
                    y={isClean ? 22 : 154}
                    textAnchor="middle"
                    fill="var(--text-primary)"
                    fontFamily="monospace"
                    fontSize="10"
                  >
                    {rec.executionBaseCommitShort}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      <section className="evidence-section" aria-label="Verification execution ledger">
        <InstrumentSurface as="div" tone="plane" density="standard" accentEdge>
          <InstrumentHeader
            eyebrow="VERIFIED EXECUTION RECORDS"
            title="Suite-by-Suite Verification Ledger"
            titleAs="h2"
            description="Every record separates four distinct provenance facts: execution base commit (HEAD when the suite ran), execution tree state (CLEAN vs. DIRTY_UNCOMMITTED_DELTA), optional later commit landing those changes, and freshness relative to the current build."
            actions={
              <div
                className="evidence-filter-row"
                role="group"
                aria-label="Filter evidence category"
              >
                {FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={category === opt.id}
                    className={`filter-chip ${category === opt.id ? 'filter-chip--active' : ''}`}
                    onClick={() => setCategory(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            }
          />

          <HairlineDivider />

          <div className="evidence-record-list">
            {filteredRecords.map((rec) => (
              <article key={rec.id} className="evidence-record-card">
                <div className="evidence-record-head">
                  <div>
                    <TechnicalLabel tone="faint">{rec.milestone}</TechnicalLabel>
                    <h3>{rec.title}</h3>
                  </div>
                  <div className="evidence-badge-row">
                    <StatusBadge tone={rec.environment === 'hosted-ci' ? 'info' : 'neutral'}>
                      {rec.environment === 'hosted-ci' ? 'Hosted CI' : 'Local'}
                    </StatusBadge>
                    <StatusBadge tone={toneForTreeState(rec.treeStateAtExecution)}>
                      {rec.treeStateAtExecution}
                    </StatusBadge>
                    <StatusBadge tone={toneForFreshness(rec.freshness.status)}>
                      {rec.freshness.status}
                    </StatusBadge>
                    <SignalStatus status={signalForResult(rec.result)} label={rec.result} compact />
                  </div>
                </div>

                <dl className="evidence-meta-dl tabular-nums">
                  <div>
                    <dt>Execution base commit</dt>
                    <dd>
                      <MonospaceValue as="code" tone="signal">
                        {rec.executionBaseCommit}
                      </MonospaceValue>
                    </dd>
                  </div>
                  <div>
                    <dt>Execution tree state</dt>
                    <dd>{treeStateLabel(rec.treeStateAtExecution)}</dd>
                  </div>
                  {rec.committedAsCommit ? (
                    <div>
                      <dt>Later commit (changes landed)</dt>
                      <dd>
                        <MonospaceValue as="code" tone="secondary">
                          {rec.committedAsCommit}
                        </MonospaceValue>
                      </dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Verified at</dt>
                    <dd>{rec.verifiedAt}</dd>
                  </div>
                  <div>
                    <dt>
                      Freshness vs. current build ({provenance.commitShortSha ?? 'UNAVAILABLE'} ·{' '}
                      {provenance.provenanceStatus})
                    </dt>
                    <dd>{rec.freshness.label}</dd>
                  </div>
                  <div>
                    <dt>Execution environment</dt>
                    <dd>{rec.executionEnvironment}</dd>
                  </div>
                  <div>
                    <dt>Canonical doc section</dt>
                    <dd>{rec.sourceDocHeading}</dd>
                  </div>
                </dl>

                <div className="evidence-metrics-strip tabular-nums">
                  {rec.metrics.map((metric) => (
                    <div key={metric.label} className="evidence-metric-chip">
                      <TechnicalLabel tone="faint">{metric.label}</TechnicalLabel>
                      <span>{metric.value}</span>
                    </div>
                  ))}
                </div>

                <CodeFrame title={`${rec.title} command`} language="bash" code={rec.command} />

                {rec.qualifications ? (
                  <p className="vw-field-help">
                    <strong>Qualifications:</strong> {rec.qualifications}
                  </p>
                ) : null}

                {rec.ciRun ? (
                  <a className="text-link" href={rec.ciRun.url} target="_blank" rel="noreferrer">
                    Open GitHub Actions Run #{rec.ciRun.runNumber} ({rec.executionBaseCommitShort}){' '}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                ) : null}
              </article>
            ))}
          </div>
        </InstrumentSurface>
      </section>

      <section
        className="evidence-split-grid"
        aria-label="Schema migrations and architectural decisions"
      >
        <InstrumentSurface as="div" tone="plane" density="standard">
          <InstrumentHeader
            eyebrow="POSTGRESQL SCHEMA HISTORY"
            title={`Flyway Migrations V1–V${schemaLedger.latestMigrationVersion}`}
            titleAs="h2"
            description="Parsed directly from backend/api/src/main/resources/db/migration/V*.sql."
          />
          <div
            className="vw-viz-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Flyway migrations"
          >
            <table className="vw-data-grid" aria-label="Flyway migrations">
              <thead>
                <tr>
                  <th scope="col">Version</th>
                  <th scope="col">Summary</th>
                  <th scope="col">Script</th>
                </tr>
              </thead>
              <tbody>
                {schemaLedger.migrations.map((mig) => (
                  <tr key={mig.version}>
                    <td className="tabular-nums">
                      <code>V{mig.version}</code>
                    </td>
                    <td>{mig.title}</td>
                    <td>
                      <code>{mig.filename}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </InstrumentSurface>

        <InstrumentSurface as="div" tone="plane" density="standard">
          <InstrumentHeader
            eyebrow="ACCEPTED DECISIONS"
            title={`Architecture Decision Records (${adrLedger.count})`}
            titleAs="h2"
            description="Parsed directly from docs/architecture/adr/README.md."
          />
          <div
            className="vw-viz-table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Architecture Decision Records"
          >
            <table className="vw-data-grid" aria-label="Architecture Decision Records">
              <thead>
                <tr>
                  <th scope="col">ADR</th>
                  <th scope="col">Status</th>
                  <th scope="col">Decision</th>
                </tr>
              </thead>
              <tbody>
                {adrLedger.items.map((adr) => (
                  <tr key={adr.id}>
                    <td className="tabular-nums">
                      <code>{adr.id}</code>
                    </td>
                    <td>{adr.status}</td>
                    <td>{adr.decision}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </InstrumentSurface>
      </section>

      <section
        className="evidence-split-grid"
        aria-label="Open production gates and known limitations"
      >
        <InstrumentSurface as="div" tone="rail" density="standard" accentEdge>
          <InstrumentHeader
            eyebrow="MANDATORY PRE-PRODUCTION GATES"
            title="Required Before Deployment"
            titleAs="h2"
          />
          <ul className="evidence-gate-list">
            {productionPosture.openGates.map((gate) => (
              <li key={gate.id}>
                <div className="evidence-gate-head">
                  <ShieldCheck size={16} aria-hidden="true" />
                  <strong>{gate.title}</strong>
                  <code>{gate.id}</code>
                </div>
                <p className="vw-field-help">{gate.detail}</p>
              </li>
            ))}
          </ul>
        </InstrumentSurface>

        <InstrumentSurface as="div" tone="rail" density="standard">
          <InstrumentHeader
            eyebrow="EXPLICIT BOUNDARIES"
            title="Known Limitations & Reproducibility"
            titleAs="h2"
          />
          <ul className="evidence-gate-list">
            {manifest.knownLimitations.map((lim) => (
              <li key={lim.id}>
                <strong>{lim.area}:</strong> {lim.statement}
              </li>
            ))}
          </ul>
          <CodeFrame
            title="Validate manifest & run local verification"
            language="bash"
            code={`node scripts/generate-evidence-manifest.mjs\nmvn -B -ntp -f backend/pom.xml "-Dmaven.clean.failOnError=false" clean verify\nnpm --prefix frontend run check && node scripts/contrast-audit.mjs && node scripts/class-audit.mjs`}
          />
          <div className="public-cta-row">
            <Link to="/playground" className="vw-button">
              Open Delivery Simulator
            </Link>
            <Link to="/docs" className="vw-button vw-button--ghost">
              Read Technical Docs
            </Link>
          </div>
        </InstrumentSurface>
      </section>
    </PublicLayout>
  );
}

export default function EvidencePage() {
  return <EvidenceCentreView manifest={builtManifest} />;
}
