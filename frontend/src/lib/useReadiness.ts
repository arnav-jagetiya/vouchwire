import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, fetchReadiness } from './api';
import type { ReadinessResponse } from './api';

export type ReadinessState =
  | { kind: 'loading' }
  | { kind: 'ready'; data: ReadinessResponse }
  | { kind: 'error'; message: string; correlationId: string | null };

export function useReadiness() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ReadinessState>({ kind: 'loading' });
  const refresh = useCallback(() => {
    setState({ kind: 'loading' });
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchReadiness(controller.signal)
      .then((data) => setState({ kind: 'ready', data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiClientError) {
          setState({ kind: 'error', message: error.message, correlationId: error.correlationId });
          return;
        }
        setState({
          kind: 'error',
          message: 'The readiness service could not be reached.',
          correlationId: null,
        });
      });
    return () => controller.abort();
  }, [attempt]);

  return { state, refresh };
}
