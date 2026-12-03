import { useEffect, useMemo, useRef, useState } from 'react';
import type { GitSnapshot } from '@shared/git';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { panelEntries, type PanelEntry } from '../planReferences';
import { fileStateOf, lineDeltaOf, type FileState } from '../filesPanelView';
import { Hint } from './TranscriptHint';
import type { Block } from '../types';
import { ZoneResizeHandle } from './dock/ZoneResizeHandle';
import { FileViewer, PlanViewer } from './FileViewer';
import { Icon, type IconName } from './Icon';

// Panel "Ficheros" (2.10, peticion del usuario: "si creas un plan .md .txt o lo que sea tiene que
// aparecer a la derecha como un artifact y así poder ver el plan, poder editarlo").
//
// Dos zonas en vertical, con una divisoria: arriba la LISTA, abajo el VISOR del fichero elegido (`FileViewer`).
// La lista sale de los bloques del chat (`panelEntries`), no de un registro nuevo: igual que el panel de Artifacts,
// y por lo mismo, los bloques se hidratan desde la transcripcion al reabrir la conversacion y la lista sale completa
// tambien en una conversacion de hace un mes. Sin grupos: el estado de cada fichero va en el icono y el color.
const EMPTY_BLOCKS: readonly Block[] = [];

// Alto de la lista: arranca en 220 px y se arrastra con la divisoria. No se persiste: vive mientras el panel esta montado.
const LIST_SIZE_VAR = '--files-list-size';
const LIST_SIZE_DEFAULT_PX = 220;

// El fichero elegido. Tres estados, no dos, y cada uno significa algo distinto:
//   undefined -> nadie ha elegido todavia; se abre el primero, como ha hecho siempre el panel.
//   '<ruta>'  -> ese fichero, abierto a mano.
//   null      -> CERRADO a mano (2026-09-21, feedback del usuario: "al volver a hacer clic sobre un
//                archivo abierto, este no se cierra"). Sin este tercer estado no se puede distinguir
//                "no ha elegido" de "ha elegido que no haya ninguno", y el `?? files[0]` de abajo
//                reabria el primero en cuanto se cerraba el que estaba mirando.
// El seleccionado por defecto es el ULTIMO creado, y cambia solo si el que estaba seleccionado desaparece de la lista
// (otra conversacion, hilo recargado): reelegirlo en cada escritura del agente sacaria de la pantalla el fichero que el
// usuario esta leyendo. Cerrado a mano manda sobre todo eso: el panel no vuelve a abrir nada por su cuenta hasta que se
// pulse otro fichero. Pulsar el que ya esta abierto lo CIERRA; pulsar otro cambia de fichero.
function useFileSelection(entries: readonly PanelEntry[], tabId: string): {
  readonly selectedId: string | null | undefined;
  readonly selected: PanelEntry | null;
  readonly toggle: (docId: string) => void;
} {
  const target = useWorkbenchStore((s) => s.documentTarget);
  const clearDocumentTarget = useWorkbenchStore((s) => s.clearDocumentTarget);
  const [selectedId, setSelectedId] = useState<string | null | undefined>(undefined);
  const selected = selectedId === null ? null : (entries.find((e) => e.docId === selectedId) ?? entries[0] ?? null);
  const toggle = (docId: string): void => setSelectedId(selected?.docId === docId ? null : docId);

  // Una referencia del chat pide un documento: se selecciona (los visores consumen el destino). Si ya no
  // esta en la lista, el destino se descarta.
  useEffect(() => {
    if (target === null || target.tabId !== tabId) return;
    if (entries.some((e) => e.docId === target.docId)) setSelectedId(target.docId);
    else clearDocumentTarget();
  }, [target, tabId, entries, clearDocumentTarget]);
  return { selectedId, selected, toggle };
}

export function FilesPanel(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? EMPTY_BLOCKS);
  const cwd = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId)?.cwd ?? null);
  const git = useWorkbenchStore((s) => (cwd === null ? undefined : s.gitByCwd[cwd]?.snapshot));
  const entries = useMemo(() => (cwd === null ? [] : panelEntries(blocks, cwd)), [blocks, cwd]);
  const planNumbers = useMemo(() => planNumberByDoc(entries), [entries]);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [listSize, setListSize] = useState(LIST_SIZE_DEFAULT_PX);
  const { selectedId, selected, toggle } = useFileSelection(entries, tabId);

  if (cwd === null) return <Hint text={t('chat.files.noConversation')} />;
  if (entries.length === 0) {
    return <Hint text={t('chat.files.noFiles')} />;
  }

  return (
    // Ancla ESTABLE para `pnpm verify:gui`: los avisos (`role="alert"`) de este panel hay que medirlos
    // POR AMBITO — el hilo y el prompt tienen los suyos, y un scan global del documento se traia el
    // error de un adjunto rechazado de tres comprobaciones antes. No la usa ningun codigo de produccion.
    <div data-files-panel="true" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-mg-border-subtle px-[10px] py-[6px] text-[10px] text-mg-ter">
        <span className="font-bold tracking-[.04em]">{t('chat.files.title', { count: entries.length })}</span>
      </div>
      <FileList entries={entries} planNumbers={planNumbers} selectedId={selected?.docId ?? null} git={git} listRef={listRef} listSize={selected === null ? null : listSize} onToggle={toggle} />
      {selected !== null && (
        <>
          <ZoneResizeHandle anchor="right" axis="split" sizePx={listSize} paneRef={listRef} onCommit={setListSize} ariaLabel={t('chat.files.listSize')} sizeVar={LIST_SIZE_VAR} />
          <div data-files-viewer-zone="true" className="flex min-h-0 flex-1 flex-col border-t border-mg-border-subtle">
            {/* Solo pregunta por un fichero de fuera si lo eligio el usuario: el que se abre solo (el ultimo
                creado, al abrir el panel) no puede saltar con un dialogo. `key={docId}`: cambiar de fichero MONTA
                otro visor, asi que el borrador, el modo de edicion y el error se reinician solos. */}
            {selected.kind === 'file' ? (
              <FileViewer key={selected.docId} docId={selected.docId} file={selected.file} cwd={cwd} state={fileStateOf(selected)} askOutside={selectedId === selected.docId} />
            ) : (
              <PlanViewer key={selected.docId} docId={selected.docId} name={entryName(selected, planNumbers.get(selected.docId) ?? null, t)} text={selected.text} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

type Translate = ReturnType<typeof useT>;

// Con varios planes, cada uno lleva su numero (orden de aparicion en el hilo); con uno, ninguno.
function planNumberByDoc(entries: readonly PanelEntry[]): ReadonlyMap<string, number> {
  const plans = entries.filter((entry) => entry.kind === 'plan');
  if (plans.length < 2) return new Map();
  return new Map(plans.map((entry, index) => [entry.docId, index + 1]));
}

function entryName(entry: PanelEntry, planNumber: number | null, t: Translate): string {
  if (entry.kind === 'file') return entry.file.name;
  return planNumber === null ? t('chat.references.planTitle') : t('chat.references.planTitleNumbered', { number: planNumber });
}

// Icono y color de cada estado: lo que antes decian los titulos de grupo.
const STATE_ICON: Readonly<Record<FileState, { readonly icon: IconName; readonly className: string }>> = {
  created: { icon: 'plus', className: 'bg-mg-diff-add-bg text-mg-diff-add' },
  edited: { icon: 'pencil', className: 'text-mg-wait' },
  read: { icon: 'search', className: 'text-mg-muted' },
  cited: { icon: 'search', className: 'text-mg-muted' },
  attached: { icon: 'paperclip', className: 'text-mg-muted' },
  plan: { icon: 'note', className: 'text-mg-muted' },
};

// Un fichero que solo se leyo o se cito no es trabajo del agente: su nombre va atenuado.
const MUTED_NAME_STATES: ReadonlySet<FileState> = new Set<FileState>(['read', 'cited']);

function stateLabel(state: FileState, t: Translate): string {
  switch (state) {
    case 'created':
      return t('chat.files.state.created');
    case 'edited':
      return t('chat.files.state.edited');
    case 'read':
      return t('chat.files.state.read');
    case 'cited':
      return t('chat.files.state.cited');
    case 'attached':
      return t('chat.files.state.attached');
    case 'plan':
      return t('chat.files.state.plan');
  }
}

interface FileRowProps {
  readonly entry: PanelEntry;
  readonly planNumber: number | null;
  readonly selected: boolean;
  readonly git: GitSnapshot | undefined;
  readonly onToggle: (docId: string) => void;
}

// Una fila de 28 px: icono de estado, nombre (solo el nombre: la ruta va a la cabecera del visor) y, en lo editado, +A −R de git.
function FileRow({ entry, planNumber, selected, git, onToggle }: FileRowProps): React.JSX.Element {
  const t = useT();
  const state = fileStateOf(entry);
  const delta = state === 'edited' ? lineDeltaOf(entry.docId, git) : null;
  const failed = entry.kind === 'file' && entry.file.failed;
  const path = entry.kind === 'file' ? entry.file.path : entry.title;
  const skin = STATE_ICON[state];
  return (
    <li className="min-w-0">
      <button
        onClick={() => onToggle(entry.docId)}
        data-file-state={state}
        aria-pressed={selected}
        title={t('chat.files.stateTip', { state: stateLabel(state, t), path })}
        {...(entry.kind === 'file' ? { 'data-created-file': entry.file.path } : { 'data-plan-doc': entry.docId })}
        className={`relative flex h-[28px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left ${
          selected ? 'bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'hover:bg-mg-hover'
        }`}
      >
        <span className={`flex size-[18px] shrink-0 items-center justify-center rounded-[4px] ${skin.className}`}>
          <Icon name={skin.icon} size={12} />
        </span>
        <span className={`min-w-0 flex-1 truncate text-[11.5px] ${MUTED_NAME_STATES.has(state) ? 'text-mg-muted' : 'text-mg-body'}`}>{entryName(entry, planNumber, t)}</span>
        {failed && (
          <span className="shrink-0 text-[10px] text-mg-danger" title={t('chat.files.writeFailedTip')}>
            {t('chat.files.writeFailed')}
          </span>
        )}
        {delta !== null && (
          <span className="flex shrink-0 gap-[5px] font-mono text-[10px]">
            <span className="text-mg-diff-add">+{delta.added}</span>
            <span className="text-mg-diff-del">−{delta.removed}</span>
          </span>
        )}
      </button>
    </li>
  );
}

interface FileListProps {
  readonly entries: readonly PanelEntry[];
  readonly planNumbers: ReadonlyMap<string, number>;
  readonly selectedId: string | null;
  readonly git: GitSnapshot | undefined;
  readonly listRef: React.RefObject<HTMLUListElement | null>;
  // Alto de la lista cuando hay visor debajo; null = sin visor, la lista ocupa todo el panel.
  readonly listSize: number | null;
  readonly onToggle: (docId: string) => void;
}

// La divisoria muta `--files-list-size` sobre este mismo nodo mientras se arrastra; el valor se confirma al soltar.
function FileList({ entries, planNumbers, selectedId, git, listRef, listSize, onToggle }: FileListProps): React.JSX.Element {
  const style = listSize === null ? undefined : ({ [LIST_SIZE_VAR]: `${listSize}px`, height: `var(${LIST_SIZE_VAR})` } as React.CSSProperties);
  return (
    <ul ref={listRef} style={style} className={`flex flex-col overflow-y-auto p-[6px] ${listSize === null ? 'min-h-0 flex-1' : 'shrink-0'}`}>
      {entries.map((entry) => (
        <FileRow key={entry.docId} entry={entry} planNumber={planNumbers.get(entry.docId) ?? null} selected={entry.docId === selectedId} git={git} onToggle={onToggle} />
      ))}
    </ul>
  );
}

