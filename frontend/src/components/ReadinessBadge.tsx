import { Activity, AlertCircle, LoaderCircle } from 'lucide-react';
import { useReadiness } from '../lib/useReadiness';

export function ReadinessBadge() {
  const { state } = useReadiness();
  if (state.kind === 'loading') {
    return (
      <span className="status-badge status-loading">
        <LoaderCircle size={14} aria-hidden="true" /> Checking readiness
      </span>
    );
  }
  if (state.kind === 'error') {
    return (
      <span className="status-badge status-degraded">
        <AlertCircle size={14} aria-hidden="true" /> API unavailable
      </span>
    );
  }
  const healthy = state.data.status === 'UP';
  return (
    <span className={`status-badge ${healthy ? 'status-ready' : 'status-degraded'}`}>
      <Activity size={14} aria-hidden="true" /> {healthy ? 'API ready' : 'API not ready'}
    </span>
  );
}
