import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Table2 } from 'lucide-react';
import { EmptyState } from './EmptyState';
import { InstrumentHeader } from './InstrumentHeader';
import { LoadingSkeleton } from './LoadingSkeleton';

export type VisualizationLegendToken =
  'succeeded' | 'failed' | 'in-flight' | 'pending' | 'abandoned' | 'highlight';

export interface VisualizationLegendItem {
  key: string;
  label: string;
  token: VisualizationLegendToken;
}

export interface VisualizationTableColumn {
  key: string;
  label: string;
  numeric?: boolean;
}

export interface VisualizationFrameProps {
  title: string;
  eyebrow?: string;
  description?: string;
  status?: 'ready' | 'loading' | 'empty' | 'error';
  errorMessage?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  legend?: VisualizationLegendItem[];
  tableCaption?: string;
  tableColumns?: VisualizationTableColumn[];
  tableRows?: Array<Record<string, string | number>>;
  defaultTableOpen?: boolean;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

const SWATCH_CLASS: Record<VisualizationLegendToken, string> = {
  succeeded: 'vw-legend-swatch--succeeded',
  failed: 'vw-legend-swatch--failed',
  'in-flight': 'vw-legend-swatch--in-flight',
  pending: 'vw-legend-swatch--pending',
  abandoned: 'vw-legend-swatch--abandoned',
  highlight: 'vw-legend-swatch--highlight',
};

export function VisualizationFrame({
  title,
  eyebrow,
  description,
  status = 'ready',
  errorMessage,
  emptyTitle = 'No observations recorded',
  emptyDescription = 'No telemetry data is available for the current window.',
  legend,
  tableCaption,
  tableColumns,
  tableRows,
  defaultTableOpen = false,
  actions,
  children,
  className,
}: VisualizationFrameProps) {
  const [tableOpen, setTableOpen] = useState(defaultTableOpen);
  const titleId = useId();
  const tableId = useId();
  const hasTable =
    Boolean(tableColumns?.length) && Boolean(tableRows?.length) && status === 'ready';

  return (
    <figure
      aria-labelledby={titleId}
      className={['vw-viz-frame', className].filter(Boolean).join(' ')}
    >
      <figcaption className="vw-viz-caption">
        <InstrumentHeader
          title={title}
          titleId={titleId}
          titleAs="h2"
          {...(eyebrow !== undefined ? { eyebrow } : {})}
          {...(description !== undefined ? { description } : {})}
          {...(actions !== undefined ? { actions } : {})}
        />
        {legend && legend.length > 0 ? (
          <ul className="vw-legend" aria-label="Visualization series legend">
            {legend.map((item) => (
              <li key={item.key} className="vw-legend-item">
                <span
                  className={['vw-legend-swatch', SWATCH_CLASS[item.token]].join(' ')}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>

      <div className="vw-viz-stage">
        {status === 'loading' ? (
          <LoadingSkeleton lines={4} label={`Loading ${title}`} />
        ) : status === 'error' ? (
          <div role="alert" className="vw-viz-error">
            {errorMessage ?? 'Unable to load visualization data.'}
          </div>
        ) : status === 'empty' ? (
          <EmptyState title={emptyTitle} description={emptyDescription} />
        ) : (
          children
        )}
      </div>

      {hasTable ? (
        <div className="vw-viz-footer">
          <button
            type="button"
            className="vw-viz-table-toggle"
            aria-expanded={tableOpen}
            aria-controls={tableId}
            onClick={() => setTableOpen((open) => !open)}
          >
            <Table2 size={14} aria-hidden="true" />
            <span>{tableOpen ? 'Hide data table' : 'Inspect data table'}</span>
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
              aria-label={tableCaption ?? `${title} tabular breakdown`}
              tabIndex={0}
              className="vw-viz-table-wrap"
            >
              <table className="vw-data-grid">
                <caption>{tableCaption ?? `${title} tabular breakdown`}</caption>
                <thead>
                  <tr>
                    {tableColumns?.map((col) => (
                      <th
                        key={col.key}
                        scope="col"
                        className={col.numeric ? 'vw-data-grid-num' : undefined}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableRows?.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {tableColumns?.map((col) => (
                        <td key={col.key} className={col.numeric ? 'vw-data-grid-num' : undefined}>
                          {row[col.key] ?? '—'}
                        </td>
                      ))}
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
