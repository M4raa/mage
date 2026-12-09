// ¿Existe la línea `line` (1-based) en `text`? Cuenta como el visor las pinta: se parte por `\n`, así que un texto vacío
// tiene una línea y uno que acaba en salto tiene una última vacía.
export function lineExists(text: string, line: number): boolean {
  if (!Number.isInteger(line) || line < 1) return false;
  return line <= text.split('\n').length;
}
