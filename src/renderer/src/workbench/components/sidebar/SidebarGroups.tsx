import { useLocalPopover } from '../../localPopovers';
import { useState } from 'react';
import { Icon } from '../Icon';
import { RotatingChevron } from '../AnimatedIcon';
import { projectSummary, type ProjectGroup, type RowGlyph, type SidebarRow } from '../../sidebarModel';
import { SIDEBAR_METRICS } from '../../sidebarPages';
import { useT } from '../../../i18n/uiLanguage';

// Los altos de cabeceras, etiquetas y filas salen de `SIDEBAR_METRICS`: con ellos se reparte la lista en páginas, y una
// clase que los cambiara sin tocar las métricas descuadraría el reparto.
const HEADER_STYLE = { height: SIDEBAR_METRICS.headerPx } as const;
const ROW_STYLE = { height: SIDEBAR_METRICS.rowPx } as const;

export function SectionLabel({ text, hint }: { readonly text: string; readonly hint?: string }): React.JSX.Element {
  return (
    <div style={HEADER_STYLE} className="flex flex-none items-end gap-[6px] px-[6px] pb-[4px] text-ui-sm font-medium text-mg-ter">
      {text}
      {hint !== undefined && <span className="ml-auto truncate font-normal text-mg-muted">{hint}</span>}
    </div>
  );
}

// Las filas de un trozo de página (ya recortadas) y cómo se pinta cada una.
interface SegmentRowsProps {
  readonly rows: readonly SidebarRow[];
  readonly renderRow: (row: SidebarRow) => React.ReactNode;
}

// Grupo plano de las Fijadas; `total` es el de la sección entera, no el de la página.
export function FlatGroup({ title, rows, renderRow, total }: SegmentRowsProps & { readonly title: string; readonly total: number }): React.JSX.Element {
  return (
    <section data-sidebar-group="pinned" className="flex flex-col gap-px">
      <SectionLabel text={title} hint={`${total}`} />
      {rows.map((row) => renderRow(row))}
    </section>
  );
}

// Tarjeta del lateral: borde redondeado sobre el fondo del panel; su cabecera es la primera fila y el cuerpo, con las
// conversaciones sangradas, va separado por una línea. El de «Sin proyecto» es discontinuo.
const CARD_CLASS = 'flex flex-col rounded-mg-card border border-mg-border-subtle bg-mg-panel';
const CARD_BODY_CLASS = 'flex flex-col gap-px border-t border-mg-border-subtle p-[4px_4px_4px_14px]';
const CARD_ICON_BUTTON_CLASS = 'grid h-[20px] w-[20px] flex-none place-items-center rounded-[4px] text-mg-icon hover:bg-mg-sel hover:text-mg-sel-ink';

// «＋» de una tarjeta: siempre visible, junto al contador.
function NewInButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" data-project-new="true" onClick={onClick} aria-label={label} className={CARD_ICON_BUTTON_CLASS}>
      <Icon name="plus" size={13} />
    </button>
  );
}

// «Sin proyecto»: tarjeta discontinua tras los proyectos, no plegable. Su «＋» abre una conversación en una carpeta
// temporal.
export function LooseCard({ title, newLabel, rows, renderRow, total, onCreate }: SegmentRowsProps & {
  readonly title: string;
  readonly newLabel: string;
  readonly total: number;
  readonly onCreate: () => void;
}): React.JSX.Element {
  return (
    <section data-sidebar-group="unassigned" className={`${CARD_CLASS} border-dashed`}>
      <div style={HEADER_STYLE} className="flex flex-none items-center gap-[2px] pr-[4px]">
        <span className="min-w-0 flex-1 truncate p-[0_8px] font-semibold text-mg-ter">{title}</span>
        <span data-project-count={total} className="flex-none pr-[4px] text-ui-sm font-normal text-mg-muted">{total}</span>
        <NewInButton label={newLabel} onClick={onCreate} />
      </div>
      <div className={CARD_BODY_CLASS}>
        {rows.map((row) => renderRow(row))}
      </div>
    </section>
  );
}

// Bandeja «Te necesitan»: arriba del todo, las conversaciones que piden permiso o esperan tu turno, vengan del
// proyecto que vengan (aunque su tarjeta esté plegada). Con el atajo de «siguiente» a la derecha, el que resuelve
// el catálogo (puede estar reasignado), o sin él si se quitó.
export function NeedsTray({ rows, renderRow, total, shortcut }: SegmentRowsProps & {
  readonly total: number;
  readonly shortcut: string | null;
}): React.JSX.Element {
  const t = useT();
  return (
    <section data-sidebar-group="needs" className="flex flex-col gap-px">
      <div style={HEADER_STYLE} className="flex flex-none items-end gap-[6px] px-[6px] pb-[4px] text-ui-sm font-medium text-mg-ter">
        {t('sidebar.tray.title')}
        <span data-tray-count={total} className="font-normal text-mg-muted">{total}</span>
        {shortcut !== null && <kbd data-tip={t('menu.action.conversationNextNeeding')} className="ml-auto font-mono text-ui-xs font-normal text-mg-muted">{shortcut}</kbd>}
      </div>
      <div className="flex flex-col gap-px rounded-mg-card border border-mg-warn-border/30 bg-mg-warn-bg/40 p-[4px]">
        {rows.map((row) => renderRow(row))}
      </div>
    </section>
  );
}

// Archivadas: sección al final de la lista, plegada por defecto (el plegado lo lleva el lateral y no se guarda). Con una
// búsqueda activa se abre sola: lo que encuentra no puede quedar escondido.
export function ArchivedSection({ rows, renderRow, total, open, onToggle }: SegmentRowsProps & {
  readonly total: number;
  readonly open: boolean;
  readonly onToggle: () => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <section data-sidebar-group="archived" className="flex flex-col gap-px">
      <button
        data-archived-toggle={open ? 'open' : 'closed'}
        aria-expanded={open}
        onClick={onToggle}
        style={HEADER_STYLE}
        className="flex flex-none items-center gap-[6px] rounded-mg-ctl p-[0_6px] text-left text-ui-sm font-medium text-mg-ter hover:bg-mg-hover"
      >
        <span aria-hidden="true" className="text-mg-icon"><RotatingChevron open={open} size={12} /></span>
        {t('sidebar.archived.title')}
        <span className="ml-auto font-normal text-mg-muted">{total}</span>
      </button>
      {open && rows.map((row) => renderRow(row))}
    </section>
  );
}

export interface ProjectGroupViewProps {
  readonly group: ProjectGroup;
  // Las filas del proyecto que caen en esta página.
  readonly rows: readonly SidebarRow[];
  // Última tarjeta de proyectos: lleva la zona donde soltar un proyecto para dejarlo el último.
  readonly last: boolean;
  readonly renderRow: (row: SidebarRow) => React.ReactNode;
  readonly glyphOf: (row: SidebarRow) => RowGlyph;
  readonly descendantGlyphsOf: (row: SidebarRow) => readonly RowGlyph[];
  // Con un filtro activo o el proyecto enfocado se enseñan todos desplegados, sin tocar lo que plegó el usuario.
  readonly forceOpen: boolean;
  // Plegada por el usuario (se guarda en los ajustes) y cómo se pliega o despliega.
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  // Conversaciones del proyecto: fijo, no cambia con el filtro (ver `projectCounts`).
  readonly count: number;
  readonly emptyHint: string;
  readonly onCreate: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  // Fijado: sale arriba de los proyectos. «Fijar» / «Quitar de fijadas» está en su menú (clic derecho en la cabecera o «⋯»).
  readonly pinned: boolean;
  readonly onTogglePinned: () => void;
  // Reordena: `key` se coloca justo ANTES de `beforeKey` (null = al final).
  readonly onMove: (key: string, beforeKey: string | null) => void;
  // Vecinos en la lista de proyectos, para mover con Alt+↑/↓ (null = no hay).
  readonly neighbors: ProjectNeighbors;
}

export interface ProjectNeighbors {
  readonly prev: string | null;
  readonly next: string | null;
  readonly afterNext: string | null;
}

// Tipo propio del arrastre de un proyecto: las filas de historial llevan `application/x-mage-conversation` y
// ninguna de las dos cosas acepta a la otra.
const PROJECT_DRAG_TYPE = 'application/x-mage-project';

const isProjectDrag = (e: React.DragEvent): boolean => e.dataTransfer.types.includes(PROJECT_DRAG_TYPE);

// Alt+↑/↓ sobre la cabecera: sube o baja el proyecto una posición. Mover reordena los nodos y el navegador
// suelta el foco: se devuelve a la cabecera para poder seguir pulsando.
function moveByKey(e: React.KeyboardEvent<HTMLElement>, key: string, { prev, next, afterNext }: ProjectNeighbors, onMove: ProjectGroupViewProps['onMove']): void {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.key === 'ArrowUp' && prev !== null) onMove(key, prev);
  else if (e.key === 'ArrowDown' && next !== null) onMove(key, afterNext);
  else return;
  e.preventDefault();
  const header = e.currentTarget;
  requestAnimationFrame(() => header.focus());
}

// Franja de 8 px bajo el último proyecto: soltar aquí lo deja el último. Va superpuesta (sin alto propio en la lista)
// para no descuadrar el reparto en páginas.
function ProjectEndDropZone({ onMove }: { readonly onMove: ProjectGroupViewProps['onMove'] }): React.JSX.Element {
  return (
    <div
      data-project-drop-end="true"
      className="absolute inset-x-0 bottom-[-7px] z-[1] h-[8px]"
      onDragOver={(e) => {
        if (!isProjectDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        if (!isProjectDrag(e)) return;
        e.preventDefault();
        // Va dentro de la última tarjeta: sin parar el evento, la tarjeta lo recibiría y pondría el proyecto delante de ella.
        e.stopPropagation();
        onMove(e.dataTransfer.getData(PROJECT_DRAG_TYPE), null);
      }}
    />
  );
}

// Destino de un arrastre de proyecto sobre una tarjeta: `active` pinta una línea de 2 px arriba (no mueve el contenido).
function useProjectDropTarget(key: string, onMove: ProjectGroupViewProps['onMove']): {
  readonly active: boolean;
  readonly handlers: Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>;
} {
  const [active, setActive] = useState(false);
  return {
    active,
    handlers: {
      onDragOver: (e) => {
        if (!isProjectDrag(e)) return;
        e.preventDefault();
        setActive(true);
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActive(false);
      },
      onDrop: (e) => {
        setActive(false);
        if (!isProjectDrag(e)) return;
        e.preventDefault();
        onMove(e.dataTransfer.getData(PROJECT_DRAG_TYPE), key);
      },
    },
  };
}

const DROP_LINE_CLASS = ' before:pointer-events-none before:absolute before:inset-x-0 before:top-[-1px] before:h-[2px] before:bg-mg-primary';

// Proyecto como tarjeta: la cabecera (chevron, carpeta, nombre, contador fijo, «＋» siempre visible y «⋯» al pasar el
// ratón) es su primera fila y las conversaciones van dentro, sangradas. Desplegada por defecto; lo que pliega el usuario
// se guarda en los ajustes. Con la tarjeta plegada, la cabecera resume lo urgente de lo que esconde.
export function ProjectGroupView(props: ProjectGroupViewProps): React.JSX.Element {
  const { group, rows, renderRow, glyphOf, descendantGlyphsOf, forceOpen, emptyHint } = props;
  const open = forceOpen || !props.collapsed;
  const summary = open ? null : projectSummary(group.rows.flatMap((row) => [glyphOf(row), ...descendantGlyphsOf(row)]));
  const drop = useProjectDropTarget(group.key, props.onMove);
  return (
    <section
      data-sidebar-group="project"
      data-chat-project={group.project.id}
      className={`${CARD_CLASS} relative${drop.active ? DROP_LINE_CLASS : ''}`}
      {...drop.handlers}
    >
      <ProjectCardHeader {...props} open={open} summary={summary} draggable={!forceOpen} />
      {open && (
        <div className={CARD_BODY_CLASS}>
          {group.rows.length === 0 && <div data-volatile-text="true" style={ROW_STYLE} className="flex items-center px-[9px] text-ui-md text-mg-muted">{emptyHint}</div>}
          {rows.map((row) => renderRow(row))}
        </div>
      )}
      {props.last && !forceOpen && <ProjectEndDropZone onMove={props.onMove} />}
    </section>
  );
}

type ProjectSummary = ReturnType<typeof projectSummary>;

// Resumen de una tarjeta plegada: ámbar con el nº que piden permiso, azul con el nº que esperan tu turno y un anillo
// si alguna trabaja.
function ProjectSummaryBadges({ summary }: { readonly summary: ProjectSummary }): React.JSX.Element {
  return (
    <>
      {summary.attention > 0 && (
        <span data-project-attention={summary.attention} className="rounded-full border border-mg-warn-border bg-mg-warn-bg px-[6px] text-ui-xs font-bold text-mg-warn-text">{summary.attention}</span>
      )}
      {summary.turn > 0 && (
        <span data-project-turn={summary.turn} className="rounded-full bg-mg-wait/15 px-[6px] text-ui-xs font-bold text-mg-wait">{summary.turn}</span>
      )}
      {summary.working && <span data-project-working="true" aria-hidden="true" className="mg-pulse h-[9px] w-[9px] rounded-full border-[1.5px] border-mg-sec" />}
    </>
  );
}

function ProjectCardHeader(props: ProjectGroupViewProps & {
  readonly open: boolean;
  readonly summary: ProjectSummary | null;
  readonly draggable: boolean;
}): React.JSX.Element {
  const { group, open, summary } = props;
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      draggable={props.draggable}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuOpen(true);
      }}
      onDragStart={(e) => {
        e.dataTransfer.setData(PROJECT_DRAG_TYPE, group.key);
        e.dataTransfer.effectAllowed = 'move';
      }}
      style={HEADER_STYLE}
      className="group/proj flex flex-none items-center gap-[2px] rounded-mg-card pr-[4px] hover:bg-mg-hover focus-within:bg-mg-hover"
    >
      <button
        data-project-key={group.key}
        aria-expanded={open}
        data-tip={t('sidebar.project.reorderHint')}
        onKeyDown={(e) => moveByKey(e, group.key, props.neighbors, props.onMove)}
        onClick={props.onToggleCollapsed}
        className="flex h-full min-w-0 flex-1 items-center gap-[6px] p-[0_6px] text-left font-semibold text-mg-body"
      >
        <span aria-hidden="true" className="text-mg-icon"><RotatingChevron open={open} size={12} /></span>
        <Icon name="folder" size={12} />
        <span className="truncate" title={group.project.name}>{group.project.name}</span>
        {props.pinned && <span data-project-pinned="true" title={t('sidebar.project.pinned')} className="flex-none text-mg-sec"><Icon name="pin" size={11} /></span>}
      </button>
      <span className="flex flex-none items-center gap-[6px] text-ui-sm font-normal text-mg-muted">
        {summary !== null && <ProjectSummaryBadges summary={summary} />}
        <span data-project-count={props.count}>{props.count}</span>
      </span>
      <ProjectActions {...props} menuOpen={menuOpen} setMenuOpen={setMenuOpen} />
    </div>
  );
}

function ProjectActions({ group, onCreate, onEdit, onRemove, pinned, onTogglePinned, menuOpen, setMenuOpen }: Pick<ProjectGroupViewProps, 'group' | 'onCreate' | 'onEdit' | 'onRemove' | 'pinned' | 'onTogglePinned'> & {
  readonly menuOpen: boolean;
  readonly setMenuOpen: (open: boolean) => void;
}): React.JSX.Element {
  const t = useT();
  useLocalPopover(menuOpen);
  const reveal = 'opacity-0 transition-opacity duration-100 ease-out group-hover/proj:opacity-100 group-focus-within/proj:opacity-100 focus-visible:opacity-100';
  const btn = `${CARD_ICON_BUTTON_CLASS} ${reveal}`;
  const { name } = group.project;
  return (
    <span className="relative flex flex-none items-center" onKeyDown={(e) => e.key === 'Escape' && menuOpen && setMenuOpen(false)}>
      <NewInButton label={t('sidebar.projects.newIn', { name })} onClick={onCreate} />
      <button onClick={() => setMenuOpen(!menuOpen)} aria-haspopup="menu" aria-expanded={menuOpen} aria-label={t('sidebar.projects.moreActions', { name })} className={btn}>
        <Icon name="ellipsis" size={14} />
      </button>
      {menuOpen && (
        <>
          <div className="fixed inset-0 z-[40]" onClick={() => setMenuOpen(false)} />
          <div role="menu" className="absolute right-0 top-[22px] z-[41] w-[150px] overflow-hidden rounded-mg-card border border-mg-border-pop bg-mg-popover py-[4px] text-ui-lg text-mg-body mg-shadow-pop">
            <button role="menuitem" data-project-menu="pin" onClick={() => { setMenuOpen(false); onTogglePinned(); }} className="block w-full px-[10px] py-[5px] text-left hover:bg-mg-hover">
              {pinned ? t('sidebar.contextMenu.unpin') : t('sidebar.contextMenu.pin')}
            </button>
            <button role="menuitem" onClick={() => { setMenuOpen(false); onEdit(); }} aria-label={t('sidebar.projects.editAria', { name })} className="block w-full px-[10px] py-[5px] text-left hover:bg-mg-hover">{t('sidebar.projects.edit')}</button>
            <button role="menuitem" onClick={() => { setMenuOpen(false); onRemove(); }} aria-label={t('sidebar.projects.removeAria', { name })} className="block w-full px-[10px] py-[5px] text-left text-mg-danger hover:bg-mg-danger-bg">{t('sidebar.projects.remove')}</button>
          </div>
        </>
      )}
    </span>
  );
}
