import { useT } from '../../i18n/uiLanguage';

// «Usar la ruta»: la acción de una ficha o miniatura con ruta en el disco que la cambia por su ruta en el texto.

export interface UsePathButtonProps {
  // El nombre del adjunto: va en el tooltip y en `data-use-path`, que es por donde se localiza el botón.
  readonly name: string;
  readonly onUse: () => void;
  readonly className?: string;
}

export function UsePathButton({ name, onUse, className = '' }: UsePathButtonProps): React.JSX.Element {
  const t = useT();
  const tip = t('prompt.usePath.tip', { name });
  return (
    <button
      type="button"
      data-use-path={name}
      onClick={onUse}
      title={tip}
      aria-label={`${t('prompt.usePath.label')}: ${name}`}
      className={`rounded-[4px] bg-mg-hover px-[4px] text-[9.5px] text-mg-sec hover:text-mg-body2 ${className}`}
    >
      {t('prompt.usePath.label')}
    </button>
  );
}
