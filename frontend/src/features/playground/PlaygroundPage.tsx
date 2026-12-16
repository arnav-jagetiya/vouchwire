import { Link } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { SignalWorkbench } from '../public/SignalWorkbench';
import { HTTP_410_SCENARIO, WORKBENCH_SCENARIOS } from '../public/signalWorkbenchData';

const PLAYGROUND_SCENARIOS = [
  WORKBENCH_SCENARIOS[0]!,
  WORKBENCH_SCENARIOS[1]!,
  HTTP_410_SCENARIO,
  WORKBENCH_SCENARIOS[2]!,
  WORKBENCH_SCENARIOS[3]!,
];

export default function PlaygroundPage() {
  return (
    <PublicLayout>
      <header className="page-header-copy">
        <p className="page-eyebrow">INTERACTIVE RELIABILITY WALKTHROUGH</p>
        <h1 id="page-title" tabIndex={-1}>
          Delivery Playground
        </h1>
        <p className="page-subtitle">
          Step through Vouchwire claim fencing, retry horizons, HTTP 410 termination, and SSRF
          disablement with live browser-computed Standard Webhooks headers. Run{' '}
          <code>compose.demo.yaml</code> for live isolated execution.
        </p>
      </header>

      <SignalWorkbench
        scenarios={PLAYGROUND_SCENARIOS}
        initialScenarioId="200_pinned_tls"
        initialStepsVisible={1}
        compactHeader
      />

      <p className="vw-note">
        Ready to inspect persisted deliveries?{' '}
        <Link to="/docs/reliability-and-replay" className="text-link">
          Read the replay specification
        </Link>
        .
      </p>
    </PublicLayout>
  );
}
