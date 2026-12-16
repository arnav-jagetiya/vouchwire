import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  Slash,
  XOctagon,
} from 'lucide-react';

export type SignalStatusKind =
  'succeeded' | 'failed' | 'in-flight' | 'pending' | 'abandoned' | 'late' | 'neutral';

export interface SignalStatusProps {
  status: SignalStatusKind;
  label?: string;
  compact?: boolean;
  className?: string;
}

const STATUS_META: Record<
  SignalStatusKind,
  {
    defaultLabel: string;
    modifier: string;
    Icon: typeof CheckCircle2;
  }
> = {
  succeeded: {
    defaultLabel: 'Succeeded',
    modifier: 'vw-signal-status--succeeded',
    Icon: CheckCircle2,
  },
  failed: {
    defaultLabel: 'Failed',
    modifier: 'vw-signal-status--failed',
    Icon: XOctagon,
  },
  'in-flight': {
    defaultLabel: 'In Flight',
    modifier: 'vw-signal-status--in-flight',
    Icon: Activity,
  },
  pending: {
    defaultLabel: 'Pending',
    modifier: 'vw-signal-status--pending',
    Icon: Clock,
  },
  abandoned: {
    defaultLabel: 'Abandoned',
    modifier: 'vw-signal-status--abandoned',
    Icon: Slash,
  },
  late: {
    defaultLabel: 'Late Send',
    modifier: 'vw-signal-status--late',
    Icon: AlertTriangle,
  },
  neutral: {
    defaultLabel: 'Idle',
    modifier: 'vw-signal-status--neutral',
    Icon: CircleDot,
  },
};

export function SignalStatus({ status, label, compact = false, className }: SignalStatusProps) {
  const { defaultLabel, modifier, Icon } = STATUS_META[status];
  const text = label ?? defaultLabel;

  return (
    <span
      className={[
        'vw-signal-status',
        modifier,
        compact ? 'vw-signal-status--compact' : undefined,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Icon size={compact ? 12 : 14} strokeWidth={2} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}
