// Resaltado de la búsqueda dentro de la conversación con la API de resaltados de CSS (`::highlight` en index.css): rangos
// sobre el texto ya pintado, sin tocar el Markdown. Solo las filas montadas de la lista virtual; al desplazarse se recalcula.
import { findMatches } from './chatSearch';

const ALL_MATCHES = 'mg-chat-search';
const CURRENT_MATCH = 'mg-chat-search-current';

// Rangos de cada panel con la búsqueda abierta: los nombres de resaltado son globales y con dos paneles uno borraría al otro.
const rangesByOwner = new Map<string, { readonly all: readonly Range[]; readonly current: readonly Range[] }>();

function publish(name: string, ranges: readonly Range[]): void {
  if (ranges.length === 0) CSS.highlights.delete(name);
  else CSS.highlights.set(name, new Highlight(...ranges));
}

function publishAll(): void {
  const owners = [...rangesByOwner.values()];
  publish(ALL_MATCHES, owners.flatMap((owner) => owner.all));
  publish(CURRENT_MATCH, owners.flatMap((owner) => owner.current));
}

function rangesIn(root: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text;
    for (const match of findMatches(text.data, query)) {
      const range = document.createRange();
      range.setStart(text, match.start);
      range.setEnd(text, match.end);
      ranges.push(range);
    }
  }
  return ranges;
}

export interface CurrentMatchTarget {
  readonly rowKey: string;
  readonly occurrence: number;
}

// Resalta las coincidencias de las filas pintadas y devuelve el rango de la actual si su fila está montada. Una coincidencia
// partida entre dos nodos de texto (p. ej. media palabra en negrita) no se resalta, aunque cuente.
export function highlightChatSearch(owner: string, scroller: HTMLElement, query: string, current: CurrentMatchTarget | null): Range | null {
  const all: Range[] = [];
  let currentRange: Range | null = null;
  for (const row of scroller.querySelectorAll<HTMLElement>('[data-chat-row]')) {
    const ranges = rangesIn(row, query);
    all.push(...ranges);
    if (current !== null && row.dataset.rowKey === current.rowKey && ranges.length > 0) currentRange = ranges[Math.min(current.occurrence, ranges.length - 1)] ?? null;
  }
  rangesByOwner.set(owner, { all, current: currentRange === null ? [] : [currentRange] });
  publishAll();
  return currentRange;
}

export function clearChatSearchHighlights(owner: string): void {
  if (!rangesByOwner.delete(owner)) return;
  publishAll();
}

// Lleva el rango al centro de la vista si no se ve entero.
export function revealRange(scroller: HTMLElement, range: Range): void {
  const box = range.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  if (box.top >= view.top && box.bottom <= view.bottom) return;
  scroller.scrollTop += box.top - view.top - view.height / 2 + box.height / 2;
}
