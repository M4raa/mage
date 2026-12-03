import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectFileContent } from '@shared/ipc';
import { describeError } from '../describeError';
import type { FileLoad, ViewerKind } from '../filesPanelView';

export interface FileLoadTarget {
  readonly cwd: string;
  readonly path: string;
  readonly kind: ViewerKind;
  readonly sheetIndex: number;
}

function fetchFile({ cwd, path, kind, sheetIndex }: FileLoadTarget): Promise<FileLoad> {
  if (kind === 'image' || kind === 'pdf') return window.mage.projectFileMediaUrl({ cwd, path }).then((media) => ({ kind: 'media', media }));
  if (kind === 'xlsx') return window.mage.projectFileSheet({ cwd, path, sheetIndex }).then((sheet) => ({ kind: 'sheet', sheet }));
  return window.mage.readProjectFile({ cwd, path }).then((content) => ({ kind: 'text', content }));
}

export function messageOf(err: unknown): string {
  return err instanceof Error ? describeError(err) : String(err);
}

// El fichero abierto en el visor. `load(silent)` lo vuelve a leer: sin `silent` vacía antes lo que se veía (carga
// nueva); con `silent` conserva lo anterior hasta que llegue lo nuevo (refresco). Devuelve si la respuesta se aplicó:
// una lectura más antigua que otra ya pedida se descarta.
export function useProjectFile(target: FileLoadTarget): {
  readonly loaded: FileLoad | null;
  readonly error: string | null;
  readonly load: (silent: boolean) => Promise<boolean>;
  readonly replaceText: (content: ProjectFileContent) => void;
  readonly setError: (message: string | null) => void;
} {
  const { cwd, path, kind, sheetIndex } = target;
  const [loaded, setLoaded] = useState<FileLoad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const hasLoadedRef = useRef(false);

  const load = useCallback(
    (silent: boolean): Promise<boolean> => {
      requestRef.current += 1;
      const request = requestRef.current;
      setError(null);
      if (!silent) setLoaded(null);
      return fetchFile({ cwd, path, kind, sheetIndex }).then(
        (next) => {
          if (request !== requestRef.current) return false;
          hasLoadedRef.current = true;
          setLoaded(next);
          return true;
        },
        (err: unknown) => {
          if (request === requestRef.current) setError(messageOf(err));
          return false;
        },
      );
    },
    [cwd, path, kind, sheetIndex],
  );

  // La primera lectura vacía; al cambiar de hoja se conserva la tabla hasta que llegue la otra.
  useEffect(() => {
    void load(hasLoadedRef.current);
  }, [load]);

  const replaceText = useCallback((content: ProjectFileContent) => setLoaded({ kind: 'text', content }), []);
  return { loaded, error, load, replaceText, setError };
}

// Ejecuta `refresh` cuando cambia alguna de las señales (y solo si `enabled`): releer el fichero cuando una herramienta
// lo toca o cuando git cambia, nunca mientras se edita.
export function useRefreshOnChange(signals: readonly unknown[], enabled: boolean, refresh: () => void): void {
  const latest = useRef({ enabled, refresh });
  const previous = useRef(signals);
  useEffect(() => {
    latest.current = { enabled, refresh };
    const changed = signals.some((signal, index) => !Object.is(signal, previous.current[index]));
    previous.current = signals;
    if (changed && latest.current.enabled) latest.current.refresh();
  });
}
