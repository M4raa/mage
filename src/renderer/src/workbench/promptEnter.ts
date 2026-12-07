import type { TextState } from './promptEditing';

// Qué hace `Enter` en el prompt, como función PURA y fuera del componente.
//
// Vive aparte por una razón concreta: es el ÚNICO sitio donde equivocarse cuesta un TURNO REAL (si `Enter` envía
// cuando el usuario estaba escribiendo una lista, el mensaje se va a medias y gasta suscripción). Por eso la decisión
// no puede vivir dentro de un manejador de teclado (donde no se puede probar) y por eso la comprobación de GUI NO la
// mide pulsando Enter: sus casos de test son la red de seguridad.
//
// Reglas:
//   - Ítem de lista CON contenido   → continúa la lista.
//   - Ítem de lista VACÍO           → envía (y `continueListOnNewline` ya sabe borrar el marcador).
//   - Cualquier otra línea          → envía.
//   - DENTRO de una valla de código → no es una lista aunque lo parezca: se inserta salto de línea.

export type EnterAction = 'send' | 'continue-list' | 'newline';

// Marcador de lista al principio de la linea (viñeta o numerada), con su sangria. Mismo patron que
// `promptEditing.continueListOnNewline`, que es quien aplica el cambio.
const LIST_ITEM = /^(\s*)(?:([-*+])|(\d+)([.)]))\s+(.*)$/;
const FENCE = /^\s*```/;

export function enterAction(state: TextState): EnterAction {
  // Una seleccion que abarca texto no es "escribir en una linea": enviar es lo esperado (y es lo que
  // hacia el textarea de siempre).
  if (state.selectionStart !== state.selectionEnd) return 'send';
  const lines = state.value.split('\n');
  const cursorLine = lineIndexAt(state.value, state.selectionStart);
  // Dentro de una valla de codigo, `Enter` es un salto de linea y nunca un envio: una lista dentro de
  // ``` no es una lista, y enviar ahi manda el mensaje a medias.
  if (isInsideFence(lines, cursorLine)) return 'newline';
  const match = LIST_ITEM.exec(lines[cursorLine] ?? '');
  if (match === null) return 'send';
  const content = match[5] ?? '';
  return content.trim().length === 0 ? 'send' : 'continue-list';
}

// Indice (0-based) de la linea donde cae `offset`.
function lineIndexAt(value: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset && i < value.length; i += 1) {
    if (value[i] === '\n') line += 1;
  }
  return line;
}

// ¿Esta la linea `index` dentro de una valla ABIERTA? Se cuenta cuantas vallas hay por encima: impar =
// dentro. Tolerante con la valla sin cerrar, igual que el parser del chat.
function isInsideFence(lines: readonly string[], index: number): boolean {
  let fences = 0;
  for (let i = 0; i < index; i += 1) {
    if (FENCE.test(lines[i] ?? '')) fences += 1;
  }
  return fences % 2 === 1;
}
