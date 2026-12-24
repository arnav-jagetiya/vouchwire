import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TechnicalLabel } from '../../components/ui/TechnicalLabel';
import { ensureEditorialFontsLoaded } from '../../lib/editorial-fonts';
import { SignalWorkbench } from '../public/SignalWorkbench';
import {
  HTTP_410_SCENARIO,
  WORKBENCH_SCENARIOS,
  type WorkbenchScenarioId,
} from '../public/signalWorkbenchData';

const PLAYGROUND_SCENARIOS = [
  WORKBENCH_SCENARIOS[0]!,
  WORKBENCH_SCENARIOS[1]!,
  HTTP_410_SCENARIO,
  WORKBENCH_SCENARIOS[2]!,
  WORKBENCH_SCENARIOS[3]!,
];

function resolveInitialScenarioId(raw: string | null): WorkbenchScenarioId {
  const matched = PLAYGROUND_SCENARIOS.find((scenario) => scenario.id === raw);
  return matched?.id ?? '200_pinned_tls';
}

export default function PlaygroundPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialScenarioId = resolveInitialScenarioId(searchParams.get('scenario'));

  useEffect(() => {
    void ensureEditorialFontsLoaded().catch(() => undefined);
  }, []);

  return (
    <PublicLayout>
      <header className="playground-bench-header">
        <div className="page-header-copy">
          <p className="page-eyebrow">INTERACTIVE RELIABILITY WALKTHROUGH</p>
          <h1 id="page-title" tabIndex={-1}>
            Delivery <em className="editorial-display">Playground</em>
          </h1>
          <p className="page-subtitle">
            Step forward and back through Vouchwire claim fencing, retry horizons, HTTP 410
            termination, and SSRF disablement with live browser-computed Standard Webhooks headers.
            Run <code>compose.demo.yaml</code> for live isolated execution.
          </p>
        </div>

        <aside className="playground-bench-meta" aria-label="Sandbox status summary">
          <TechnicalLabel tone="signal">TACTILE SIGNAL BENCH</TechnicalLabel>
          <StatusBadge tone="warning">Simulated Fixture · Zero Live Secrets</StatusBadge>
          <span className="playground-bench-spec">
            5 scenarios · WebCrypto HMAC-SHA256 · Single v2 &amp; v1+v2 co-signing
          </span>
        </aside>
      </header>

      <SignalWorkbench
        scenarios={PLAYGROUND_SCENARIOS}
        initialScenarioId={initialScenarioId}
        selectedScenarioId={initialScenarioId}
        initialStepsVisible={1}
        compactHeader
        enableEventTypeEditor
        tactileScrubber
        onScenarioSelect={(nextId) => setSearchParams({ scenario: nextId }, { replace: true })}
      />

      <p className="vw-note">
        Ready to inspect persisted deliveries?{' '}
        <Link to="/docs/reliability-and-replay" className="text-link">
          Read the replay specification
        </Link>{' '}
        or{' '}
        <Link to="/evidence" className="text-link">
          review verified Evidence provenance
        </Link>
        .
      </p>
    </PublicLayout>
  );
}
