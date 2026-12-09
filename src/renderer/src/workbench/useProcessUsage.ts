import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ProcessUsage } from '@shared/ipc';
import { describeError } from './describeError';
import { PROCESS_USAGE_POLL_MS, shouldSampleProcessUsage } from './processUsageView';

// Consumo de la sesión viva `sessionId`, pedido a main cada `PROCESS_USAGE_POLL_MS` SOLO mientras quien lo usa está
// montado y la ventana se ve. La siguiente muestra se pide al llegar la anterior: una lenta nunca apila peticiones.
// null mientras no hay ninguna de esta sesión.
export function useProcessUsage(sessionId: string | undefined): ProcessUsage | null {
  const documentVisible = useSyncExternalStore(subscribeVisibility, readVisibility);
  const [sample, setSample] = useState<{ readonly sessionId: string; readonly usage: ProcessUsage } | null>(null);

  useEffect(() => {
    if (sessionId === undefined || !shouldSampleProcessUsage({ mounted: true, documentVisible, sessionId })) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const store = (usage: ProcessUsage): void => {
      if (cancelled) return;
      setSample({ sessionId, usage });
      timer = setTimeout(request, PROCESS_USAGE_POLL_MS);
    };
    const request = (): void => {
      window.mage.getProcessUsage(sessionId).then(store, (err: unknown) => store({ status: 'unavailable', reason: describeError(err) }));
    };
    request();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [sessionId, documentVisible]);

  return sample !== null && sample.sessionId === sessionId ? sample.usage : null;
}

function subscribeVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

function readVisibility(): boolean {
  return document.visibilityState === 'visible';
}
