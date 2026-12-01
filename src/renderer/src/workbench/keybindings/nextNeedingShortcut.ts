// El atajo de «siguiente conversación que te necesita», separado del catálogo de acciones: el lateral (que el
// catálogo importa a través del registro de paneles) lo pinta, y no puede importar el catálogo sin cerrar un ciclo
// de módulos. Aquí viven su id y su tecla por defecto; el catálogo los usa y el lateral lee de aquí la resuelta.
import { displayKeyCombo, effectiveCombo } from './keyParser';
import type { KeybindingOverride } from './resolver';

export const NEXT_NEEDING_ACTION_ID = 'conversation.nextNeeding';
export const NEXT_NEEDING_DEFAULT_KEYS = 'CmdOrCtrl+J';

// Texto del atajo vigente (el reasignado por el usuario o el de serie), o null si no tiene ninguno.
export function nextNeedingShortcut(overrides: readonly KeybindingOverride[], isMac: boolean): string | null {
  const combo = effectiveCombo({ id: NEXT_NEEDING_ACTION_ID, defaultKeys: NEXT_NEEDING_DEFAULT_KEYS }, overrides);
  return combo === null ? null : displayKeyCombo(combo, isMac);
}
