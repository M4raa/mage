// Resolución automática del modelo al crear una conversación, para no forzar al usuario a elegirlo. Módulo PURO.
// Orden de prioridad:
//   1) el modelo configurado para ESE PROVEEDOR en Ajustes: es una elección explícita del usuario para ese proveedor,
//      así que gana sobre cualquier heurística;
//   2) el último modelo usado en esa cuenta con ese proveedor (si hay conversaciones previas),
//   3) el modelo configurado por cuenta (settings.json → model; solo aplica a Claude, que es de quien es ese fichero),
//   4) el de reserva del proveedor ('sonnet' para Claude, el primero de su catálogo para los demás).
//
// Por qué el configurado por proveedor va PRIMERO: con varios proveedores, que ganara el «último usado» daba sorpresas
// (configurar «gemini-2.5-pro» y que la conversación nueva saliera con otro modelo porque fue el último que se tocó).

const FALLBACK_MODEL = 'sonnet';

export interface ModelResolutionContext {
  readonly lastUsedModel: string | null; // modelo de la ultima conversacion de la cuenta, o null
  readonly accountDefaultModel: string | null; // Account.defaultModel (settings.json o su fallback)
  // Modelo configurado para el proveedor de la conversación. null si no hay ninguno fijado.
  readonly providerDefaultModel?: string | null;
  // Fallback del proveedor cuando no hay nada configurado ni usado (p.ej. el primer modelo de su
  // catalogo). Sin el, se cae a 'sonnet', que solo tiene sentido para Claude.
  readonly providerFallbackModel?: string | null;
}

export function resolveDefaultModel(ctx: ModelResolutionContext): string {
  const configuredForProvider = ctx.providerDefaultModel?.trim();
  if (configuredForProvider !== undefined && configuredForProvider.length > 0) return configuredForProvider;
  const lastUsed = ctx.lastUsedModel?.trim();
  if (lastUsed !== undefined && lastUsed.length > 0) return lastUsed;
  const configured = ctx.accountDefaultModel?.trim();
  if (configured !== undefined && configured.length > 0) return configured;
  const providerFallback = ctx.providerFallbackModel?.trim();
  if (providerFallback !== undefined && providerFallback.length > 0) return providerFallback;
  return FALLBACK_MODEL;
}
