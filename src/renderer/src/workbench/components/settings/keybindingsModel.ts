import type { KeybindingOverride } from '@shared/settings';
import type { KeybindingAction } from '../../keybindings/actionCatalog';
import { parseKeyCombo } from '../../keybindings/keyParser';

// Lógica pura de la sección de atajos: qué combinación vale hoy para cada acción, cuáles se han cambiado y qué
// acciones enseña la lista según el buscador y «Solo los cambiados».

export interface KeybindingFilter {
  readonly query: string;
  readonly onlyChanged: boolean;
}

// Combinación EFECTIVA de una acción (override válido > default > null), en formato canónico crudo. Una
// combinación inválida en el fichero cae a la de fábrica, igual que al resolver una tecla pulsada.
export function effectiveKeysOf(action: KeybindingAction, overrides: readonly KeybindingOverride[]): string | null {
  const override = overrides.find((o) => o.actionId === action.id);
  if (override !== undefined && parseKeyCombo(override.keys) !== null) return override.keys;
  return action.defaultKeys;
}

// ¿Vale hoy otra combinación que la de fábrica? Un override igual al de fábrica o ilegible no cuenta como cambio.
export function isChanged(action: KeybindingAction, overrides: readonly KeybindingOverride[]): boolean {
  return effectiveKeysOf(action, overrides) !== action.defaultKeys;
}

// Cuántas acciones del catálogo están cambiadas. Un override cuya acción ya no existe (huérfano) no cuenta.
export function countChanged(actions: readonly KeybindingAction[], overrides: readonly KeybindingOverride[]): number {
  return actions.filter((action) => isChanged(action, overrides)).length;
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
