import { join } from 'node:path';

// Carpeta del puente de instrucciones de agy: el GEMINI.md con los CLAUDE.md que agy no tiene como suyos, que viaja en
// `session/new.additionalDirectories`. agy guarda la RUTA en la conversacion y relee su GEMINI.md en cada turno, tambien
// tras `session/load` (medido en 1.5.25), asi que la carpeta vive con la conversacion: una por conversacion en userData
// (nunca en el temporal del sistema, que el SO limpia), reescrita al abrirla y antes de cada prompt, y borrada con ella.
// ver docs/arquitectura/motor.md#invariantes-y-trampas

export const AGY_BRIDGE_FILE = 'GEMINI.md';
// La clave acaba en un nombre de carpeta: nada de separadores, puntos ni unidades que la saquen de la raiz.
const KEY_PATTERN = /^[A-Za-z0-9-]{1,128}$/;
// Tope de la cadena de bifurcaciones: el estado es un fichero editable y un ciclo no puede colgar el lanzamiento.
const MAX_FORK_DEPTH = 64;

export interface AgyBridgeFolderFs {
  readonly readFile: (path: string) => string | null; // null = no existe
  readonly writeFile: (path: string, text: string) => void;
  readonly mkdir: (path: string) => void; // recursivo; no falla si ya existe
  readonly removeFile: (path: string) => void; // no falla si no existe
  readonly removeDir: (path: string) => void; // recursivo; no falla si no existe
  readonly listDirs: (path: string) => readonly string[]; // nombres; [] si la carpeta no existe
}

export interface AgyBridgeEntry {
  readonly conversationId: string;
  readonly key: string;
}

// La clave de la carpeta de cada conversacion (el indice de Mage) y de quien es bifurcacion cada una.
export interface AgyBridgeKeys {
  readonly keyOf: (conversationId: string) => string | null;
  readonly record: (conversationId: string, key: string) => void;
  readonly forkParentOf: (conversationId: string) => string | null;
  readonly entries: () => readonly AgyBridgeEntry[];
}

export interface AgyBridgeFolderDeps {
  readonly root: string;
  readonly fs: AgyBridgeFolderFs;
  readonly bridgeText: (cwd: string) => string | null; // null = nada que puentear
  readonly keys: AgyBridgeKeys;
  readonly newKey: () => string;
}

// `send`: agy aun no tiene la carpeta y hay que dársela en `additionalDirectories`.
export interface AgyBridgePlacement {
  readonly key: string;
  readonly directory: string;
  readonly send: boolean;
}

export function agyBridgeDirectory(root: string, key: string): string {
  if (!KEY_PATTERN.test(key)) throw new Error(`Clave de carpeta del puente de agy no valida: ${JSON.stringify(key)}`);
  return join(root, key);
}

// La carpeta de una conversacion al lanzarla (null = nueva), ya escrita. La nueva estrena clave, que se apunta tras su
// primer turno (agy no guarda la ruta de la carpeta hasta entonces, medido). Una bifurcacion comparte la de su
// original, que agy le hereda. Sin clave en ninguna (creada por una version anterior, con el puente en el temporal), la
// carpeta lleva el id de la conversacion y hay que mandarla: agy la añade a la que tenia guardada.
export function placeAgyBridge(deps: AgyBridgeFolderDeps, conversationId: string | null, cwd: string): AgyBridgePlacement {
  if (conversationId === null) {
    const key = deps.newKey();
    return { key, directory: refreshAgyBridge(deps, key, cwd), send: true };
  }
  const own = deps.keys.keyOf(conversationId);
  if (own !== null) return { key: own, directory: refreshAgyBridge(deps, own, cwd), send: false };
  const inherited = inheritedKey(deps.keys, conversationId);
  if (inherited !== null) {
    const directory = refreshAgyBridge(deps, inherited, cwd);
    deps.keys.record(conversationId, inherited);
    return { key: inherited, directory, send: false };
  }
  return { key: conversationId, directory: refreshAgyBridge(deps, conversationId, cwd), send: true };
}

// La clave de la original mas cercana que tenga una.
function inheritedKey(keys: AgyBridgeKeys, conversationId: string): string | null {
  const seen = new Set([conversationId]);
  let current = keys.forkParentOf(conversationId);
  for (let depth = 0; current !== null && depth < MAX_FORK_DEPTH && !seen.has(current); depth += 1) {
    const key = keys.keyOf(current);
    if (key !== null) return key;
    seen.add(current);
    current = keys.forkParentOf(current);
  }
  return null;
}

// Deja en la carpeta de la clave el GEMINI.md que toca para ese proyecto (o ninguno), solo si no es ya ese: deshace una
// edicion del agente y trae un CLAUDE.md cambiado. La carpeta existe siempre, aunque no haya nada que puentear.
export function refreshAgyBridge(deps: Pick<AgyBridgeFolderDeps, 'root' | 'fs' | 'bridgeText'>, key: string, cwd: string): string {
  const directory = agyBridgeDirectory(deps.root, key);
  const file = join(directory, AGY_BRIDGE_FILE);
  const text = deps.bridgeText(cwd);
  deps.fs.mkdir(directory);
  if (text === null) deps.fs.removeFile(file);
  else if (deps.fs.readFile(file) !== text) deps.fs.writeFile(file, text);
  return directory;
}

// Al borrar una conversacion, su carpeta; no si otra (una bifurcacion) la sigue usando. Va antes de olvidar su entrada.
export function removeAgyBridgeOf(deps: Pick<AgyBridgeFolderDeps, 'root' | 'fs' | 'keys'>, conversationId: string): void {
  const key = deps.keys.keyOf(conversationId);
  if (key === null) return;
  const shared = deps.keys.entries().some((entry) => entry.key === key && entry.conversationId !== conversationId);
  if (!shared) deps.fs.removeDir(agyBridgeDirectory(deps.root, key));
}

// Al arrancar, antes de lanzar ninguna sesion: fuera las carpetas que no son de ninguna conversacion que exista (borrada
// fuera de Mage, nueva que nunca tuvo un turno). Lo que no tiene forma de clave no lo puso Mage y no se toca.
export function sweepAgyBridges(deps: Pick<AgyBridgeFolderDeps, 'root' | 'fs' | 'keys'>, conversationExists: (conversationId: string) => boolean): readonly string[] {
  const live = new Set(deps.keys.entries().filter((entry) => conversationExists(entry.conversationId)).map((entry) => entry.key));
  const removed = deps.fs.listDirs(deps.root).filter((name) => KEY_PATTERN.test(name) && !live.has(name));
  for (const name of removed) deps.fs.removeDir(join(deps.root, name));
  return removed;
}
