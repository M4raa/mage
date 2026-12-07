import type { KeybindingOverride } from '@shared/settings';
import type { KeybindingAction } from '../../keybindings/actionCatalog';
import { findConflict } from '../../keybindings/conflicts';
import { displayKeyText, effectiveKeys } from '../../keybindings/keyParser';


export interface KeybindingFilter {
  readonly query: string;
  readonly onlyChanged: boolean;
}

// Combinación EFECTIVA de una acción en formato canónico crudo, con el mismo criterio que al resolver una tecla
// pulsada (ver `effectiveKeys`).
export function effectiveKeysOf(action: KeybindingAction, overrides: readonly KeybindingOverride[]): string | null {
  return effectiveKeys(action, overrides);
}

// ¿Vale hoy otra combinación que la de fábrica? Un override igual al de fábrica o ilegible no cuenta como cambio.
export function isChanged(action: KeybindingAction, overrides: readonly KeybindingOverride[]): boolean {
  return effectiveKeysOf(action, overrides) !== action.defaultKeys;
}

// Acción del mismo ámbito que ya usa la combinación de serie de `action` (la que «Restablecer» le devolvería), o null
// si está libre o no tiene. El override de la propia acción no cuenta: es justo lo que se quita.
export function resetConflictOf(action: KeybindingAction, overrides: readonly KeybindingOverride[], catalog?: readonly KeybindingAction[]): string | null {
  if (action.defaultKeys === null) return null;
  const others = overrides.filter((o) => o.actionId !== action.id);
  return findConflict({ actionId: action.id, keys: action.defaultKeys, overrides: others, catalog })?.actionId ?? null;
}

// Cuántas acciones del catálogo están cambiadas. Un override cuya acción ya no existe (huérfano) no cuenta.
export function countChanged(actions: readonly KeybindingAction[], overrides: readonly KeybindingOverride[]): number {
  return actions.filter((action) => isChanged(action, overrides)).length;
}

export interface KeyConflict {
  readonly keys: string;
  readonly otherActionId: string;
}

// Variables del aviso de conflicto: la combinación como la ve el usuario y el nombre de la otra acción (su id si ya no
// está en el catálogo).
export function conflictNoteValues(conflict: KeyConflict, actions: readonly KeybindingAction[], isMac: boolean): { readonly keys: string; readonly action: string } {
  const other = actions.find((a) => a.id === conflict.otherActionId);
  return { keys: displayKeyText(conflict.keys, isMac), action: other?.label ?? conflict.otherActionId };
}

// Sin espacios y en minúscula: «Ctrl + Shift+K» y «ctrl+shift+k» son la misma búsqueda de una combinación.
function compact(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

// `display` pinta una combinación canónica como la ve el usuario (⌘ en macOS, «Ctrl» en el resto): se busca en eso,
// no en el formato interno. Mantiene el orden del catálogo.
export function filterKeybindings(
  actions: readonly KeybindingAction[],
  overrides: readonly KeybindingOverride[],
  filter: KeybindingFilter,
  display: (keys: string) => string,
): KeybindingAction[] {
  const label = filter.query.trim().toLowerCase();
  const keys = compact(filter.query);
  return actions.filter((action) => {
    if (filter.onlyChanged && !isChanged(action, overrides)) return false;
    if (label.length === 0) return true;
    if (action.label.toLowerCase().includes(label)) return true;
    const effective = effectiveKeysOf(action, overrides);
    return effective !== null && compact(display(effective)).includes(keys);
  });
}
