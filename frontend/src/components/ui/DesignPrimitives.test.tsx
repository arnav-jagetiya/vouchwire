import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithTheme } from '../../test/render';
import { HairlineDivider } from './HairlineDivider';
import { InstrumentHeader } from './InstrumentHeader';
import { InstrumentSurface } from './InstrumentSurface';
import { MetricReadout } from './MetricReadout';
import { MonospaceValue } from './MonospaceValue';
import { SignalStatus, type SignalStatusKind } from './SignalStatus';
import { TechnicalLabel } from './TechnicalLabel';
import { TimelineMarker, type TimelineMarkerKind } from './TimelineMarker';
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
});
