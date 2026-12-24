import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Table2 } from 'lucide-react';
import { animateElement, MOTION_DURATION_MS } from '../../lib/motion';
import { InstrumentHeader } from './InstrumentHeader';
import { MonospaceValue } from './MonospaceValue';

export type TrackNodeKind =
  'origin' | 'claim' | 'fence' | 'bumper' | 'siding' | 'terminal' | 'replay';

export type TrackTone = 'neutral' | 'in-flight' | 'succeeded' | 'warning' | 'failed' | 'highlight';

export type TrackLane = 'main' | 'siding' | 'replay';

export interface TrackHorizonNode {
  id: string;
  label: string;
  detail?: string;
  timestamp?: string;
  kind: TrackNodeKind;
  tone: TrackTone;
  lane?: TrackLane;
  durationMs?: number;
  statusText?: string;
}

export interface TrackHorizonDiagramProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  nodes: TrackHorizonNode[];
  activeNodeId?: string;
  onSelectNode?: (id: string) => void;
  statusLabel?: string;
  summaryText?: string;
  orientation?: 'auto' | 'horizontal' | 'vertical';
  showTimelineToggle?: boolean;
  defaultTimelineOpen?: boolean;
  className?: string;
}

const TONE_CLASS: Record<TrackTone, string> = {
  neutral: 'vw-horizon-tone--neutral',
  'in-flight': 'vw-horizon-tone--in-flight',
  succeeded: 'vw-horizon-tone--succeeded',
  warning: 'vw-horizon-tone--warning',
  failed: 'vw-horizon-tone--failed',
  highlight: 'vw-horizon-tone--highlight',
};

const DEFAULT_STATUS_TEXT: Record<TrackNodeKind, string> = {
  origin: 'Ingested',
  claim: 'Claimed',
  fence: 'Fenced',
  bumper: 'Blocked',
  siding: 'Siding',
  terminal: 'Terminal',
  replay: 'Replay Spur',
};

const LANE_LABEL: Record<TrackLane, string> = {
  main: 'Main Track',
  siding: 'Fenced Siding',
  replay: 'Replay Spur',
};

function renderGlyphShape(kind: TrackNodeKind) {
  if (kind === 'origin') {
    return (
      <>
        <circle cx="0" cy="0" r="8" fill="var(--bg-ledger)" stroke="currentColor" strokeWidth="2" />
        <circle cx="0" cy="0" r="3" fill="currentColor" />
      </>
    );
  }
  if (kind === 'claim') {
    return (
      <polygon
        points="0,-9 9,0 0,9 -9,0"
        fill="var(--bg-ledger)"
        stroke="currentColor"
        strokeWidth="2"
      />
    );
  }
  if (kind === 'fence' || kind === 'siding') {
    return (
      <polygon
        points="0,-9 9,7 -9,7"
        fill="var(--bg-ledger)"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    );
  }
  if (kind === 'bumper') {
    return (
      <>
        <rect
          x="-8"
          y="-8"
          width="16"
          height="16"
          rx="2"
          fill="var(--bg-ledger)"
          stroke="currentColor"
          strokeWidth="2"
        />
        <line x1="-4" y1="-4" x2="4" y2="4" stroke="currentColor" strokeWidth="2" />
        <line x1="4" y1="-4" x2="-4" y2="4" stroke="currentColor" strokeWidth="2" />
      </>
    );
  }
  if (kind === 'replay') {
    return (
      <>
        <rect
          x="-8"
          y="-8"
          width="16"
          height="16"
          rx="2"
          fill="var(--bg-ledger)"
          stroke="currentColor"
          strokeWidth="2"
        />
        <circle cx="0" cy="0" r="3.2" fill="currentColor" />
      </>
    );
  }
  return (
    <circle cx="0" cy="0" r="7.5" fill="currentColor" stroke="var(--bg-ledger)" strokeWidth="2" />
  );
}

function NodeGlyph({ kind }: { kind: TrackNodeKind }) {
  return (
    <svg width="20" height="20" viewBox="-12 -12 24 24" aria-hidden="true">
      {renderGlyphShape(kind)}
    </svg>
  );
}

/**
 * Signal Ledger declarative delivery horizon schematic.
 * Renders a straight-conduit horizontal drafting SVG on desktop/laptop (> 820px)
 * and shifts cleanly to an indented vertical Execution Conduit Spine at <= 820px
 * (plus an inspectable semantic timeline table fallback).
 */
export function TrackHorizonDiagram({
  title,
  subtitle,
  eyebrow,
  nodes,
  activeNodeId,
  onSelectNode,
  statusLabel,
  summaryText,
  orientation = 'auto',
  showTimelineToggle = true,
  defaultTimelineOpen = false,
  className,
}: TrackHorizonDiagramProps) {
  const [tableOpen, setTableOpen] = useState(defaultTimelineOpen);
  const titleId = useId();
  const tableId = useId();
  const activeSvgNodeRef = useRef<SVGGElement | null>(null);

  const selectedNode = nodes.find((node) => node.id === activeNodeId) ?? nodes[0];
  const resolvedSummary =
    summaryText ??
    (selectedNode
      ? `${selectedNode.label} (${selectedNode.statusText ?? DEFAULT_STATUS_TEXT[selectedNode.kind]})${
          selectedNode.timestamp ? ` at ${selectedNode.timestamp}` : ''
        }${selectedNode.detail ? ` — ${selectedNode.detail}` : ''}`
      : 'No delivery steps available.');

  useEffect(() => {
    if (!activeSvgNodeRef.current || !selectedNode) return;
    animateElement(activeSvgNodeRef.current, [{ opacity: 0.55 }, { opacity: 1 }], {
      duration: MOTION_DURATION_MS.state,
      fill: 'none',
    });
  }, [selectedNode]);

  const width = 880;
  const padX = 76;
  const stepX = nodes.length > 1 ? (width - padX * 2) / (nodes.length - 1) : 0;
  const getY = (lane: TrackLane | undefined) => {
    if (lane === 'siding') return 126;
    if (lane === 'replay') return 158;
    return 62;
  };

  const mainNodes = nodes.map((node, index) => ({
    node,
    x: nodes.length === 1 ? width / 2 : padX + index * stepX,
    y: getY(node.lane),
  }));

  const hasSiding = nodes.some((node) => node.lane === 'siding');
  const hasReplay = nodes.some((node) => node.lane === 'replay');

  const orientationClass =
    orientation === 'horizontal'
      ? 'vw-horizon--horizontal'
      : orientation === 'vertical'
        ? 'vw-horizon--vertical'
        : 'vw-horizon--auto';

  const desktopDiagramAriaLabel = `${title} delivery track: ${nodes
    .map(
      (node, index) =>
        `${index + 1}. ${node.label} (${node.statusText ?? DEFAULT_STATUS_TEXT[node.kind]})`,
    )
    .join(' -> ')}`;

  return (
    <figure
      aria-labelledby={titleId}
      className={['vw-horizon', orientationClass, className].filter(Boolean).join(' ')}
    >
      <figcaption className="vw-horizon-header">
        <InstrumentHeader
          title={title}
          titleId={titleId}
          titleAs="h2"
          {...(eyebrow !== undefined ? { eyebrow } : {})}
          {...(subtitle !== undefined ? { description: subtitle } : {})}
          {...(statusLabel !== undefined
            ? {
                actions: <span className="vw-horizon-status-pill">{statusLabel}</span>,
              }
            : {})}
        />
      </figcaption>

      <div className="vw-horizon-stage">
        {nodes.length === 0 ? (
          <p className="vw-horizon-empty">No track stages recorded.</p>
        ) : (
          <>
            {/* Desktop / Laptop horizontal Signal Ledger SVG conduit */}
            <div className="vw-horizon-desktop">
              <svg
                className="vw-horizon-svg"
                viewBox={`0 0 ${width} ${hasReplay ? 202 : hasSiding ? 174 : 124}`}
                role={onSelectNode ? 'presentation' : 'img'}
                aria-hidden={onSelectNode ? 'true' : undefined}
                aria-label={onSelectNode ? undefined : desktopDiagramAriaLabel}
              >
                {/* Primary main conduit rule */}
                <line x1={padX} y1={62} x2={width - padX} y2={62} className="vw-horizon-conduit" />
                {mainNodes.length > 1 ? (
                  <line
                    x1={padX}
                    y1={62}
                    x2={width - padX}
                    y2={62}
                    className="vw-horizon-pulse-line"
                  />
                ) : null}

                {/* Siding branch conduits for ABANDONED / LATE_SEND / fenced work */}
                {mainNodes.map((entry, idx) => {
                  if (entry.node.lane !== 'siding' && entry.node.lane !== 'replay') return null;
                  const anchorX = Math.max(padX, idx > 0 ? mainNodes[idx - 1]!.x : entry.x - 40);
                  const span = Math.max(24, entry.x - anchorX);
                  const dropX = anchorX + Math.min(64, Math.max(20, span * 0.42));
                  const elbowX = Math.min(entry.x - 12, dropX + 18);
                  const toneCls = TONE_CLASS[entry.node.tone];
                  return (
                    <g key={`spur-${entry.node.id}`} className={toneCls}>
                      <path
                        d={`M ${dropX} 62 L ${elbowX} ${entry.y} L ${entry.x} ${entry.y}`}
                        fill="none"
                        className="vw-horizon-branch-line"
                      />
                    </g>
                  );
                })}

                {/* Geometric track nodes */}
                {mainNodes.map((entry) => {
                  const isActive = selectedNode?.id === entry.node.id;
                  const toneCls = TONE_CLASS[entry.node.tone];
                  const labelText =
                    entry.node.label.length > 22
                      ? `${entry.node.label.slice(0, 21)}…`
                      : entry.node.label;
                  const subText = entry.node.statusText ?? DEFAULT_STATUS_TEXT[entry.node.kind];

                  return (
                    <g
                      key={entry.node.id}
                      ref={isActive ? activeSvgNodeRef : undefined}
                      transform={`translate(${entry.x}, ${entry.y})`}
                      className={[
                        'vw-horizon-svg-node',
                        toneCls,
                        isActive ? 'vw-horizon-svg-node--active' : undefined,
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {isActive ? (
                        <circle cx="0" cy="0" r="15" className="vw-horizon-active-halo" />
                      ) : null}
                      {renderGlyphShape(entry.node.kind)}
                      <text y="-16" textAnchor="middle" className="vw-horizon-svg-label">
                        {labelText}
                      </text>
                      <text y="24" textAnchor="middle" className="vw-horizon-svg-meta">
                        {entry.node.timestamp ?? subText}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {onSelectNode ? (
                <div
                  role="group"
                  aria-label={`${title} track stage selector`}
                  className="vw-horizon-selector-bar"
                >
                  {nodes.map((node, index) => {
                    const isActive = selectedNode?.id === node.id;
                    return (
                      <button
                        key={node.id}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => onSelectNode(node.id)}
                        className={[
                          'vw-horizon-node-btn',
                          TONE_CLASS[node.tone],
                          isActive ? 'vw-horizon-node-btn--active' : undefined,
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <span className="vw-horizon-node-step">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="vw-horizon-node-name">{node.label}</span>
                        <span className="vw-horizon-node-status">
                          {node.statusText ?? DEFAULT_STATUS_TEXT[node.kind]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {/* Responsive Vertical Execution Conduit Spine (<= 820px & 375px mobile) */}
            <ol className="vw-horizon-mobile" aria-label={`${title} execution conduit timeline`}>
              {nodes.map((node) => {
                const isActive = selectedNode?.id === node.id;
                const lane = node.lane ?? 'main';
                const statusText = node.statusText ?? DEFAULT_STATUS_TEXT[node.kind];
                return (
                  <li
                    key={node.id}
                    className={[
                      'vw-horizon-spine-item',
                      TONE_CLASS[node.tone],
                      lane === 'siding' ? 'vw-horizon-spine-item--siding' : undefined,
                      lane === 'replay' ? 'vw-horizon-spine-item--replay' : undefined,
                      isActive ? 'vw-horizon-spine-item--active' : undefined,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <span className="vw-horizon-spine-glyph" aria-hidden="true">
                      <NodeGlyph kind={node.kind} />
                    </span>
                    <div className="vw-horizon-spine-body">
                      {lane !== 'main' ? (
                        <span className="vw-horizon-lane-prefix">
                          {lane === 'siding' ? '↳ SIDING:' : '↳ REPLAY:'}
                        </span>
                      ) : null}
                      <div className="vw-horizon-spine-head">
                        {onSelectNode ? (
                          <button
                            type="button"
                            aria-pressed={isActive}
                            onClick={() => onSelectNode(node.id)}
                            className="vw-horizon-spine-trigger"
                          >
                            {node.label}
                          </button>
                        ) : (
                          <strong className="vw-horizon-spine-title">{node.label}</strong>
                        )}
                        <span className="vw-horizon-spine-status">{statusText}</span>
                      </div>
                      <div className="vw-horizon-spine-meta">
                        {node.timestamp ? (
                          <MonospaceValue as="time" dateTime={node.timestamp} tone="faint">
                            {node.timestamp}
                          </MonospaceValue>
                        ) : null}
                        {typeof node.durationMs === 'number' ? (
                          <MonospaceValue as="span" tone="secondary">
                            {node.durationMs.toLocaleString('en-US')} ms
                          </MonospaceValue>
                        ) : null}
                      </div>
                      {node.detail ? (
                        <p className="vw-horizon-spine-detail">{node.detail}</p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>

      {/* Live readout of current selection / semantic summary */}
      <div className="vw-horizon-readout" aria-live="polite">
        <span className="vw-horizon-readout-tag">ACTIVE TRACE</span>
        <span className="vw-horizon-readout-copy">{resolvedSummary}</span>
      </div>

      {/* Inspectable tabular semantic fallback */}
      {showTimelineToggle && nodes.length > 0 ? (
        <div className="vw-viz-footer">
          <button
            type="button"
            className="vw-viz-table-toggle"
            aria-expanded={tableOpen}
            aria-controls={tableId}
            onClick={() => setTableOpen((open) => !open)}
          >
            <Table2 size={14} aria-hidden="true" />
            <span>{tableOpen ? 'Hide track table' : 'Inspect track table'}</span>
            {tableOpen ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
          </button>

          {tableOpen ? (
            <div
              id={tableId}
              role="region"
              aria-label={`${title} chronological stages`}
              tabIndex={0}
              className="vw-viz-table-wrap"
            >
              <table className="vw-data-grid">
                <caption>{`${title} chronological stages`}</caption>
                <thead>
                  <tr>
                    <th scope="col">Stage</th>
                    <th scope="col">Lane</th>
                    <th scope="col">Status</th>
                    <th scope="col">Timestamp</th>
                    <th scope="col" className="vw-data-grid-num">
                      Duration
                    </th>
                    <th scope="col">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {nodes.map((node) => (
                    <tr key={node.id}>
                      <td>{node.label}</td>
                      <td>{LANE_LABEL[node.lane ?? 'main']}</td>
                      <td>{node.statusText ?? DEFAULT_STATUS_TEXT[node.kind]}</td>
                      <td>{node.timestamp ?? '—'}</td>
                      <td className="vw-data-grid-num">
                        {typeof node.durationMs === 'number'
                          ? `${node.durationMs.toLocaleString('en-US')} ms`
                          : '—'}
                      </td>
                      <td>{node.detail ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </figure>
  );
}
