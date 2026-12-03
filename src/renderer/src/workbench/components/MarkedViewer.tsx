import { useEffect, useMemo, useRef, useState } from 'react';
import type { GitFileDiff, GitFileDiffMode } from '@shared/git';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { useWorkbenchStore } from '../workbenchStore';
import { parseStructuredPatch } from '../diffLines';
import { canAskFileDiff } from '../filesPanelView';
import { DiffView } from './DiffView';
import { messageOf } from './useProjectFile';

// El fichero editado ENTERO con las líneas cambiadas marcadas (+ en verde, − en rojo, en su sitio y con la numeración
// doble del visor de diffs). Lo que cambió lo dice `git diff HEAD` sobre ese fichero, no la suma de las ediciones de la
// conversación: cada edición numera sus líneas contra el fichero de SU momento, y componerlas entre sí (y con lo que
// cambió el usuario) es otro problema. Si el agente hace commit, las marcas desaparecen: ya no son cambios pendientes.

export type MarksMode = 'changes' | 'document';

export interface FileDiffParams {
  readonly docId: string;
  readonly cwd: string;
  readonly path: string;
  // Solo se pregunta mientras sea cierto (un texto editado, ya leído).
  readonly enabled: boolean;
  // Cambia cuando el fichero se vuelve a leer (una herramienta lo tocó, git cambió o se guardó): hay que volver a preguntar.
  readonly refreshKey: unknown;
  readonly setError: (message: string | null) => void;
  // Ausente = el fichero entero como contexto (el visor de Ficheros); `hunks` = solo el contexto de cada cambio (panel Git).
  readonly mode?: GitFileDiffMode;
  // Ruta de origen de un renombrado (la del estado de git): el diff enseña lo que cambió, no el fichero entero como añadido.
  readonly origPath?: string;
}

// El diff del fichero según main. `null` mientras no se ha pedido o no ha llegado; una respuesta más vieja que otra ya
// pedida se descarta, y al volver a preguntar se conserva la anterior hasta que llegue la nueva (sin parpadeo).
export function useFileDiff({ docId, cwd, path, enabled, refreshKey, setError, mode, origPath }: FileDiffParams): GitFileDiff | null {
  const tabId = usePaneTabId();
  const accountDir = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.accountId ?? null);
  const git = useWorkbenchStore((s) => s.gitByCwd[cwd]?.snapshot);
  const ask = enabled && accountDir !== null && canAskFileDiff(docId, git);
  const [diff, setDiff] = useState<GitFileDiff | null>(null);
  const requestRef = useRef(0);
  useEffect(() => {
    requestRef.current += 1;
    const request = requestRef.current;
    if (!ask || accountDir === null) {
      setDiff(null);
      return;
    }
    void window.mage.gitFileDiff({ cwd, accountDir, path, mode, origPath }).then(
      (next) => {
        if (request === requestRef.current) setDiff(next);
      },
      (err: unknown) => {
        if (request === requestRef.current) setError(messageOf(err));
      },
    );
  }, [ask, accountDir, cwd, path, mode, origPath, refreshKey, setError]);
  return diff;
}

// Sin git (no hay binario, repo o confianza) el texto se ve normal y esta línea dice por qué no hay marcas.
export function NoGitNotice(): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-file-marks="none" className="shrink-0 border-b border-mg-border-subtle px-[10px] py-[4px] text-[10.5px] text-mg-muted">
      {t('chat.files.marksNoGit')}
    </div>
  );
}

// «Cambios / Documento» de un Markdown editado: empieza en Cambios.
export function MarksToggle({ mode, onChange }: { readonly mode: MarksMode; readonly onChange: (mode: MarksMode) => void }): React.JSX.Element {
  const t = useT();
  const buttons: readonly { readonly value: MarksMode; readonly label: string }[] = [
    { value: 'changes', label: t('chat.files.marksChanges') },
    { value: 'document', label: t('chat.files.marksDocument') },
  ];
  return (
    <div role="group" aria-label={t('chat.files.marksView')} data-marks-toggle="true" className="flex shrink-0 gap-[2px] border-b border-mg-border-subtle px-[8px] py-[4px]">
      {buttons.map(({ value, label }) => (
        <button
          key={value}
          aria-pressed={mode === value}
          data-marks-mode={value}
          onClick={() => onChange(value)}
          className={`rounded-[5px] px-[10px] py-[2px] text-[10.5px] ${mode === value ? 'bg-mg-sel text-mg-sel-ink' : 'text-mg-muted hover:bg-mg-hover'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function MarkedBody({ name, diff }: { readonly name: string; readonly diff: Extract<GitFileDiff, { kind: 'changes' }> }): React.JSX.Element {
  const t = useT();
  const lines = useMemo(() => parseStructuredPatch(diff.hunks) ?? [], [diff]);
  return (
    <div data-file-marks="changes" className="flex min-h-0 flex-1 flex-col">
      {!diff.full && (
        <div role="status" data-marks-partial="true" className="shrink-0 border-b border-mg-border-subtle px-[10px] py-[4px] text-[10.5px] text-mg-muted">
          {t('chat.files.marksOnlyChanges')}
        </div>
      )}
      <DiffView lines={lines} path={name} fill />
    </div>
  );
}
