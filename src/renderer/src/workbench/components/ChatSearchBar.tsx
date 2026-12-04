import { useEffect, useRef } from 'react';
import { useT } from '../../i18n/uiLanguage';
import { Icon, type IconName } from './Icon';

export interface ChatSearchBarProps {
  readonly query: string;
  // Coincidencia actual (0-based) o -1 sin ninguna.
  readonly current: number;
  readonly total: number;
  // Cambia con cada Ctrl+F: vuelve a enfocar y seleccionar el campo aunque la barra ya estuviera abierta.
  readonly focusToken: number;
  readonly onQueryChange: (query: string) => void;
  readonly onStep: (direction: 1 | -1) => void;
  readonly onClose: () => void;
}

const ICON_BUTTON_CLASS = 'flex h-[24px] w-[24px] items-center justify-center rounded-mg-ctl text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body disabled:opacity-40 disabled:hover:bg-transparent';

// Barra de búsqueda dentro de la conversación (Ctrl+F): flota arriba a la derecha del hilo. Intro y Mayús+Intro saltan,
// Escape cierra. Las teclas se paran aquí: Escape es también «interrumpir» en el catálogo global.
export function ChatSearchBar({ query, current, total, focusToken, onQueryChange, onStep, onClose }: ChatSearchBarProps): React.JSX.Element {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusToken]);
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    onStep(e.shiftKey ? -1 : 1);
  };
  const counter = total === 0 ? t('chat.search.none') : t('chat.search.counter', { current: current + 1, total });
  return (
    <div role="search" data-chat-search="true" className="mg-enter absolute right-[16px] top-[8px] z-10 flex items-center gap-[4px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-panel py-[3px] pl-[8px] pr-[3px] mg-shadow-pop">
      <Icon name="search" size={13} />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={onKeyDown}
        aria-label={t('chat.search.label')}
        placeholder={t('chat.search.label')}
        className="w-[200px] bg-transparent px-[4px] text-ui-md text-mg-text outline-none placeholder:text-mg-muted"
      />
      {query.trim().length > 0 && (
        <span data-chat-search-counter="true" aria-live="polite" className="whitespace-nowrap px-[4px] text-ui-sm tabular-nums text-mg-muted">
          {counter}
        </span>
      )}
      <SearchButton icon="arrowUp" label={t('chat.search.previous')} disabled={total === 0} onClick={() => onStep(-1)} />
      <SearchButton icon="arrowDown" label={t('chat.search.next')} disabled={total === 0} onClick={() => onStep(1)} />
      <SearchButton icon="close" label={t('chat.search.close')} disabled={false} onClick={onClose} />
    </div>
  );
}

function SearchButton({ icon, label, disabled, onClick }: { readonly icon: IconName; readonly label: string; readonly disabled: boolean; readonly onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" aria-label={label} data-tip={label} disabled={disabled} onClick={onClick} className={ICON_BUTTON_CLASS}>
      <Icon name={icon} size={13} />
    </button>
  );
}
