import type { MageEvent } from '@shared/events';

// Funciones PURAS comunes a los adapters que hablan JSON-RPC 2.0 por stdio, una linea por mensaje (Codex y agy por ACP).
// Solo se comparte lo que no tiene estado: el contador de ids, el mapa de peticiones propias y la cola de salida son de
// cada adapter.

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// `"-32600 mensaje"` si el error trae codigo numerico; solo el mensaje si no.
export function describeRpcError(error: Record<string, unknown>): string {
  const message = String(error.message);
  return typeof error.code === 'number' ? `${error.code} ${message}` : message;
}

const REDACTED = '[clave oculta]';

// Longitud mínima de un valor del `env` o de una cabecera de un MCP para enmascararlo. Uno más corto («1», «a») no es
// una credencial y enmascararlo rompe ids y textos: parte cada UUID que contenga ese carácter.
export const MIN_MASKED_MCP_VALUE_LENGTH = 8;

export function redactSecrets(text: string, secrets: readonly string[]): string {
  return secrets.reduce((redacted, secret) => redacted.split(secret).join(REDACTED), text);
}

// Copia de un valor propio y serializable (sin ciclos) con TODOS sus strings enmascarados: conserva su forma.
export function redactSecretsDeep<T>(value: T, secrets: readonly string[]): T {
  const serialized = JSON.stringify(value, (_field, item: unknown) => (typeof item === 'string' ? redactSecrets(item, secrets) : item));
  return JSON.parse(serialized) as T;
}

// Medido con una clave falsa: OpenAI devuelve la clave en el error («Incorrect API key provided:
// sk-…»). Nunca llega asi a la conversacion: se limpian outputs, diffs e inputs de permisos antes de salir a logs/IPC.
export function redactEventSecrets(event: MageEvent, secrets: readonly string[]): MageEvent {
  return redactSecretsDeep(event, secrets);
}

export type RpcId = string | number;

// Un mensaje JSON-RPC ya clasificado por su forma. `id` conserva su tipo: agy numera sus peticiones con CADENAS y hay
// que devolverle el mismo valor.
export type RpcMessage =
  | { readonly kind: 'response'; readonly id: RpcId; readonly result?: unknown; readonly error?: Record<string, unknown> }
  | { readonly kind: 'request'; readonly id: RpcId; readonly method: string; readonly params: unknown }
  | { readonly kind: 'notification'; readonly method: string; readonly params: unknown };

const isRpcId = (value: unknown): value is RpcId => typeof value === 'string' || typeof value === 'number';

// Clasifica un mensaje ya parseado: con `method` es peticion (con `id`) o notificacion (sin el); sin `method`, una
// respuesta con `id` y `result` o `error`. Cualquier otra forma (no objeto, `id` nulo, sin ninguno de los dos) es null.
export function classifyRpcMessage(raw: unknown): RpcMessage | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.method === 'string') {
    if (raw.id === undefined) return { kind: 'notification', method: raw.method, params: raw.params };
    return isRpcId(raw.id) ? { kind: 'request', id: raw.id, method: raw.method, params: raw.params } : null;
  }
  if (!isRpcId(raw.id) || (raw.result === undefined && raw.error === undefined)) return null;
  if (raw.error === undefined) return { kind: 'response', id: raw.id, result: raw.result };
  return { kind: 'response', id: raw.id, error: isRecord(raw.error) ? raw.error : { message: String(raw.error) } };
}
