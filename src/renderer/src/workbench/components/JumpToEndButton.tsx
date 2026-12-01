import { useT } from '../../i18n/uiLanguage';
import { Icon } from './Icon';

// Botón «ir al último»: flota abajo en el centro de un contenedor `relative`. Lo comparten el chat y el panel de
// Actividad para que se vean y se comporten igual (aparece al subir a leer, lleva al final y vuelve a seguirlo).
export function JumpToEndButton({ onClick }: { readonly onClick: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      data-jump-to-end="true"
      aria-label={t('chat.jumpToEnd')}
      data-tip={t('chat.jumpToEnd')}
      className="mg-enter absolute bottom-[10px] left-1/2 flex h-[30px] w-[30px] -translate-x-1/2 items-center justify-center rounded-full border border-mg-border-ctrl bg-mg-panel text-mg-body2 mg-shadow-pop transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body"
    >
      <Icon name="arrowDown" size={14} />
    </button>
  );
}
