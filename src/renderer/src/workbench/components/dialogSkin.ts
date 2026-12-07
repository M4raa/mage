// Piel única de los diálogos: cada diálogo pone su ancho, su altura y su z-index, y el velo, la caja y el título
// salen de aquí para que cambiar el aspecto de uno sea cambiar el de todos.
export const DIALOG_SCRIM_CLASS = 'fixed inset-0 bg-mg-scrim backdrop-blur-[1.5px]';

// Caja del diálogo. El relleno lo pone cada uno: los que son una vista entera no lo llevan.
export const DIALOG_PANEL_CLASS = 'rounded-mg-dialog border border-mg-border-pop bg-mg-popover text-ui-base mg-shadow-modal';

export const DIALOG_TITLE_CLASS = 'text-ui-title font-semibold tracking-[-.015em] text-mg-text';

// Altura de los botones de los diálogos y de las pantallas vacías.
export const DIALOG_BUTTON_BASE_CLASS = 'h-[30px] rounded-mg-ctl px-[12px] transition-colors duration-90 ease-out';

// Botón destructivo: contorno rojo sobre la superficie, porque el relleno rojo con texto no pasa AA en uno de los dos temas.
export const DIALOG_DANGER_TONE_CLASS = 'border border-mg-danger-border bg-mg-danger-strong text-mg-danger-ink hover:bg-mg-danger-strong-hover';
