import { useEffect, useMemo, useState } from 'react';
import type { AccountArtifacts } from '@shared/artifactLibrary';
import { useT } from '../../i18n/uiLanguage';
import { recentArtifacts } from '../artifactsLibraryModel';
import { artifactsSource } from '../artifactsSource';
import { relativeTime } from '../conversationList';
import { describeError } from '../describeError';
import { useWorkbenchStore } from '../workbenchStore';
import { Hint } from './TranscriptHint';

const COMPACT_LIMIT = 5; // artifacts que enseña la lista compacta; el resto, en «Ver todos»

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly entries: readonly AccountArtifacts[] }
  | { readonly kind: 'error'; readonly message: string };

// Lee la lista de las cuentas una vez al montar (main la cachea); `alive` evita pintar tras desmontar.
function useArtifactEntries(): Load {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    artifactsSource
      .list({ refresh: false })
      .then((entries) => alive && setLoad({ kind: 'ready', entries }))
      .catch((err: unknown) => alive && setLoad({ kind: 'error', message: describeError(err) }));
    return () => {
      alive = false;
    };
  }, []);
  return load;
}

// Panel «Artifacts» en el borde izquierdo: los más recientes de todas las cuentas (título y hace cuánto) y «Ver todos», que
// abre la pantalla completa con el visor.
export function ArtifactsCompactList(): React.JSX.Element {
  const t = useT();
  const openLibrary = useWorkbenchStore((s) => s.openArtifactsLibrary);
  const load = useArtifactEntries();
  const items = useMemo(() => (load.kind === 'ready' ? recentArtifacts(load.entries, COMPACT_LIMIT) : []), [load]);
  return (
    <div data-artifacts-compact="true" className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end border-b border-mg-border-subtle px-[10px] py-[6px]">
        <button data-artifacts-open-library onClick={openLibrary} className="rounded-mg-ctl border border-mg-border-ctrl px-[8px] py-[2px] text-ui-sm text-mg-body2 hover:bg-mg-hover">
          {t('artifactsPanel.viewAll')}
        </button>
      </div>
      {load.kind === 'error' && <Hint text={t('artifactsPanel.loadError', { error: load.message })} />}
      {load.kind === 'ready' && items.length === 0 && <Hint text={t('artifactsPanel.empty')} />}
      {items.length > 0 && (
        <ul className="flex min-h-0 flex-col gap-px overflow-y-auto p-[4px_6px]">
          {items.map((item) => (
            <li key={`${item.accountId}:${item.id}`} data-artifacts-compact-row={item.id} className="flex h-[28px] items-center gap-[9px] rounded-mg-ctl px-[8px] text-ui-lg text-mg-body hover:bg-mg-hover">
              <span className="min-w-0 flex-1 truncate" title={item.title}>{item.title.length > 0 ? item.title : t('artifactsLibrary.untitled')}</span>
              {item.sortTime !== null && <span className="shrink-0 text-ui-sm text-mg-muted">{relativeTime(item.sortTime)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
