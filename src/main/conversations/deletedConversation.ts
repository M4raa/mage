import { basename, isAbsolute, relative } from 'node:path';
import type { RewindStateStore } from './rewindStateStore';

// Lo que Mage guarda de una conversación borrada, sea del proveedor que sea: su entrada del índice (sin esto el
// fichero crece para siempre), su catálogo de PR, sus pensamientos (si no, queda un `.jsonl` huérfano) y su estado del
// rewind (corte pendiente, fork, copia y keep-alive).
export interface DeletedConversationDeps {
  readonly index: { forgetConversation(sessionId: string): void };
  readonly prCatalog: { forgetConversation(sessionId: string): void };
  readonly thinking: { forget(sessionId: string): void };
  readonly rewindState: Pick<RewindStateStore, 'forgetThread'>;
}

export function forgetDeletedConversation(deps: DeletedConversationDeps, sessionId: string): void {
  deps.index.forgetConversation(sessionId);
  deps.prCatalog.forgetConversation(sessionId);
  deps.thinking.forget(sessionId);
  deps.rewindState.forgetThread(sessionId);
}

export interface LightCopyTranscriptDeps {
  readonly lightCopyOf: (sessionId: string) => { readonly transcriptPath: string } | undefined;
  readonly lightCopiesDir: string;
  readonly removeFile: (path: string) => void;
  readonly log: (level: 'warn', message: string) => void;
}

// Una copia ligera guarda su transcripción entera en `light-copies/`; al borrar la copia se borra ese fichero y nada más.
// Va ANTES de olvidar la conversación (la ruta sale de su entrada del índice). El índice es un fichero editable, así que
// solo se borra un fichero que cuelga directamente de la carpeta de copias. Un fallo avisa al log y no impide el borrado.
export function removeLightCopyTranscript(deps: LightCopyTranscriptDeps, sessionId: string): void {
  const origin = deps.lightCopyOf(sessionId);
  if (origin === undefined) return;
  const path = origin.transcriptPath;
  if (!isDirectChild(deps.lightCopiesDir, path)) {
    deps.log('warn', `No se borra la transcripción de la copia ligera ${sessionId}: ${path} no está en ${deps.lightCopiesDir}`);
    return;
  }
  try {
    deps.removeFile(path);
  } catch (error) {
    deps.log('warn', `No se pudo borrar la transcripción de la copia ligera ${sessionId} (${path}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isDirectChild(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel.length > 0 && basename(rel) === rel && rel !== '..' && !isAbsolute(rel);
}

// Tras migrar, el origen ya no existe y se olvida lo que Mage guardaba de él. Salvo que la conversación
// conserve el id (una copia de Codex entre cuentas): entonces lo guardado sigue siendo suyo.
export function forgetMigratedSource(deps: DeletedConversationDeps, sourceSessionId: string, writtenSessionId: string): void {
  if (writtenSessionId === sourceSessionId) return;
  forgetDeletedConversation(deps, sourceSessionId);
}
