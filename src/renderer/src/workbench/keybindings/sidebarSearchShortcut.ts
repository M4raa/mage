// El atajo del buscador del lateral, separado del catálogo de acciones por la misma razón que el de «siguiente que te
// necesita»: el catálogo importa el lateral a través del registro de paneles, y el lateral no puede importar el
// catálogo sin cerrar un ciclo de módulos. Aquí viven su id y su tecla por defecto; el catálogo los usa y la cabecera
// del lateral lee de aquí la tecla vigente.
import { displayKeyCombo, effectiveCombo } from './keyParser';
import type { KeybindingOverride } from './resolver';

export const SIDEBAR_SEARCH_ACTION_ID = 'sidebar.focusSearch';
export const SIDEBAR_SEARCH_DEFAULT_KEYS = 'CmdOrCtrl+K';

// Texto del atajo vigente (el reasignado por el usuario o el de serie), o null si no tiene ninguno.
export function sidebarSearchShortcut(overrides: readonly KeybindingOverride[], isMac: boolean): string | null {
  const combo = effectiveCombo({ id: SIDEBAR_SEARCH_ACTION_ID, defaultKeys: SIDEBAR_SEARCH_DEFAULT_KEYS }, overrides);
  return combo === null ? null : displayKeyCombo(combo, isMac);
}
