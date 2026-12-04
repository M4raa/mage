// Detección de conflictos al GUARDAR un override. Módulo PURO. El preset base (catálogo) sale del código, revisado y
// sin conflictos por construcción (incluye el par guardado Shift+Tab de `prompt`: outdent y cyclePermissionMode,
// mutuamente excluyentes por guarda). Este módulo solo entra en juego cuando el usuario intenta fijar un override
// nuevo: dos acciones en el MISMO scope con la MISMA combinación efectiva son una ambigüedad real (nada en el modelo
// de scopes la resuelve) y se rechaza en la UI, nunca «gana la última» en silencio.

import type { KeybindingAction } from './actionCatalog';
import { KEYBINDING_ACTIONS } from './actionCatalog';
import type { KeybindingOverride } from './resolver';
import { parseKeyCombo } from './keyParser';

export interface KeybindingConflict {
  readonly actionId: string; // la otra accion que ya ocupa esa combinacion en ese scope
}

export interface FindConflictParams {
  readonly actionId: string; // accion que el usuario esta a punto de rebindar
  readonly keys: string; // combinacion candidata, formato canonico
  readonly overrides: readonly KeybindingOverride[]; // overrides ACTUALES (sin aplicar aun el candidato)
  readonly catalog?: readonly KeybindingAction[]; // inyectable para tests
}

// Combinación efectiva de una acción dada su lista de overrides (mismo criterio que resolver.ts: override válido >
// valor por defecto > null). Duplicada a propósito para no crear una dependencia circular con resolver.ts por una
// función de 3 líneas.
function effectiveKeys(action: KeybindingAction, overrides: readonly KeybindingOverride[]): string | null {
  const override = overrides.find((o) => o.actionId === action.id);
  if (override !== undefined && parseKeyCombo(override.keys) !== null) return override.keys;
  return action.defaultKeys;
}

// ¿La combinacion candidata choca con OTRA accion del mismo scope? Combinaciones entre scopes distintos
// son válidas por diseño (la resolución por especificidad ya las desambigua): esta función nunca compara entre scopes.
export function findConflict(params: FindConflictParams): KeybindingConflict | null {
  const catalog = params.catalog ?? KEYBINDING_ACTIONS;
  const candidateAction = catalog.find((a) => a.id === params.actionId);
  if (candidateAction === undefined) return null;
  const candidateCombo = parseKeyCombo(params.keys);
  if (candidateCombo === null) return null; // combinacion invalida: nada que chocar, se rechaza aparte

  const sameScope = catalog.filter((a) => a.scope === candidateAction.scope && a.id !== candidateAction.id);
  for (const other of sameScope) {
    const otherKeys = effectiveKeys(other, params.overrides);
    if (otherKeys === null) continue;
    const otherCombo = parseKeyCombo(otherKeys);
    if (otherCombo === null) continue;
    if (
      otherCombo.code === candidateCombo.code &&
      otherCombo.cmdOrCtrl === candidateCombo.cmdOrCtrl &&
      otherCombo.alt === candidateCombo.alt &&
      otherCombo.shift === candidateCombo.shift
    ) {
      return { actionId: other.id };
    }
  }
  return null;
}
