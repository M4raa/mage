import type { DiffLine } from './diffLines';
import { touchesOf } from './planReferences';
import type { Block } from './types';

// Tope de líneas que la ficha enseña desplegada; lo que pasa se corta y se avisa (`truncated`). Los contadores cuentan todo.
export const MAX_CARD_DIFF_LINES = 2000;

// Ficha de un fichero creado o editado por el agente principal, en el hilo. La última escritura de la herramienta manda.
// `diff` es lo que se despliega: el de la herramienta (Edit, apply_patch) o, en un Write, el contenido entero como líneas
// añadidas; `null` si la herramienta no dijo qué escribió (la ficha no se despliega y solo abre Ficheros).
export interface FileCardView {
  readonly path: string;
  readonly name: string;
  readonly action: 'created' | 'edited';
  readonly diff: readonly DiffLine[] | null;
  readonly added: number;
  readonly removed: number;
  readonly truncated: boolean;
}

type ToolBlock = Extract<Block, { kind: 'tool' }>;

// Un Write trae el contenido como líneas; el último `''` es el salto de línea final, no una línea más.
function contentAsAdditions(content: readonly string[]): readonly DiffLine[] {
  const lines = content.at(-1) === '' ? content.slice(0, -1) : content;
  return lines.map((text, index) => ({ sign: '+', text, oldLine: null, newLine: index + 1 }));
}

function diffOf(block: ToolBlock): readonly DiffLine[] | null {
  // `!= null`: un bloque inyectado puede no traer el campo.
  if (block.diff != null && block.diff.length > 0) return block.diff;
  const additions = block.writtenContent != null ? contentAsAdditions(block.writtenContent) : [];
  return additions.length > 0 ? additions : null;
}

function countSign(lines: readonly DiffLine[], sign: DiffLine['sign']): number {
  return lines.filter((line) => line.sign === sign).length;
}

export function fileCardFrom(block: Block): FileCardView | null {
  if (block.kind !== 'tool' || block.isError || block.parentToolUseId !== null) return null;
  const writes = touchesOf(block).filter((touch) => touch.action !== 'read');
  const last = writes[writes.length - 1];
  if (last === undefined || last.action === 'read') return null;
  const cut = Math.max(last.path.lastIndexOf('/'), last.path.lastIndexOf('\\'));
  const full = diffOf(block);
  const truncated = full !== null && full.length > MAX_CARD_DIFF_LINES;
  return {
    path: last.path,
    name: last.path.slice(cut + 1),
    action: last.action,
    diff: truncated ? full.slice(0, MAX_CARD_DIFF_LINES) : full,
    added: full === null ? 0 : countSign(full, '+'),
    removed: full === null ? 0 : countSign(full, '-'),
    truncated,
  };
}
