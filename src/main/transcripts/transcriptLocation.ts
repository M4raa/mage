import type { TranscriptLocationParams } from '@shared/ipc';

// Dónde guarda cada proveedor una conversación: Claude y el runtime propio en un .jsonl (la cuenta primero y, si no,
// el del runtime), Codex en su rollout y agy en su base SQLite. Solo rutas que EXISTEN: una conversación nueva aún no
// tiene fichero y se devuelve null. Las dependencias llegan inyectadas para probarla sin disco ni Electron.
export interface TranscriptLocationDeps {
  readonly exists: (path: string) => boolean;
  // Candidatas de Claude y del runtime, en el orden en que se buscan.
  readonly claudeTranscriptPaths: (accountDir: string, cwd: string, sessionId: string) => readonly string[];
  // La lista blanca de la lectura de transcripciones: nunca se devuelve una ruta fuera de ella.
  readonly isAllowedTranscriptPath: (path: string) => boolean;
  readonly codexHomeOf: (accountDir: string) => string | null;
  readonly findCodexRollout: (home: string, sessionId: string) => string | null;
  readonly agyProfileOf: (accountDir: string) => string | null;
  readonly findAgyDb: (profile: string, accountDir: string, sessionId: string) => string | null;
}

export function transcriptLocation(params: TranscriptLocationParams, deps: TranscriptLocationDeps): string | null {
  if (typeof params.sessionId !== 'string' || params.sessionId.trim().length === 0) {
    throw new Error(`Id de conversación no válido para localizar su fichero: ${JSON.stringify(params.sessionId)}`);
  }
  if (params.provider === 'codex') return codexLocation(params, deps);
  if (params.provider === 'agy') return agyLocation(params, deps);
  return claudeLocation(params, deps);
}

function claudeLocation(params: TranscriptLocationParams, deps: TranscriptLocationDeps): string | null {
  const found = deps.claudeTranscriptPaths(params.accountDir, params.cwd, params.sessionId).find((path) => deps.exists(path));
  if (found === undefined) return null;
  if (!deps.isAllowedTranscriptPath(found)) throw new Error(`Ruta de transcripción no permitida: ${found}`);
  return found;
}

function codexLocation(params: TranscriptLocationParams, deps: TranscriptLocationDeps): string | null {
  const home = deps.codexHomeOf(params.accountDir);
  if (home === null) throw new Error(`Cuenta de Codex no válida para localizar una conversación: ${params.accountDir}`);
  return deps.findCodexRollout(home, params.sessionId);
}

function agyLocation(params: TranscriptLocationParams, deps: TranscriptLocationDeps): string | null {
  const profile = deps.agyProfileOf(params.accountDir);
  if (profile === null) throw new Error(`Cuenta de agy no válida para localizar una conversación: ${params.accountDir}`);
  return deps.findAgyDb(profile, params.accountDir, params.sessionId);
}
