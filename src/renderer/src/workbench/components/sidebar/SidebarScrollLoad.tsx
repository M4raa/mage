import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { loadedCountFor, mergeLoadedPages, paginateBlocks, type EntryLocation, type PageSegment, type SidebarBlock } from '../../sidebarPages';

// Distancia al final de la lista a la que ya se carga el tramo siguiente, para que el usuario no llegue a verlo vacío.
export const SIDEBAR_PRELOAD_PX = 200;

export interface SidebarScrollLoad {
  // Para la zona de la lista: su alto es el de cada tramo y es la raíz del observador.
  readonly listRef: (node: HTMLDivElement | null) => void;
  // Para el centinela del final, que solo se pinta si quedan tramos.
  readonly sentinelRef: (node: HTMLDivElement | null) => void;
  readonly segments: readonly PageSegment[];
  readonly hasMore: boolean;
}

// Alto disponible de la lista, medido antes de pintar y cada vez que cambia (redimensionar el panel o la ventana, abrir
// el editor de proyecto encima). Null hasta la primera medida.
function useListHeight(): { readonly node: HTMLDivElement | null; readonly height: number | null; readonly ref: (node: HTMLDivElement | null) => void } {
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
  return { node, height, ref: setNode };
}

// Llama a `onNear` cuando el centinela entra a `SIDEBAR_PRELOAD_PX` del final de la lista. El observador se rehace con
// cada `generation` (los tramos cargados): si el centinela sigue a la vista tras sumar uno, su primera lectura vuelve a
// disparar, y así la lista se llena hasta pasar de su alto.
function useNearEnd(root: HTMLDivElement | null, sentinel: HTMLDivElement | null, generation: string, onNear: () => void): void {
  useEffect(() => {
    if (root === null || sentinel === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onNear();
    }, { root, rootMargin: `0px 0px ${SIDEBAR_PRELOAD_PX}px 0px` });
    observer.observe(sentinel);
    return () => observer.disconnect();
    // `onNear` cambia en cada render; lo que cuenta para rehacer el observador es `generation`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, sentinel, generation]);
}

// Lista del lateral que carga tramos (del alto de la lista) al acercarse al final. La conversación activa o la que se
// pidió localizar siempre está cargada. Lo cargado vuelve a un tramo, y la lista arriba, solo cuando cambia `resetKey`
// (filtro, búsqueda, proyecto enfocado): cambiar de conversación o de alto no pliega la lista bajo el usuario.
export function useSidebarScrollLoad(blocks: readonly SidebarBlock[], target: EntryLocation | null, resetKey: string): SidebarScrollLoad {
  const list = useListHeight();
  const [sentinel, setSentinel] = useState<HTMLDivElement | null>(null);
  const pages = useMemo(() => (list.height === null ? [[]] : paginateBlocks(blocks, list.height)), [blocks, list.height]);
  const [requested, setRequested] = useState({ key: resetKey, count: 1 });
  const count = loadedCountFor(pages, target, requested.key === resetKey ? requested.count : 1);
  useEffect(() => {
    if (requested.key !== resetKey || requested.count < count) setRequested({ key: resetKey, count });
  }, [requested, resetKey, count]);
  useLayoutEffect(() => {
    if (list.node !== null) list.node.scrollTop = 0;
  }, [list.node, resetKey]);
  const hasMore = count < pages.length;
  useNearEnd(list.node, hasMore ? sentinel : null, `${resetKey}|${count}`, () => setRequested({ key: resetKey, count: count + 1 }));
  return { listRef: list.ref, sentinelRef: setSentinel, segments: useMemo(() => mergeLoadedPages(pages, count), [pages, count]), hasMore };
}
