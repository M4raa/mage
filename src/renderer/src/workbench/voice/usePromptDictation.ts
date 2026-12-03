import { useEffect, useMemo } from 'react';
import type { Account, Tab } from '../types';
import { dictationAvailable } from './dictationAvailability';
import { escapeCancelsDictation, noticeForTab } from './dictationActions';
import { createMicCapture } from './micCapture';
import { useDictation, type DictationControls, type DictationInsertTarget } from './useDictation';

export interface PromptDictationOptions {
  readonly tab: Tab | undefined;
  readonly tabId: string;
  readonly accounts: readonly Account[];
  readonly onInsert: (text: string, where: DictationInsertTarget) => void;
}

export interface PromptDictation extends DictationControls {
  // El botón y el atajo solo existen en una pestaña de Claude por suscripción con sesión.
  readonly available: boolean;
}

// El dictado de UN prompt: su micrófono, el controlador y lo que cuelga de la barra (Escape, cambio de pestaña). El texto
// nunca se envía: `onInsert` lo deja en el borrador.
export function usePromptDictation({ tab, tabId, accounts, onInsert }: PromptDictationOptions): PromptDictation {
  const capture = useMemo(() => createMicCapture(), []);
  const accountDir = tab?.resolvedConfigDir ?? tab?.accountId ?? '';
  const cwd = tab?.cwd ?? '';
  const target = useMemo(() => ({ tabId, accountDir, cwd }), [tabId, accountDir, cwd]);
  const controls = useDictation({ mage: window.mage, capture, target, onInsert });
  const { view, cancel } = controls;

  // Escape cancela el dictado y es SUYO: en la fase de captura, para que no llegue al atajo global que interrumpe el turno.
  useEffect(() => {
    if (view.state === 'idle') return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!escapeCancelsDictation(view.state, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [view.state, cancel]);

  // El aviso es de la pestaña de origen: en otra no se pinta y al volver a ella sale.
  return { ...controls, notice: noticeForTab(controls.notice, tabId), available: dictationAvailable(tab, accounts) };
}
