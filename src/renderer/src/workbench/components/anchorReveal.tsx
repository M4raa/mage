import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkbenchStore, type DocumentTarget } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { anchorTextMatcher, indexDocumentAnchors } from '../planReferences';
import { lineExists } from '../lineTarget';

// Resaltado de la referencia: cuanto dura, cuanto se espera a que termine el despliegue del
// visor (DISCLOSURE_VARIANTS, 0,18 s) antes de desplazar, cuanto vale un destino sin consumir y cuanto
// se queda el aviso de «ya no esta».
const ANCHOR_HIGHLIGHT_MS = 2000;
const ANCHOR_SCROLL_DELAY_MS = 220;
export const TARGET_TTL_MS = 5000;
const GONE_NOTICE_MS = 5000;
const HIGHLIGHT_CLASSES = ['bg-mg-sel', 'text-mg-sel-ink'];

// Destino pendiente de ESTE documento en ESTA pestana, o null.
export function useDocumentTarget(docId: string): DocumentTarget | null {
  const tabId = usePaneTabId();
  const target = useWorkbenchStore((s) => s.documentTarget);
  return target !== null && target.tabId === tabId && target.docId === docId ? target : null;
}

// Primer encabezado (o elemento de lista, salvo para las secciones) pintado cuyo texto empieza por la clave.
function findAnchorElement(root: HTMLElement, key: string): HTMLElement | null {
  const matcher = anchorTextMatcher(key);
  const selector = key.startsWith('§') ? '[data-md-heading]' : '[data-md-heading], li';
  const candidates = root.querySelectorAll<HTMLElement>(selector);
  return [...candidates].find((el) => matcher.test((el.textContent ?? '').trim())) ?? null;
}

function setHighlight(el: HTMLElement, on: boolean): void {
  if (on) el.setAttribute('data-anchor-highlight', 'true');
  else el.removeAttribute('data-anchor-highlight');
  el.classList.toggle(HIGHLIGHT_CLASSES[0] ?? '', on);
  el.classList.toggle(HIGHLIGHT_CLASSES[1] ?? '', on);
}

// Desplazar hasta el punto de un documento ya pintado y resaltarlo ANCHOR_HIGHLIGHT_MS; o, si el punto no
// esta en el texto actual, avisar. Los temporizadores se limpian al desmontar el visor.
export function useAnchorReveal(): {
  readonly rootRef: React.RefObject<HTMLDivElement | null>;
  readonly gone: boolean;
  readonly reveal: (docId: string, text: string, key: string) => void;
  readonly revealLine: (text: string, line: number) => void;
} {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [gone, setGone] = useState(false);
  const timers = useRef<number[]>([]);
  const highlighted = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach((id) => window.clearTimeout(id));
      if (highlighted.current !== null) setHighlight(highlighted.current, false);
    };
  }, []);

  const later = useCallback((action: () => void, ms: number) => {
    timers.current.push(window.setTimeout(action, ms));
  }, []);

  const reveal = useCallback(
    (docId: string, text: string, key: string) => {
      const found = indexDocumentAnchors(docId, text).some((anchor) => anchor.key === key);
      setGone(!found);
      if (!found) return later(() => setGone(false), GONE_NOTICE_MS);
      later(() => {
        const el = rootRef.current === null ? null : findAnchorElement(rootRef.current, key);
        if (el === null) return setGone(true);
        el.scrollIntoView({ block: 'center' });
        setHighlight(el, true);
        highlighted.current = el;
        later(() => setHighlight(el, false), ANCHOR_HIGHLIGHT_MS);
      }, ANCHOR_SCROLL_DELAY_MS);
    },
    [later],
  );

  // Lo mismo para una línea de un fichero de texto: la marca `data-file-line` la pone el visor. Si el visor no pinta líneas
  // (un Markdown en modo documento, un CSV) no hay a dónde ir y se queda como estaba, sin aviso.
  const revealLine = useCallback(
    (text: string, line: number) => {
      const found = lineExists(text, line);
      setGone(!found);
      if (!found) return later(() => setGone(false), GONE_NOTICE_MS);
      later(() => {
        const root = rootRef.current;
        if (root === null || root.querySelector('[data-file-line]') === null) return;
        const el = root.querySelector<HTMLElement>(`[data-file-line="${line}"]`);
        if (el === null) return setGone(true);
        el.scrollIntoView({ block: 'center' });
        setHighlight(el, true);
        highlighted.current = el;
        later(() => setHighlight(el, false), ANCHOR_HIGHLIGHT_MS);
      }, ANCHOR_SCROLL_DELAY_MS);
    },
    [later],
  );
  return { rootRef, gone, reveal, revealLine };
}

// Una referencia del chat apunta a este documento: se RELEE de disco (pudo cambiar desde que se abrio) y, con el
// contenido nuevo, se busca el punto. En el primer montaje ya hay una lectura en curso. `text` es el contenido de
// texto ya leido (null mientras carga o si el fichero no es de texto).
export function useFileAnchorTarget(docId: string, text: string | null, reload: () => void): { readonly rootRef: React.RefObject<HTMLDivElement | null>; readonly gone: boolean } {
  const target = useDocumentTarget(docId);
  const clearDocumentTarget = useWorkbenchStore((s) => s.clearDocumentTarget);
  const { rootRef, gone, reveal, revealLine } = useAnchorReveal();
  const [awaiting, setAwaiting] = useState<DocumentTarget | null>(null);
  const hadContent = useRef(false);
  useEffect(() => {
    if (target === null) return;
    clearDocumentTarget();
    if (target.key === '' && target.line === null) return;
    if (Date.now() - target.at > TARGET_TTL_MS) return;
    if (hadContent.current) reload();
    setAwaiting(target);
  }, [target, reload, clearDocumentTarget]);
  useEffect(() => {
    hadContent.current = text !== null;
    if (awaiting === null || text === null) return;
    setAwaiting(null);
    if (awaiting.line === null) reveal(docId, text, awaiting.key);
    else revealLine(text, awaiting.line);
  }, [awaiting, text, docId, reveal, revealLine]);
  return { rootRef, gone };
}

export function GoneNotice(): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-anchor-gone="true" className="shrink-0 border-b border-mg-border-subtle p-[8px_10px] text-ui-sm text-mg-muted">
      {t('chat.references.gone')}
    </div>
  );
}
