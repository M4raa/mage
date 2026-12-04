// Clasificador PURO de los envoltorios de sistema que el CLI de Claude Code guarda como si fueran un
// mensaje del USUARIO. Se clasifican para no pintarlos como burbuja ni usarlos de título de la conversación.
//
// Medido sobre transcripciones reales (2026-09-26, CLI 2.1.283):
//   - `<command-name>/x</command-name>` + `<command-message>` + `<command-args>` (a veces con
//     `<command-message>` delante): un comando local (`/rename`, `/effort`, `/model`…).
//   - `<local-command-stdout>…</local-command-stdout>`: su salida («Session renamed to: X»); puede
//     venir vacia. Tambien llega como linea `system/local_command`.
//   - `<local-command-caveat>…`: el aviso que el CLI antepone a un comando local (casi siempre `isMeta`).
//   - `<system-reminder>…`: contexto inyectado (casi siempre `isMeta`).
//   - `<scheduled-task name="n" file="…">…</scheduled-task>`: una tarea programada.
//   - `<task-notification>…<summary>…</summary>…`: el aviso de una tarea en segundo plano.
//   - `<mage-session-result name="t" id="c">…</mage-session-result>`: lo escribe MAGE, no el CLI: la respuesta
//     de una sesión creada con mage_create_session, entregada a su creadora como mensaje.
// Tolerante: lo que no reconoce, o un envoltorio sin su etiqueta de cierre, es `plain`.

export type SystemWrapper =
  | { readonly kind: 'plain' }
  | { readonly kind: 'command'; readonly command: string }
  | { readonly kind: 'command-output'; readonly output: string }
  | { readonly kind: 'caveat' }
  | { readonly kind: 'reminder' }
  | { readonly kind: 'scheduled-task'; readonly name: string; readonly body: string }
  | { readonly kind: 'mage-session-result'; readonly name: string; readonly conversationId: string; readonly body: string }
  | {
      readonly kind: 'task-notification';
      readonly summary: string;
      // Medido en 2.1.284: el aviso trae el `tool_use_id` del Agent que lo lanzo, su estado y
      // `<usage><subagent_tokens>…<tool_uses>…<duration_ms>…</usage>`. null si no viene.
      readonly toolUseId: string | null;
      readonly status: string | null;
      readonly tokens: number | null;
      readonly toolUses: number | null;
      readonly durationMs: number | null;
    };

const PLAIN: SystemWrapper = { kind: 'plain' };

export function classifySystemWrapper(text: string): SystemWrapper {
  const trimmed = text.trim();
  if (!trimmed.startsWith('<')) return PLAIN;
  if (isWrapped(trimmed, 'local-command-caveat')) return { kind: 'caveat' };
  if (isWrapped(trimmed, 'system-reminder')) return { kind: 'reminder' };
  const output = innerOf(trimmed, 'local-command-stdout') ?? innerOf(trimmed, 'local-command-stderr');
  if (output !== null) return { kind: 'command-output', output: output.trim() };
  if (trimmed.startsWith('<command-name>') || trimmed.startsWith('<command-message>')) return commandFrom(trimmed);
  if (trimmed.startsWith(`<${SCHEDULED_TASK_TAG}`)) return scheduledTaskFrom(trimmed);
  if (trimmed.startsWith(`<${SESSION_RESULT_TAG}`)) return sessionResultFrom(trimmed);
  if (isWrapped(trimmed, 'task-notification')) return taskNotificationFrom(trimmed);
  return PLAIN;
}

function taskNotificationFrom(text: string): SystemWrapper {
  const tag = (name: string): string | null => {
    const value = firstTag(text, name)?.trim() ?? '';
    return value.length === 0 ? null : value;
  };
  return {
    kind: 'task-notification',
    summary: tag('summary') ?? '',
    toolUseId: tag('tool-use-id'),
    status: tag('status'),
    tokens: countOf(tag('subagent_tokens')),
    toolUses: countOf(tag('tool_uses')),
    durationMs: countOf(tag('duration_ms')),
  };
}

// Entero no negativo escrito en decimal, o null: el texto viene de fuera y no se inventa un numero.
function countOf(text: string | null): number | null {
  return text !== null && /^\d+$/.test(text) ? Number(text) : null;
}

// `/x` o `/x args`. Sin `<command-name>` bien cerrado no es un comando: se pinta tal cual.
function commandFrom(text: string): SystemWrapper {
  const name = firstTag(text, 'command-name')?.trim() ?? '';
  if (name.length === 0) return PLAIN;
  const args = firstTag(text, 'command-args')?.trim() ?? '';
  return { kind: 'command', command: args.length === 0 ? name : `${name} ${args}` };
}

const SCHEDULED_TASK_TAG = 'scheduled-task';
const SCHEDULED_TASK = /^<scheduled-task\b([^>]*)>([\s\S]*)<\/scheduled-task>$/;
const NAME_ATTRIBUTE = /\bname="([^"]*)"/;

function scheduledTaskFrom(text: string): SystemWrapper {
  const match = SCHEDULED_TASK.exec(text);
  if (match === null) return PLAIN;
  const name = NAME_ATTRIBUTE.exec(match[1] ?? '')?.[1]?.trim() ?? '';
  return { kind: 'scheduled-task', name, body: (match[2] ?? '').trim() };
}

const SESSION_RESULT_TAG = 'mage-session-result';
// Los atributos se leen como pares `clave="valor"` (el valor puede llevar un `>`: así se guardaron títulos antiguos), en
// cualquier orden y con cualquier espacio entre ellos.
const SESSION_RESULT = /^<mage-session-result\b((?:\s+[\w-]+="[^"]*")*)\s*>([\s\S]*)<\/mage-session-result>$/;
const ATTRIBUTE_PAIR = /([\w-]+)="([^"]*)"/g;

function sessionResultFrom(text: string): SystemWrapper {
  const match = SESSION_RESULT.exec(text);
  if (match === null) return PLAIN;
  const attributes = new Map([...(match[1] ?? '').matchAll(ATTRIBUTE_PAIR)].map((pair) => [pair[1] ?? '', pair[2] ?? ''] as const));
  const name = attributes.get('name')?.trim() ?? '';
  const conversationId = attributes.get('id')?.trim() ?? '';
  return { kind: 'mage-session-result', name, conversationId, body: (match[2] ?? '').trim() };
}

// El primer mensaje de una ejecución de tarea programada de Mage. `>` y `"` del nombre y la etiqueta de cierre del
// texto se neutralizan: `scheduledTaskFrom` lee el atributo con `[^>]*` y `"([^"]*)"`.
export function scheduledTaskMessage(input: { readonly name: string; readonly text: string }): string {
  const trimmed = input.name.trim();
  if (trimmed.length === 0) throw new Error(`Nombre vacío para el envoltorio de tarea programada: ${JSON.stringify(input.name)}`);
  const name = trimmed.replace(/"/g, '″').replace(/>/g, '›');
  const body = input.text.split(`</${SCHEDULED_TASK_TAG}>`).join(`</ ${SCHEDULED_TASK_TAG}>`);
  return `<${SCHEDULED_TASK_TAG} name="${name}">\n${body}\n</${SCHEDULED_TASK_TAG}>`;
}

// El mensaje que Mage entrega a la creadora con la respuesta de una de sus sesiones. Las comillas del
// título (`"` y `>`) y una etiqueta de cierre dentro de la respuesta se neutralizan: el envoltorio tiene que poder leerse siempre.
export function sessionResultMessage(input: { readonly title: string; readonly conversationId: string; readonly text: string }): string {
  if (input.conversationId.trim().length === 0) throw new Error(`conversationId vacio para el aviso de resultado: ${JSON.stringify(input.conversationId)}`);
  const title = input.title.replace(/"/g, '″').replace(/>/g, '›');
  const body = input.text.split(`</${SESSION_RESULT_TAG}>`).join(`</ ${SESSION_RESULT_TAG}>`);
  return `<${SESSION_RESULT_TAG} name="${title}" id="${input.conversationId}">\n${body}\n</${SESSION_RESULT_TAG}>`;
}

// El texto ENTERO es `<tag>…</tag>`.
function isWrapped(text: string, tag: string): boolean {
  return text.startsWith(`<${tag}>`) && text.endsWith(`</${tag}>`);
}

function innerOf(text: string, tag: string): string | null {
  return isWrapped(text, tag) ? text.slice(tag.length + 2, text.length - tag.length - 3) : null;
}

// Contenido de la PRIMERA `<tag>…</tag>` del texto; null si no esta o no cierra.
function firstTag(text: string, tag: string): string | null {
  const open = `<${tag}>`;
  const start = text.indexOf(open);
  if (start === -1) return null;
  const end = text.indexOf(`</${tag}>`, start + open.length);
  return end === -1 ? null : text.slice(start + open.length, end);
}
