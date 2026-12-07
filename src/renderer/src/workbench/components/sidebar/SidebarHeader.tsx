import { Icon } from '../Icon';
import { isMacPlatform } from '../../keybindings/platform';
import { sidebarSearchShortcut } from '../../keybindings/sidebarSearchShortcut';
import { useWorkbenchStore } from '../../workbenchStore';
import { EMPTY_SIDEBAR_FILTER, type SidebarFilter, type SidebarScope } from '../../sidebarModel';
import { useT } from '../../../i18n/uiLanguage';

export interface SidebarHeaderProps {
  readonly filter: SidebarFilter;
  readonly onFilter: (filter: SidebarFilter) => void;
  readonly onNewConversation: () => void;
  // Clic derecho en «Nuevo chat»: el diálogo de cuenta, carpeta, proveedor y modelo.
  readonly onNewWithOptions: () => void;
  readonly onNewProject: () => void;
  // Contadores del selector («Todas» no lleva).
  readonly openCount: number;
  readonly needCount: number;
  readonly hiddenCount: number;
  // La búsqueda por contenido: main aún lee conversaciones / cuántas no pudo leer al acabar.
  readonly contentSearching: boolean;
  readonly contentUnreadable: number;
}

const NEW_BUTTON_CLASS = 'flex h-[28px] min-w-0 flex-1 items-center justify-center gap-[6px] rounded-mg-ctl px-[8px] text-ui-md';

// Cabecera fija del lateral (no se desplaza con la lista): «Nuevo chat» y «Nuevo proyecto», el buscador (con su atajo vigente),
// el selector Todas / Abiertas / Te necesitan y, si algo se oculta, el aviso.
export function SidebarHeader(props: SidebarHeaderProps): React.JSX.Element {
  const t = useT();
  const { filter, onFilter, hiddenCount } = props;
  const overrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const shortcut = sidebarSearchShortcut(overrides, isMacPlatform());
  const setQuery = (query: string): void => onFilter({ ...filter, query });
  return (
    <div className="flex flex-none flex-col gap-[8px] border-b border-mg-border-subtle p-[10px_10px_8px]">
      <div className="flex gap-[6px]">
        <button
          data-sidebar-new-chat="true"
          onClick={props.onNewConversation}
          onContextMenu={(e) => {
            e.preventDefault();
            props.onNewWithOptions();
          }}
          className={`${NEW_BUTTON_CLASS} bg-mg-sel text-mg-sel-ink hover:bg-mg-hover`}
        >
          <Icon name="plus" size={14} />
          <span className="truncate">{t('sidebar.newConversation')}</span>
        </button>
        <button
          data-sidebar-new-project="true"
          onClick={props.onNewProject}
          className={`${NEW_BUTTON_CLASS} border border-mg-border-ctrl text-mg-body hover:bg-mg-hover`}
        >
          <Icon name="folder" size={14} />
          <span className="truncate">{t('sidebar.projects.create')}</span>
        </button>
      </div>
      <div className="flex gap-[6px]">
        <div className="flex h-[28px] min-w-0 flex-1 items-center gap-[6px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] focus-within:border-mg-border-pop">
          <span aria-hidden="true" className="text-ui-md text-mg-muted">⌕</span>
          <input
            data-sidebar-search="true"
            value={filter.query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sidebar.search.placeholder')}
            aria-label={t('sidebar.search.label')}
            className="min-w-0 flex-1 bg-transparent text-ui-lg text-mg-body outline-none placeholder:text-mg-muted"
          />
          {filter.query.length > 0 ? (
            <button onClick={() => setQuery('')} aria-label={t('sidebar.search.clear')} className="flex-none text-ui-md text-mg-muted hover:text-mg-body">✕</button>
          ) : (
            shortcut !== null && <kbd data-sidebar-search-chip="true" aria-hidden="true" className="flex-none whitespace-nowrap font-mono text-ui-xs text-mg-muted">{shortcut}</kbd>
          )}
        </div>
      </div>
      <ScopeSwitch {...props} />
      {props.contentSearching && (
        <div role="status" data-content-search="searching" className="px-[2px] text-ui-md text-mg-sec">{t('sidebar.search.searchingContent')}</div>
      )}
      {props.contentUnreadable > 0 && (
        <div role="status" data-content-search="unreadable" data-content-unreadable={props.contentUnreadable} className="px-[2px] text-ui-md text-mg-warn-text">
          {t('sidebar.search.unreadable', { count: props.contentUnreadable })}
        </div>
      )}
      {hiddenCount > 0 && (
        <div data-filter-hidden={hiddenCount} data-volatile-text="true" className="flex items-center gap-[6px] rounded-mg-ctl border border-dashed border-mg-border-subtle p-[5px_8px] text-ui-md text-mg-sec">
          <span>{t('sidebar.filters.hidden', { count: hiddenCount })}</span>
          <button onClick={() => onFilter(EMPTY_SIDEBAR_FILTER)} className="ml-auto text-mg-body hover:underline">{t('sidebar.filters.clear')}</button>
        </div>
      )}
    </div>
  );
}

function scopeClass(on: boolean): string {
  return `flex h-[24px] min-w-0 flex-1 items-center justify-center gap-[4px] rounded-[5px] text-ui-md transition-colors duration-90 ease-out hover:text-mg-body ${
    on ? 'bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'text-mg-sec'
  }`;
}

// Selector de tres posiciones: lo que se ve de la lista. Conserva la búsqueda al cambiar.
function ScopeSwitch({ filter, onFilter, openCount, needCount }: SidebarHeaderProps): React.JSX.Element {
  const t = useT();
  const options: readonly { readonly scope: SidebarScope; readonly label: string; readonly count: number | null }[] = [
    { scope: 'all', label: t('sidebar.scope.all'), count: null },
    { scope: 'open', label: t('sidebar.scope.open'), count: openCount },
    { scope: 'need', label: t('sidebar.scope.need'), count: needCount },
  ];
  return (
    <div role="group" aria-label={t('sidebar.scope.label')} className="flex gap-[2px] rounded-mg-ctl border border-mg-border-subtle p-[2px]">
      {options.map(({ scope, label, count }) => (
        <button key={scope} data-sidebar-scope={scope} aria-pressed={filter.scope === scope} onClick={() => onFilter({ ...filter, scope })} className={scopeClass(filter.scope === scope)}>
          <span className="truncate">{label}</span>
          {count !== null && <span data-scope-count={count} className="text-mg-muted">{count}</span>}
        </button>
      ))}
    </div>
  );
}
