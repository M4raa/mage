import type { McpExtensionConfigParams, McpExtensionView, McpScope, McpUserConfigField, McpUserConfigValue } from '@shared/mcp';
import { localized, type LocalizedText } from '@shared/i18n/localizedText';
import { sameScope, scopeOfDraft, type ScopeDraft } from './mcpServerFormModel';

// Lógica pura del detalle de una extensión (la lista de Extensiones): el borrador, la validación de lo que pide su
// `user_config` y el guardado en dos operaciones. Un sensible guardado NO llega al renderer (solo `hasValue`): se conserva
// si no se toca y se borra si se vacía.

// Lo que el detalle edita. Se compara por JSON para saber si el registro cambió: solo datos planos.
export interface ExtensionFormDraft extends ScopeDraft {
  // La extensión a la que pertenece: quien valida el borrador la busca por aquí para leer sus campos.
  readonly id: string;
  // Cambia tras cada guardado: obliga a montar el formulario de nuevo y así no queda en pantalla lo que se escribió
  // (un secreto) después de subirlo a la bóveda.
  readonly rev: number;
  // Solo lo que el usuario ha tocado. Ausente = sin cambios.
  readonly values: Readonly<Record<string, McpUserConfigValue>>;
}

// El borrador de una lista sin registro abierto (la lista no da de alta: se instala por archivo).
export const NO_EXTENSION_DRAFT: ExtensionFormDraft = { id: '', rev: 0, values: {}, scopeAll: true, scopePicked: [] };

export function extensionFormDraft(extension: McpExtensionView, rev: number): ExtensionFormDraft {
  const scope = extension.onlyIn;
  return { id: extension.id, rev, values: {}, scopeAll: scope === null, scopePicked: scope ?? [] };
}

function isBlank(value: McpUserConfigValue | undefined): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return Array.isArray(value) && value.length === 0;
}

// Un campo obligatorio se queda sin valor si lo tocado está vacío, o si no se tocó y no había nada guardado (un
// sensible ya guardado cuenta como presente aunque su valor no se vea).
function isMissing(field: McpUserConfigField, values: Readonly<Record<string, McpUserConfigValue>>): boolean {
  if (!field.required || field.type === 'boolean') return false;
  if (field.key in values) return isBlank(values[field.key]);
  return field.sensitive ? !field.hasValue : isBlank(field.value);
}

// El título del primer campo obligatorio que falta, o null si están todos.
export function validateExtensionConfig(fields: readonly McpUserConfigField[], values: Readonly<Record<string, McpUserConfigValue>>): string | null {
  return fields.find((field) => isMissing(field, values))?.title ?? null;
}

// Un destino sin marcar equivale a desactivarla: main no admite una lista vacía, así que se dice antes de guardar.
export function validateExtensionScope(draft: ScopeDraft): LocalizedText | null {
  return draft.scopeAll || draft.scopePicked.length > 0 ? null : localized('mcp.scope.emptyError');
}

export interface ExtensionSaveDeps {
  readonly saveConfig: (params: McpExtensionConfigParams) => Promise<void>;
  readonly setOnlyIn: (id: string, scope: McpScope) => Promise<void>;
}

// Guarda lo que cambió: la configuración si se tocó algún campo y «Dónde se carga» si es otro. Un fallo se propaga: el
// pie del detalle lo enseña, y si falla la configuración el ámbito no se toca.
export async function saveExtensionForm(deps: ExtensionSaveDeps, extension: McpExtensionView, draft: ExtensionFormDraft): Promise<void> {
  if (Object.keys(draft.values).length > 0) await deps.saveConfig({ id: extension.id, values: draft.values });
  const scope = scopeOfDraft(draft);
  if (!sameScope(extension.onlyIn, scope)) await deps.setOnlyIn(extension.id, scope);
}
