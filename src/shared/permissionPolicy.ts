// Politica de respuesta automatica a los permisos. PURO, en shared: la aplica main antes de anunciar el permiso a los
// clientes (F2.4).

import type { PermissionDecision, PermissionRequest } from './events';
import { parseAskUserQuestion } from './askUserQuestion';

const SEGMENT_SEPARATORS = /&&|\|\||[;|\n]/;

// Comandos de git/gh que publican o reescriben historia: a un `Bash` que los toque no se le ofrece una regla persistente.
const GUARDED_COMMANDS: readonly (readonly string[])[] = [
  ['git', 'push'],
  ['git', 'commit'],
  ['gh', 'pr', 'create'],
];

// ¿Algún segmento del comando es uno de los comandos vigilados (`git push`, `git commit`, `gh pr create`)? A esos no
// se les ofrece «permitir en esta sesión» ni «siempre»: una regla de prefijo dejaría pasar después una variante forzada
// (`--force`, `--no-verify`...) que el usuario no llegaría a ver.
export function touchesPrTurnCommand(command: string): boolean {
  return command.split(SEGMENT_SEPARATORS).some((segment) => {
    const tokens = segment.trim().split(/\s+/).filter((token) => token.length > 0);
    return GUARDED_COMMANDS.some((guarded) => commandStart(tokens, guarded) >= 0);
  });
}

// --- Respuesta automatica a un permiso --------------------------------------
// Orden fijo: fuera del proyecto > regla «Permitir siempre» > preguntar (null). Una PREGUNTA no se auto-permite nunca:
// es un turno de palabra, no una autorizacion.
export type AutomaticAnswer = { readonly behavior: 'allow' };

export interface AutomaticAnswerContext {
  readonly alwaysAllowTools: readonly string[];
  readonly request: Pick<PermissionRequest, 'toolName' | 'input' | 'outsideProject'>;
}

export function automaticAnswer({ alwaysAllowTools, request }: AutomaticAnswerContext): AutomaticAnswer | null {
  if (request.outsideProject === true || parseAskUserQuestion(request.input) !== null) return null;
  const tool = request.toolName.trim();
  return tool.length > 0 && alwaysAllowTools.includes(tool) ? { behavior: 'allow' } : null;
}

// Decision que llega al motor por una respuesta automatica.
export function automaticDecision(answer: AutomaticAnswer): PermissionDecision {
  return { behavior: answer.behavior };
}

// Indice donde empieza el comando (`git push`, `gh pr create`), saltando `git -C <ruta>`/`-c k=v`.
function commandStart(tokens: readonly string[], command: readonly string[]): number {
  const head = tokens.indexOf(command[0]!);
  if (head < 0) return -1;
  let i = head + 1;
  while (tokens[i] === '-C' || tokens[i] === '-c') i += 2;
  const rest = command.slice(1);
  return rest.every((word, k) => tokens[i + k] === word) ? i - 1 : -1;
}
