import { z } from 'zod';
import { MAX_ATTACHMENTS } from './attachments';
import type { ImageAttachment } from './ipc';

// Esquemas de entrada de las sesiones (F2.6, H3 de la devolución 14). Los comparten el IPC del renderer y el
// host local: toda entrada se valida AQUÍ, antes de llegar al coordinador. Antes `SessionAnswerPermission` y
// el resto hacían un cast sin validar y `decision.updatedInput` llegaba tal cual al CLI.

// Un id de sesión, petición, envío o mensaje: no vacío y acotado (un id de 10 MB no es un id).
export const MAX_ID_CHARS = 256;
// Texto de un mensaje: muy por encima de cualquier prompt real, pero acotado.
export const MAX_MESSAGE_CHARS = 8_000_000;
export const MAX_DENY_MESSAGE_CHARS = 20_000;
export const MAX_MODE_CHARS = 128;
// Nombre de una conversación: acotado (el CLI no documenta su tope).
export const MAX_TITLE_CHARS = 256;

// Forma de un UUID (T2, F4.1): el id de un directo es el `uuid` del mensaje para el CLI de Claude.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

const id = z.string().min(1).max(MAX_ID_CHARS);
const label = z.string().min(1).max(MAX_MODE_CHARS);

export const SESSION_ID_SCHEMA = id;

export const PERMISSION_DECISION_SCHEMA = z.discriminatedUnion('behavior', [
  z.object({ behavior: z.literal('allow'), updatedInput: z.record(z.string(), z.unknown()).optional() }).strict(),
  z.object({ behavior: z.literal('deny'), message: z.string().max(MAX_DENY_MESSAGE_CHARS) }).strict(),
]);

// Tipos que viajan como adjunto: las cuatro imágenes y el PDF de las menciones (Q05). Aquí solo la forma: el
// tipo, el tamaño y el número los valida de verdad `validateAttachments` de main (`@shared/attachments`).
export const ATTACHMENT_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'] as const satisfies readonly ImageAttachment['mediaType'][];
export const ATTACHMENT_SCHEMA = z.object({ mediaType: z.enum(ATTACHMENT_MEDIA_TYPES), data: z.string() }).strict();

// Un documento por ruta (solo del renderer): la ruta es absoluta, y main lo comprueba al leerlo; aqui, forma y tope.
const MAX_DOCUMENT_PATH_CHARS = 4096;
const MAX_DOCUMENT_NAME_CHARS = 255;
export const DOCUMENT_REF_SCHEMA = z.object({
  path: z.string().min(1).max(MAX_DOCUMENT_PATH_CHARS),
  name: z.string().min(1).max(MAX_DOCUMENT_NAME_CHARS),
}).strict();
// Tantos como adjuntos admite un mensaje: cada documento puede acabar en un adjunto.
export const DOCUMENT_REFS_SCHEMA = z.array(DOCUMENT_REF_SCHEMA).max(MAX_ATTACHMENTS).optional();

export const SEND_MESSAGE_SCHEMA = z.object({
  sessionId: id,
  text: z.string().max(MAX_MESSAGE_CHARS),
  attachments: z.array(ATTACHMENT_SCHEMA).optional(),
  commandId: id.optional(),
}).strict();

export const ANSWER_PERMISSION_SCHEMA = z.object({ sessionId: id, requestId: id, decision: PERMISSION_DECISION_SCHEMA }).strict();
export const QUEUED_MESSAGE_SCHEMA = z.object({ sessionId: id, messageId: id }).strict();
// Envío desde el renderer (F4.1): el de siempre más el modo y los documentos por ruta. Esquema APARTE para no cambiar el
// del host: un cliente externo no puede hacer que main lea ficheros.
export const RENDERER_SEND_MESSAGE_SCHEMA = SEND_MESSAGE_SCHEMA.extend({ mode: z.enum(['queue', 'steer']).optional(), documents: DOCUMENT_REFS_SCHEMA });
// Respuesta a un permiso desde la VENTANA (0.1.4): la de siempre más el alcance («esta sesión» o «siempre»). Esquema APARTE
// para no cambiar el del host: un cliente externo no puede guardar reglas en la cuenta.
const RENDERER_PERMISSION_DECISION_SCHEMA = z.discriminatedUnion('behavior', [
  z.object({ behavior: z.literal('allow'), updatedInput: z.record(z.string(), z.unknown()).optional(), scope: z.enum(['session', 'always']).optional() }).strict(),
  z.object({ behavior: z.literal('deny'), message: z.string().max(MAX_DENY_MESSAGE_CHARS) }).strict(),
]);
export const RENDERER_ANSWER_PERMISSION_SCHEMA = z.object({ sessionId: id, requestId: id, decision: RENDERER_PERMISSION_DECISION_SCHEMA }).strict();
export const UPDATE_QUEUED_SCHEMA = z.object({ sessionId: id, messageId: id, text: z.string().max(MAX_MESSAGE_CHARS) }).strict();
export const SET_PERMISSION_MODE_SCHEMA = z.object({ sessionId: id, mode: label }).strict();
export const SET_MODEL_SCHEMA = z.object({ sessionId: id, model: label }).strict();
// El esfuerzo vacío es «el del modelo por defecto»: único campo de modo que admite cadena vacía.
export const SET_EFFORT_SCHEMA = z.object({ sessionId: id, effort: z.string().max(MAX_MODE_CHARS) }).strict();
export const SET_RESUME_ON_RESET_SCHEMA = z.object({ sessionId: id, enabled: z.boolean() }).strict();
export const STOP_TASK_SCHEMA = z.object({ sessionId: id, taskId: id }).strict();
// Renombrar una conversación viva de Claude: una línea, no vacía.
export const RENAME_SESSION_SCHEMA = z.object({ sessionId: id, title: z.string().trim().min(1).max(MAX_TITLE_CHARS).regex(/^[^\r\n]*$/) }).strict();

// Valida `value` con `schema` o lanza un Error que nombra el canal y qué campo falla (con el tipo recibido que
// aporta zod). Nunca incluye el valor recibido entero: puede ser un mensaje del usuario o un `updatedInput`.
export function parseSessionInput<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`).join('; ');
  throw new Error(`Entrada inválida en ${what}: ${issues}`);
}
