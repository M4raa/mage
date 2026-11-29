import { useCallback, useEffect, useState } from 'react';
import type { LibraryAccountView, LibraryView } from '@shared/ipc';
import { describeError } from '../../describeError';
import type { Notice } from './LibrarySection';
import type { CardAction } from './libraryModel';

// El catálogo de Mage visto desde Ajustes: carga la vista (entradas, cuentas e instalaciones) y aplica una acción en una
// cuenta. Lo instalado se aplica en la SIGUIENTE sesión de la cuenta. Un fallo sale en `notice`, nunca se silencia.

export interface LibraryCatalog {
  readonly view: LibraryView | null;
  readonly notice: Notice | null;
  readonly busy: boolean;
  readonly apply: (action: CardAction | 'install', account: LibraryAccountView, packageId: string, secrets?: Readonly<Record<string, string>>) => Promise<void>;
}

export function useLibraryCatalog(): LibraryCatalog {
  const [view, setView] = useState<LibraryView | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    window.mage
      .libraryView()
      .then(setView)
      .catch((err: unknown) => setNotice({ kind: 'error', text: describeError(err) }));
  }, []);
  const apply = useCallback<LibraryCatalog['apply']>(async (action, account, packageId, secrets) => {
    if (action === 'preview') return;
    setBusy(true);
    try {
      const result = await window.mage.libraryApply({ action, packageId, engine: account.engine, accountDir: account.accountDir, ...(secrets === undefined ? {} : { secrets }) });
      setNotice({ kind: 'result', result });
      setView(await window.mage.libraryView());
    } catch (err) {
      setNotice({ kind: 'error', text: describeError(err) });
    } finally {
      setBusy(false);
    }
  }, []);
  return { view, notice, busy, apply };
}
