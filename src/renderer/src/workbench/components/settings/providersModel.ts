import type { ProviderProbeResult } from '@shared/ipc';
import type { LocalizedText } from '@shared/i18n/localizedText';
import type { CustomProvider } from '@shared/providers';
import { formatToolAccessRules, parseToolAccessText, type ToolAccessRule } from '@shared/toolAccess';
import {
  EMPTY_CUSTOM_PROVIDER_DRAFT,
  defaultModelForProvider,
  draftFromProvider,
  modelsToDraftText,
  type CustomProviderDraft,
  type ModelOption,
  type ProviderEntry,
} from '../../models';
import type { ProbeState } from './providerProbeStore';

// Lógica pura de «Proveedores y modelos» (sin React ni store), para probarla sola.

// Borrador del detalle de un endpoint propio: el formulario de siempre más su modelo por defecto y el acceso a
// herramientas por modelo (texto), que se guardan con él al pulsar Guardar.
export interface EndpointDraft extends CustomProviderDraft {
  readonly defaultModel: string;
  readonly toolAccess: string;
}

export interface EndpointSavedExtras {
  readonly defaults: Readonly<Record<string, string>>;
  readonly toolAccess: Readonly<Record<string, readonly ToolAccessRule[]>>;
}

export const EMPTY_ENDPOINT_DRAFT: EndpointDraft = { ...EMPTY_CUSTOM_PROVIDER_DRAFT, defaultModel: '', toolAccess: '' };

// El borrador de un endpoint guardado, con lo suyo; uno nuevo (o un CLI, que no usa este borrador) empieza vacío.
export function endpointDraftFor(entry: ProviderEntry | null, customProviders: readonly CustomProvider[], saved: EndpointSavedExtras): EndpointDraft {
  if (entry === null || !entry.custom) return EMPTY_ENDPOINT_DRAFT;
  return {
    ...editDraftFor(entry, customProviders),
    defaultModel: defaultModelForProvider(saved.defaults, entry.id),
    toolAccess: formatToolAccessRules(saved.toolAccess[entry.id] ?? []),
  };
}

export type EndpointExtras =
  | { readonly ok: true; readonly defaultModel: string; readonly rules: readonly ToolAccessRule[] }
  | { readonly ok: false; readonly errors: readonly LocalizedText[] };

// Lo que Guardar escribe además del endpoint. Las líneas de acceso que no se entienden impiden guardar.
export function parseEndpointExtras(draft: Pick<EndpointDraft, 'defaultModel' | 'toolAccess'>): EndpointExtras {
  const parsed = parseToolAccessText(draft.toolAccess);
  if (parsed.errors.length > 0) return { ok: false, errors: parsed.errors };
  return { ok: true, defaultModel: draft.defaultModel, rules: parsed.rules };
}

// Modelos a ofrecer en el selector: los SONDEADOS si el proveedor supo decirlos; si no, los que declara Mage. Nunca se
// mezclan las dos listas: mezclarlas presentaría como disponible un modelo que el proveedor acaba de decir que no tiene.
export function offeredModels(entry: ProviderEntry, result: ProviderProbeResult | null): readonly ModelOption[] {
  const probed = result?.models ?? null;
  return probed === null || probed.length === 0 ? entry.models : probed;
}

// SOLO SE LISTA LO QUE SE PUEDE USAR: un proveedor de serie que no está ni instalado ni configurado no aparece. La
// regla es una y sirve para los dos tipos: si el sondeo no encontró A DÓNDE APUNTAR (`endpoint === null`), no hay nada
// que ofrecer. Los del USUARIO no se ocultan nunca (los dio de alta a propósito y esconderlos porque su servidor local
// esté apagado sería perder su configuración de vista). Mientras el sondeo está en vuelo, o sin lanzar, no se decide
// nada: ocultar y reaparecer daría un parpadeo. El contador de problemas cuenta SOLO lo que esta función deja listar.
export function isProviderListed(entry: ProviderEntry, probe: ProbeState | null): boolean {
  if (entry.custom) return true;
  if (probe === null || probe.loading) return true;
  return (probe.result?.endpoint ?? null) !== null;
}

// Etiqueta del modelo por defecto en el resumen de la fila: null = «Automático» (reutiliza el último usado). Un id que
// el proveedor ya no ofrece se enseña tal cual, sin esconderlo.
export function modelLabelFor(models: readonly ModelOption[], modelId: string): string | null {
  if (modelId === '') return null;
  return models.find((model) => model.id === modelId)?.label ?? modelId;
}

// ¿Tiene clave en la bóveda? Solo los del usuario: los de serie la leen del entorno de main.
export function hasSavedApiKey(entry: ProviderEntry, customProviders: readonly CustomProvider[]): boolean {
  if (!entry.custom) return false;
  return customProviders.find((provider) => provider.id === entry.id)?.hasApiKey ?? false;
}

// El borrador con el que se edita un endpoint: el proveedor guardado (con su ventana y sus herramientas) si existe.
export function editDraftFor(entry: ProviderEntry, customProviders: readonly CustomProvider[]): CustomProviderDraft {
  const saved = customProviders.find((provider) => provider.id === entry.id);
  if (saved !== undefined) return draftFromProvider(saved);
  return { ...EMPTY_CUSTOM_PROVIDER_DRAFT, label: entry.label, baseUrl: entry.baseUrl ?? '', models: modelsToDraftText(entry.models) };
}
