import { EditorView, Decoration, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { history } from '@codemirror/commands';
import { EditorState, Facet, type Compartment, type Extension, type Range, type Transaction, type TransactionSpec } from '@codemirror/state';
import { findImageTokens } from '@shared/imageRefs';
import { decorationRangesFor, type DecorationKind } from './promptDecorations';
import { EMPTY_PROMPT_TOKEN_CONTEXT, tokenRangesFor, type PromptTokenContext, type PromptTokenKind } from './promptTokens';
import { isFileDrag } from './tabActions';

// Todo lo específico de CodeMirror 6 vive AQUÍ y en `PromptEditor.tsx`, en ningún otro sitio: la lógica (qué decorar,
// qué hace Enter, qué adjuntos valen) está en módulos puros y probados.
//
// Qué NO se instala: `@codemirror/lang-markdown` (+345 kB de parsers que Mage no usa), `@codemirror/autocomplete` (el
// popover de «/» de Mage ya existe y mira TODO el texto, no el token bajo el cursor) y el `defaultKeymap` entero
// (colisiona con Enter, Tab, Shift+Tab y Escape): solo `standardKeymap` e `historyKeymap`. Ver
// docs/arquitectura/interfaz-chat.md#invariantes-y-trampas.

// Clase CSS por tipo de decoracion. El estilo vive en `index.css` con los tokens del tema, para que
// conmute en claro/oscuro y en un tema importado como todo lo demas.
const CLASS_BY_KIND: Readonly<Record<DecorationKind, string>> = {
  'bullet-painted': 'cm-mg-bullet-painted',
  ordinal: 'cm-mg-ordinal',
  'marker-hidden': 'cm-mg-marker-hidden',
  'list-indent': 'cm-mg-list-indent',
  strong: 'cm-mg-strong',
  em: 'cm-mg-em',
  code: 'cm-mg-code',
  fence: 'cm-mg-fence',
  'heading-1': 'cm-mg-h1',
  'heading-2': 'cm-mg-h2',
  'heading-3': 'cm-mg-h3',
  'heading-4': 'cm-mg-h4',
  'heading-5': 'cm-mg-h5',
  'heading-6': 'cm-mg-h6',
};

// Anchos fijos de lo que va delante del texto de una línea de lista. La fuente del prompt es proporcional: con
// anchos fijos, la sangría francesa (las líneas envueltas empiezan donde el texto, no en el borde) se calcula sin medir.
const LIST_SPACE_EM = 0.5; // cada espacio de la sangría
const LIST_ORDINAL_CHAR_EM = 0.55; // cada carácter de «12. »
const LIST_BULLET_EM = 1.2; // la viñeta con su hueco
const toEm = (value: number): string => `${Number(value.toFixed(2))}em`;

// La viñeta como WIDGET que sustituye al `- `. Con la marca `font-size: 0` + `::before` el `•` se perdía
// con el cursor justo delante o detrás. El rango es atómico, como `[Imagen N]`: el cursor lo salta y
// Backspace/Supr lo borran entero. El documento conserva el `- ` literal: lo enviado sigue siendo markdown.
class BulletWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  override toDOM(): HTMLElement {
    const bullet = document.createElement('span');
    bullet.className = CLASS_BY_KIND['bullet-painted'];
    // El hueco va DENTRO del widget (ancho fijo): con un margen, el cursor quedaba pegado a la viñeta hasta escribir.
    bullet.style.width = toEm(LIST_BULLET_EM);
    bullet.textContent = '•';
    return bullet;
  }
}

const bulletDecoration = Decoration.replace({ widget: new BulletWidget() });

export interface PromptDecorationSets {
  readonly all: DecorationSet;
  readonly atomic: DecorationSet; // solo las viñetas
}

// Ancho (em) de un tramo de la cabeza de una lista; 0 si el tramo no es de la cabeza.
function listWidthEm(kind: DecorationKind, length: number): number {
  if (kind === 'bullet-painted') return LIST_BULLET_EM;
  if (kind === 'ordinal') return length * LIST_ORDINAL_CHAR_EM;
  if (kind === 'list-indent') return length * LIST_SPACE_EM;
  return 0;
}

function decorationFor(kind: DecorationKind, length: number): Decoration {
  if (kind === 'bullet-painted') return bulletDecoration;
  const width = listWidthEm(kind, length);
  if (width === 0) return Decoration.mark({ class: CLASS_BY_KIND[kind] });
  return Decoration.mark({ class: CLASS_BY_KIND[kind], attributes: { style: `width: ${toEm(width)}` } });
}

// Sangría francesa de cada línea de lista: `padding-left` del ancho de su cabeza y `text-indent` negativo del mismo
// valor, así la primera línea empieza en el borde y las envueltas, alineadas con el texto.
function hangingIndents(state: EditorState, ranges: readonly { readonly from: number; readonly to: number; readonly kind: DecorationKind }[]): Range<Decoration>[] {
  const hangByLine = new Map<number, number>();
  for (const range of ranges) {
    const width = listWidthEm(range.kind, range.to - range.from);
    if (width === 0) continue;
    const lineFrom = state.doc.lineAt(range.from).from;
    hangByLine.set(lineFrom, (hangByLine.get(lineFrom) ?? 0) + width);
  }
  return [...hangByLine].map(([lineFrom, hang]) =>
    Decoration.line({ class: 'cm-mg-list-line', attributes: { style: `padding-left: ${toEm(hang)}; text-indent: -${toEm(hang)}` } }).range(lineFrom),
  );
}

// Decoraciones del documento con el modulo PURO. `sort: true` porque `Decoration.set` exige orden por posicion y el
// modulo emite por lineas. Recibe el estado (no la vista) para poder probarse sin DOM.
export function buildPromptDecorations(state: EditorState): PromptDecorationSets {
  const text = state.doc.toString();
  const cursorLine = state.doc.lineAt(state.selection.main.head).number - 1;
  const ranges = decorationRangesFor(text, cursorLine);
  const all = [
    ...ranges.map((range) => decorationFor(range.kind, range.to - range.from).range(range.from, Math.min(range.to, text.length))),
    ...hangingIndents(state, ranges),
  ];
  const bullets = ranges.filter((range) => range.kind === 'bullet-painted').map((range) => bulletDecoration.range(range.from, Math.min(range.to, text.length)));
  return { all: Decoration.set(all, true), atomic: Decoration.set(bullets, true) };
}

const decorationsPlugin = ViewPlugin.fromClass(
  class {
    sets: PromptDecorationSets;

    constructor(view: EditorView) {
      this.sets = buildPromptDecorations(view.state);
    }

    update(update: ViewUpdate): void {
      // Tambien al mover el cursor: de eso depende que el marcador de la linea editada se VEA.
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.sets = buildPromptDecorations(update.state);
      }
    }
  },
  {
    decorations: (value) => value.sets.all,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.sets.atomic ?? Decoration.none),
  },
);

// `[Imagen N]` como BLOQUE: una marca `cm-mg-imgref` y rango atómico, para que el cursor lo salte y Backspace o Supr
// lo borren entero. Quitar además el adjunto lo hace la barra al ver un borrado.
const imageRefMark = Decoration.mark({ class: 'cm-mg-imgref' });

function buildImageRefDecorations(view: EditorView): DecorationSet {
  const marks = findImageTokens(view.state.doc.toString()).map((token) => imageRefMark.range(token.from, token.to));
  return Decoration.set(marks);
}

const imageRefPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildImageRefDecorations(view);
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) this.decorations = buildImageRefDecorations(update.view);
    }
  },
  {
    decorations: (value) => value.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
  },
);

// Enlaces, comandos y menciones resaltados mientras se escriben. Lo que es comando o mención depende del catálogo y de
// las fichas del borrador: entra por esta faceta, que `PromptEditor` reconfigura sin recrear el editor.
export const promptTokenContext = Facet.define<PromptTokenContext, PromptTokenContext>({
  combine: (values) => values[0] ?? EMPTY_PROMPT_TOKEN_CONTEXT,
});

const TOKEN_MARKS: Readonly<Record<PromptTokenKind, Decoration>> = {
  link: Decoration.mark({ class: 'cm-mg-link' }),
  skill: Decoration.mark({ class: 'cm-mg-skill' }),
  mention: Decoration.mark({ class: 'cm-mg-mention' }),
};

export function buildTokenDecorations(state: EditorState): DecorationSet {
  const ranges = tokenRangesFor(state.doc.toString(), state.facet(promptTokenContext));
  return Decoration.set(ranges.map((range) => TOKEN_MARKS[range.kind].range(range.from, range.to)));
}

const tokenPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildTokenDecorations(view.state);
    }

    update(update: ViewUpdate): void {
      const contextChanged = update.startState.facet(promptTokenContext) !== update.state.facet(promptTokenContext);
      if (update.docChanged || contextChanged) this.decorations = buildTokenDecorations(update.state);
    }
  },
  { decorations: (value) => value.decorations },
);

// Transacciones para poner `value` en el editor desde fuera (limpiar al enviar, dictado, cambiar de pestaña), en orden.
// Con `freshHistory` (el compartimento del historial, al cambiar de pestaña) el reemplazo no entra en el historial y
// este vuelve a empezar: el editor es uno por panel, y Ctrl+Z en la pestaña B deshacía el cambio a B y traía el texto
// de A. Quitar y volver a poner `history()` es lo que lo vacía: reconfigurarlo sin quitarlo conserva su estado.
export function externalReplaceSpecs(state: EditorState, value: string, freshHistory: Compartment | null): readonly TransactionSpec[] {
  const replace: TransactionSpec = state.doc.toString() === value
    ? {}
    : { changes: { from: 0, to: state.doc.length, insert: value }, selection: { anchor: value.length }, scrollIntoView: true };
  if (freshHistory === null) return [replace];
  return [{ ...replace, effects: freshHistory.reconfigure([]) }, { effects: freshHistory.reconfigure(history()) }];
}

// Tema del editor. El alto maximo es UNA regla CSS, no un efecto de JS: con el `<textarea>` habia un
// efecto que medía `scrollHeight` en cada tecla Y un `max-h-[200px]` en la clase, o sea el mismo numero
// escrito dos veces.
export const PROMPT_MAX_HEIGHT_PX = 200;

const promptTheme = EditorView.theme({
  '&': { fontSize: 'var(--text-ui-base)', color: 'var(--color-mg-text)' },
  // 4px arriba y abajo: una linea (~19,4 px) queda centrada con los botones de 28 px de «+» y enviar.
  '.cm-content': { padding: '4px 0', fontFamily: 'inherit', caretColor: 'var(--color-mg-text)' },
  '.cm-scroller': { maxHeight: `${PROMPT_MAX_HEIGHT_PX}px`, overflowY: 'auto', lineHeight: '1.55', fontFamily: 'inherit' },
  '.cm-line': { padding: '0' },
  '&.cm-focused': { outline: 'none' },
  '.cm-placeholder': { color: 'var(--color-mg-muted)' },
});

// Los ficheros soltados sobre el editor los adjunta el panel (ChatPane), no CodeMirror: sin esto, CodeMirror
// insertaría el CONTENIDO del fichero como texto. Devolver `true` solo salta el manejo propio de CodeMirror; el
// evento sigue subiendo hasta el panel.
const fileDropGuard = EditorView.domEventHandlers({
  drop: (event) => event.dataTransfer !== null && isFileDrag(event.dataTransfer.types),
});

// Tiempo que la región en vivo de CodeMirror conserva un anuncio (p. ej. «Selection deleted»): un lector de pantalla lo
// lee al cambiar la región (aria-live polite); después se vacía para que no quede texto viejo delante del placeholder.
const ANNOUNCEMENT_CLEAR_MS = 1500;

export function announcesSomething(transactions: readonly Transaction[]): boolean {
  return transactions.some((tr) => tr.effects.some((effect) => effect.is(EditorView.announce)));
}

export interface AnnouncementCleaner {
  readonly onAnnounce: () => void;
  readonly dispose: () => void;
}

export interface AnnouncementCleanerDeps {
  readonly clear: () => void;
  readonly setTimer: (fn: () => void, ms: number) => () => void; // devuelve el cancelador
  readonly delayMs: number;
}

export function createAnnouncementCleaner(deps: AnnouncementCleanerDeps): AnnouncementCleaner {
  let cancelPending: (() => void) | null = null;
  const dispose = (): void => {
    cancelPending?.();
    cancelPending = null;
  };
  const onAnnounce = (): void => {
    dispose();
    cancelPending = deps.setTimer(() => {
      cancelPending = null;
      deps.clear();
    }, deps.delayMs);
  };
  return { onAnnounce, dispose };
}

// Vacía la región `.cm-announced` un rato después de cada anuncio. El anuncio NO se quita (sigue siendo accesible).
const announcementCleanupPlugin = ViewPlugin.fromClass(
  class {
    private readonly cleaner: AnnouncementCleaner;

    constructor(view: EditorView) {
      this.cleaner = createAnnouncementCleaner({
        clear: () => {
          const region = view.dom.querySelector('.cm-announced');
          if (region !== null) region.textContent = '';
        },
        setTimer: (fn, ms) => {
          const id = window.setTimeout(fn, ms);
          return () => window.clearTimeout(id);
        },
        delayMs: ANNOUNCEMENT_CLEAR_MS,
      });
    }

    update(update: ViewUpdate): void {
      if (announcesSomething(update.transactions)) this.cleaner.onAnnounce();
    }

    destroy(): void {
      this.cleaner.dispose();
    }
  },
);

export function promptExtensions(): readonly Extension[] {
  return [decorationsPlugin, imageRefPlugin, tokenPlugin, announcementCleanupPlugin, fileDropGuard, promptTheme, EditorView.lineWrapping, EditorState.allowMultipleSelections.of(false)];
}
