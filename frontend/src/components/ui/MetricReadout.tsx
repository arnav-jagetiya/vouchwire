import { TechnicalLabel } from './TechnicalLabel';

export type MetricTone = 'neutral' | 'succeeded' | 'failed' | 'in-flight' | 'pending' | 'signal';

export interface MetricReadoutProps {
  label: string;
  value: string | number;
  unit?: string;
  delta?: string;
  tone?: MetricTone;
  hint?: string;
  className?: string;
}

const VALUE_TONE_CLASS: Record<MetricTone, string | undefined> = {
  neutral: undefined,
  succeeded: 'vw-metric-value--succeeded',
  failed: 'vw-metric-value--failed',
  'in-flight': 'vw-metric-value--in-flight',
  pending: 'vw-metric-value--pending',
  signal: 'vw-metric-value--signal',
};

export function MetricReadout({
  label,
  value,
  unit,
  delta,
  tone = 'neutral',
  hint,
  className,
}: MetricReadoutProps) {
  return (
    <div className={['vw-metric', className].filter(Boolean).join(' ')}>
      <TechnicalLabel tone="faint">{label}</TechnicalLabel>
      <div className="vw-metric-figure-row">
        <span className={['vw-metric-value', VALUE_TONE_CLASS[tone]].filter(Boolean).join(' ')}>
          {value}
        </span>
        {unit ? <span className="vw-metric-unit">{unit}</span> : null}
        {delta ? <span className="vw-metric-delta">{delta}</span> : null}
      </div>
      {hint ? <p className="vw-metric-hint">{hint}</p> : null}
    </div>
  );
}
