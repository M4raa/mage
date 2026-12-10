import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { EditorView, keymap, placeholder as cmPlaceholder, type ViewUpdate } from '@codemirror/view';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { history, historyKeymap, isolateHistory, standardKeymap } from '@codemirror/commands';
import { externalReplaceSpecs, promptExtensions, promptTokenContext } from '../promptExtensions';
import type { PromptTokenContext } from '../promptTokens';
import type { TextState } from '../promptEditing';
import { withoutImageTokens } from '@shared/imageRefs';
import { droppedLink, isLinkDrag } from '../linkDrop';

// Envoltorio de CodeMirror 6 para el prompt. Todo lo específico de CM6 vive aquí y en `promptExtensions.ts`; el
// resto de la app habla de `TextState` (valor y selección), que usan `promptEditing` y `promptEnter`.
//
// El puente de teclado es el punto delicado: el resolver de Mage casa por `event.code` (posición física, portable
// entre distribuciones) y el keymap de CM6 por `event.key`. No se traduce entre los dos: un handler de máxima
// precedencia delega en el `onKeyDown` de la barra, que ya resuelve con los overrides, sus guards y su orden.
// Devuelve `true` solo cuando ha actuado; devolverlo de más deja el editor sordo a teclas que nadie ha reclamado.

export interface PromptEditorHandle {
  focus: () => void;
  getTextState: () => TextState;
  // Aplica un resultado de `promptEditing` (indentar, desindentar, continuar lista) como una transacción,
  // reponiendo la selección. `separateUndoStep`: Ctrl+Z la deshace sola, sin juntarla con lo escrito justo antes.
  applyTextState: (next: TextState, options?: { readonly separateUndoStep?: boolean }) => void;
  // Caja en pantalla del carácter en `pos` (null si aún no está pintado): ancla los popovers de `@` y `/`.
  coordsAt: (pos: number) => { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } | null;
}

export interface PromptEditorProps {
  readonly value: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly ariaLabel: string;
  // `userDeleted`: el cambio es un borrado del usuario (Backspace/Supr/borrar palabra), no un cortar ni un
  // cambio por programa. Con él la barra quita el adjunto de un `[Imagen N]` borrado.
  readonly onChange: (value: string, userDeleted: boolean) => void;
  // La posicion del cursor (de la seleccion principal) cambia, por escribir o por moverse: el popover de menciones `@` la necesita sin esperar a una tecla.
  readonly onSelectionChange: (cursor: number) => void;
  // Devuelve `true` si la tecla se ha consumido (entonces CodeMirror no la ve).
  readonly onKeyDown: (event: KeyboardEvent) => boolean;
  readonly onPasteFiles: (files: readonly File[]) => void;
  // Qué es comando y qué es mención en el texto (catálogo «/» y fichas del borrador), para resaltarlos.
  readonly highlightContext: PromptTokenContext;
  // De quién es el deshacer (la pestaña del panel): el editor es uno por panel y no se recrea al cambiar de pestaña.
  readonly historyKey: string;
  readonly handleRef: Ref<PromptEditorHandle>;
}

// `cut` tambien es un evento `delete.*`, pero NO borra el adjunto (el usuario puede pegar el token en otro
// sitio): se excluye.
function isUserDelete(update: ViewUpdate): boolean {
  return update.transactions.some((tr) => tr.isUserEvent('delete') && !tr.isUserEvent('delete.cut'));
}

// El editor acepta un enlace arrastrado (si no, la guarda del documento lo deja en `dropEffect = 'none'`). No con el editor desactivado.
function acceptLinkDrag(event: DragEvent, view: EditorView): boolean {
  if (event.dataTransfer === null || view.contentDOM.getAttribute('contenteditable') === 'false') return false;
  if (!isLinkDrag([...event.dataTransfer.types])) return false;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  return true;
}

// La URL soltada entra como texto donde se suelta (o en el cursor, si el punto no cae en el texto).
function insertDroppedLink(event: DragEvent, view: EditorView): boolean {
  if (!acceptLinkDrag(event, view)) return false;
  const url = droppedLink((format) => event.dataTransfer?.getData(format) ?? '');
  if (url === null) return false;
  const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
  view.dispatch({ changes: { from: at, insert: url }, selection: { anchor: at + url.length }, userEvent: 'input.drop' });
  view.focus();
  return true;
}

export function PromptEditor({
  value,
  placeholder,
  disabled,
  ariaLabel,
  onChange,
  onSelectionChange,
  onKeyDown,
  onPasteFiles,
  highlightContext,
  historyKey,
  handleRef,
}: PromptEditorProps): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Los callbacks viven en una ref para que el editor se cree UNA vez: recrearlo en cada render
  // perderia el foco, el historial y el cursor a cada tecla.
  const handlersRef = useRef({ onChange, onSelectionChange, onKeyDown, onPasteFiles });
  handlersRef.current = { onChange, onSelectionChange, onKeyDown, onPasteFiles };
  // El placeholder SI cambia (depende de `disabled`: «Abre una pestaña…» sin pestaña): va en su propio
  // compartimento para reconfigurarlo sin recrear el editor.
  const placeholderRef = useRef(new Compartment());
  const highlightRef = useRef(new Compartment());
  // El historial de deshacer es de la pestaña: se vacía al cambiar `historyKey`.
  const historyCompartmentRef = useRef(new Compartment());
  const historyKeyRef = useRef(historyKey);

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          ...promptExtensions(),
          placeholderRef.current.of(cmPlaceholder(placeholder)),
          highlightRef.current.of(promptTokenContext.of(highlightContext)),
          historyCompartmentRef.current.of(history()),
          keymap.of([...standardKeymap, ...historyKeymap]),
          Prec.highest(
            EditorView.domEventHandlers({
              keydown: (event) => handlersRef.current.onKeyDown(event),
              paste: (event, view) => {
                const files = [...(event.clipboardData?.files ?? [])];
                if (files.length === 0) return false; // texto normal: que lo pegue CodeMirror
                event.preventDefault();
                // Texto y ficheros a la vez (un mensaje copiado con su imagen): el texto se pega sin sus tokens y
                // `onPasteFiles` adjunta los ficheros; cada imagen pone su token en el cursor, detrás del texto.
                const text = withoutImageTokens(event.clipboardData?.getData('text/plain') ?? '');
                if (text.length > 0) view.dispatch(view.state.replaceSelection(text));
                handlersRef.current.onPasteFiles(files);
                return true;
              },
              dragover: (event, view) => acceptLinkDrag(event, view),
              drop: (event, view) => insertDroppedLink(event, view),
            }),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) handlersRef.current.onChange(update.state.doc.toString(), isUserDelete(update));
            if (update.docChanged || update.selectionSet) handlersRef.current.onSelectionChange(update.state.selection.main.head);
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Se monta una sola vez: el `value` y el placeholder se sincronizan en los efectos de abajo.
  }, []);

  // Sincroniza el documento cuando el `value` controlado cambia POR FUERA (limpiar al enviar, aceptar
  // una mejora, completar un comando). Si ya coincide no se toca: reemplazar el documento en cada
  // pulsacion tiraria el cursor al final. Al cambiar de pestaña (`historyKey`) el deshacer empieza de cero, aunque el
  // texto coincida: el de la pestaña anterior no es de esta.
  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    const switched = historyKeyRef.current !== historyKey;
    historyKeyRef.current = historyKey;
    if (!switched && view.state.doc.toString() === value) return;
    for (const spec of externalReplaceSpecs(view.state, value, switched ? historyCompartmentRef.current : null)) view.dispatch(spec);
  }, [value, historyKey]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: placeholderRef.current.reconfigure(cmPlaceholder(placeholder)) });
  }, [placeholder]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: highlightRef.current.reconfigure(promptTokenContext.of(highlightContext)) });
  }, [highlightContext]);

  useEffect(() => {
    viewRef.current?.contentDOM.setAttribute('aria-label', ariaLabel);
    viewRef.current?.contentDOM.setAttribute('role', 'textbox');
    viewRef.current?.contentDOM.setAttribute('aria-multiline', 'true');
    viewRef.current?.contentDOM.setAttribute('contenteditable', disabled ? 'false' : 'true');
  }, [ariaLabel, disabled]);

  useImperativeHandle(
    handleRef,
    () => ({
      focus: () => viewRef.current?.focus(),
      getTextState: () => {
        const view = viewRef.current;
        if (view === null) return { value: '', selectionStart: 0, selectionEnd: 0 };
        const { from, to } = view.state.selection.main;
        return { value: view.state.doc.toString(), selectionStart: from, selectionEnd: to };
      },
      applyTextState: (next, options) => {
        const view = viewRef.current;
        if (view === null) return;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: next.value },
          selection: { anchor: next.selectionStart, head: next.selectionEnd },
          // Sin esto, el Enter que continua una lista en el tope de altura deja el cursor fuera de vista.
          scrollIntoView: true,
          annotations: options?.separateUndoStep === true ? isolateHistory.of('full') : [],
        });
        view.focus();
      },
      coordsAt: (pos) => {
        const view = viewRef.current;
        if (view === null || pos < 0 || pos > view.state.doc.length) return null;
        return view.coordsAtPos(pos);
      },
    }),
    [],
  );

  // `flex-1`: el editor es el item elastico de la fila de la caja (los controles van `shrink-0`) y
  // `min-w-0` deja que encoja en vez de desbordar la barra en una ventana estrecha. Sigue siendo HIJO
  // DIRECTO de la fila: la comprobacion de ventana pequena de `verify:gui` mide `host.parentElement`.
  return (
    <div
      ref={hostRef}
      className="min-w-0 flex-1"
      data-prompt-editor="true"
    />
  );
}
