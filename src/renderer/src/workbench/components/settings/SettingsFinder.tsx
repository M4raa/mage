import { useT } from '../../../i18n/uiLanguage';
import { nextIndexForArrow } from '../../a11y/keyboardNav';
import { Icon } from '../Icon';
import { sectionByKey } from './settingsSections';
import type { SearchHit } from './settingsSearch';

// El buscador de la navegación de Ajustes y su lista de resultados. Lo que busca y adónde salta lo decide
// `settingsSearch.ts`; aquí solo se pinta y se maneja el teclado.

interface SearchBoxProps {
  readonly query: string;
  readonly onQuery: (query: string) => void;
  // Enter elige el primer resultado.
  readonly onSubmit: () => void;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  // ArrowDown pasa el foco a la lista de resultados.
  readonly onArrowDown: () => void;
}

export function SettingsSearchBox({ query, onQuery, onSubmit, inputRef, onArrowDown }: SearchBoxProps): React.JSX.Element {
  const t = useT();
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') return onSubmit();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      return onArrowDown();
    }
    if (e.key !== 'Escape' || query === '') return;
    // Escape con texto solo vacía la búsqueda: no sube al diálogo, que se cerraría.
    e.preventDefault();
    e.stopPropagation();
    onQuery('');
  };
  return (
    <label className="relative mb-[6px] block">
      <Icon name="search" className="pointer-events-none absolute left-[8px] top-1/2 -translate-y-1/2 text-mg-muted" />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t('settings.search.label')}
        aria-label={t('settings.search.label')}
        data-settings-search="input"
        className="w-full rounded-mg-ctl border border-mg-border-ctrl bg-mg-window py-[5px] pl-[26px] pr-[8px] text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted"
      />
    </label>
  );
}

interface ResultsProps {
  readonly query: string;
  readonly hits: readonly SearchHit[];
  readonly onPick: (hit: SearchHit) => void;
  readonly listRef: React.RefObject<HTMLUListElement | null>;
}

// Los resultados sustituyen a los grupos de la navegación: «etiqueta · sección». Un resultado que es una sección entera
// dice a qué grupo pertenece.
export function SettingsSearchResults({ query, hits, onPick, listRef }: ResultsProps): React.JSX.Element {
  const t = useT();
  const onKeyDown = (e: React.KeyboardEvent<HTMLUListElement>): void => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button'));
    const current = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[nextIndexForArrow(buttons.length, Math.max(0, current), e.key)]?.focus();
  };
  if (hits.length === 0) {
    return (
      <p role="status" className="px-[10px] py-[6px] text-[11.5px] text-mg-ter [overflow-wrap:anywhere]">
        {t('settings.search.empty', { query })}
      </p>
    );
  }
  return (
    <ul ref={listRef} aria-label={t('settings.search.resultsAria')} onKeyDown={onKeyDown} className="flex flex-col gap-[1px]">
      {hits.map((hit) => (
        <li key={`${hit.section}:${hit.labelKey ?? ''}`}>
          <ResultButton hit={hit} onPick={onPick} />
        </li>
      ))}
    </ul>
  );
}

function ResultButton({ hit, onPick }: { readonly hit: SearchHit; readonly onPick: (hit: SearchHit) => void }): React.JSX.Element {
  const t = useT();
  const section = sectionByKey(hit.section);
  const label = hit.labelKey === null ? t(section.nav) : t(hit.labelKey);
  const where = hit.labelKey === null ? t(section.group) : t(section.nav);
  return (
    <button
      type="button"
      data-search-result={hit.labelKey ?? section.key}
      onClick={() => onPick(hit)}
      className="flex w-full flex-col rounded-mg-ctl px-[10px] py-[5px] text-left text-[11.5px] text-mg-body2 hover:bg-mg-hover"
    >
      <span className="truncate">{label}</span>
      <small className="truncate text-[10.5px] text-mg-ter">{where}</small>
    </button>
  );
}
