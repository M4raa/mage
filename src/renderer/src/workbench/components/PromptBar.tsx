import { useLocalPopover } from '../localPopovers';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readOnlyLockMessage } from '@shared/conversationLock';
import { isPermissionMode } from '@shared/ipc';
import type { EditorInfo } from '@shared/ipc';
import { AGY_EFFORT_LEVELS, AGY_PROVIDER_ID, agyModelFixesEffort, CODEX_PROVIDER_ID, isAutoApprovedProvider, isUnverifiedProvider, runsOnMageRuntime } from '@shared/providers';
import { useWorkbenchStore, type SendOptions } from '../workbenchStore';
import { pinnedAccountMissing } from '../adoptSession';
import { displayModelId, modelOptionsForProvider } from '../models';
import { describeAttachment, insertImageTokens, reconcileImageTokens, removeImageToken } from '@shared/imageRefs';
import { popoverAnchor } from '../popoverAnchor';
import type { ProviderModel } from '@shared/providers';
import { continueListOnNewline, indentLines, outdentLines, removeListMarker, type TextState } from '../promptEditing';
import { enterAction } from '../promptEnter';
import { historyDown, historyUp, IDLE_PROMPT_HISTORY, sentPrompts, type PromptHistoryState } from '../promptHistory';
import { assertPastedImages, base64ByteLength, sourcePathOf, validateAttachmentSet, type ImageSource } from '@shared/attachments';
import type { PromptEditorHandle } from './PromptEditor';
import { Icon, type IconName } from './Icon';
import { SendControls } from './SendControls';
import { sendNowAvailability } from '../sendNow';
import { providerLabel } from '../accountView';
import { offersResumeOnReset } from '../resumeOnResetTab';
import type { SendMode } from '@shared/coordination';
import type { ImageAttachment, PendingAttachment, PromptDraft } from '../types';
import { buildSlashCatalog, insertSlashCommand, slashQueryAt, slashSuggestionsAt, type SlashCommand } from '../slashCommands';
import { useCachedCommandCatalog } from '../commandCatalogStore';
import { resolveKeyEvent, shortcutText } from '../keybindings/resolver';
import { isMacPlatform } from '../keybindings/platform';
import { ChatInfoBar } from './ChatInfoBar';
import { ChatContextIndicator } from './ChatContextIndicator';
import { diffChip } from '../chatInfoView';
import { effortChangeAdvice, modelChangeAdvice, type CostAdvice } from '../costAdvice';
import { notify } from '../notificationStore';
import { displayTitle } from '../conversationTitle';
import { Dropdown, type DropdownOption } from './Dropdown';
import { ModelMenu } from './ModelMenu';
import { CODEX_DEFAULT_PROFILE, CODEX_WRITE_PROFILE, agyPermissionSteps, codexPermissionSteps, defaultModeOf, effectiveCodexMode, effortSteps, permissionModeLabel, permissionStepsFor } from '../stepSliderModel';
import { usePaneTabId } from '../paneContext';
import { renderLocalized, type LocalizedText } from '@shared/i18n/localizedText';
import { t as translate, useT } from '../../i18n/uiLanguage';
import { activeFormatLocale } from '../../i18n/format';
import type { PermissionMode } from '@shared/ipc';
import { describeError } from '../describeError';
import { fileMentionOf, insertAtCursor, partitionAttachable, pathNoteText, type FileMention } from '../fileAttach';
import { lookupCandidate } from '../useMentionSuggestions';
import { addMention, applyResolution, failedMentions, insertMention, mentionQueryAt, mentionToken, reconcileMentions, removeMentionToken, type MentionFailure } from '../mentionDraft';
import { useMentionPreviews } from '../useMentionPreviews';
import { MentionChips } from './MentionChips';
import { useMentionSuggestions } from '../useMentionSuggestions';
import { MentionPopover } from './MentionPopover';
import type { MentionCandidate } from '@shared/mentions';

// Referencia ESTABLE para el selector de zustand (un array nuevo por render seria un bucle).
const NO_MODELS: readonly ProviderModel[] = [];

// Diferido (I6): CodeMirror 6 pesa +560 kB en el chunk de arranque; no hace falta hasta que se pinta
// el prompt. `PromptEditor` es un named export, de ahi el .then que lo adapta al `default` que pide lazy.
const PromptEditor = lazy(() => import('./PromptEditor').then((m) => ({ default: m.PromptEditor })));

// Referencia estable para "esta pestana no ha reportado comandos": devolver [] recien creado en cada
// render haria que el selector de Zustand viera un valor nuevo siempre y re-renderizara sin parar.
const EMPTY_COMMANDS: readonly SlashCommand[] = [];

// Los cinco llevan icono: uno sin el hacia que el chip encogiera 16 px al pasar por el y la fila, alineada
// a la derecha, lo desplazaba.
const PERMISSION_MODE_ICON: Readonly<Record<PermissionMode, IconName>> = {
  default: 'hand',
  acceptEdits: 'pencil',
  plan: 'clipboard',
  auto: 'sparkles',
  bypassPermissions: 'warning',
};

// Neutro en Manual, ambar en los que relajan permisos y rojo en «Omitir permisos» (D9: mismo ciclo, con su aviso).
function permissionChipSkin(mode: string): string {
  if (mode === 'default') return 'border-mg-border-ctrl text-mg-sec hover:text-mg-body';
  // Sin negrita: el rojo y el icono ya lo distinguen, y la negrita ensanchaba el chip (y sus etiquetas reservadas).
  if (mode === 'bypassPermissions') return 'border-mg-danger-border bg-mg-danger-bg text-mg-danger';
  return 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text';
}

// Opciones del selector de modo: los pasos del CLI y, si el modo actual no es uno de ellos (`dontAsk`), él también, para
// que el disparador diga su nombre y no el identificador crudo.
function permissionOptions(steps: readonly { readonly value: string; readonly label: string }[], current: string): readonly DropdownOption[] {
  const options = steps.map((step) => ({ value: step.value, label: step.label }));
  return steps.some((step) => step.value === current) ? options : [...options, { value: current, label: permissionModeLabel(current) }];
}

// Caja de prompt. Enter (sin shift) envia al motor real del chat activo; Shift+Enter salto de linea.
// Input rico (M3): Shift+Enter continua listas (- / * / + / 1.) y Tab/Shift+Tab indenta/desindenta
// la(s) linea(s) de la seleccion; la logica vive en el modulo puro promptEditing.
// Boton ✨ (M2.3): pide una mejora del borrador (solo Claude) y la muestra como PREVIEW editable con
// Aceptar / Rechazar / Rehacer (no reemplaza el borrador hasta que el usuario acepta).
// Lee un `File` a base64 SIN el prefijo `data:`. La validacion de tipo/tamaño la hace el modulo puro:
// aqui solo se convierte.
async function readImageFile(file: File, sourcePath: string | null): Promise<PendingAttachment> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return {
    attachment: { mediaType: file.type as ImageAttachment['mediaType'], data: btoa(binary) },
    byteLength: bytes.byteLength,
    sourcePath,
  };
}

// Referencia ESTABLE para "esta pestaña no tiene borrador": un objeto nuevo por render haria que el
// selector de zustand viera un valor distinto siempre y repintara la barra en bucle.
const EMPTY_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [] };
const NO_FAILURES: ReadonlyMap<string, MentionFailure> = new Map();

// El aviso de un envio rechazado: una frase por ficha que falla, con el nombre del fichero.
function mentionFailureMessages(failures: ReadonlyMap<string, MentionFailure>, mentions: readonly MentionCandidate[]): string {
  const names = new Map(mentions.map((m) => [m.relPath, m.relPath.slice(m.relPath.lastIndexOf('/') + 1)] as const));
  return [...failures]
    .map(([relPath, failure]) => translate(failure === 'missing' ? 'errors.mentions.missing' : 'errors.mentions.outside', { name: names.get(relPath) ?? relPath }))
    .join('. ');
}

// Borrador ACTUAL de una pestaña, leido del store (no del render): lo usan los callbacks asincronos.
function draftOf(tabId: string): PromptDraft {
  return useWorkbenchStore.getState().draftByChat[tabId] ?? EMPTY_DRAFT;
}

function promptPlaceholder(tabId: string, readOnlyLock: { readonly profile: LocalizedText } | null, permissionPending: boolean): string {
  if (readOnlyLock !== null) return translate('prompt.placeholder.readOnly', { lock: renderLocalized(translate, readOnlyLockMessage(readOnlyLock.profile)) });
  if (permissionPending) return translate('prompt.placeholder.permission');
  return tabId.length === 0 ? translate('prompt.placeholder.noTab') : translate('prompt.placeholder.default');
}

// Mientras llega el editor (se carga en diferido), el hueco ya dice qué es y qué hacer: el mismo nombre accesible y el
// mismo texto de ayuda que tendrá el editor, sin poder escribir todavía.
function PromptEditorFallback({ placeholder, ariaLabel }: { readonly placeholder: string; readonly ariaLabel: string }): React.JSX.Element {
  return (
    <div role="textbox" aria-label={ariaLabel} aria-readonly="true" aria-placeholder={placeholder} data-prompt-editor-fallback="true" className="min-h-[1.5em] flex-1 text-mg-muted">
      {placeholder}
    </div>
  );
}

// Solo lectura por el bloqueo entre instancias (#55): quién la tiene y, solo si esa instancia parece muerta (pid caído o
// sin latido en 90 s), «Tomar el control».
function ReadOnlyLockNotice({ tabId, profile, orphan }: { readonly tabId: string; readonly profile: LocalizedText; readonly orphan: boolean }): React.JSX.Element {
  const t = useT();
  const takeOver = useWorkbenchStore((s) => s.takeOverConversation);
  const [error, setError] = useState<string | null>(null);
  return (
    <div role="status" data-conversation-lock="read-only" className="mb-[6px] flex items-center gap-[8px] rounded-[7px] border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-[11px] text-mg-warn-text">
      <span className="min-w-0 flex-1">
        {renderLocalized(t, readOnlyLockMessage(profile))}. {orphan ? t('prompt.lock.orphan') : t('prompt.lock.readOnly')}
        {error !== null && <span className="ml-[6px] text-mg-danger">{error}</span>}
      </span>
      {orphan && (
        <button
          onClick={() => takeOver(tabId).catch((err: unknown) => setError(err instanceof Error ? describeError(err) : String(err)))}
          className="shrink-0 rounded-[6px] border border-mg-border-emph px-[9px] py-[2px] text-[11px] text-mg-body2 hover:bg-mg-hover"
        >
          {t('prompt.lock.takeOver')}
        </button>
      )}
    </div>
  );
}

// La otra instancia soltó la conversación y esta pasó a ser la dueña sin pulsar nada (respuesta 4 de la devolución 17).
function ReclaimedLockNotice(): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-conversation-lock="reclaimed" className="mb-[6px] rounded-[7px] border border-mg-border px-[10px] py-[5px] text-[11px] text-mg-body2">
      {t('prompt.lock.reclaimed')}
    </div>
  );
}

export interface PromptBarProps {
  // La barra pone aquí su `addFiles`, para que su panel (ChatPane) le pase las imágenes que se sueltan en el chat.
  readonly fileDropRef?: React.MutableRefObject<((files: readonly File[]) => void) | null>;
}

export function PromptBar({ fileDropRef }: PromptBarProps = {}): React.JSX.Element {
  // La pestaña de ESTE panel (item 13). Las acciones del store siguen operando sobre la pestaña
  // ACTIVA, no sobre esta: es correcto porque el panel se enfoca (focusPane) en cuanto se interactua
  // con el — ver ChatPane.tsx. Aqui solo se LEE, para que el panel sin foco pinte sus propios datos.
  const t = useT();
  const activeTabId = usePaneTabId();
  const sendActiveMessage = useWorkbenchStore((s) => s.sendActiveMessage);
  const sendMessageToTab = useWorkbenchStore((s) => s.sendMessageToTab);
  const activeTab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === activeTabId));
  const sessionId = useWorkbenchStore((s) => s.sessionIdByChat[activeTabId]);
  const insertCommitPrompt = useWorkbenchStore((s) => s.insertCommitPrompt);
  // «Pedir commit al agente» (menú «+»): mismo criterio que tenía el botón de GitChips, repo con cambios.
  const canAskCommit = useWorkbenchStore((s) => {
    const cwd = s.tabs.find((tab) => tab.id === activeTabId)?.cwd;
    const snapshot = cwd === undefined ? undefined : s.gitByCwd[cwd]?.snapshot;
    return snapshot?.kind === 'repo' && diffChip(snapshot) !== null;
  });
  // #55 (F2.8): la conversación la tiene otra instancia de Mage; aquí se lee pero no se escribe.
  const lock = useWorkbenchStore((s) => s.lockByChat[activeTabId]);
  const readOnlyLock = lock !== undefined && !lock.owner ? lock : null;
  const accounts = useWorkbenchStore((s) => s.accounts);
  const ownerMissing = activeTab !== undefined && pinnedAccountMissing(activeTab, accounts);
  const lockReclaimed = useWorkbenchStore((s) => s.lockReclaimedByChat[activeTabId] === true);
  const resolvedModel = useWorkbenchStore((s) => s.resolvedModelByChat[activeTabId] ?? null);
  // Modelos reales de la cuenta (P-026 2.4): el config dir EFECTIVO (el perfil privado tiene el suyo)
  // y, si aun no hay sesion, el de la cuenta. Sin ninguno, la lista de reserva.
  const claudeCatalog = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === activeTabId);
    if (tab === undefined) return NO_MODELS;
    return s.modelCatalogByAccount[tab.resolvedConfigDir ?? tab.accountId] ?? s.modelCatalogByAccount[tab.accountId] ?? NO_MODELS;
  });
  const openHandoff = useWorkbenchStore((s) => s.openHandoff);
  const setActiveModel = useWorkbenchStore((s) => s.setActiveModel);
  const cyclePermissionMode = useWorkbenchStore((s) => s.cyclePermissionMode);
  const setActivePermissionMode = useWorkbenchStore((s) => s.setActivePermissionMode);
  const compactActiveSession = useWorkbenchStore((s) => s.compactActiveSession);
  const setActiveEffort = useWorkbenchStore((s) => s.setActiveEffort);
  const setActiveUltracode = useWorkbenchStore((s) => s.setActiveUltracode);
  const setActiveResumeOnReset = useWorkbenchStore((s) => s.setActiveResumeOnReset);
  const interruptActiveSession = useWorkbenchStore((s) => s.interruptActiveSession);
  const keybindingOverrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  // Estado del turno de la pestana activa: con el turno en marcha se ofrece "Parar" en vez de ⏎.
  const chatStatus = useWorkbenchStore((s) => s.statusByChat[activeTabId] ?? 'idle');
  // Un permiso sin contestar en esta pestana: el borrador se conserva y el placeholder lo dice.
  const permissionPending = useWorkbenchStore((s) => (s.pendingByChat[activeTabId]?.length ?? 0) > 0);
  const notSteerable = useWorkbenchStore((s) => s.notSteerableByChat[activeTabId] ?? null);
  // Comandos "/" reales que declaro la sesion en su arranque (D4); vacio -> se usa la lista curada.
  const sessionSlashCommands = useWorkbenchStore((s) => s.slashCommandsByChat[activeTabId] ?? EMPTY_COMMANDS);
  // Peticion de foco desde el store (nueva conversacion / abrir del historial).
  const promptFocusToken = useWorkbenchStore((s) => s.promptFocusToken);
  // BORRADOR de ESTA conversacion (auditoria B.1.2). Ya no es estado local: `PromptBar` no se remonta
  // al cambiar de pestaña, asi que el texto y los adjuntos de A seguian en la caja al activar B y el
  // Enter los mandaba a B. En el store, cada conversacion conserva el suyo y el envio limpia el de la
  // pestaña a la que de verdad se envio.
  const draft = useWorkbenchStore((s) => s.draftByChat[activeTabId] ?? EMPTY_DRAFT);
  const setDraft = useWorkbenchStore((s) => s.setDraft);
  const text = draft.text;
  const attachments = draft.attachments;
  const setText = (next: string): void => setDraft(activeTabId, { text: next, attachments, mentions: reconcileMentions(next, draftOf(activeTabId).mentions) });
  // Autocompletado de comandos "/" (M2.6): indice seleccionado + flag de descartado (Escape).
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  // ↑/↓ del historial de prompts de ESTA conversación (como el CLI); se olvida al cambiar de pestaña.
  const historyRef = useRef<PromptHistoryState>(IDLE_PROMPT_HISTORY);
  useEffect(() => {
    historyRef.current = IDLE_PROMPT_HISTORY;
  }, [activeTabId]);
  const [preview, setPreview] = useState<string | null>(null); // sugerencia de mejora (editable)
  const [busy, setBusy] = useState(false); // mejorando/rehaciendo
  const [error, setError] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // La barra no se remonta al cambiar de pestaña (ver el borrador, arriba): sin esto, un error de la
  // pestaña A (p. ej. «mas de 10 imagenes») se quedaba pintado en B para siempre.
  useEffect(() => setError(null), [activeTabId]);
  // Editores detectados en el PATH (se cargan una vez; el PATH no cambia durante la sesion).
  const [editors, setEditors] = useState<readonly EditorInfo[]>([]);
  // Editor WYSIWYG (2.7). El handle expone lo unico que la barra necesita del editor: foco, estado de
  // texto y aplicar un resultado de `promptEditing`. Con el se van el `pendingSelectionRef` del
  // textarea (CodeMirror aplica seleccion en la misma transaccion) y el efecto de auto-crecimiento (que
  // ahora es UNA regla CSS sobre `.cm-scroller`, en vez del mismo 200 escrito en dos sitios).
  const editorRef = useRef<PromptEditorHandle>(null);
  // Imagenes pegadas cuyo base64 aun se esta leyendo: cuentan para numerar el token del siguiente pegado.
  const pendingReadsRef = useRef(0);
  const imageInputRef = useRef<HTMLInputElement>(null);

  const disabled = activeTabId.length === 0 || readOnlyLock !== null || ownerMissing;
  const activeModel = activeTab?.model ?? '';
  const providerId = activeTab?.provider ?? 'claude';
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const modelOptions = useMemo(() => modelOptionsForProvider(providerId, activeModel, customProviders, claudeCatalog), [providerId, activeModel, customProviders, claudeCatalog]);
  const isClaude = activeTab?.provider === 'claude';
  // «Continuar al restablecerse» solo en Claude por suscripcion (con las de API no hay ventana de 5 h).
  const canResumeOnReset = offersResumeOnReset(activeTab, accounts);
  // Proveedor sin puente de permisos (E3, `agy`): auto-aprueba las tools y la UI tiene que decirlo.
  const autoApproved = activeTab !== undefined && isAutoApprovedProvider(activeTab.provider);
  const isCodex = activeTab?.provider === CODEX_PROVIDER_ID;
  // agy: modelo, esfuerzo y modo son flags de arranque; Mage relanza el CLI (misma conversacion) en el siguiente mensaje.
  const isAgy = activeTab?.provider === AGY_PROVIDER_ID;
  // Runtime propio de Mage (P-032): los cinco modos de Mage, sin CLI que sondear.
  const isRuntime = activeTab !== undefined && runsOnMageRuntime(activeTab.provider);
  const cliModes = useWorkbenchStore((s) => s.permissionModes);
  // Los pasos salen de lo que expone el CLI (respuesta 18); sin respuesta, la lista fija de Mage.
  const modeSteps = useMemo(() => {
    if (isCodex) return codexPermissionSteps(cliModes?.codex ?? null);
    if (isAgy) return agyPermissionSteps;
    return permissionStepsFor(isRuntime ? null : (cliModes?.claude ?? null));
  }, [isCodex, isAgy, isRuntime, cliModes]);
  const permissionMode: string = isCodex ? effectiveCodexMode(activeTab?.permissionMode) : (activeTab?.permissionMode ?? defaultModeOf(providerId));
  const effort = activeTab?.effort ?? '';
  const selectedModel = modelOptions.find((option) => option.id === activeModel);
  const effortLevels = isCodex ? (selectedModel?.supportedEfforts ?? []) : isAgy ? AGY_EFFORT_LEVELS : undefined;
  const availableEffortSteps = effortSteps(effortLevels);
  // Turno en marcha (generando o esperando permiso): se puede interrumpir.
  const running = chatStatus === 'streaming' || chatStatus === 'needs_permission';
  const canInterrupt = running && sessionId !== undefined;
  // «Enviar ahora» (F4.1): con turno en marcha, si el proveedor lo admite y el turno no es review/compact.
  const sendNow = sendNowAvailability({ provider: providerId, providerLabel: providerLabel(providerId), notSteerable });
  const isMac = isMacPlatform();
  const queueKeys = shortcutText('prompt.send', keybindingOverrides, isMac);
  const sendNowKeys = shortcutText('prompt.sendNow', keybindingOverrides, isMac);
  // Catalogo efectivo de comandos "/" (D4): manda lo que la sesion declaro; la lista curada solo
  // aporta descripciones y sirve de fallback mientras no hay init. Memoizado: reconstruirlo en cada
  // tecla pulsada seria ordenar 60 entradas por pulsacion.
  // Catalogo efectivo: el de la SESION si ya lo reporto; si no (conversacion recien abierta, porque
  // `ensureSession` es perezoso), la cache en disco de la cuenta (2.2). La cache es RESPALDO, nunca
  // fuente: en cuanto la sesion habla, manda ella.
  const cachedSlashCommands = useCachedCommandCatalog();
  const slashCatalog = useMemo(
    () => buildSlashCatalog(sessionSlashCommands.length > 0 ? sessionSlashCommands : cachedSlashCommands),
    [sessionSlashCommands, cachedSlashCommands],
  );
  // Menciones `@` (Q06): el cursor lo avisa el editor; elegir una pone `@ruta ` en el texto y la ficha en el borrador.
  const [cursor, setCursor] = useState(0);
  // Sugerencias de comando "/" para el token `/` bajo el cursor (vacio si no procede). El popover se abre salvo
  // que el usuario lo haya descartado con Escape (se reabre al seguir escribiendo).
  // Memoizado: se recalculaba en CADA pulsacion de tecla, y el catalogo real tiene cientos de
  // entradas cuando hay plugins (P16).
  const slashSuggestions = useMemo(() => slashSuggestionsAt(text, cursor, slashCatalog), [text, cursor, slashCatalog]);
  const slashOpen = slashSuggestions.length > 0 && !slashDismissed && !disabled;
  useLocalPopover(slashOpen);
  const slashCursor = Math.min(slashIndex, slashSuggestions.length - 1);
  const tabCwd = activeTab?.cwd ?? '';
  const tabAccountDir = activeTab?.resolvedConfigDir ?? activeTab?.accountId ?? '';
  const mentionTab = useMemo(() => (tabCwd.length === 0 ? null : { tabId: activeTabId, cwd: tabCwd, accountDir: tabAccountDir }), [activeTabId, tabCwd, tabAccountDir]);
  const pickMention = (candidate: MentionCandidate): void => {
    const editor = editorRef.current;
    if (editor === null) return;
    const state = editor.getTextState();
    const at = mentionQueryAt(state.value, state.selectionStart);
    if (at === null) return;
    const inserted = insertMention(state.value, at, candidate.relPath);
    const latest = draftOf(activeTabId);
    setDraft(activeTabId, { text: inserted.text, attachments: latest.attachments, mentions: addMention(latest.mentions, candidate) });
    editor.applyTextState({ value: inserted.text, selectionStart: inserted.cursor, selectionEnd: inserted.cursor });
  };
  // Fichas en rojo tras un envio rechazado (`missing` / `outsideFolder`) y envio en curso: la resolucion de main es
  // asincrona, y solo se hace una peticion por envio.
  const [mentionFailures, setMentionFailures] = useState(NO_FAILURES);
  const [resolving, setResolving] = useState(false);
  const resolvingRef = useRef(false);
  useEffect(() => setMentionFailures(NO_FAILURES), [activeTabId]);
  const previews = useMentionPreviews(mentionTab);
  const mentions = useMentionSuggestions({ tab: mentionTab, text, cursor, blocked: slashOpen || disabled, onPick: pickMention, onError: setError });
  // P-038: cada popover encima de SU carácter (`/` o `@`), no en el borde izquierdo de la fila.
  const slashAnchor = usePopoverAnchor(editorRef, rowRef, slashOpen ? (slashQueryAt(text, cursor)?.start ?? null) : null, SLASH_POPOVER_PX);
  const mentionAnchor = usePopoverAnchor(editorRef, rowRef, mentions.open ? (mentionQueryAt(text, cursor)?.start ?? null) : null, MENTION_POPOVER_PX);
  useLocalPopover(mentions.open);
  const canImprove = !disabled && !busy && text.trim().length > 0 && isClaude;
  // Handoff: necesita una sesion reanudable (viva o restaurada) y solo Claude soporta --resume.
  const canHandoff = isClaude && (sessionId !== undefined || activeTab?.resumeSessionId !== undefined);

  // Foco del input: al montar y cada vez que el store lo PIDE (crear/abrir conversacion, o elegir una
  // pestaña). Sin esto el usuario tenia que clicar el input antes de escribir — y Shift+Tab (modo de
  // permiso) no llegaba al textarea, asi que parecia no funcionar.
  //
  // `activeTabId` NO va en las dependencias, y es deliberado: con el, CUALQUIER cambio de pestaña se
  // llevaba el foco al textarea, incluido el que hacen las FLECHAS sobre el tablist de pestañas — asi
  // que la segunda flecha ya no llegaba al tablist y la barra era inservible con el teclado (medido por
  // `pnpm verify:gui` el 2026-08-12; misma familia que el `role="tablist"` de Configuracion). Quien
  // quiere el foco lo pide por el token: `openTab`/`openConversation` en el store y el clic (o
  // Enter/Espacio) sobre una pestaña.
  //
  // Con N paneles (I11-drag) el token es GLOBAL: lo ve todo `PromptBar` montado, no solo el del panel
  // que lo pidio. Sin la guarda de abajo, dividir/mover un panel hacia foco disparaba el `.focus()` de
  // TODOS los paneles a la vez y ganaba el ultimo `requestAnimationFrame` en resolver — casi nunca el
  // panel correcto (asi se detecto arrastrando una pestaña: la activa acababa siendo la de destino, no
  // la arrastrada). Se lee `activeTabId` fresco por ref (no por dependencia, para no reabrir el bug de
  // las flechas) y solo se enfoca si ESTE panel es el que de verdad lo pidio.
  const paneTabIdRef = useRef(activeTabId);
  paneTabIdRef.current = activeTabId;
  useEffect(() => {
    if (disabled) return;
    if (paneTabIdRef.current !== useWorkbenchStore.getState().activeTabId) return;
    const id = requestAnimationFrame(() => editorRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [promptFocusToken, disabled]);

  // «Omitir permisos»: su aviso temporal lo emite el store al ACTIVAR el modo (#1, bypassActivation.ts);
  // aqui solo queda la señal permanente, el control en rojo.

  // Deteccion de editores (una vez al montar). Fallo de IPC -> lista vacia (item deshabilitado).
  useEffect(() => {
    let cancelled = false;
    void window.mage
      .listEditors()
      .then((list) => {
        if (!cancelled) setEditors(list);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // `override` sirve para enviar un texto DISTINTO del que hay en el estado sin pasar por un
  // `setText` (que es asincrono y llegaria tarde): lo usa el envio desde un item de lista vacio, que
  // manda el borrador SIN el marcador huerfano.
  const submit = (override?: string, mode: SendMode = 'queue'): void => {
    const trimmed = (override ?? text).trim();
    // Con adjuntos, un mensaje SIN texto es valido (mandar solo una imagen es un caso real).
    if ((trimmed.length === 0 && attachments.length === 0) || disabled || resolvingRef.current) return;
    const sent = attachments.map((a) => a.attachment);
    // Las rutas se quedan en el renderer (solo la burbuja las usa al copiar, U51): no viajan con `sent`.
    const options: SendOptions = { mode, attachmentPaths: attachments.map((a) => a.sourcePath) };
    if (draft.mentions.length > 0) {
      void sendWithMentions(trimmed, sent, options);
      return;
    }
    setDraft(activeTabId, null);
    setPreview(null);
    setError(null);
    void sendActiveMessage(trimmed, sent, options);
  };

  // Con menciones, main resuelve los ficheros JUSTO ahora (el disco puede haber cambiado desde que se eligieron):
  // si alguno ya no existe o esta fuera de la carpeta no se envia y el borrador se queda (Q06).
  const sendWithMentions = async (trimmed: string, sent: readonly ImageAttachment[], options: SendOptions): Promise<void> => {
    if (activeTab === undefined) return;
    const tabId = activeTabId;
    const refs = draft.mentions.map(({ absPath, relPath }) => ({ absPath, relPath }));
    resolvingRef.current = true;
    setResolving(true);
    setError(null);
    setMentionFailures(NO_FAILURES);
    try {
      const resolution = await window.mage.resolveMentions({ cwd: activeTab.cwd, accountDir: activeTab.resolvedConfigDir ?? activeTab.accountId, provider: activeTab.provider, refs });
      const failures = failedMentions(resolution);
      if (failures.size > 0) {
        setMentionFailures(failures);
        setError(mentionFailureMessages(failures, draft.mentions));
        return;
      }
      const merged = applyResolution(trimmed, sent, resolution);
      validateAttachmentSet([], merged.attachments.map((a) => ({ mediaType: a.mediaType, byteLength: base64ByteLength(a.data) })), activeFormatLocale());
      setDraft(tabId, null);
      setPreview(null);
      // Los PDF de las menciones van detrás de las imágenes: `attachmentPaths` sigue alineado por índice.
      void sendMessageToTab(tabId, merged.text, merged.attachments, options);
    } catch (err) {
      console.warn('No se pudieron resolver las menciones:', describeError(err));
      setError(t('errors.mentions.resolveFailed', { error: describeError(err) }));
    } finally {
      resolvingRef.current = false;
      setResolving(false);
    }
  };

  const removeMention = (mention: MentionCandidate): void => {
    const latest = draftOf(activeTabId);
    setDraft(activeTabId, { text: removeMentionToken(latest.text, mention.relPath), attachments: latest.attachments, mentions: latest.mentions.filter((m) => m.absPath !== mention.absPath) });
  };

  // #24: el botón de enviar hace lo mismo que Enter cuando Enter envía: el borrador entero y, si el cursor
  // está en un item de lista VACÍO, sin su marcador huérfano. Vacío o sin pestaña, no se puede pulsar.
  const canSend = !disabled && !resolving && (text.trim().length > 0 || attachments.length > 0);
  // El borrador tal como lo mandaría Enter: entero y, si el cursor está en un item de lista VACÍO, sin su marcador huérfano.
  const draftToSend = (): string | undefined => {
    const state = currentTextState();
    return enterAction(state) === 'send' ? continueListOnNewline(state)?.value : undefined;
  };
  // #24: el botón hace lo mismo que Enter. «Enviar ahora» (botón o atajo) entra en el turno si se puede; si no
  // (en reposo, proveedor sin directo o turno review/compact) es el envío de siempre, que main pone en la cola.
  const sendFromButton = (): void => submit(draftToSend());
  const sendNowFromUi = (): void => submit(draftToSend(), running && sendNow.enabled ? 'steer' : 'queue');

  // Cambio de modelo en caliente + aviso de coste (B1): el usuario ve que Opus muerde mas bolsa que
  // Sonnet y que el cambio aplica al SIGUIENTE turno.
  const changeModel = (model: string): void => {
    notifyCostAdvice(modelChangeAdvice(activeModel, model), activeTabId);
    setActiveModel(model);
  };

  // Cambio de nivel de esfuerzo (--effort): flag de arranque, el aviso lo explica.
  const changeEffort = (level: string): void => {
    notifyCostAdvice(isCodex || isAgy
      ? { severity: 'info', message: t('prompt.effort.changed', { level: level || t('prompt.effort.autoLevel'), target: isAgy ? 'message' : 'turn' }) }
      : effortChangeAdvice(level, sessionId !== undefined), activeTabId);
    setActiveEffort(level);
  };

  // Ultracode (solo Claude): ajuste de arranque, el aviso lo explica.
  const changeUltracode = (on: boolean): void => {
    notifyCostAdvice({ severity: 'info', message: t('prompt.ultracode.changed', { state: on ? 'on' : 'off' }) }, activeTabId);
    setActiveUltracode(on);
  };

  // «Continuar al restablecerse»: con sesion viva lo decide main (si lo rechaza, el error se enseña aqui).
  const toggleResumeOnReset = (): void => {
    setError(null);
    setActiveResumeOnReset(activeTab?.resumeOnReset !== true).catch((err: unknown) => setError(t('prompt.actions.resumeOnResetFailed', { error: describeError(err) })));
  };

  // Pide una mejora del borrador actual y la deja como preview. `redo` distingue el boton Rehacer
  // (mismo origen: el borrador) para el texto del error, pero la logica es la misma.
  const runImprove = async (): Promise<void> => {
    if (!canImprove || activeTab === undefined) return;
    setBusy(true);
    setError(null);
    try {
      const improved = await window.mage.improvePrompt({ draft: text, accountDir: activeTab.accountId });
      setPreview(improved);
    } catch (err) {
      setError(t('prompt.improve.failed', { error: err instanceof Error ? describeError(err) : String(err) }));
    } finally {
      setBusy(false);
    }
  };

  const acceptPreview = (): void => {
    if (preview === null) return;
    setText(preview);
    setPreview(null);
    // Reenfoca el textarea para seguir editando el prompt aceptado.
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  // Aplica un resultado del modulo de edicion rica. CodeMirror cambia texto y seleccion en la MISMA
  // transaccion, asi que ya no hace falta agendar la seleccion para el render siguiente.
  const applyEdit = (result: TextState): void => {
    setText(result.value);
    editorRef.current?.applyTextState(result);
  };

  const currentTextState = (): TextState =>
    editorRef.current?.getTextState() ?? { value: text, selectionStart: text.length, selectionEnd: text.length };

  // Cambio del texto: ademas resetea el estado del autocompletado "/" (reabrir + primera sugerencia).
  const onChangeText = (value: string, userDeleted: boolean): void => {
    if (userDeleted) removeDeletedImageAttachments(value);
    else setText(value);
    setSlashDismissed(false);
    setSlashIndex(0);
  };

  // Backspace/Supr sobre un `[Imagen N]` lo borra entero (es atomico) y, con el, su adjunto; los tokens de
  // detras se renumeran (P-028 19b). Se lee el borrador del store, no del cierre: el evento llega desde el
  // editor, que ya ha avanzado. Si hubo renumerado, el editor aun tiene el texto sin renumerar: se le
  // aplica el bueno FUERA de su actualizacion en curso (CodeMirror no admite `dispatch` dentro de ella).
  const removeDeletedImageAttachments = (value: string): void => {
    const latest = draftOf(activeTabId);
    const result = reconcileImageTokens(latest.text, value, latest.attachments);
    setDraft(activeTabId, { text: result.text, attachments: result.attachments, mentions: reconcileMentions(result.text, latest.mentions) });
    const editor = editorRef.current;
    if (result.text === value || editor === null) return;
    const caret = Math.min(editor.getTextState().selectionStart, result.text.length);
    queueMicrotask(() => editor.applyTextState({ value: result.text, selectionStart: caret, selectionEnd: caret }));
  };

  // Sustituye SOLO el token `/…` bajo el cursor por "/name " y cierra el popover; el cursor queda tras el espacio.
  const completeSlash = (command: SlashCommand): void => {
    const state = currentTextState();
    const at = slashQueryAt(state.value, state.selectionStart);
    if (at === null) return;
    const inserted = insertSlashCommand(state.value, at, command);
    setText(inserted.text);
    setSlashDismissed(true);
    editorRef.current?.applyTextState({ value: inserted.text, selectionStart: inserted.cursor, selectionEnd: inserted.cursor });
  };

  // ↑/↓ sin modificadores: el mensaje anterior o siguiente de la conversación (`promptHistory.ts`). Al aplicarlo se cierra el
  // popover «/», que un mensaje que empieza por «/» abriría.
  const recallHistory = (e: KeyboardEvent): boolean => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return false;
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return false;
    const entries = sentPrompts(useWorkbenchStore.getState().blocksByChat[activeTabId] ?? []);
    const current = currentTextState();
    const move = e.key === 'ArrowUp' ? historyUp(entries, historyRef.current, current) : historyDown(entries, historyRef.current, current);
    if (move === null) return false;
    historyRef.current = move.state;
    applyEdit(move.text);
    setSlashDismissed(true);
    return true;
  };

  // Puente de teclado del editor (2.7). MISMO orden de precedencia que tenia el textarea, y devuelve
  // `true` SOLO cuando ha actuado: devolver `true` de mas dejaria a CodeMirror sordo a teclas que nadie
  // ha reclamado (moverse, seleccionar, deshacer...).
  const onKeyDown = (e: KeyboardEvent): boolean => {
    // 1. Popover "/" abierto: flechas navegan, Enter/Tab completan, Escape cierra. Lo mas prioritario.
    if (slashOpen) {
      if (e.key === 'ArrowDown') {
        setSlashIndex((i) => (i + 1) % slashSuggestions.length);
        return true;
      }
      if (e.key === 'ArrowUp') {
        setSlashIndex((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
        return true;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && slashSuggestions[slashCursor] !== undefined) {
        completeSlash(slashSuggestions[slashCursor]);
        return true;
      }
      if (e.key === 'Escape') {
        setSlashDismissed(true);
        return true;
      }
    }
    // 1b. Popover `@` abierto: mismas teclas que el de `/` (Enter elige y no envia).
    if (mentions.onKeyDown(e)) return true;
    // 1c. Historial de prompts: después de los dos popovers, que usan las mismas flechas.
    if (recallHistory(e)) return true;
    // 2. Shift+Enter: continuar lista si aplica; si no, salto de linea del editor. NO es rebindable
    // (D5 §2.2): es la convencion universal de "salto de linea".
    if (e.key === 'Enter' && e.shiftKey) {
      const result = continueListOnNewline(currentTextState());
      if (result === null) return false;
      applyEdit(result);
      return true;
    }
    // 2b. Retroceso justo tras el marcador de lista: lo borra entero. El guion ya es atomico por su widget;
    // el numero («2.») no, y costaba tres pulsaciones. Si no aplica, sigue como cualquier otra tecla.
    if (e.key === 'Backspace' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const result = removeListMarker(currentTextState());
      if (result !== null) {
        applyEdit(result);
        return true;
      }
    }
    // 3. Enter: la decision vive en `enterAction`, PURA y con 12 tests, porque equivocarse aqui cuesta
    // un turno real (enviar un mensaje a medias).
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const state = currentTextState();
      const action = enterAction(state);
      if (action === 'continue-list') {
        const result = continueListOnNewline(state);
        if (result !== null) applyEdit(result);
        return true;
      }
      if (action === 'newline') return false; // dentro de una valla: que CodeMirror inserte el salto
      // Envia. Si el cursor esta en un item de lista VACIO (el caso en que `enterAction` decide enviar
      // estando en una lista), el marcador huerfano NO viaja con el mensaje: `continueListOnNewline`
      // devuelve el borrador ya sin el. Medido con un turno real: sin esto se enviaba "- uno\n- dos\n-".
      submit(continueListOnNewline(state)?.value);
      return true;
    }
    // 4. El resto de teclas rebindables del scope 'prompt' (D5 §2.2), con sus overrides y sus guards.
    const actionId = resolveKeyEvent({
      event: e,
      activeScopes: ['prompt'],
      overrides: keybindingOverrides,
      isMac: isMacPlatform(),
      focusInEditableText: true,
      guardContext: {
        promptTextEmpty: text.trim().length === 0,
        permissionPending: false,
        questionPending: false,
        turnRunning: false,
        dialogOrPopoverOpen: false,
        focusInEditableText: true,
      },
    });
    if (actionId === null) return false; // 5. no es nuestra: la maneja CodeMirror
    const editState = currentTextState();
    switch (actionId) {
      case 'prompt.send':
        submit();
        return true;
      case 'prompt.sendNow':
        sendNowFromUi();
        return true;
      case 'prompt.indent':
        applyEdit(indentLines(editState));
        return true;
      case 'prompt.outdent':
        applyEdit(outdentLines(editState));
        return true;
      case 'prompt.cyclePermissionMode':
        if (isClaude || isRuntime) cyclePermissionMode();
        return true;
      default:
        return false;
    }
  };

  // Adjuntar imagenes (2.12.1), por pegado, con «Adjuntar archivo» o soltándolas en el chat. La validacion es la del
  // modulo puro y su error se pinta en la linea `role="alert"` que ya existe: un adjunto que se cae en
  // silencio es peor que un error.
  //
  // P-026 3.2 (D13): cada imagen deja un token `[Imagen N]` donde esta el cursor, y al enviar viaja justo
  // detras de el. Numero y tipo se validan ANTES de leer (`File.type`/`size` ya los dan), asi que el
  // error sale al pegar y no se inserta ningun token; los tokens van en el acto y el base64 despues.
  const addFiles = (files: readonly File[], source: ImageSource): void => {
    if (files.length === 0) return;
    const tabId = activeTabId;
    const current = draftOf(tabId);
    try {
      const metas = current.attachments.map((a) => ({ mediaType: a.attachment.mediaType, byteLength: a.byteLength }));
      assertPastedImages(files.map((file) => ({ mediaType: file.type, byteLength: file.size })));
      validateAttachmentSet(metas, files.map((file) => ({ mediaType: file.type, byteLength: file.size })), activeFormatLocale());
    } catch (err) {
      setError(t('prompt.attach.failed', { error: err instanceof Error ? describeError(err) : String(err) }));
      return;
    }
    setError(null);
    // ponytail: numeracion con un contador de lecturas en vuelo; dos pegados SIMULTANEOS que juntos pasen
    // de MAX_ATTACHMENTS no se frenan aqui (sí al enviar, en main). Techo aceptable para un Ctrl+V.
    const fromN = current.attachments.length + pendingReadsRef.current + 1;
    pendingReadsRef.current += files.length;
    insertTokensAtCursor(fromN, files.length, current.text);
    void Promise.all(files.map((file) => readImageFile(file, sourcePathOf(source, () => window.mage.pathForFile(file)))))
      .then((candidates) => {
        // Del store, no del cierre: mientras se leia, el usuario pudo seguir escribiendo.
        const latest = draftOf(tabId);
        setDraft(tabId, { text: latest.text, attachments: [...latest.attachments, ...candidates], mentions: latest.mentions });
      })
      .catch((err: unknown) => setError(t('prompt.attach.failed', { error: err instanceof Error ? err.message : String(err) })))
      .finally(() => {
        pendingReadsRef.current -= files.length;
      });
  };

  // D1 (punto 15): las imágenes van por `addFiles`, como siempre; el resto entra como mención `@ruta` o como ruta.
  const addAnyFiles = (files: readonly File[]): void => {
    const { images, others } = partitionAttachable(files);
    addFiles(images, 'disk');
    if (others.length > 0) void attachOtherFiles(others);
  };

  // Pegar: las imágenes se adjuntan como pegadas (sin ruta); el resto, como el «+» y soltar.
  const addPastedFiles = (files: readonly File[]): void => {
    const { images, others } = partitionAttachable(files);
    addFiles(images, 'pasted');
    if (others.length > 0) void attachOtherFiles(others);
  };

  const attachOtherFiles = async (files: readonly File[]): Promise<void> => {
    const tabId = activeTabId;
    const ctx = { cwd: tabCwd, lookup: (relPath: string) => (mentionTab === null ? Promise.resolve(null) : lookupCandidate(mentionTab, relPath)) };
    try {
      for (const file of files) applyFileMention(tabId, await fileMentionOf(file.name, window.mage.pathForFile(file), ctx));
    } catch (err) {
      setError(t('prompt.attach.failed', { error: describeError(err) }));
    }
  };

  const applyFileMention = (tabId: string, outcome: FileMention): void => {
    if (outcome.kind === 'noPath') {
      setError(t('prompt.attach.failed', { error: t('prompt.attach.noDiskPath', { name: outcome.name }) }));
      return;
    }
    const latest = draftOf(tabId);
    const editor = editorRef.current;
    const end = latest.text.length;
    const next = insertAtCursor(editor?.getTextState() ?? { value: latest.text, selectionStart: end, selectionEnd: end }, outcome.kind === 'mention' ? `${mentionToken(outcome.candidate.relPath)} ` : pathNoteText(outcome.absPath));
    const mentions = outcome.kind === 'mention' ? addMention(latest.mentions, outcome.candidate) : latest.mentions;
    setDraft(tabId, { text: next.value, attachments: latest.attachments, mentions });
    editor?.applyTextState(next);
  };

  const onPickFiles = (e: React.ChangeEvent<HTMLInputElement>): void => {
    addAnyFiles(Array.from(e.currentTarget.files ?? []));
    e.currentTarget.value = ''; // elegir otra vez el mismo fichero vuelve a disparar `change`
  };

  // Sin dependencias a propósito: la ref apunta siempre al `addFiles` del último render (lee la pestaña y el borrador de ese render).
  useEffect(() => {
    if (fileDropRef === undefined) return undefined;
    fileDropRef.current = (files) => addAnyFiles(files);
    return () => {
      fileDropRef.current = null;
    };
  });

  const insertTokensAtCursor = (fromN: number, count: number, fallbackText: string): void => {
    const editor = editorRef.current;
    if (editor === null) {
      const end = fallbackText.length;
      setText(insertImageTokens({ value: fallbackText, selectionStart: end, selectionEnd: end }, fromN, count).value);
      return;
    }
    editor.applyTextState(insertImageTokens(editor.getTextState(), fromN, count));
  };

  // Quitar la miniatura N quita su token y renumera los de detras (igual que la lista de adjuntos).
  const removeAttachment = (index: number): void => {
    setError(null);
    setDraft(activeTabId, { text: removeImageToken(text, index + 1), attachments: attachments.filter((_, i) => i !== index), mentions: draft.mentions });
  };

  return (
    <div className="border-t border-mg-border p-[12px_22px_5px]">
      {/* Una sola linea de error para toda la barra: cada origen (mejora del prompt, adjuntos) pone su
          propio prefijo, para que el mensaje describa lo que de verdad ha fallado. */}
      {error !== null && (
        <div role="alert" className="mb-[6px] flex items-center gap-[8px] text-[10.5px] text-mg-danger">
          <span className="min-w-0 flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label={t('prompt.error.close')} className="shrink-0 opacity-70 hover:opacity-100">
            <Icon name="close" size={11} label={t('prompt.error.close')} />
          </button>
        </div>
      )}

      {readOnlyLock !== null && <ReadOnlyLockNotice tabId={activeTabId} profile={readOnlyLock.profile} orphan={readOnlyLock.orphan} />}
      {ownerMissing && <div role="status" data-host-owner="missing" className="mb-[6px] flex items-center gap-[8px] rounded-[7px] border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-[11px] text-mg-warn-text">{t('chat.hostOwner.accountMissing', { account: activeTab.accountAlias })}</div>}
      {readOnlyLock === null && lockReclaimed && <ReclaimedLockNotice />}

      {preview !== null && (
        <ImprovePreview
          value={preview}
          busy={busy}
          onChange={setPreview}
          onAccept={acceptPreview}
          onReject={() => setPreview(null)}
          onRedo={() => void runImprove()}
        />
      )}
      {busy && preview === null && (
        <div className="mb-[6px] flex items-center gap-[6px] text-[10.5px] text-mg-sec">
          <Spinner /> {t('prompt.improve.running')}
        </div>
      )}

      {/* Tira de adjuntos (2.12.1): las imagenes que se van a enviar con este mensaje. */}
      {(attachments.length > 0 || draft.mentions.length > 0) && (
        <div className="mb-[8px] flex flex-wrap items-center gap-[6px]">
          {attachments.map((item, index) => (
            <div key={`${item.attachment.data.slice(0, 24)}-${index}`} className="relative">
              <img
                src={`data:${item.attachment.mediaType};base64,${item.attachment.data}`}
                alt={t('prompt.attach.thumbAlt', { n: index + 1 })}
                title={describeAttachment(index + 1, item.attachment.mediaType, item.byteLength, activeFormatLocale())}
                data-attachment="thumb"
                className="h-[56px] w-auto rounded-[6px] border border-mg-border-ctrl"
              />
              {/* Insignia fija con el numero: el mismo que lleva su `[Imagen N]` en el texto. */}
              <span
                data-attachment-badge="true"
                aria-hidden="true"
                className="pointer-events-none absolute bottom-[3px] left-[3px] rounded-[4px] bg-mg-panel px-[4px] text-[9.5px] font-semibold leading-[14px] text-mg-body2"
              >
                {index + 1}
              </span>
              <button
                onClick={() => removeAttachment(index)}
                aria-label={t('prompt.attach.remove', { n: index + 1 })}
                className="absolute -right-[6px] -top-[6px] flex h-[16px] w-[16px] items-center justify-center rounded-full border border-mg-border-ctrl bg-mg-panel text-[9px] text-mg-body2 hover:bg-mg-hover"
              >
                <Icon name="close" size={11} label={t('prompt.attach.removeIcon')} />
              </button>
            </div>
          ))}
          <MentionChips mentions={draft.mentions} provider={providerId} failures={mentionFailures} previews={previews} onRemove={removeMention} />
        </div>
      )}

      {/* La caja del input: «+» (acciones y adjuntar) · editor · enviar. Los dos botones van pegados al FONDO
          (`items-end`): el texto crece hacia arriba sin moverlos, y encima de enviar no hay nada.
          Relleno de 5 px arriba y abajo: la caja vacía mide lo que el botón más su borde y poco más. */}
      <div ref={rowRef} className="relative flex items-end gap-[8px] rounded-[9px] border border-mg-border-ctrl bg-mg-panel p-[5px_6px_5px_4px]">
        {mentions.open && <MentionPopover suggestions={mentions} anchor={mentionAnchor} />}
        {slashOpen && (
          // Popover de comandos "/" (M2.6): navegable con flechas/Enter/Tab; click completa.
          <div
            role="listbox"
            aria-label={t('prompt.slash.listLabel')}
            style={slashAnchor}
            className="absolute bottom-full left-0 mb-[6px] w-[300px] overflow-hidden rounded-[8px] border border-mg-border-pop bg-mg-panel py-[4px] mg-shadow-pop"
          >
            {slashSuggestions.map((command, i) => (
              <button
                key={command.name}
                role="option"
                aria-selected={i === slashCursor}
                onClick={() => completeSlash(command)}
                onMouseEnter={() => setSlashIndex(i)}
                className={`flex w-full items-baseline gap-[8px] px-[11px] py-[6px] text-left ${i === slashCursor ? 'bg-mg-hover' : ''}`}
              >
                <span className="font-mono text-[11.5px] text-mg-body">/{command.name}</span>
                {/* La pista del argumento (2.2) se PINTA, no se inserta: dice QUE espera el comando, no
                    con que valor. Los alias, entre parentesis. */}
                {command.argumentHint !== null && command.argumentHint !== undefined && (
                  <span className="flex-none font-mono text-[10.5px] italic text-mg-ter">{command.argumentHint}</span>
                )}
                <span className="truncate text-[10.5px] text-mg-muted">{command.description}</span>
                {(command.aliases?.length ?? 0) > 0 && (
                  <span className="flex-none text-[10px] text-mg-muted">({command.aliases?.join(', ')})</span>
                )}
              </button>
            ))}
          </div>
        )}
        {activeTab !== undefined && (
          <>
            <input ref={imageInputRef} type="file" multiple hidden data-attach-input="image" onChange={onPickFiles} />
            <ActionsMenu
              busy={busy}
              items={[
                // Las imágenes entran también pegándolas; cualquier fichero, soltándolo en el chat.
                { icon: 'paperclip', label: t('i2.prompt.attachImage'), onClick: () => imageInputRef.current?.click(), disabled, title: t('i2.prompt.attachImageTip') },
                { icon: 'sparkles', label: t('prompt.actions.improve'), onClick: () => void runImprove(), disabled: !canImprove, hidden: !isClaude },
                {
                  icon: 'handshake',
                  label: t('prompt.actions.handoff'),
                  onClick: openHandoff,
                  disabled: !canHandoff,
                  hidden: !isClaude,
                  title: canHandoff ? undefined : t('prompt.actions.handoffDisabled'),
                },
                {
                  icon: 'compress',
                  label: t('prompt.actions.compact'),
                  onClick: () => void compactActiveSession(),
                  // Mismo criterio que el handoff: hace falta una sesion viva o reanudable.
                  disabled: !canHandoff,
                  hidden: !isClaude,
                  title: canHandoff ? t('prompt.actions.compactTip') : t('prompt.actions.compactDisabled'),
                },
                {
                  icon: 'clock',
                  label: t('prompt.actions.resumeOnReset'),
                  onClick: toggleResumeOnReset,
                  hidden: !canResumeOnReset,
                  checked: activeTab.resumeOnReset === true,
                  title: t('prompt.actions.resumeOnResetTip'),
                  action: 'resume-on-reset',
                },
                { icon: 'monitor', label: t('prompt.actions.openTerminal'), onClick: () => void window.mage.openTerminal(activeTab.cwd).catch(() => undefined) },
                { icon: 'branch', label: t('chat.git.askCommit'), onClick: () => insertCommitPrompt(activeTabId), hidden: !canAskCommit, title: t('chat.git.askCommitTip'), action: 'git-commit' },
                // "Abrir en <editor>": un item por editor detectado; si no hay ninguno, un unico
                // item deshabilitado con el motivo en el title.
                ...(editors.length > 0
                  ? editors.map((editor) => ({
                      icon: 'pencil' as const,
                      label: t('prompt.actions.openIn', { editor: editor.label }),
                      onClick: () =>
                        void window.mage.openEditor({ bin: editor.bin, cwd: activeTab.cwd }).catch(() => undefined),
                    }))
                  : [
                      {
                        icon: 'pencil' as const,
                        label: t('prompt.actions.openInEditor'),
                        onClick: () => undefined,
                        disabled: true,
                        title: t('prompt.actions.noEditor'),
                      },
                    ]),
              ]}
            />
          </>
        )}
        <Suspense fallback={<PromptEditorFallback placeholder={promptPlaceholder(activeTabId, readOnlyLock, permissionPending)} ariaLabel={t('prompt.editor.ariaLabel')} />}>
          <PromptEditor
            handleRef={editorRef}
            value={text}
            disabled={disabled}
            ariaLabel={t('prompt.editor.ariaLabel')}
            placeholder={promptPlaceholder(activeTabId, readOnlyLock, permissionPending)}
            onChange={onChangeText}
            onSelectionChange={setCursor}
            onKeyDown={onKeyDown}
            onPasteFiles={addPastedFiles}
          />
        </Suspense>
        <SendControls
          running={running}
          canInterrupt={canInterrupt}
          canSend={canSend}
          sendNow={sendNow}
          queueKeys={queueKeys}
          sendNowKeys={sendNowKeys}
          onSend={sendFromButton}
          onSendNow={sendNowFromUi}
          onInterrupt={interruptActiveSession}
        />
      </div>
      {/* Debajo de la caja: a la izquierda, de qué va la conversación (proveedor · cuenta, carpeta, rama, privacidad,
          creadora, PR); a la derecha, con qué se le habla (modelo, esfuerzo y modo de permiso). */}
      <ChatInfoBar>
          {autoApproved && (
            // Aviso PERMANENTE de "sin control de permisos" (E3). Ocupa el sitio del chip de modo de
            // permiso, que para este proveedor no existe y no puede fingir que si: su CLI no tiene puente
            // de permisos, asi que la pestana auto-aprueba. No es solo un color: lleva el glifo y el texto
            // "Sin permisos" visibles, el detalle completo en el tooltip y en el aria-label, y `role=status`
            // para que un lector de pantalla lo anuncie al abrir la pestana.
            <span
              role="status"
              data-tip={t('prompt.providers.noPermissionControl')}
              aria-label={t('prompt.providers.noPermissionControl')}
              className="shrink-0 cursor-help self-center rounded-full border border-mg-warn-border bg-mg-warn-bg px-[8px] py-[2px] text-[10.5px] font-semibold text-mg-warn-text"
            >
              <Icon name="warning" size={12} /> {t('prompt.permission.none')}
            </span>
          )}
          {activeTab !== undefined && isUnverifiedProvider(activeTab.provider) && (
            // Codex corre sobre su app-server desde el esquema, sin un turno real probado (respuesta 30).
            <span
              data-unverified-provider="true"
              data-tip={t('prompt.providers.unverifiedNote')}
              aria-label={t('prompt.providers.unverifiedNote')}
              className="shrink-0 cursor-help self-center rounded-full border border-mg-warn-border bg-mg-warn-bg px-[8px] py-[2px] text-[10.5px] text-mg-warn-text"
            >
              {t('prompt.provider.unverified')}
            </span>
          )}
          {isCodex && permissionMode === CODEX_DEFAULT_PROFILE && (
            // Respuesta 1 de la devolución 16: Codex arranca en solo lectura y la pestaña lo dice; un clic lo pasa
            // a `:workspace` (escribe dentro de la carpeta y pide permiso para salir de ella). Sale aunque no se
            // hayan sondeado sus perfiles, que es cuando el deslizador no aparece.
            <button
              type="button"
              data-codex-read-only="true"
              aria-label={t('prompt.codex.readOnlyAria')}
              data-tip={t('prompt.codex.readOnlyTip')}
              onClick={() => setActivePermissionMode(CODEX_WRITE_PROFILE)}
              className="shrink-0 self-center rounded-full border border-mg-border-emph px-[8px] py-[2px] text-[10.5px] text-mg-body2 hover:bg-mg-hover"
            >
              {t('prompt.codex.allowWrite')}
            </button>
          )}
          {(isClaude || isRuntime || isAgy || (isCodex && modeSteps.length > 0)) && (
            // Modo de permiso: un selector (antes deslizador de pasos, P-028 32/33). Los modos son los que EXPONE el CLI
            // (respuesta 18): en Claude, su `--permission-mode`; en Codex, sus perfiles, que aplican al siguiente turno.
            // Shift+Tab con el input vacío sigue ciclando en Claude. Un modo que el CLI reporta y Mage no ofrece
            // (`dontAsk`) sale con su nombre, sin poder elegirse.
            <Dropdown
              value={permissionMode}
              onChange={(mode) => modeSteps.some((step) => step.value === mode) && setActivePermissionMode(mode)}
              options={permissionOptions(modeSteps, permissionMode)}
              ariaLabel={t('prompt.permission.ariaLabel', { mode: permissionModeLabel(permissionMode) })}
              tip={isRuntime && permissionMode === 'auto' ? `${t('prompt.permission.tip')} ${t('prompt.providers.runtimeAutoModeNote')}` : t('prompt.permission.tip')}
              triggerClassName={permissionChipSkin(permissionMode)}
              triggerData={{ 'data-permission-mode': permissionMode }}
              leading={isPermissionMode(permissionMode) ? <Icon name={PERMISSION_MODE_ICON[permissionMode]} size={11} /> : undefined}
            />
          )}
          {activeModel.length > 0 && (
            // Modelo y esfuerzo en UN chip (B1): el menú trae los modelos más nuevos, «Esfuerzo» y «Más modelos».
            // El esfuerzo es un flag de ARRANQUE del CLI (no hay cambio en caliente): su nota lo aclara. El runtime
            // propio no cambia de modelo en caliente: el chip se pinta sin menú. El UNICO sitio del modelo (P-026,
            // D18): lo que resolvio la sesion (el alias apunta a la ultima version de su familia) vive en su tip.
            <ModelMenu
              models={modelOptions}
              value={displayModelId(activeModel, modelOptions)}
              onModel={changeModel}
              interactive={isClaude || isCodex || isAgy}
              ariaLabel={t('prompt.model.ariaLabel')}
              tip={resolvedModel === null ? t('prompt.model.tip') : t('prompt.model.tipResolved', { model: resolvedModel })}
              effort={
                isClaude || isCodex || (isAgy && !agyModelFixesEffort(activeModel))
                  ? {
                      steps: availableEffortSteps,
                      value: effort,
                      onChange: changeEffort,
                      ultracode: isClaude ? { value: activeTab?.ultracode === true, onChange: changeUltracode } : null,
                      note: isCodex ? t('prompt.effort.noteNextTurn') : isAgy ? t('prompt.effort.noteNextMessage') : t('prompt.effort.noteOnStart'),
                    }
                  : null
              }
            />
          )}
          <ChatContextIndicator />
          </ChatInfoBar>
    </div>
  );
}

// Aviso de coste tras cambiar de modelo/esfuerzo (B1) y el de «Omitir permisos»: un toast POR PESTAÑA
// (cambiar dos veces sustituye al anterior). El cuerpo dice de que pestaña es: con paneles divididos el
// toast ya no esta pegado al control que lo provoco.
export function notifyCostAdvice(advice: CostAdvice | null, tabId: string): void {
  if (advice === null || tabId.length === 0) return;
  const title = useWorkbenchStore.getState().tabs.find((t) => t.id === tabId)?.title;
  notify({
    level: advice.severity === 'warn' ? 'warning' : 'info',
    title: advice.message,
    ...(title === undefined ? {} : { body: displayTitle(title) }),
    dedupeKey: `cost-advice:${tabId}`,
    source: 'prompt',
  });
}

// Preview de la mejora: textarea EDITABLE con el prompt sugerido + Aceptar / Rechazar / Rehacer.
function ImprovePreview({
  value,
  busy,
  onChange,
  onAccept,
  onReject,
  onRedo,
}: {
  readonly value: string;
  readonly busy: boolean;
  readonly onChange: (v: string) => void;
  readonly onAccept: () => void;
  readonly onReject: () => void;
  readonly onRedo: () => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <div className="mb-[8px] rounded-[9px] border border-mg-border-emph bg-mg-code p-[10px_12px]">
      <div className="mb-[6px] flex items-center gap-[6px] text-[10px] font-bold uppercase tracking-[.06em] text-mg-ter">
        <span className="flex items-center gap-[5px]"><Icon name="sparkles" size={12} /> {t('prompt.improve.previewTitle')}</span>
        {busy && <Spinner />}
        <span className="font-normal normal-case text-mg-muted">{t('prompt.improve.previewHint')}</span>
      </div>
      <textarea
        rows={4}
        value={value}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
        className="max-h-[240px] w-full resize-none overflow-y-auto rounded-[6px] border border-mg-border-subtle bg-mg-panel p-[8px] text-[12px] leading-[1.5] text-mg-body outline-none disabled:opacity-60"
      />
      <div className="mt-[8px] flex items-center gap-[8px]">
        <button
          onClick={onAccept}
          disabled={busy || value.trim().length === 0}
          className="rounded-[7px] bg-mg-primary px-[12px] py-[5px] text-[11.5px] font-semibold text-mg-primary-ink disabled:opacity-50"
        >
          {t('prompt.improve.accept')}
        </button>
        <button onClick={onReject} disabled={busy} className="rounded-[7px] border border-mg-border-emph px-[12px] py-[5px] text-[11.5px] text-mg-body2 hover:bg-mg-hover disabled:opacity-50">
          {t('prompt.improve.reject')}
        </button>
        <button onClick={onRedo} disabled={busy} className="ml-auto rounded-[7px] border border-mg-border-emph px-[12px] py-[5px] text-[11.5px] text-mg-body2 hover:bg-mg-hover disabled:opacity-50">
          {t('prompt.improve.redo')}
        </button>
      </div>
    </div>
  );
}

interface ActionItem {
  readonly icon: IconName;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly hidden?: boolean; // no aplica al proveedor/estado actual -> ni se lista
  readonly title?: string; // motivo cuando esta deshabilitado
  readonly action?: string; // marca estable (`data-action`) para medir la entrada desde verify:gui
  readonly checked?: boolean; // presente = es una casilla (`menuitemcheckbox`) y dice si esta marcada
}

// Menu «+» que agrupa las acciones de la barra (adjuntar, mejorar, handoff, compactar, terminal, editor) en un
// popover, para no llenar la fila del input de iconos sueltos. Va abajo a la izquierda de la caja. Popover hacia ARRIBA (la barra esta
// abajo) con cierre al hacer click fuera (backdrop transparente).
function ActionsMenu({ items, busy }: { readonly items: readonly ActionItem[]; readonly busy: boolean }): React.JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  useLocalPopover(open);
  const visible = items.filter((i) => i.hidden !== true);

  const run = (item: ActionItem): void => {
    if (item.disabled === true) return;
    setOpen(false);
    item.onClick();
  };

  return (
    <div className="relative self-end" data-prompt-actions="true" onKeyDown={(e) => e.key === 'Escape' && open && setOpen(false)}>
      <IconButton title={t('prompt.actions.menu')} onClick={() => setOpen((v) => !v)} ariaHasPopup="menu" ariaExpanded={open}>
        {busy ? <Spinner /> : <Icon name="plus" size={14} />}
      </IconButton>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute bottom-full left-0 z-20 mb-[6px] w-max min-w-[200px] max-w-[300px] overflow-hidden rounded-[8px] border border-mg-border-pop bg-mg-panel py-[4px] mg-shadow-pop">
            {visible.map((item) => (
              <button
                key={item.label}
                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.checked}
                data-action={item.action}
                onClick={() => run(item)}
                disabled={item.disabled === true}
                data-tip={item.title}
                className="flex w-full items-center gap-[9px] px-[11px] py-[6px] text-left text-[11.5px] text-mg-body2 hover:bg-mg-hover disabled:opacity-40 disabled:hover:bg-transparent"
              >
                <Icon name={item.icon} className="text-mg-ter" />
                {item.label}
                {item.checked === true && <Icon name="check" size={12} className="ml-auto text-mg-body2" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function IconButton({
  title,
  onClick,
  disabled = false,
  ariaHasPopup,
  ariaExpanded,
  children,
}: {
  readonly title: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly ariaHasPopup?: 'menu';
  readonly ariaExpanded?: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      data-tip={title}
      aria-label={title}
      aria-haspopup={ariaHasPopup}
      aria-expanded={ariaExpanded}
      className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] text-mg-sec transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body disabled:opacity-40"
    >
      {children}
    </button>
  );
}

// Spinner minimo (borde girando) para dar feedback de "trabajando".
function Spinner(): React.JSX.Element {
  return <span className="inline-block h-[11px] w-[11px] animate-spin rounded-full border border-mg-border-emph border-t-mg-body" />;
}

// Anchos de los dos popovers de sugerencias (los `w-[…]` de su clase): con ellos se recorta para no salirse de la fila.
const SLASH_POPOVER_PX = 300;
const MENTION_POPOVER_PX = 340;

// Posición del popover encima del carácter `start` (`/` o `@`), relativa a la fila del input (P-038). Sin carácter
// (popover cerrado) o sin pintar, undefined: el popover cae a su sitio de siempre (borde izquierdo).
function usePopoverAnchor(
  editorRef: React.RefObject<PromptEditorHandle | null>,
  rowRef: React.RefObject<HTMLDivElement | null>,
  start: number | null,
  width: number,
): React.CSSProperties | undefined {
  const [anchor, setAnchor] = useState<React.CSSProperties | undefined>(undefined);
  useLayoutEffect(() => {
    const char = start === null ? null : (editorRef.current?.coordsAt(start) ?? null);
    const row = rowRef.current?.getBoundingClientRect() ?? null;
    if (char === null || row === null) {
      setAnchor(undefined);
      return;
    }
    const { left, bottom } = popoverAnchor(char, row, width);
    setAnchor({ left, bottom, marginBottom: 0 });
  }, [editorRef, rowRef, start, width]);
  return anchor;
}
