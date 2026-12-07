import { join } from 'node:path';
import type { ConversationSummary, LightCopyOrigin } from '@shared/conversations';
import { deriveConversationMeta, type ConversationMeta } from './conversationMeta';

// Lista las conversaciones en disco de una cuenta para el historial del lateral (`<cuenta>/projects`), con FS inyectado.
// Lectura tolerante por fichero (un .jsonl corrupto o desaparecido no aborta la lista) y sin leer el contenido completo:
// un prefijo basta para cwd y titulo.

const JSONL_EXT = '.jsonl';
const PREFIX_BYTES = 64 * 1024; // prefijo por fichero para derivar cwd/titulo (cwd y 1er prompt van arriba)
// Cola por fichero: el CLI re-añade `custom-title` y `ai-title` al final y vale el ultimo (medido: en 60 de 267
// transcripciones el `custom-title` estaba mas alla de la cabeza).
const SUFFIX_BYTES = 64 * 1024;
const MAX_CONVERSATIONS = 300; // tope del payload: las mas recientes (evita listas gigantes)

// Añade a cada conversación la última cuenta con la que se usó (la sabe el índice de Mage, no el disco).
// Sin dato, el objeto queda igual.
export function withLastAccount(
  items: readonly ConversationSummary[],
  accountOf: (sessionId: string) => string | undefined,
): ConversationSummary[] {
  return items.map((item) => {
    const lastAccountId = accountOf(item.sessionId);
    return lastAccountId === undefined ? item : { ...item, lastAccountId };
  });
}

// Añade la cuenta dueña de las conversaciones creadas fuera de la ventana (la sabe el índice de Mage). Sin dato, igual.
export function withHostOwner(
  items: readonly ConversationSummary[],
  ownerOf: (sessionId: string) => string | undefined,
): ConversationSummary[] {
  return items.map((item) => {
    const hostOwnerAccountId = ownerOf(item.sessionId);
    return hostOwnerAccountId === undefined ? item : { ...item, hostOwnerAccountId };
  });
}

// Añade la conversación que creó a cada una por delegación (la sabe el índice de Mage). Sin dato, el objeto queda igual.
export function withCreator(
  items: readonly ConversationSummary[],
  creatorOf: (sessionId: string) => string | undefined,
): ConversationSummary[] {
  return items.map((item) => {
    const createdByConversationId = creatorOf(item.sessionId);
    return createdByConversationId === undefined ? item : { ...item, createdByConversationId };
  });
}

// «Programada» por Mage, sea cual sea el proveedor: la conversación la creó una tarea suya, según su índice, y lleva el
// id de esa tarea. La que ya lo era por su transcripción (una tarea de Claude Desktop) y no está en el índice sigue igual.
export function withScheduledTaskRun(
  items: readonly ConversationSummary[],
  taskOf: (sessionId: string) => string | undefined,
): ConversationSummary[] {
  return items.map((item) => {
    const createdByTaskId = taskOf(item.sessionId);
    return createdByTaskId === undefined ? item : { ...item, isScheduled: true, createdByTaskId };
  });
}

// Copia ligera de otra conversación, según el índice de Mage. Sin dato, el objeto queda igual.
export function withLightCopy(
  items: readonly ConversationSummary[],
  originOf: (sessionId: string) => LightCopyOrigin | undefined,
): ConversationSummary[] {
  return items.map((item) => {
    const lightCopyOf = originOf(item.sessionId);
    return lightCopyOf === undefined ? item : { ...item, lightCopyOf };
  });
}

export interface ConversationsDeps {
  readonly exists: (path: string) => boolean;
  readonly listDir: (path: string) => string[];
  readonly isDirectory: (path: string) => boolean;
  // Un solo stat para mtime y tamaño.
  readonly statFile: (path: string) => { readonly mtimeMs: number; readonly sizeBytes: number };
  readonly readPrefix: (path: string, maxBytes: number) => string;
  // Los ULTIMOS `maxBytes` del fichero (todo el fichero si es mas pequeño).
  readonly readSuffix: (path: string, maxBytes: number) => string;
  // `projects/` del runtime propio de Mage, que no es de ninguna cuenta: sus conversaciones salen en el historial de todas, como las compartidas.
  readonly runtimeProjectsDir?: () => string;
}

// Lo derivado de un fichero, valido mientras no cambien su mtime ni su tamaño.
interface CachedMeta {
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly meta: ConversationMeta;
}

interface Root {
  readonly projectsDir: string;
  readonly configDir: string; // la cuenta que lista
}

export class ConversationsService {
  // Cache por ruta: el sondeo del historial (cada 30 s) releia 64+64 KB de cada transcripcion en main (160–190 ms con
  // ~300 ficheros, medido); con ella un fichero sin cambios cuesta un `stat` (~10 ms la lista entera). No se purgan las
  // rutas borradas: son unos cientos de bytes por conversacion.
  private readonly metaCache = new Map<string, CachedMeta>();

  constructor(private readonly deps: ConversationsDeps) {}

  // Devuelve las conversaciones de la cuenta, mas recientes primero, acotadas.
  listConversations(accountDir: string): ConversationSummary[] {
    const dir = accountDir.trim();
    if (dir.length === 0) {
      throw new Error(`accountDir vacio al listar conversaciones: ${JSON.stringify(accountDir)}`);
    }
    const roots: readonly Root[] = [
      { projectsDir: join(dir, 'projects'), configDir: dir },
      // `configDir` es la CUENTA que lista, no la raiz del runtime: la pestaña reabierta sigue bajo esa
      // cuenta y main encuentra el fichero por su id (`conversationTranscriptPath`).
      ...(this.deps.runtimeProjectsDir === undefined ? [] : [{ projectsDir: this.deps.runtimeProjectsDir(), configDir: dir }]),
    ];
    const all = roots.flatMap((root) => this.listRoot(root));
    all.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return all.slice(0, MAX_CONVERSATIONS);
  }

  private listRoot(root: Root): ConversationSummary[] {
    if (!this.deps.exists(root.projectsDir)) return [];
    const result: ConversationSummary[] = [];
    for (const folder of this.deps.listDir(root.projectsDir)) {
      const folderPath = join(root.projectsDir, folder);
      if (!this.deps.isDirectory(folderPath)) continue;
      for (const file of this.deps.listDir(folderPath)) {
        if (!file.endsWith(JSONL_EXT)) continue; // subcarpeta <sessionId>/ (subagentes) -> se ignora
        const summary = this.describeFile(join(folderPath, file), file, root);
        if (summary !== null) result.push(summary);
      }
    }
    return result;
  }

  // Describe un .jsonl; null si el fichero desaparece/es ilegible entre el listado y la lectura, o si
  // no tiene ningun mensaje real del usuario.
  private describeFile(path: string, file: string, root: Root): ConversationSummary | null {
    const sessionId = file.slice(0, -JSONL_EXT.length);
    try {
      // UN solo `stat` para las dos cosas que se leen del fichero: cuando se modifico y cuanto pesa.
      const stat = this.deps.statFile(path);
      const meta = this.readMeta(path, stat);
      // Sin ningun mensaje real del usuario, la conversacion no existe para el historial. Solo se
      // decide si cabeza y cola cubren el fichero ENTERO: en uno mayor, el primer mensaje podria estar
      // en medio y esconderlo borraria del historial una conversacion de verdad.
      if (!meta.hasUserMessage && stat.sizeBytes <= PREFIX_BYTES + SUFFIX_BYTES) return null;
      return {
        sessionId,
        configDir: root.configDir,
        cwd: meta.cwd,
        title: meta.title.length > 0 ? meta.title : sessionId,
        updatedAtMs: stat.mtimeMs,
        sizeBytes: stat.sizeBytes,
        isScheduled: meta.isScheduled,
      };
    } catch {
      return null;
    }
  }

  // Meta del fichero: de la cache si mtime y tamaño no cambiaron; si no, se lee cabeza (y cola).
  private readMeta(path: string, stat: { readonly mtimeMs: number; readonly sizeBytes: number }): ConversationMeta {
    const cached = this.metaCache.get(path);
    if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.sizeBytes) return cached.meta;
    const head = this.deps.readPrefix(path, PREFIX_BYTES).split(/\r?\n/);
    // Un fichero que cabe entero en la cabeza no necesita cola (y leerla seria leerlo dos veces).
    const tail = stat.sizeBytes > PREFIX_BYTES ? this.deps.readSuffix(path, SUFFIX_BYTES).split(/\r?\n/) : [];
    const meta = deriveConversationMeta(head, tail);
    this.metaCache.set(path, { mtimeMs: stat.mtimeMs, sizeBytes: stat.sizeBytes, meta });
    return meta;
  }
}
