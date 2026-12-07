import { useDialogA11y } from '../a11y/useDialogA11y';
import { DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS } from './dialogSkin';

// El diálogo es elástico, no de tamaño fijo: uno fijo dejaba la tienda de temas de Ajustes en una rendija de dos columnas
// con miniaturas diminutas. Crece con la ventana y se detiene donde una línea de texto deja de ser cómoda de leer.
const WIDE_DIALOG_SIZE_CLASS = 'h-[min(88vh,880px)] w-[min(94vw,1180px)]';

export interface WideDialogProps {
  // Qué ventana es (`data-wide-dialog`): ancla estable para `pnpm verify:gui`.
  readonly name: string;
  readonly labelledBy: string;
  readonly onClose: () => void;
  readonly onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  readonly children: React.ReactNode;
}

// La ✕ de la cabecera, la misma que la de Ajustes.
export function WideDialogCloseButton({ label, onClose }: { readonly label: string; readonly onClose: () => void }): React.JSX.Element {
  return (
    <button data-wide-dialog-close onClick={onClose} data-tip={label} aria-label={label} className="shrink-0 text-ui-2xl text-mg-muted hover:text-mg-body">
      ✕
    </button>
  );
}

// Ventana emergente grande: la de Ajustes y la de cada herramienta (Tareas programadas, Artifacts). Modal: Escape y la
// pulsación fuera cierran, el foco se queda dentro y vuelve a quien la abrió al cerrar (`useDialogA11y`).
export function WideDialog({ name, labelledBy, onClose, onKeyDown, children }: WideDialogProps): React.JSX.Element {
  const dialogRef = useDialogA11y({ onClose });
  return (
    <div className={`${DIALOG_SCRIM_CLASS} z-50 flex items-center justify-center`} onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        data-wide-dialog={name}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className={`flex ${WIDE_DIALOG_SIZE_CLASS} overflow-hidden ${DIALOG_PANEL_CLASS}`}
      >
        {children}
      </div>
    </div>
  );
}
