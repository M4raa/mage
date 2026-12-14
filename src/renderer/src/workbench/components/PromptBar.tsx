import { useLocalPopover } from '../localPopovers';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { readOnlyLockMessage } from '@shared/conversationLock';
import { isPermissionMode } from '@shared/ipc';
import { AGY_EFFORT_LEVELS, AGY_PROVIDER_ID, agyModelFixesEffort, CODEX_PROVIDER_ID, isUnverifiedProvider, runsOnMageRuntime } from '@shared/providers';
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
import type { DraftDocument, DraftQuote, ImageAttachment, PendingAttachment, PromptDraft } from '../types';
import { composeQuotedMessage, removeQuote } from '../quotedMessage';
import { QuoteChips } from './QuoteChips';
import { buildSlashCatalog, insertSlashCommand, slashQueryAt, slashSuggestionsAt, type SlashCommand } from '../slashCommands';
import { useActiveAccountDir, useCachedCommandCatalog } from '../commandCatalogStore';
import { mergeStaleSkills } from '../skillCatalogChanges';
import type { SlashCommandInfo } from '@shared/events';
import { resolveKeyEvent, shortcutText } from '../keybindings/resolver';
import { isMacPlatform } from '../keybindings/platform';
import { ChatInfoBar } from './ChatInfoBar';
import { ChatContextIndicator } from './ChatContextIndicator';
import { diffChip } from '../chatInfoView';
import { effortChangeAdvice, modelChangeAdvice, type CostAdvice } from '../costAdvice';
import { notify } from '../notificationStore';
import { displayTitle } from '../conversationTitle';
import { StepSlider } from './StepSlider';
import { ModelMenu } from './ModelMenu';
import { CODEX_DEFAULT_PROFILE, CODEX_WRITE_PROFILE, agyPermissionStepsFor, codexPermissionSteps, defaultModeOf, effectiveCodexMode, effortSteps, permissionModeDescriptionFor, permissionModeLabelFor, permissionStepsFor } from '../stepSliderModel';
import { usePaneTabId } from '../paneContext';
import { renderLocalized, type LocalizedText } from '@shared/i18n/localizedText';
import { t as translate, useT } from '../../i18n/uiLanguage';
import { activeFormatLocale } from '../../i18n/format';
import type { PermissionMode } from '@shared/ipc';
import { describeError } from '../describeError';
import { fileMentionOf, insertAtCursor, partitionAttachable, pathNoteText, type FileMention } from '../fileAttach';
import { lookupCandidate } from '../useMentionSuggestions';
import { addMention, applyResolution, failedMentions, insertMention, mentionQueryAt, mentionToken, mentionTokenSpan, reconcileMentions, removeMentionToken, restoreMentions, type MentionFailure } from '../mentionDraft';
import { useMentionPreviews } from '../useMentionPreviews';
import { MentionChips } from './MentionChips';
import type { PromptTokenContext } from '../promptTokens';
import { DocumentChips } from './DocumentChips';
import { UsePathButton } from './UsePathButton';
import { replaceByPath, type UsePathTarget } from '../usePath';
import { addDocument, documentRefsOf, documentSizeProblem, removeDocument } from '../documentDraft';
import { documentKindOfBytes, planFileAttach, type DocumentKind } from '@shared/mentionDelivery';
import { useMentionSuggestions } from '../useMentionSuggestions';
import { MentionPopover } from './MentionPopover';
import { AnimatePresence, motion } from 'motion/react';
import { menuVariantsFor } from '../motionPresets';
import { MENU_ITEM_CLASS, MENU_ITEM_DISABLED_CLASS, MENU_PANEL_CLASS } from './menuSkin';
import { PROMPT_BOX_BACKGROUND_CLASS, PROMPT_BOX_BORDER_CLASS, PROMPT_BOX_HALO_CLASS, PROMPT_BOX_TRANSITION_CLASS } from './promptBoxSkin';
import { SNIFF_BYTES, type MentionCandidate } from '@shared/mentions';
import { MicButton } from '../voice/MicButton';
import { DictationPreview } from '../voice/DictationPreview';
import { DictationNoticeLine } from '../voice/DictationNoticeLine';
import { usePromptDictation } from '../voice/usePromptDictation';
import { dictateAction } from '../voice/dictationActions';
import { insertDictation } from '../voice/dictationPrompt';
import type { DictationInsertTarget } from '../voice/useDictation';
import { ComposerTabs } from './ComposerTabs';

// Referencia ESTABLE para el selector de zustand (un array nuevo por render seria un bucle).
const NO_MODELS: readonly ProviderModel[] = [];

// Diferido: CodeMirror 6 pesa +560 kB en el chunk de arranque y no hace falta hasta que se pinta el prompt.
// `PromptEditor` es un named export, de ahí el .then que lo adapta al `default` que pide lazy.
const PromptEditor = lazy(() => import('./PromptEditor').then((m) => ({ default: m.PromptEditor })));

// Referencia estable para "esta pestana no ha reportado comandos": devolver [] recien creado en cada
// render haria que el selector de Zustand viera un valor nuevo siempre y re-renderizara sin parar.
const EMPTY_COMMANDS: readonly SlashCommandInfo[] = [];

// Los cinco llevan icono: uno sin el hacia que el chip encogiera 16 px al pasar por el y la fila, alineada
// a la derecha, lo desplazaba.
const PERMISSION_MODE_ICON: Readonly<Record<PermissionMode, IconName>> = {
  default: 'hand',
  acceptEdits: 'pencil',
  plan: 'clipboard',
  auto: 'sparkles',
  bypassPermissions: 'warning',
};

const PROMPT_BOX_CLASS = `rounded-mg-card ${PROMPT_BOX_BORDER_CLASS} ${PROMPT_BOX_BACKGROUND_CLASS} ${PROMPT_BOX_HALO_CLASS} ${PROMPT_BOX_TRANSITION_CLASS}`;

// Neutro en Manual, ámbar en los que relajan permisos y rojo en «Omitir permisos» (mismo ciclo, con su aviso).
function permissionChipSkin(mode: string): string {
  if (mode === 'default') return 'border-mg-border-ctrl text-mg-sec hover:text-mg-body';
  // Sin negrita: el rojo y el icono ya lo distinguen, y la negrita ensanchaba el chip (y sus etiquetas reservadas).
  if (mode === 'bypassPermissions') return 'border-mg-danger-border bg-mg-danger-bg text-mg-danger';
  return 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text';
}

// Textos del popover del modo: la explicación del elegido (ninguna si Mage no lo conoce) y, con `auto` en el runtime
// propio, la nota de que ahí no hay clasificador.
function permissionModeTexts(provider: string, mode: string, runtime: boolean): { readonly description?: string; readonly note?: string } {
  const description = permissionModeDescriptionFor(provider, mode);
  return {
    ...(description === null ? {} : { description }),
    ...(runtime && mode === 'auto' ? { note: translate('prompt.providers.runtimeAutoModeNote') } : {}),
  };
}

// Lee un `File` a base64 sin el prefijo `data:`. La validación de tipo y tamaño la hace el módulo puro; aquí solo
// se convierte.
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

// La cabecera de un fichero de fuera de la carpeta, para saber si es texto. null si no se puede leer (una carpeta soltada,
// un fichero que ya no esta): entonces no se adjunta, se deja su ruta y el aviso lo dice.
async function readFileHead(file: File): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  } catch (err) {
    console.warn(`No se pudo leer la cabecera de ${file.name}:`, describeError(err));
    return null;
  }
}

// Referencia ESTABLE para "esta pestaña no tiene borrador": un objeto nuevo por render haria que el
// selector de zustand viera un valor distinto siempre y repintara la barra en bucle.
const EMPTY_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };
const NO_FAILURES: ReadonlyMap<string, MentionFailure> = new Map();

// El aviso de un envio rechazado: una frase por ficha que falla, con el nombre del fichero.
function mentionFailureMessages(failures: ReadonlyMap<string, MentionFailure>, mentions: readonly MentionCandidate[]): string {
  const names = new Map(mentions.map((m) => [m.relPath, m.relPath.slice(m.relPath.lastIndexOf('/') + 1)] as const));
  return [...failures]
    .map(([relPath, failure]) => translate(failure === 'missing' ? 'errors.mentions.missing' : 'errors.mentions.outside', { name: names.get(relPath) ?? relPath }))
    .join('. ');
}

// ¿Hay algo que enviar? El texto, una imagen, un documento o una cita bastan: no hace falta escribir nada.
function hasContent(text: string, draft: PromptDraft): boolean {
  return text.trim().length > 0 || draft.attachments.length > 0 || draft.documents.length > 0 || draft.quotes.length > 0;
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

// Solo lectura por el bloqueo entre instancias: quién la tiene. Si esa instancia muere, la revisión periódica
// reintenta y la pestaña pasa sola a ser dueña.
function ReadOnlyLockNotice({ profile }: { readonly profile: LocalizedText }): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-conversation-lock="read-only" className="mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-ui-md text-mg-warn-text">
      <span className="min-w-0 flex-1">
        {renderLocalized(t, readOnlyLockMessage(profile))}. {t('prompt.lock.readOnly')}
      </span>
    </div>
  );
}

// La otra instancia soltó la conversación y esta pasó a ser la dueña sin pulsar nada.
function ReclaimedLockNotice(): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-conversation-lock="reclaimed" className="mb-[6px] rounded-mg-ctl border border-mg-border px-[10px] py-[5px] text-ui-md text-mg-body2">
      {t('prompt.lock.reclaimed')}
    </div>
  );
}

// Se eligió en «/» una skill que el CLI de esta conversación aún no ve: reiniciarla (con su historial) la carga. Con un turno
// en marcha no se ofrece el botón: soltar la sesión lo cortaría.
function SkillRestartNotice({ running, onRestart, onDismiss }: { readonly running: boolean; readonly onRestart: () => void; readonly onDismiss: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" data-skill-restart-offer="true" className="mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-ui-md text-mg-warn-text">
      <span className="min-w-0 flex-1">{t('prompt.slash.restartText')}</span>
      {!running && (
        <button type="button" data-skill-restart="true" onClick={onRestart} className="shrink-0 font-medium underline">
          {t('prompt.slash.restartAction')}
        </button>
      )}
      <button type="button" onClick={onDismiss} aria-label={t('prompt.error.close')} className="shrink-0 opacity-70 hover:opacity-100">
        <Icon name="close" size={11} label={t('prompt.error.close')} />
      </button>
    </div>
  );
}

export interface PromptBarProps {
  // La barra pone aquí su `addFiles`, para que su panel (ChatPane) le pase las imágenes que se sueltan en el chat.
  readonly fileDropRef?: React.MutableRefObject<((files: readonly File[]) => void) | null>;
}

export function PromptBar({ fileDropRef }: PromptBarProps = {}): React.JSX.Element {
  // La pestaña de este panel. Las acciones del store operan sobre la pestaña activa, no sobre esta: es correcto
  // porque el panel se enfoca (focusPane) en cuanto se interactúa con él (ver ChatPane.tsx). Aquí solo se lee,
  // para que el panel sin foco pinte sus propios datos.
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
  // La conversación la tiene otra instancia de Mage; aquí se lee pero no se escribe.
  const lock = useWorkbenchStore((s) => s.lockByChat[activeTabId]);
  const readOnlyLock = lock !== undefined && !lock.owner ? lock : null;
  const accounts = useWorkbenchStore((s) => s.accounts);
  const ownerMissing = activeTab !== undefined && pinnedAccountMissing(activeTab, accounts);
  const lockReclaimed = useWorkbenchStore((s) => s.lockReclaimedByChat[activeTabId] === true);
  const resolvedModel = useWorkbenchStore((s) => s.resolvedModelByChat[activeTabId] ?? null);
  // Modelos reales de la cuenta: el config dir efectivo (el perfil privado tiene el suyo) y, si aún no hay
  // sesión, el de la cuenta. Sin ninguno, la lista de reserva.
  const claudeCatalog = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === activeTabId);
    if (tab === undefined) return NO_MODELS;
    return s.modelCatalogByAccount[tab.resolvedConfigDir ?? tab.accountId] ?? s.modelCatalogByAccount[tab.accountId] ?? NO_MODELS;
  });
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
  // Comandos «/» reales que declaró la sesión en su arranque; vacío -> se usa la lista curada.
  const sessionSlashCommands = useWorkbenchStore((s) => s.slashCommandsByChat[activeTabId] ?? EMPTY_COMMANDS);
  const accountDirForSkills = useActiveAccountDir();
  // Elegir en «/» una skill que el CLI de esta sesión aún no ve ofrece reiniciar la conversación (se olvida al cambiar de pestaña).
  const [skillRestartOffer, setSkillRestartOffer] = useState(false);
  useEffect(() => setSkillRestartOffer(false), [activeTabId]);
  const restartSessionForSkills = useWorkbenchStore((s) => s.restartSessionForSkills);
  // Peticion de foco desde el store (nueva conversacion / abrir del historial).
  const promptFocusToken = useWorkbenchStore((s) => s.promptFocusToken);
  // Borrador de esta conversación, en el store y no en estado local: `PromptBar` no se remonta al cambiar de
  // pestaña y el texto de A seguiría en la caja al activar B (y Enter lo mandaría a B). Cada conversación conserva
  // el suyo y el envío limpia el de la pestaña a la que de verdad se envió.
  const draft = useWorkbenchStore((s) => s.draftByChat[activeTabId] ?? EMPTY_DRAFT);
  const setDraft = useWorkbenchStore((s) => s.setDraft);
  const text = draft.text;
  const attachments = draft.attachments;
  // Menciones elegidas en el borrador de cada pestaña, también las que ya no tienen ficha: si deshacer o rehacer devuelve
  // su token al texto, la ficha vuelve con él (`restoreMentions`). Se olvidan al enviar el borrador.
  const knownMentionsRef = useRef(new Map<string, readonly MentionCandidate[]>());
  const rememberMention = (tabId: string, candidate: MentionCandidate): void => {
    knownMentionsRef.current.set(tabId, addMention(knownMentionsRef.current.get(tabId) ?? [], candidate));
  };
  const mentionsFor = (tabId: string, nextText: string, current: readonly MentionCandidate[]): readonly MentionCandidate[] =>
    restoreMentions(nextText, reconcileMentions(nextText, current), knownMentionsRef.current.get(tabId) ?? []);
  const clearDraft = (tabId: string): void => {
    knownMentionsRef.current.delete(tabId);
    setDraft(tabId, null);
  };
  // Menciones y documentos se leen del store, no del cierre: una ficha puede haber llegado mientras se escribia.
  const setText = (next: string): void => {
    const latest = draftOf(activeTabId);
    setDraft(activeTabId, { ...latest, text: next, mentions: mentionsFor(activeTabId, next, latest.mentions) });
  };
  // Autocompletado de comandos «/»: índice seleccionado y marca de descartado (Escape).
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  // ↑/↓ del historial de prompts de ESTA conversación (como el CLI); se olvida al cambiar de pestaña.
  const historyRef = useRef<PromptHistoryState>(IDLE_PROMPT_HISTORY);
  useEffect(() => {
    historyRef.current = IDLE_PROMPT_HISTORY;
  }, [activeTabId]);
  const [error, setError] = useState<string | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  // La barra no se remonta al cambiar de pestaña (ver el borrador, arriba): sin esto, un error de la
  // pestaña A (p. ej. «más de 20 adjuntos») se quedaba pintado en B para siempre.
  useEffect(() => setError(null), [activeTabId]);
  // Aviso (no error) de un adjunto que se dejó como ruta: se va al cambiar de pestaña, al enviar o al adjuntar otra cosa.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => setNotice(null), [activeTabId]);
  // El handle del editor expone lo único que la barra necesita de él: foco, estado de texto y aplicar un
  // resultado de `promptEditing`. El auto-crecimiento es una regla CSS sobre `.cm-scroller`.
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
  const isCodex = activeTab?.provider === CODEX_PROVIDER_ID;
  // agy: modelo, esfuerzo y modo se cambian en caliente por ACP, y sus permisos pasan por los dialogos de Mage.
  const isAgy = activeTab?.provider === AGY_PROVIDER_ID;
  // Runtime propio de Mage: los cinco modos de Mage, sin CLI que sondear.
  const isRuntime = activeTab !== undefined && runsOnMageRuntime(activeTab.provider);
  const cliModes = useWorkbenchStore((s) => s.permissionModes);
  const agyModes = useWorkbenchStore((s) => s.agyPermissionModes);
  // Los pasos salen de lo que expone el CLI (agy, de su `session/new`), con el nombre y la explicación de cada
  // proveedor; sin respuesta, la lista fija de Mage.
  const modeSteps = useMemo(() => {
    if (isCodex) return codexPermissionSteps(cliModes?.codex ?? null);
    if (isAgy) return agyPermissionStepsFor(agyModes);
    return permissionStepsFor(isRuntime ? null : (cliModes?.claude ?? null));
  }, [isCodex, isAgy, isRuntime, cliModes, agyModes]);
  const permissionMode: string = isCodex ? effectiveCodexMode(activeTab?.permissionMode) : (activeTab?.permissionMode ?? defaultModeOf(providerId));
  const effort = activeTab?.effort ?? '';
  const selectedModel = modelOptions.find((option) => option.id === activeModel);
  const effortLevels = isCodex ? (selectedModel?.supportedEfforts ?? []) : isAgy ? AGY_EFFORT_LEVELS : undefined;
  const availableEffortSteps = effortSteps(effortLevels);
  // Turno en marcha (generando o esperando permiso): se puede interrumpir.
  const running = chatStatus === 'streaming' || chatStatus === 'needs_permission';
  // «Enviar ahora»: con turno en marcha, si el proveedor lo admite y el turno no es review/compact.
  const sendNow = sendNowAvailability({ provider: providerId, providerLabel: providerLabel(providerId), notSteerable });
  const isMac = isMacPlatform();
  const queueKeys = shortcutText('prompt.send', keybindingOverrides, isMac);
  const sendNowKeys = shortcutText('prompt.sendNow', keybindingOverrides, isMac);
  const dictateKeys = shortcutText('prompt.dictate', keybindingOverrides, isMac);
  // Lo dictado entra en el cursor de la pestaña de origen, o al final de su borrador si el usuario ya se fue. Nunca se envía.
  const insertDictated = (dictated: string, where: DictationInsertTarget): void => {
    const latest = draftOf(where.tabId);
    const editor = where.tabId === activeTabId ? editorRef.current : null;
    const placed = insertDictation({ draftText: latest.text, editor: editor?.getTextState() ?? null, atCursor: where.atCursor }, dictated);
    if (editor !== null && where.atCursor) {
      editor.applyTextState(placed);
      editor.focus();
    } else setDraft(where.tabId, { ...latest, text: placed.value });
  };
  const dictation = usePromptDictation({ tab: activeTab, tabId: activeTabId, accounts, onInsert: insertDictated });
  // Catálogo efectivo de comandos «/»: el de la sesión si ya lo reportó; si no (conversación recién abierta,
  // porque `ensureSession` es perezoso), la caché en disco de la cuenta, que es respaldo y nunca fuente. La lista
  // curada solo aporta descripciones y sirve de respaldo mientras no hay init. Memoizado: reconstruirlo en cada
  // tecla sería ordenar 60 entradas por pulsación.
  // Con sesión viva, las skills añadidas desde Mage que su CLI aún no ve salen marcadas y las quitadas no salen.
  const cachedSlashCommands = useCachedCommandCatalog();
  const skillChanges = useWorkbenchStore((s) => s.skillChangesByAccount[accountDirForSkills]);
  const slashCatalog = useMemo(
    () => buildSlashCatalog(sessionSlashCommands.length > 0 ? mergeStaleSkills(sessionSlashCommands, cachedSlashCommands, skillChanges) : cachedSlashCommands),
    [sessionSlashCommands, cachedSlashCommands, skillChanges],
  );
  // Lo que el input resalta como comando (con sus alias) y como mención (las que tienen ficha).
  const highlightContext = useMemo(
    (): PromptTokenContext => ({
      slashNames: new Set(slashCatalog.flatMap((command) => [command.name, ...(command.aliases ?? [])])),
      mentionPaths: draft.mentions.map((mention) => mention.relPath),
    }),
    [slashCatalog, draft.mentions],
  );
  // Menciones `@`: el cursor lo avisa el editor; elegir una pone `@ruta ` en el texto y la ficha en el borrador.
  const [cursor, setCursor] = useState(0);
  // Sugerencias de comando "/" para el token `/` bajo el cursor (vacio si no procede). El popover se abre salvo
  // que el usuario lo haya descartado con Escape (se reabre al seguir escribiendo).
  // Memoizado: se recalcularía en cada pulsación, y el catálogo real tiene cientos de entradas cuando hay plugins.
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
    rememberMention(activeTabId, candidate);
    setDraft(activeTabId, { ...latest, text: inserted.text, mentions: addMention(latest.mentions, candidate) });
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
  // Cada popover va encima de su carácter (`/` o `@`), no en el borde izquierdo de la fila.
  const slashAnchor = usePopoverAnchor(editorRef, rowRef, slashOpen ? (slashQueryAt(text, cursor)?.start ?? null) : null, SLASH_POPOVER_PX);
  const mentionAnchor = usePopoverAnchor(editorRef, rowRef, mentions.open ? (mentionQueryAt(text, cursor)?.start ?? null) : null, MENTION_POPOVER_PX);
  useLocalPopover(mentions.open);
  // Compactar: necesita una sesion reanudable (viva o restaurada) y solo Claude soporta --resume.
  const canCompact = isClaude && (sessionId !== undefined || activeTab?.resumeSessionId !== undefined);

  // Foco del input: al montar y cada vez que el store lo pide (crear o abrir conversación, o elegir una pestaña).
  //
  // `activeTabId` no va en las dependencias, a propósito: con él, cualquier cambio de pestaña llevaba el foco al
  // textarea, incluido el de las flechas sobre el tablist, y la segunda flecha ya no llegaba al tablist (medido
  // con `pnpm verify:gui` el 2026-08-12). Quien quiere el foco lo pide por el token: `openTab` y
  // `openConversation` en el store y el clic (o Enter/Espacio) sobre una pestaña.
  //
  // Con varios paneles el token es global: lo ve todo `PromptBar` montado. Sin la guarda de abajo, dividir o mover
  // un panel disparaba el `.focus()` de todos a la vez y ganaba el último `requestAnimationFrame`, casi nunca el
  // panel correcto. Se lee `activeTabId` fresco por ref (no por dependencia, para no reabrir lo de las flechas) y
  // solo se enfoca si este panel es el que lo pidió.
  const paneTabIdRef = useRef(activeTabId);
  paneTabIdRef.current = activeTabId;
  useEffect(() => {
    if (disabled) return;
    if (paneTabIdRef.current !== useWorkbenchStore.getState().activeTabId) return;
    const id = requestAnimationFrame(() => editorRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [promptFocusToken, disabled]);

  // «Omitir permisos»: su aviso temporal lo emite el store al activar el modo (bypassActivation.ts);
  // aqui solo queda la señal permanente, el control en rojo.

  // `override` sirve para enviar un texto DISTINTO del que hay en el estado sin pasar por un
  // `setText` (que es asincrono y llegaria tarde): lo usa el envio desde un item de lista vacio, que
  // manda el borrador SIN el marcador huerfano.
  const submit = (override?: string, mode: SendMode = 'queue'): void => {
    // Con adjuntos, documentos o citas, un mensaje SIN texto es valido (mandar solo una imagen, un PDF o una cita es un caso real).
    if (!hasContent(override ?? text, draft) || disabled || resolvingRef.current) return;
    // Las citas van detrás del texto ANTES de decidir el camino: las colas de fichero de las menciones se añaden después.
    const trimmed = composeQuotedMessage((override ?? text).trim(), draft.quotes);
    const sent = attachments.map((a) => a.attachment);
    // Las rutas se quedan en el renderer (solo la burbuja las usa al copiar): no viajan con `sent`. Los documentos
    // viajan SOLO por su ruta y nombre: main los lee del disco al enviar.
    const options: SendOptions = { mode, attachmentPaths: attachments.map((a) => a.sourcePath), documents: documentRefsOf(draft.documents) };
    if (draft.mentions.length > 0) {
      void sendWithMentions(trimmed, sent, options);
      return;
    }
    clearDraft(activeTabId);
    setError(null);
    setNotice(null);
    void sendActiveMessage(trimmed, sent, options);
  };

  // Con menciones, main resuelve los ficheros JUSTO ahora (el disco puede haber cambiado desde que se eligieron):
  // si alguno ya no existe o está fuera de la carpeta no se envía y el borrador se queda.
  const sendWithMentions = async (trimmed: string, sent: readonly ImageAttachment[], options: SendOptions): Promise<void> => {
    if (activeTab === undefined) return;
    const tabId = activeTabId;
    const refs = draft.mentions.map(({ absPath, relPath }) => ({ absPath, relPath }));
    resolvingRef.current = true;
    setResolving(true);
    setError(null);
    setNotice(null);
    setMentionFailures(NO_FAILURES);
    try {
      const resolution = await window.mage.resolveMentions({ cwd: activeTab.cwd, accountDir: activeTab.resolvedConfigDir ?? activeTab.accountId, provider: activeTab.provider, refs });
      const failures = failedMentions(resolution);
      if (failures.size > 0) {
        setMentionFailures(failures);
        setError(mentionFailureMessages(failures, draft.mentions));
        return;
      }
      const merged = applyResolution({ text: trimmed, attachments: sent, documents: [] }, resolution);
      validateAttachmentSet([], merged.attachments.map((a) => ({ mediaType: a.mediaType, byteLength: base64ByteLength(a.data) })), activeFormatLocale());
      clearDraft(tabId);
      // Los PDF y Office de las menciones viajan por su ruta (`documents`), delante de las fichas del borrador: main los lee
      // al enviar y los pone detrás de las imágenes, así que `attachmentPaths` sigue alineado por índice.
      void sendMessageToTab(tabId, merged.text, merged.attachments, { ...options, documents: [...merged.documents, ...(options.documents ?? [])] });
    } catch (err) {
      console.warn('No se pudieron resolver las menciones:', describeError(err));
      setError(t('errors.mentions.resolveFailed', { error: describeError(err) }));
    } finally {
      resolvingRef.current = false;
      setResolving(false);
    }
  };

  // La ✕ borra el token por el editor, como un paso más del usuario: la reconciliación quita la ficha y Ctrl+Z devuelve
  // los dos juntos. Sin editor (o sin token en el texto), directamente en el borrador.
  const removeMention = (mention: MentionCandidate): void => {
    const latest = draftOf(activeTabId);
    const next = removeMentionToken(latest.text, mention.relPath);
    const span = mentionTokenSpan(latest.text, mention.relPath);
    const editor = editorRef.current;
    if (editor === null || span === null) {
      setDraft(activeTabId, { ...latest, text: next, mentions: latest.mentions.filter((m) => m.absPath !== mention.absPath) });
      return;
    }
    editor.applyTextState({ value: next, selectionStart: span.from, selectionEnd: span.from }, { separateUndoStep: true });
  };

  const removeDocumentChip = (document: DraftDocument): void => {
    const latest = draftOf(activeTabId);
    setDraft(activeTabId, { ...latest, documents: removeDocument(latest.documents, document.path) });
  };

  // Una cita no vive en el texto del editor: quitarla no se deshace con Ctrl+Z (se vuelve a citar).
  const removeQuoteChip = (quote: DraftQuote): void => {
    setDraft(activeTabId, removeQuote(draftOf(activeTabId), quote.id));
  };

  // El botón de enviar hace lo mismo que Enter cuando Enter envía: el borrador entero y, si el cursor está en un
  // item de lista vacío, sin su marcador huérfano. Vacío o sin pestaña, no se puede pulsar.
  const canSend = !disabled && !resolving && hasContent(text, draft);
  // El borrador tal como lo mandaría Enter: entero y, si el cursor está en un item de lista VACÍO, sin su marcador huérfano.
  const draftToSend = (): string | undefined => {
    const state = currentTextState();
    return enterAction(state) === 'send' ? continueListOnNewline(state)?.value : undefined;
  };
  // «Enviar ahora» (botón o atajo) entra en el turno si se puede; si no
  // (en reposo, proveedor sin directo o turno review/compact) es el envío de siempre, que main pone en la cola.
  const sendFromButton = (): void => submit(draftToSend());
  const sendNowFromUi = (): void => submit(draftToSend(), running && sendNow.enabled ? 'steer' : 'queue');

  // Cambio de modelo en caliente + aviso de coste: el usuario ve que Opus gasta más bolsa que Sonnet y que el
  // cambio aplica al siguiente turno.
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

  // Aplica un resultado del módulo de edición rica: CodeMirror cambia texto y selección en la misma transacción.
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
  // detras se renumeran. Se lee el borrador del store, no del cierre: el evento llega desde el
  // editor, que ya ha avanzado. Si hubo renumerado, el editor aun tiene el texto sin renumerar: se le
  // aplica el bueno FUERA de su actualizacion en curso (CodeMirror no admite `dispatch` dentro de ella).
  const removeDeletedImageAttachments = (value: string): void => {
    const latest = draftOf(activeTabId);
    const result = reconcileImageTokens(latest.text, value, latest.attachments);
    setDraft(activeTabId, { ...latest, text: result.text, attachments: result.attachments, mentions: mentionsFor(activeTabId, result.text, latest.mentions) });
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
    if (command.pendingRestart === true) setSkillRestartOffer(true);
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

  // Puente de teclado del editor. Devuelve `true` solo cuando ha actuado: devolverlo de más dejaría a CodeMirror
  // sordo a teclas que nadie ha reclamado (moverse, seleccionar, deshacer…).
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
    // 2. Shift+Enter: continuar lista si aplica; si no, salto de línea del editor. No es reasignable: es la
    // convención universal de «salto de línea».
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
    // 4. El resto de teclas reasignables del ámbito 'prompt', con sus overrides y sus guards.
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
      case 'prompt.dictate':
        return dictateAction(dictation.available && !disabled, dictation.toggle);
      default:
        return false;
    }
  };

  // Adjuntar imágenes, por pegado, con «Adjuntar archivo» o soltándolas en el chat. La validación es la del módulo
  // puro y su error se pinta en la línea `role="alert"`: un adjunto que se cae en silencio es peor que un error.
  // Cada imagen deja un token `[Imagen N]` donde está el cursor, y al enviar viaja justo detrás. Número y tipo se
  // validan antes de leer (`File.type` y `size` ya los dan): el error sale al pegar y no se inserta ningún token;
  // los tokens van en el acto y el base64 después.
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
    // Numeración con un contador de lecturas en vuelo: dos pegados simultáneos que juntos pasen de
    // MAX_ATTACHMENTS no se frenan aquí (sí al enviar, en main).
    const fromN = current.attachments.length + pendingReadsRef.current + 1;
    pendingReadsRef.current += files.length;
    insertTokensAtCursor(fromN, files.length, current.text);
    void Promise.all(files.map((file) => readImageFile(file, sourcePathOf(source, () => window.mage.pathForFile(file)))))
      .then((candidates) => {
        // Del store, no del cierre: mientras se leia, el usuario pudo seguir escribiendo.
        const latest = draftOf(tabId);
        setDraft(tabId, { ...latest, attachments: [...latest.attachments, ...candidates] });
      })
      .catch((err: unknown) => setError(t('prompt.attach.failed', { error: err instanceof Error ? err.message : String(err) })))
      .finally(() => {
        pendingReadsRef.current -= files.length;
      });
  };

  // Las imágenes van por `addFiles`; el resto entra como mención `@ruta` o como ruta.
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
    setNotice(null);
    try {
      for (const file of files) {
        const outcome = await fileMentionOf(file.name, window.mage.pathForFile(file), ctx);
        // Solo un fichero de fuera de la carpeta necesita su clase: se mira su cabecera, como hace main al enviar.
        const head = outcome.kind === 'path' ? await readFileHead(file) : null;
        const kind = head === null ? null : documentKindOfBytes(file.name, head);
        applyFileMention(tabId, outcome, file, kind);
      }
    } catch (err) {
      setError(t('prompt.attach.failed', { error: describeError(err) }));
    }
  };

  // Un fichero de fuera de la carpeta que `planFileAttach` manda a ficha (PDF, Office o texto, segun el proveedor). Un documento
  // que ya pasa del tope de su clase se rechaza aqui, con su nombre, sin esperar al envio.
  const attachAsDocument = (tabId: string, absPath: string, file: File, kind: DocumentKind): void => {
    const document: DraftDocument = { path: absPath, name: file.name, bytes: file.size, kind };
    const problem = documentSizeProblem(document, activeFormatLocale());
    if (problem !== null) {
      setError(t('prompt.attach.failed', { error: renderLocalized(t, problem) }));
      return;
    }
    const latest = draftOf(tabId);
    setDraft(tabId, { ...latest, documents: addDocument(latest.documents, document) });
  };

  // `kind` es la clase de un fichero de fuera de la carpeta (null si no se puede adjuntar). Lo que no se adjunta deja su ruta Y lo dice.
  const applyFileMention = (tabId: string, outcome: FileMention, file: File, kind: DocumentKind | null): void => {
    if (outcome.kind === 'noPath') {
      setError(t('prompt.attach.failed', { error: t('prompt.attach.noDiskPath', { name: outcome.name }) }));
      return;
    }
    if (outcome.kind === 'path') {
      if (kind !== null && planFileAttach(kind, providerId, file.size) === 'document') {
        attachAsDocument(tabId, outcome.absPath, file, kind);
        return;
      }
      setNotice(t('prompt.attach.pathInstead', { name: file.name }));
    }
    const latest = draftOf(tabId);
    const editor = editorRef.current;
    const end = latest.text.length;
    const next = insertAtCursor(editor?.getTextState() ?? { value: latest.text, selectionStart: end, selectionEnd: end }, outcome.kind === 'mention' ? `${mentionToken(outcome.candidate.relPath)} ` : pathNoteText(outcome.absPath));
    if (outcome.kind === 'mention') rememberMention(tabId, outcome.candidate);
    const mentions = outcome.kind === 'mention' ? addMention(latest.mentions, outcome.candidate) : latest.mentions;
    setDraft(tabId, { ...latest, text: next.value, mentions });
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

  // «Usar la ruta»: el adjunto se va y su ruta queda en el texto, en el sitio de su token o en el cursor.
  const swapAttachmentForPath = (target: UsePathTarget): void => {
    setError(null);
    setNotice(null);
    const editor = editorRef.current;
    const latest = draftOf(activeTabId);
    const result = replaceByPath(latest, target, editor?.getTextState() ?? { value: latest.text, selectionStart: latest.text.length, selectionEnd: latest.text.length });
    setDraft(activeTabId, result.draft);
    editor?.applyTextState(result.state);
  };

  // Quitar la miniatura N quita su token y renumera los de detras (igual que la lista de adjuntos).
  const removeAttachment = (index: number): void => {
    setError(null);
    setDraft(activeTabId, { ...draftOf(activeTabId), text: removeImageToken(text, index + 1), attachments: attachments.filter((_, i) => i !== index), mentions: draft.mentions });
  };

  return (
    // Arriba, 2 px y la franja de pestañas, que mide siempre 18 px: la caja no se mueve cuando aparecen o se van.
    <div className="p-[2px_22px_5px]">
      {/* Una sola linea de error para toda la barra: cada origen (adjuntos, menciones…) pone su
          propio prefijo, para que el mensaje describa lo que de verdad ha fallado. */}
      {error !== null && (
        <div role="alert" className="mb-[6px] flex items-center gap-[8px] text-ui-sm text-mg-danger">
          <span className="min-w-0 flex-1">{error}</span>
          <button onClick={() => setError(null)} aria-label={t('prompt.error.close')} className="shrink-0 opacity-70 hover:opacity-100">
            <Icon name="close" size={11} label={t('prompt.error.close')} />
          </button>
        </div>
      )}

      {notice !== null && (
        <div role="status" data-attach-notice="true" className="mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-ui-md text-mg-warn-text">
          <span className="min-w-0 flex-1">{notice}</span>
          <button onClick={() => setNotice(null)} aria-label={t('prompt.error.close')} className="shrink-0 opacity-70 hover:opacity-100">
            <Icon name="close" size={11} label={t('prompt.error.close')} />
          </button>
        </div>
      )}

      {dictation.notice !== null && <DictationNoticeLine notice={dictation.notice} onDismiss={dictation.dismissNotice} />}

      {readOnlyLock !== null && <ReadOnlyLockNotice profile={readOnlyLock.profile} />}
      {ownerMissing && <div role="status" data-host-owner="missing" className="mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-ui-md text-mg-warn-text">{t('chat.hostOwner.accountMissing', { account: activeTab.accountAlias })}</div>}
      {readOnlyLock === null && lockReclaimed && <ReclaimedLockNotice />}
      {skillRestartOffer && (
        <SkillRestartNotice
          running={running}
          onRestart={() => {
            setSkillRestartOffer(false);
            restartSessionForSkills(activeTabId).catch((err: unknown) => setError(describeError(err)));
          }}
          onDismiss={() => setSkillRestartOffer(false)}
        />
      )}

      {/* Citas del mensaje, apiladas encima de la tira de adjuntos. */}
      <QuoteChips quotes={draft.quotes} onRemove={removeQuoteChip} />

      {/* Tira de adjuntos: las imágenes que se van a enviar con este mensaje. */}
      {(attachments.length > 0 || draft.mentions.length > 0 || draft.documents.length > 0) && (
        <div className="mb-[8px] flex flex-wrap items-center gap-[6px]">
          {attachments.map((item, index) => (
            <div key={`${item.attachment.data.slice(0, 24)}-${index}`} className="relative">
              <img
                src={`data:${item.attachment.mediaType};base64,${item.attachment.data}`}
                alt={t('prompt.attach.thumbAlt', { n: index + 1 })}
                title={describeAttachment(index + 1, item.attachment.mediaType, item.byteLength, activeFormatLocale())}
                data-attachment="thumb"
                className="h-[56px] w-auto rounded-mg-ctl border border-mg-border-ctrl"
              />
              {/* Insignia fija con el numero: el mismo que lleva su `[Imagen N]` en el texto. */}
              <span
                data-attachment-badge="true"
                aria-hidden="true"
                className="pointer-events-none absolute bottom-[3px] left-[3px] rounded-[4px] bg-mg-panel px-[4px] text-ui-2xs font-semibold leading-[14px] text-mg-body2"
              >
                {index + 1}
              </span>
              {item.sourcePath !== null && (
                <UsePathButton name={t('prompt.attach.thumbAlt', { n: index + 1 })} onUse={() => swapAttachmentForPath({ kind: 'image', index })} className="absolute bottom-[3px] right-[3px]" />
              )}
              <button
                onClick={() => removeAttachment(index)}
                aria-label={t('prompt.attach.remove', { n: index + 1 })}
                className="absolute -right-[6px] -top-[6px] flex h-[16px] w-[16px] items-center justify-center rounded-full border border-mg-border-ctrl bg-mg-panel text-ui-3xs text-mg-body2 hover:bg-mg-hover"
              >
                <Icon name="close" size={11} label={t('prompt.attach.removeIcon')} />
              </button>
            </div>
          ))}
          <MentionChips mentions={draft.mentions} provider={providerId} failures={mentionFailures} previews={previews} onRemove={removeMention} />
          <DocumentChips documents={draft.documents} onRemove={removeDocumentChip} onUsePath={(document) => swapAttachmentForPath({ kind: 'document', path: document.path })} />
        </div>
      )}

      <DictationPreview view={dictation.view} onCancel={dictation.cancel} />

      {/* Subagentes, subsesiones y comandos que el agente dejó corriendo, una pestaña cada uno sobre el borde de la caja:
          sin esto el chat parece colgado. */}
      <ComposerTabs />

      {/* La caja del input: «+» (acciones y adjuntar) · editor · enviar. Los dos botones van pegados al FONDO
          (`items-end`): el texto crece hacia arriba sin moverlos, y encima de enviar no hay nada.
          Relleno de 5 px arriba y abajo: la caja vacía mide lo que el botón más su borde y poco más. */}
      <div ref={rowRef} data-prompt-box="true" className={`relative flex items-end gap-[8px] ${PROMPT_BOX_CLASS} p-[5px_6px_5px_4px]`}>
        <AnimatePresence>{mentions.open && <MentionPopover suggestions={mentions} anchor={mentionAnchor} />}</AnimatePresence>
        <AnimatePresence>
        {slashOpen && (
          // Popover de comandos «/»: navegable con flechas, Enter y Tab; el clic completa.
          <motion.div
            variants={menuVariantsFor('up')}
            initial="initial"
            animate="animate"
            exit="exit"
            role="listbox"
            aria-label={t('prompt.slash.listLabel')}
            style={slashAnchor}
            className={`absolute bottom-full left-0 z-20 mb-[6px] w-[300px] overflow-hidden ${MENU_PANEL_CLASS}`}
          >
            {slashSuggestions.map((command, i) => (
              <button
                key={command.name}
                role="option"
                aria-selected={i === slashCursor}
                onClick={() => completeSlash(command)}
                onMouseEnter={() => setSlashIndex(i)}
                className={`${MENU_ITEM_CLASS} ${i === slashCursor ? 'bg-mg-sel text-mg-text' : ''}`}
              >
                <span className="font-mono text-ui-lg text-mg-body">/{command.name}</span>
                {/* La pista del argumento se pinta, no se inserta: dice qué espera el comando, no con qué
                    valor. Los alias, entre paréntesis. */}
                {command.argumentHint !== null && command.argumentHint !== undefined && (
                  <span className="flex-none font-mono text-ui-sm italic text-mg-ter">{command.argumentHint}</span>
                )}
                <span className="truncate text-ui-sm text-mg-muted">{command.description}</span>
                {(command.aliases?.length ?? 0) > 0 && (
                  <span className="flex-none text-ui-xs text-mg-muted">({command.aliases?.join(', ')})</span>
                )}
                {command.pendingRestart === true && (
                  <span data-slash-pending-restart="true" className="flex-none text-ui-xs italic text-mg-ter">{t('prompt.slash.loadsOnRestart')}</span>
                )}
              </button>
            ))}
          </motion.div>
        )}
        </AnimatePresence>
        {activeTab !== undefined && (
          <>
            <input ref={imageInputRef} type="file" multiple hidden data-attach-input="image" onChange={onPickFiles} />
            <ActionsMenu
              items={[
                // Las imágenes entran también pegándolas; cualquier fichero, soltándolo en el chat.
                { icon: 'paperclip', label: t('i2.prompt.attachImage'), onClick: () => imageInputRef.current?.click(), disabled, title: t('i2.prompt.attachImageTip') },
                {
                  icon: 'compress',
                  label: t('prompt.actions.compact'),
                  onClick: () => void compactActiveSession(),
                  // Hace falta una sesion viva o reanudable.
                  disabled: !canCompact,
                  hidden: !isClaude,
                  title: canCompact ? t('prompt.actions.compactTip') : t('prompt.actions.compactDisabled'),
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
                { icon: 'branch', label: t('chat.git.askCommit'), onClick: () => insertCommitPrompt(activeTabId), hidden: !canAskCommit, title: t('chat.git.askCommitTip'), action: 'git-commit' },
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
            highlightContext={highlightContext}
            historyKey={activeTabId}
          />
        </Suspense>
        {dictation.available && <MicButton state={dictation.view.state} keys={dictateKeys} disabled={disabled} onToggle={dictation.toggle} />}
        <SendControls
          running={running}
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
          {activeTab !== undefined && isUnverifiedProvider(activeTab.provider) && (
            // Codex corre sobre su app-server desde el esquema, sin un turno real probado.
            <span
              data-unverified-provider="true"
              data-tip={t('prompt.providers.unverifiedNote')}
              aria-label={t('prompt.providers.unverifiedNote')}
              className="shrink-0 cursor-help self-center rounded-full border border-mg-warn-border bg-mg-warn-bg px-[8px] py-[2px] text-ui-sm text-mg-warn-text"
            >
              {t('prompt.provider.unverified')}
            </span>
          )}
          {isCodex && permissionMode === CODEX_DEFAULT_PROFILE && (
            // Codex arranca en solo lectura y la pestaña lo dice; un clic lo pasa a `:workspace` (escribe dentro de
            // la carpeta y pide permiso para salir de ella). Sale aunque no se hayan sondeado sus perfiles, que es
            // cuando el selector no aparece.
            <button
              type="button"
              data-codex-read-only="true"
              aria-label={t('prompt.codex.readOnlyAria')}
              data-tip={t('prompt.codex.readOnlyTip')}
              onClick={() => setActivePermissionMode(CODEX_WRITE_PROFILE)}
              className="shrink-0 self-center rounded-full border border-mg-border-emph px-[8px] py-[2px] text-ui-sm text-mg-body2 hover:bg-mg-hover"
            >
              {t('prompt.codex.allowWrite')}
            </button>
          )}
          {(isClaude || isRuntime || isAgy || (isCodex && modeSteps.length > 0)) && (
            // Modo de permiso: un deslizador con una parada por modo que expone el proveedor (en Claude, su
            // `--permission-mode`; en Codex, sus perfiles, que aplican al siguiente turno) y, encima, solo la explicación
            // del elegido. Shift+Tab con el input vacío sigue ciclando en Claude. Un modo que el CLI reporta y Mage no
            // ofrece (`dontAsk`) sale con su nombre en el chip, sin parada.
            <StepSlider
              steps={modeSteps}
              value={permissionMode}
              onChange={(mode) => modeSteps.some((step) => step.value === mode) && setActivePermissionMode(mode)}
              ariaLabel={t('prompt.permission.ariaLabel', { mode: permissionModeLabelFor(providerId, permissionMode) })}
              chipLabel={permissionModeLabelFor(providerId, permissionMode)}
              chipSizers={modeSteps.map((step) => step.label)}
              heading={t('prompt.permission.heading', { mode: permissionModeLabelFor(providerId, permissionMode) })}
              tip={t('prompt.permission.tip')}
              {...permissionModeTexts(providerId, permissionMode, isRuntime)}
              triggerClassName={permissionChipSkin(permissionMode)}
              triggerData={{ 'data-permission-mode': permissionMode }}
              leading={isPermissionMode(permissionMode) ? <Icon name={PERMISSION_MODE_ICON[permissionMode]} size={11} /> : undefined}
            />
          )}
          {activeModel.length > 0 && (
            // Modelo y esfuerzo en un chip: el menú trae los modelos más nuevos, «Esfuerzo» y «Más modelos». El
            // esfuerzo es un flag de arranque del CLI (no hay cambio en caliente): su nota lo aclara. El modelo sí se
            // cambia en caliente en todos los proveedores, también en el runtime propio. Es el único sitio del modelo:
            // lo que resolvió la sesión (el alias apunta a la última versión de su familia) vive en su tip.
            <ModelMenu
              models={modelOptions}
              value={displayModelId(activeModel, modelOptions)}
              onModel={changeModel}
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

// Aviso de coste tras cambiar de modelo o esfuerzo y el de «Omitir permisos»: un toast por pestaña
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

// Menu «+» que agrupa las acciones de la barra (adjuntar, compactar, continuar al restablecerse, pedir commit) en un
// popover, para no llenar la fila del input de iconos sueltos. Va abajo a la izquierda de la caja. Popover hacia ARRIBA (la barra esta
// abajo) con cierre al hacer click fuera (backdrop transparente).
function ActionsMenu({ items }: { readonly items: readonly ActionItem[] }): React.JSX.Element {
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
        <Icon name="plus" size={14} />
      </IconButton>
      <AnimatePresence>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <motion.div
            variants={menuVariantsFor('up')}
            initial="initial"
            animate="animate"
            exit="exit"
            role="menu"
            className={`absolute bottom-full left-0 z-20 mb-[6px] w-max min-w-[200px] max-w-[300px] overflow-hidden ${MENU_PANEL_CLASS}`}
          >
            {visible.map((item) => (
              <button
                key={item.label}
                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.checked}
                data-action={item.action}
                onClick={() => run(item)}
                disabled={item.disabled === true}
                data-tip={item.title}
                className={`${MENU_ITEM_CLASS} ${MENU_ITEM_DISABLED_CLASS}`}
              >
                <Icon name={item.icon} className="text-mg-ter" />
                {item.label}
                {item.checked === true && <Icon name="check" size={12} className="ml-auto text-mg-body2" />}
              </button>
            ))}
          </motion.div>
        </>
      )}
      </AnimatePresence>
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
      className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-mg-ctl text-mg-sec transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body disabled:opacity-40"
    >
      {children}
    </button>
  );
}

// Anchos de los dos popovers de sugerencias (los `w-[…]` de su clase): con ellos se recorta para no salirse de la fila.
const SLASH_POPOVER_PX = 300;
const MENTION_POPOVER_PX = 340;

// Posición del popover encima del carácter `start` (`/` o `@`), relativa a la fila del input. Sin carácter
// (popover cerrado) o sin pintar, undefined: el popover cae a su sitio por defecto (borde izquierdo).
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
