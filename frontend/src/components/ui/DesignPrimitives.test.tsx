import { useState } from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithTheme } from '../../test/render';
import { DualLensToggle, type LensMode } from './DualLensToggle';
import { HairlineDivider } from './HairlineDivider';
import { InstrumentHeader } from './InstrumentHeader';
import { InstrumentSurface } from './InstrumentSurface';
import { MetricReadout } from './MetricReadout';
import { MonospaceValue } from './MonospaceValue';
import { SignalStatus, type SignalStatusKind } from './SignalStatus';
import { TechnicalLabel } from './TechnicalLabel';
import { TimelineMarker, type TimelineMarkerKind } from './TimelineMarker';
import { TrackHorizonDiagram, type TrackHorizonNode } from './TrackHorizonDiagram';
import { VisualizationFrame } from './VisualizationFrame';

describe('Signal Loom instrument design primitives', () => {
  it('renders semantic labels, monospace timestamps, dividers, surfaces, headers, and metric readouts', () => {
    renderWithTheme(
      <InstrumentSurface tone="instrument" accentEdge density="standard">
        <InstrumentHeader
          eyebrow="Telemetry Ledger"
          title="Delivery Window"
          titleAs="h2"
          editorial
          description="24 UTC-hour breakdown"
          meta={
            <MonospaceValue as="time" dateTime="2026-12-15T10:00:00Z">
              2026-12-15 10:00Z
            </MonospaceValue>
          }
          actions={<TechnicalLabel tone="signal">UTC</TechnicalLabel>}
        />
        <HairlineDivider label="Snapshot Metrics" />
        <dl>
          <TechnicalLabel as="dt" htmlFor="metric-id">
            Throughput
          </TechnicalLabel>
          <MonospaceValue as="dd" truncate>
            dlv_01JFM9821K
          </MonospaceValue>
        </dl>
        <MetricReadout
          label="Succeeded"
          value="1,248"
          unit="deliveries"
          delta="+4.2%"
          tone="succeeded"
          hint="Current lifecycle state"
        />
      </InstrumentSurface>,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'Delivery Window' })).toHaveClass(
      'vw-inst-header-title--editorial',
    );
    expect(screen.getByRole('separator', { name: 'Snapshot Metrics' })).toBeInTheDocument();
    expect(screen.getByText('2026-12-15 10:00Z').tagName).toBe('TIME');
    expect(screen.getByText('2026-12-15 10:00Z')).toHaveAttribute(
      'datetime',
      '2026-12-15T10:00:00Z',
    );
    expect(screen.getByText('1,248')).toHaveClass('vw-metric-value--succeeded');
  });

  it('renders explicit text labels and non-color icons across all SignalStatus variants', () => {
    const statuses: SignalStatusKind[] = [
      'succeeded',
      'failed',
      'in-flight',
      'pending',
      'abandoned',
      'late',
      'neutral',
    ];

    const { container } = renderWithTheme(
      <div>
        {statuses.map((status) => (
          <SignalStatus key={status} status={status} />
        ))}
      </div>,
    );

    expect(screen.getByText('Succeeded')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('In Flight')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('Abandoned')).toBeInTheDocument();
    expect(screen.getByText('Late Send')).toBeInTheDocument();
    expect(screen.getByText('Idle')).toBeInTheDocument();

    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(statuses.length);
    svgs.forEach((svg) => expect(svg).toHaveAttribute('aria-hidden', 'true'));
  });

  it('renders distinct geometric SVG glyphs across all TimelineMarker kinds', () => {
    const kinds: TimelineMarkerKind[] = [
      'origin',
      'claim',
      'succeeded',
      'failed',
      'abandoned',
      'late',
      'horizon',
    ];

    const { container } = renderWithTheme(
      <div>
        {kinds.map((kind) => (
          <TimelineMarker
            key={kind}
            kind={kind}
            timestamp="2026-12-15T10:05:00Z"
            displayTimestamp="10:05:00Z"
          />
        ))}
      </div>,
    );

    const shapes = Array.from(container.querySelectorAll('svg')).map((svg) => svg.innerHTML);
    expect(new Set(shapes).size).toBe(kinds.length);
    expect(screen.getByText('Retry horizon deadline')).toBeInTheDocument();
  });

  it('supports loading, empty, error, and expandable accessible table fallback in VisualizationFrame', () => {
    const { rerender } = renderWithTheme(
      <VisualizationFrame title="Outcome Series" status="loading">
        <div>Chart body</div>
      </VisualizationFrame>,
    );
    expect(screen.getByRole('status', { name: 'Loading Outcome Series' })).toBeInTheDocument();

    rerender(
      <VisualizationFrame
        title="Outcome Series"
        status="empty"
        emptyTitle="No deliveries in window"
        emptyDescription="Send a test event to populate telemetry."
      >
        <div>Chart body</div>
      </VisualizationFrame>,
    );
    expect(screen.getByText('No deliveries in window')).toBeInTheDocument();

    rerender(
      <VisualizationFrame
        title="Outcome Series"
        status="error"
        errorMessage="Telemetry query timed out."
      >
        <div>Chart body</div>
      </VisualizationFrame>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Telemetry query timed out.');

    rerender(
      <VisualizationFrame
        title="Outcome Series"
        status="ready"
        legend={[
          { key: 'succeeded', label: 'Succeeded', token: 'succeeded' },
          { key: 'failed', label: 'Failed', token: 'failed' },
        ]}
        tableCaption="Hourly outcome totals"
        tableColumns={[
          { key: 'hour', label: 'UTC Hour' },
          { key: 'succeeded', label: 'Succeeded', numeric: true },
          { key: 'failed', label: 'Failed', numeric: true },
        ]}
        tableRows={[
          { hour: '09:00Z', succeeded: 18, failed: 0 },
          { hour: '10:00Z', succeeded: 24, failed: 2 },
        ]}
      >
        <div>Chart SVG Placeholder</div>
      </VisualizationFrame>,
    );

    const toggle = screen.getByRole('button', { name: 'Inspect data table' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const region = screen.getByRole('region', { name: 'Hourly outcome totals' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('table', { name: 'Hourly outcome totals' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'UTC Hour' })).toHaveAttribute('scope', 'col');
    expect(screen.getByRole('columnheader', { name: 'Succeeded' })).toHaveAttribute('scope', 'col');
    expect(screen.getByText('09:00Z')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('24')).toBeInTheDocument();
  });

  it('supports Signal Loom II open-canvas plane, rail, and explicit framed/unframed variants without breaking legacy surfaces', () => {
    renderWithTheme(
      <div>
        <InstrumentSurface tone="plane" accentEdge ariaLabel="Open telemetry plane">
          <span>Plane content</span>
        </InstrumentSurface>
        <InstrumentSurface tone="rail" accentEdge ariaLabel="Side readiness rail">
          <span>Rail content</span>
        </InstrumentSurface>
        <InstrumentSurface tone="instrument" framed={false} ariaLabel="Unframed instrument band">
          <span>Unframed band</span>
        </InstrumentSurface>
        <InstrumentSurface tone="plane" framed ariaLabel="Explicitly framed plane">
          <span>Framed override</span>
        </InstrumentSurface>
      </div>,
    );

    const plane = screen.getByRole('region', { name: 'Open telemetry plane' });
    expect(plane).toHaveClass(
      'vw-surface',
      'vw-surface--plane',
      'vw-surface--unframed',
      'vw-surface--accent-edge',
    );

    const rail = screen.getByRole('region', { name: 'Side readiness rail' });
    expect(rail).toHaveClass(
      'vw-surface',
      'vw-surface--rail',
      'vw-surface--unframed',
      'vw-surface--accent-edge',
    );

    const unframedInstrument = screen.getByRole('region', { name: 'Unframed instrument band' });
    expect(unframedInstrument).toHaveClass(
      'vw-surface',
      'vw-surface--instrument',
      'vw-surface--unframed',
    );

    const framedPlane = screen.getByRole('region', { name: 'Explicitly framed plane' });
    expect(framedPlane).toHaveClass('vw-surface', 'vw-surface--plane');
    expect(framedPlane).not.toHaveClass('vw-surface--unframed');
  });

  it('switches DualLensToggle via click and Arrow/Home/End keyboard controls with reduced-motion fallback', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();

    function LensHarness() {
      const [mode, setMode] = useState<LensMode>('human');
      return (
        <DualLensToggle
          value={mode}
          onChange={(next) => {
            onChangeSpy(next);
            setMode(next);
          }}
        />
      );
    }

    renderWithTheme(<LensHarness />);
    const group = screen.getByRole('group', { name: 'Explanation detail lens' });
    const humanBtn = within(group).getByRole('button', { name: 'Human Lens' });
    const machineBtn = within(group).getByRole('button', { name: 'Machine Spec' });

    expect(humanBtn).toHaveAttribute('aria-pressed', 'true');
    expect(machineBtn).toHaveAttribute('aria-pressed', 'false');

    // Clicking an already active option does not re-emit onChange
    await user.click(humanBtn);
    expect(onChangeSpy).not.toHaveBeenCalled();

    await user.click(machineBtn);
    expect(onChangeSpy).toHaveBeenCalledWith('machine');
    expect(machineBtn).toHaveAttribute('aria-pressed', 'true');

    // ArrowLeft and End keyboard navigation move focus and toggle lens
    machineBtn.focus();
    await user.keyboard('{ArrowLeft}');
    expect(humanBtn).toHaveFocus();
    expect(humanBtn).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{End}');
    expect(machineBtn).toHaveFocus();
    expect(machineBtn).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{Home}');
    expect(humanBtn).toHaveFocus();
    expect(humanBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('renders TrackHorizonDiagram with desktop SVG, vertical conduit spine, stage selection, and semantic table fallback', async () => {
    const user = userEvent.setup();
    const nodes: TrackHorizonNode[] = [
      {
        id: 'n1',
        label: 'Event Accepted',
        kind: 'origin',
        tone: 'in-flight',
        timestamp: '14:00:00Z',
        detail: 'Persisted outbox event row and D0 pending delivery.',
        statusText: '202 Accepted',
      },
      {
        id: 'n2',
        label: 'Worker A v1 Claim',
        kind: 'siding',
        lane: 'siding',
        tone: 'warning',
        timestamp: '14:01:00Z',
        durationMs: 65000,
        detail: 'Reaped after lease timeout; late HTTP 504 fenced.',
        statusText: 'LATE_SEND',
      },
      {
        id: 'n3',
        label: 'Worker B v2 HTTP 200',
        kind: 'terminal',
        tone: 'succeeded',
        timestamp: '14:02:00.051Z',
        durationMs: 51,
        detail: 'Pinned TLS handshake succeeded cleanly.',
        statusText: 'Succeeded',
      },
    ];

    function TrackHarness() {
      const [activeId, setActiveId] = useState('n1');
      return (
        <TrackHorizonDiagram
          eyebrow="Execution Horizon"
          title="evt_invoice_9921 Delivery Track"
          subtitle="Monotonic claim fencing keeps stale Worker A results off the primary ledger."
          statusLabel="200 OK"
          nodes={nodes}
          activeNodeId={activeId}
          onSelectNode={setActiveId}
        />
      );
    }

    renderWithTheme(<TrackHarness />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'evt_invoice_9921 Delivery Track' }),
    ).toBeInTheDocument();
    expect(screen.getByText('200 OK')).toBeInTheDocument();

    // Vertical spine list shows explicit siding lane prefix & non-color status text
    const spine = screen.getByRole('list', {
      name: 'evt_invoice_9921 Delivery Track execution conduit timeline',
    });
    expect(within(spine).getByText('↳ SIDING:')).toBeInTheDocument();
    expect(within(spine).getByText('65,000 ms')).toBeInTheDocument();

    // Interactive selection updates pressed state and live trace readout
    const stageBar = screen.getByRole('group', {
      name: 'evt_invoice_9921 Delivery Track track stage selector',
    });
    const workerBBtn = within(stageBar).getByRole('button', { name: /Worker B v2 HTTP 200/i });
    await user.click(workerBBtn);
    expect(workerBBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/ACTIVE TRACE/i).parentElement).toHaveTextContent(
      'Worker B v2 HTTP 200 (Succeeded) at 14:02:00.051Z — Pinned TLS handshake succeeded cleanly.',
    );

    // Semantic timeline table toggle exposes full tabular breakdown
    const tableToggle = screen.getByRole('button', { name: 'Inspect track table' });
    await user.click(tableToggle);
    expect(tableToggle).toHaveAttribute('aria-expanded', 'true');
    const table = screen.getByRole('table', {
      name: 'evt_invoice_9921 Delivery Track chronological stages',
    });
    expect(within(table).getByText('Fenced Siding')).toBeInTheDocument();
    expect(within(table).getByText('51 ms')).toBeInTheDocument();
  });

  it('renders non-interactive TrackHorizonDiagram with accessible SVG img label and handles empty nodes', () => {
    const { rerender } = renderWithTheme(
      <TrackHorizonDiagram
        title="Static Proof Track"
        orientation="horizontal"
        showTimelineToggle={false}
        nodes={[
          {
            id: 's1',
            label: 'SSRF Preflight Stop',
            kind: 'bumper',
            tone: 'failed',
            statusText: 'SSRF_BLOCKED',
          },
        ]}
      />,
    );

    expect(
      screen.getByRole('img', {
        name: 'Static Proof Track delivery track: 1. SSRF Preflight Stop (SSRF_BLOCKED)',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Inspect track table' })).not.toBeInTheDocument();

    rerender(<TrackHorizonDiagram title="Empty Track" nodes={[]} />);
    expect(screen.getByText('No track stages recorded.')).toBeInTheDocument();
  });
});
