import type { ContentSnippet } from '@shared/conversationSearch';
import type { LightCopyOrigin } from '@shared/conversations';
import { useLocalPopover } from '../../localPopovers';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { RotatingChevron } from '../AnimatedIcon';
import { selectIsActiveTab, useConversation } from '../../conversationSelectors';
import { useWorkbenchStore } from '../../workbenchStore';
import type { ChatStatus } from '../../types';
import { backgroundLabel, backgroundMoveBlockedReason, type BackgroundSession } from '../../backgroundWork';
import { type RowGlyph, type SidebarRow } from '../../sidebarModel';
import { SIDEBAR_METRICS } from '../../sidebarPages';
import { displayTitle } from '../../conversationTitle';
import { useT } from '../../../i18n/uiLanguage';

// La fila de la conversación a la que llevó el clic en una notificación: se trae a la vista y
// se resalta un momento. No se reabre: cortaría la sesión viva en segundo plano.
const HIGHLIGHT_MS = 4000;

function useHighlight(sessionId: string | undefined): { readonly on: boolean; readonly ref: React.RefObject<HTMLButtonElement | null> } {
  const on = useWorkbenchStore((s) => sessionId !== undefined && s.highlightedSessionId === sessionId);
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!on) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    const id = setTimeout(() => useWorkbenchStore.setState({ highlightedSessionId: null }), HIGHLIGHT_MS);
    return () => clearTimeout(id);
  }, [on]);
  return { on, ref };
}

// La conversación que el usuario pidió localizar desde el chat: su fila se trae a la vista (se centra) y se marca igual que
// la seleccionada un momento. Las copias de la bandeja «Te necesitan» no la llevan: la fila buena es la de su tarjeta.
function useLocated(tabId: string, enabled: boolean): { readonly on: boolean; readonly ref: React.RefObject<HTMLDivElement | null> } {
  const on = useWorkbenchStore((s) => enabled && s.locatedTabId === tabId);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!on) return;
    ref.current?.scrollIntoView({ block: 'center' });
    const id = setTimeout(() => useWorkbenchStore.setState((s) => (s.locatedTabId === tabId ? { locatedTabId: null } : {})), HIGHLIGHT_MS);
    return () => clearTimeout(id);
  }, [on, tabId]);
  return { on, ref };
}

type StatusLabelKey = 'sidebar.tab.status.streaming' | 'sidebar.tab.status.needsPermission' | 'sidebar.tab.status.error' | 'sidebar.tab.status.yourTurn' | 'sidebar.tab.status.idle';

// Estado de la conversación en palabras (nombre accesible de la fila), con la misma prioridad que el glifo:
// permiso, error, tu turno, trabajando. Devuelve la clave: se traduce al pintar.
function statusLabel(status: ChatStatus | undefined, glyph: RowGlyph): StatusLabelKey {
  if (status === 'needs_permission') return 'sidebar.tab.status.needsPermission';
  if (status === 'error') return 'sidebar.tab.status.error';
  if (glyph === 'turn') return 'sidebar.tab.status.yourTurn';
  if (status === 'streaming') return 'sidebar.tab.status.streaming';
  return 'sidebar.tab.status.idle';
}

// Plegado de las subsesiones de una fila: solo lo llevan las que las tienen.
export interface RowFold {
  readonly open: boolean;
  readonly onToggle: () => void;
}

function FoldToggle({ fold }: { readonly fold: RowFold }): React.JSX.Element {
  const t = useT();
  return (
    <button
      type="button"
      data-row-fold={fold.open ? 'open' : 'closed'}
      aria-expanded={fold.open}
      aria-label={t(fold.open ? 'sidebar.row.collapseChildren' : 'sidebar.row.expandChildren')}
      onClick={fold.onToggle}
      className="ml-[4px] grid h-[18px] w-[14px] flex-none place-items-center rounded-[4px] text-mg-icon hover:bg-mg-hover"
    >
      <RotatingChevron open={fold.open} size={10} />
    </button>
  );
}

export interface SidebarRowItemProps {
  readonly row: SidebarRow;
  // Presente = la fila tiene subsesiones y lleva su chevron delante del título.
  readonly fold?: RowFold;
  readonly status: ChatStatus | undefined;
  readonly glyph: RowGlyph;
  // Presente = la conversación se cerró con trabajo en vuelo y su CLI sigue vivo (solo filas de historial).
  readonly background: BackgroundSession | undefined;
  // Presente = fila de la bandeja «Te necesitan»: el glifo ya dice por qué está ahí, así que en vez de la pastilla
  // va el nombre de su proyecto (null = «Sin proyecto»).
  readonly trayProject?: string;
  // Presente = la fila coincide con la búsqueda por su contenido: se enseña el trozo donde coincide.
  readonly contentSnippet?: ContentSnippet;
  // Un clic en la fila: activa su pestaña o reabre la conversación del historial.
  readonly onOpen: (row: SidebarRow) => void;
  readonly onRename: (tabId: string, title: string) => void;
  readonly onDragOutside: (row: SidebarRow) => void;
  readonly onMenu: (row: SidebarRow, x: number, y: number) => void;
}

// Una fila del lateral (pestaña abierta o conversación del historial): el glifo de estado, siempre en la misma
// columna, y el título en una línea. A la derecha, solo si urge («Permiso», «Tu turno»), su pastilla y, al pasar
// el ratón, «⋯».
export const SidebarRowItem = memo(function SidebarRowItem(props: SidebarRowItemProps): React.JSX.Element {
  const { row } = props;
  return row.kind === 'tab' ? <TabRow {...props} row={row} /> : <HistoryRow {...props} row={row} />;
});

const ROW_CLASS = 'group relative flex flex-none items-center rounded-mg-ctl transition-colors duration-90 ease-out';

// Alto fijo de la fila (con el trozo de la búsqueda, una línea más): con él se reparte la lista en páginas.
function rowStyle(withSnippet: boolean): React.CSSProperties {
  return { height: SIDEBAR_METRICS.rowPx + (withSnippet ? SIDEBAR_METRICS.snippetPx : 0) };
}

function TabRow(props: SidebarRowItemProps & { readonly row: Extract<SidebarRow, { kind: 'tab' }> }): React.JSX.Element {
  const { row, status, glyph, fold, onOpen, onRename, onMenu } = props;
  const t = useT();
  const { tab } = row;
  const selected = useConversation(tab.id, selectIsActiveTab);
  const located = useLocated(tab.id, props.trayProject === undefined);
  const [editing, setEditing] = useState(false);
  useLocalPopover(editing); // renombrar en linea: su Escape cancela la edicion, no interrumpe el turno
  const title = displayTitle(tab.title, t);
  const commit = (value: string): void => {
    setEditing(false);
    onRename(tab.id, value);
  };
  if (editing) {
    return (
      <div data-sidebar-row="true" style={rowStyle(false)} className={`${ROW_CLASS} bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark px-[8px]`}>
        <input
          autoFocus
          defaultValue={title}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
            else if (e.key === 'Escape') setEditing(false);
          }}
          onBlur={(e) => commit(e.target.value)}
          aria-label={t('sidebar.tab.renameAria')}
          className="min-w-0 flex-1 bg-transparent text-ui-base font-semibold text-mg-text outline-none"
        />
      </div>
    );
  }
  return (
    <div
      ref={located.ref}
      data-sidebar-row="true"
      data-sidebar-tab={tab.id}
      style={rowStyle(props.contentSnippet !== undefined)}
      {...(located.on ? { 'data-sidebar-located': 'true' } : {})}
      className={`${ROW_CLASS} ${selected || located.on ? 'bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'hover:bg-mg-hover'}${located.on ? ' ring-1 ring-mg-border-emph' : ''}`}
    >
      {fold !== undefined && <FoldToggle fold={fold} />}
      <button
        onClick={() => onOpen(row)}
        onDoubleClick={() => setEditing(true)}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu(row, e.clientX, e.clientY);
        }}
        aria-current={selected}
        aria-label={`${title}, ${tab.provider} ${tab.model}, ${t(statusLabel(status, glyph))}`}
        data-tip={t('sidebar.tab.tip', { provider: tab.provider, model: tab.model })}
        className="flex min-w-0 flex-1 items-center gap-[7px] p-[5px_8px] text-left"
      >
        <RowGlyphView glyph={glyph} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-[5px]">
            <span className={`block truncate ${selected ? 'font-semibold text-mg-sel-ink' : 'text-mg-body2'}`}>{title}</span>
            <LightCopyBadge origin={row.history?.lightCopyOf} />
          </span>
          {props.contentSnippet !== undefined && <ContentSnippetLine snippet={props.contentSnippet} />}
        </span>
      </button>
      <RowTail row={row} glyph={glyph} background={undefined} trayProject={props.trayProject} onMenu={onMenu} />
    </div>
  );
}

function HistoryRow(props: SidebarRowItemProps & { readonly row: Extract<SidebarRow, { kind: 'history' }> }): React.JSX.Element {
  const { row, glyph, background, fold, onOpen, onDragOutside, onMenu } = props;
  const t = useT();
  const { item } = row;
  const highlighted = useHighlight(item.sessionId);
  // Arrastrarla fuera de Mage la abre en otra ventana; trabajando en segundo plano, no.
  const draggableOut = backgroundMoveBlockedReason(background) === null;
  const title = displayTitle(item.title, t);
  return (
    <div data-sidebar-row="true" style={rowStyle(props.contentSnippet !== undefined)} className={`${ROW_CLASS} hover:bg-mg-hover ${highlighted.on ? 'bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark ring-1 ring-mg-border-emph' : ''}`}>
      {fold !== undefined && <FoldToggle fold={fold} />}
      <button
        ref={highlighted.ref}
        onClick={() => onOpen(row)}
        onContextMenu={(e) => {
          e.preventDefault();
          onMenu(row, e.clientX, e.clientY);
        }}
        draggable={draggableOut}
        data-history-session={item.sessionId}
        onDragStart={(e) => {
          // Tipo propio: que ningún campo de texto (el prompt) acepte la fila como texto soltado.
          e.dataTransfer.setData('application/x-mage-conversation', item.sessionId);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={(e) => {
          if (e.dataTransfer.dropEffect === 'none') onDragOutside(row);
        }}
        data-history-highlighted={highlighted.on ? 'true' : undefined}
        data-tip={background === undefined ? title : t(background.hostSession === undefined ? 'sidebar.history.backgroundTip' : 'sidebar.history.delegatedTip', { title, state: backgroundLabel(background.state) })}
        aria-label={background === undefined ? title : `${title}, ${backgroundLabel(background.state)}`}
        className="flex min-w-0 flex-1 items-center gap-[7px] p-[5px_8px] text-left"
      >
        <RowGlyphView glyph={glyph} />
        <span className="flex min-w-0 flex-col">
          <span className="flex min-w-0 items-center gap-[5px]">
            <span className="truncate text-mg-sec">{title}</span>
            {/* La empezó una tarea programada, no el usuario. */}
            {item.isScheduled && (
              <span data-scheduled-badge="true" className="flex-none rounded-full border border-mg-border-subtle px-[5px] text-ui-3xs text-mg-muted">
                {t('sidebar.history.scheduled')}
              </span>
            )}
            <LightCopyBadge origin={item.lightCopyOf} />
          </span>
          {props.contentSnippet !== undefined && <ContentSnippetLine snippet={props.contentSnippet} />}
        </span>
      </button>
      <RowTail row={row} glyph={glyph} background={background} trayProject={props.trayProject} onMenu={onMenu} />
    </div>
  );
}

// Copia ligera de otra conversación: la original sigue con el mismo título, y esto las distingue.
function LightCopyBadge({ origin }: { readonly origin: LightCopyOrigin | undefined }): React.JSX.Element | null {
  const t = useT();
  if (origin === undefined) return null;
  const tip = t('chat.lightCopy.of', { title: displayTitle(origin.title, t) });
  return (
    <span data-light-copy-badge="true" data-tip={tip} aria-label={tip} className="flex-none rounded-full border border-mg-border-subtle px-[5px] text-ui-3xs text-mg-muted">
      {t('sidebar.history.lightCopy')}
    </span>
  );
}

// El trozo del mensaje donde coincide la búsqueda, en una línea y con la coincidencia resaltada. Es texto de la conversación:
// no se vuelca al informe de las comprobaciones.
function ContentSnippetLine({ snippet }: { readonly snippet: ContentSnippet }): React.JSX.Element {
  return (
    <span data-content-snippet={snippet.role} data-volatile-text="true" className="block truncate text-ui-md text-mg-muted">
      {snippet.before}
      <mark className="rounded-[2px] bg-mg-warn-bg px-[1px] text-mg-warn-text">{snippet.match}</mark>
      {snippet.after}
    </span>
  );
}

function RowTail({ row, glyph, background, trayProject, onMenu }: {
  readonly row: SidebarRow;
  readonly glyph: RowGlyph;
  readonly background: BackgroundSession | undefined;
  readonly trayProject: string | undefined;
  readonly onMenu: (row: SidebarRow, x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <span className="flex flex-none items-center gap-[4px] pr-[6px]">
      {trayProject === undefined
        ? <RowPill row={row} glyph={glyph} background={background} />
        : <span data-tray-project={trayProject} className="max-w-[90px] truncate text-ui-md text-mg-muted">{trayProject}</span>}
      <button
        aria-label={t('sidebar.row.moreActions')}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onMenu(row, rect.left, rect.bottom);
        }}
        className="grid h-[18px] w-[18px] flex-none place-items-center rounded-[4px] text-mg-icon opacity-0 transition-opacity duration-100 ease-out hover:bg-mg-hover focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
      >
        <Icon name="ellipsis" size={14} />
      </button>
    </span>
  );
}

// Forma de cada glifo de estado. «cerrada» no pinta nada: la columna queda vacía y el título apagado lo dice.
const GLYPH_SHAPE: Readonly<Record<RowGlyph, string>> = {
  attention: 'h-[9px] w-[9px] rotate-45 rounded-[2px] bg-mg-warn ring-[3px] ring-mg-warn/15',
  error: 'h-[7px] w-[7px] rounded-full bg-mg-danger',
  turn: 'h-[10px] w-[10px] rounded-full border-2 border-mg-wait ring-[3px] ring-mg-wait/15',
  working: 'h-[12px] w-[12px] animate-spin rounded-full border-2 border-mg-primary/25 border-t-mg-primary',
  readOnly: '',
  visible: 'h-[7px] w-[7px] rounded-[2px] bg-mg-sec',
  open: 'h-[6px] w-[6px] rounded-full bg-mg-sec',
  closed: '',
};

// El estado de la fila, delante del título y en la misma columna en todas. Solo se mira; no lleva texto propio.
function RowGlyphView({ glyph }: { readonly glyph: RowGlyph }): React.JSX.Element {
  const t = useT();
  return (
    // El candado conserva su título (se dice «solo lectura»); las formas son decoración: el nombre accesible ya lleva el estado.
    <span data-row-glyph={glyph} {...(glyph === 'readOnly' ? {} : { 'aria-hidden': true })} className="grid h-[14px] w-[14px] flex-none place-items-center">
      {glyph === 'readOnly' ? <span title={t('sidebar.row.readOnly')} className="text-mg-sec"><Icon name="lock" size={12} /></span> : <i className={`block ${GLYPH_SHAPE[glyph]}`} />}
    </span>
  );
}

// Pastilla de texto: solo lo que urge. El resto de estados lo dice el glifo.
function RowPill({ row, glyph, background }: {
  readonly row: SidebarRow;
  readonly glyph: RowGlyph;
  readonly background: BackgroundSession | undefined;
}): React.JSX.Element | null {
  const t = useT();
  if (glyph !== 'attention' && glyph !== 'turn') return null;
  const backgroundMark = background === undefined ? {} : { 'data-background-badge': background.state };
  if (glyph === 'turn') {
    return (
      <span data-row-indicator="turn" {...backgroundMark} className="rounded-full bg-mg-wait/15 px-[7px] py-px text-ui-xs font-bold text-mg-wait">
        {t('sidebar.row.yourTurn')}
      </span>
    );
  }
  const text = row.kind === 'tab' ? t('sidebar.tab.permissionBadge') : t('sidebar.history.badgeAction');
  return (
    <span data-row-indicator="attention" {...backgroundMark} className="rounded-full border border-mg-warn-border bg-mg-warn-bg px-[7px] py-px text-ui-xs font-bold text-mg-warn-text">
      {text}
    </span>
  );
}
