import { useLayoutEffect, useMemo, useState } from 'react';
import { pageOfLocation, paginateBlocks, type EntryLocation, type SidebarBlock, type SidebarPage } from '../../sidebarPages';
import { useT } from '../../../i18n/uiLanguage';

export interface SidebarPaging {
  // Para la zona de la lista: su alto es el de cada página.
  readonly listRef: (node: HTMLDivElement | null) => void;
  readonly page: SidebarPage;
  readonly index: number;
  readonly total: number;
  readonly goTo: (index: number) => void;
}

// Alto disponible de la lista, medido antes de pintar y cada vez que cambia (redimensionar el panel o la ventana, abrir
// el editor de proyecto encima). Null hasta la primera medida.
function useListHeight(): { readonly height: number | null; readonly ref: (node: HTMLDivElement | null) => void } {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (node === null) return;
    const measure = (): void => setHeight(node.clientHeight > 0 ? node.clientHeight : null);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { height, ref: setNode };
}

// Página que se enseña: la que contiene la conversación activa (o la que se pidió localizar) mientras el usuario no pase
// de página; al cambiar la conversación, el filtro o el alto, vuelve a la suya. `resetKey` resume lo que la devuelve.
export function useSidebarPages(blocks: readonly SidebarBlock[], target: EntryLocation | null, resetKey: string): SidebarPaging {
  const list = useListHeight();
  const pages = useMemo(() => (list.height === null ? [[]] : paginateBlocks(blocks, list.height)), [blocks, list.height]);
  const key = `${resetKey}|${list.height ?? ''}`;
  const [chosen, setChosen] = useState<{ readonly key: string; readonly index: number } | null>(null);
  const last = pages.length - 1;
  const index = chosen !== null && chosen.key === key ? Math.min(chosen.index, last) : Math.max(0, pageOfLocation(pages, target));
  return {
    listRef: list.ref,
    page: pages[index] ?? [],
    index,
    total: pages.length,
    goTo: (next) => setChosen({ key, index: Math.max(0, Math.min(next, last)) }),
  };
}

const PAGER_BUTTON_CLASS = 'rounded-mg-ctl px-[8px] py-[3px] text-mg-icon hover:bg-mg-hover hover:text-mg-body disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-mg-icon';

// «Anterior · n/N · Siguiente» al pie del lateral; con una sola página no se enseña.
export function SidebarPager({ index, total, onGo }: { readonly index: number; readonly total: number; readonly onGo: (index: number) => void }): React.JSX.Element | null {
  const t = useT();
  if (total <= 1) return null;
  return (
    <nav data-sidebar-pager="true" aria-label={t('sidebar.pager.aria')} className="flex flex-none items-center justify-between border-t border-mg-border-subtle px-[6px] py-[4px] text-ui-sm">
      <button type="button" data-pager="previous" disabled={index === 0} onClick={() => onGo(index - 1)} className={PAGER_BUTTON_CLASS}>
        {t('sidebar.pager.previous')}
      </button>
      <span data-pager-position={`${index + 1}/${total}`} aria-live="polite" className="text-mg-muted">
        {t('sidebar.pager.position', { page: index + 1, total })}
      </span>
      <button type="button" data-pager="next" disabled={index === total - 1} onClick={() => onGo(index + 1)} className={PAGER_BUTTON_CLASS}>
        {t('sidebar.pager.next')}
      </button>
    </nav>
  );
}
