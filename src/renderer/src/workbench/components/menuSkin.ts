// Piel única de los menús y desplegables: cada menú pone su posición, su ancho y su animación, y la caja y las filas
// salen de aquí para que cambiar el aspecto de uno sea cambiar el de todos.
export const MENU_PANEL_CLASS = 'rounded-mg-card border border-mg-border-pop bg-mg-popover p-[5px] text-ui-base text-mg-body mg-shadow-pop';

// Fila sin resalte al pasar el ratón: para las que no se pueden elegir sin usar `disabled` (el tooltip no saldría).
export const MENU_ITEM_BASE_CLASS ='flex w-full items-center gap-[9px] rounded-mg-ctl px-[9px] py-[6px] text-left transition-colors duration-90 ease-out';

// Fila de un menú. Quien la usa añade lo suyo (justificado, deshabilitada…) detrás.
export const MENU_ITEM_CLASS = `${MENU_ITEM_BASE_CLASS} hover:bg-mg-sel hover:text-mg-text`;

// Fila destructiva: el rojo del tema y su fondo suave al pasar el ratón.
export const MENU_ITEM_DANGER_CLASS = `${MENU_ITEM_BASE_CLASS} text-mg-danger hover:bg-mg-danger-bg`;

// Fila que no se puede elegir: atenuada y sin resalte al pasar el ratón.
export const MENU_ITEM_DISABLED_CLASS = 'disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent';
