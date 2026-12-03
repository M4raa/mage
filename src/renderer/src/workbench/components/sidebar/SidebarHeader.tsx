import { Icon } from '../Icon';
import { isMacPlatform } from '../../keybindings/platform';
import { EMPTY_SIDEBAR_FILTER, type SidebarFilter, type SidebarScope } from '../../sidebarModel';
import { useT } from '../../../i18n/uiLanguage';

export interface SidebarHeaderProps {
  readonly filter: SidebarFilter;
  readonly onFilter: (filter: SidebarFilter) => void;
  readonly onNewConversation: () => void;
  // Clic derecho en «＋»: el diálogo de cuenta, carpeta, proveedor y modelo.
  readonly onNewWithOptions: () => void;
  // Contadores del selector («Todas» no lleva).
  readonly openCount: number;
  readonly needCount: number;
  readonly hiddenCount: number;
}

// Cabecera del lateral: buscador (Ctrl/Cmd+K) + «＋», el selector Todas / Abiertas / Te necesitan y, si algo se
// oculta, el aviso.
export function SidebarHeader(props: SidebarHeaderProps): React.JSX.Element {
  const t = useT();
  const { filter, onFilter, hiddenCount } = props;
  const shortcut = isMacPlatform() ? '⌘K' : 'Ctrl K';
  const setQuery = (query: string): void => onFilter({ ...filter, query });
  return (
    <div className="flex flex-col gap-[8px] border-b border-mg-border-subtle p-[10px_10px_8px]">
      <div className="flex gap-[6px]">
        <div className="flex h-[28px] min-w-0 flex-1 items-center gap-[6px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] focus-within:border-mg-border-pop">
          <span aria-hidden="true" className="text-[11px] text-mg-muted">⌕</span>
          <input
            data-sidebar-search="true"
            value={filter.query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('sidebar.search.placeholder')}
            aria-label={t('sidebar.search.label')}
            className="min-w-0 flex-1 bg-transparent text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted"
          />
          {filter.query.length > 0 ? (
            <button onClick={() => setQuery('')} aria-label={t('sidebar.search.clear')} className="flex-none text-[11px] text-mg-muted hover:text-mg-body">✕</button>
          ) : (
            <kbd aria-hidden="true" className="flex-none whitespace-nowrap font-mono text-[10px] text-mg-muted">{shortcut}</kbd>
          )}
        </div>
        <button
          onClick={props.onNewConversation}
          onContextMenu={(e) => {
            e.preventDefault();
            props.onNewWithOptions();
          }}
          aria-label={t('sidebar.newConversation')}
          data-tip={t('sidebar.newConversation')}
          className="grid h-[28px] w-[28px] flex-none place-items-center rounded-mg-ctl bg-mg-sel text-mg-sel-ink hover:bg-mg-hover"
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
      <ScopeSwitch {...props} />
      {hiddenCount > 0 && (
        <div data-filter-hidden={hiddenCount} data-volatile-text="true" className="flex items-center gap-[6px] rounded-mg-ctl border border-dashed border-mg-border-subtle p-[5px_8px] text-[11px] text-mg-sec">
          <span>{t('sidebar.filters.hidden', { count: hiddenCount })}</span>
          <button onClick={() => onFilter(EMPTY_SIDEBAR_FILTER)} className="ml-auto text-mg-body hover:underline">{t('sidebar.filters.clear')}</button>
        </div>
      )}
    </div>
  );
}

function scopeClass(on: boolean): string {
  return `flex h-[24px] min-w-0 flex-1 items-center justify-center gap-[4px] rounded-[5px] text-[11px] transition-colors duration-90 ease-out hover:text-mg-body ${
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
