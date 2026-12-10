import type { DocumentRef, ImageAttachment } from '@shared/ipc';
import type { MentionCandidate, MentionKind, MentionResolution } from '@shared/mentions';
import { planDelivery, type DeliveryPlan } from '@shared/mentionDelivery';
import { rankPaths } from '@shared/rankPaths';
import type { CreatedFile } from './createdFilesView';

// Menciones @ en el borrador. Todo puro: la caja de texto y el popover solo llaman aqui.

const WHITESPACE = /\s/;
const WINDOWS_DRIVE = /^[a-zA-Z]:/;
const TRAILING_SLASHES = /\/+$/;

export interface MentionQuery {
  readonly start: number;
  readonly query: string;
}

const isSpace = (char: string): boolean => WHITESPACE.test(char);

// Hay mencion en curso si, retrocediendo desde el cursor, se llega a un `@` sin pasar por espacio, y ese
// `@` esta al principio o va precedido de espacio (un `a@b` es un correo, no una mencion).
export function mentionQueryAt(text: string, cursor: number): MentionQuery | null {
  const end = Math.min(Math.max(cursor, 0), text.length);
  for (let i = end - 1; i >= 0; i -= 1) {
    const char = text.charAt(i);
    if (isSpace(char)) return null;
    if (char === '@') return i === 0 || isSpace(text.charAt(i - 1)) ? { start: i, query: text.slice(i + 1, end) } : null;
  }
  return null;
}

export const mentionToken = (relPath: string): string => `@${relPath}`;

// Sustituye `@query` por `@relPath ` (con espacio) y deja el cursor tras el espacio.
export function insertMention(text: string, at: MentionQuery, relPath: string): { readonly text: string; readonly cursor: number } {
  const token = `${mentionToken(relPath)} `;
  const before = text.slice(0, at.start);
  const after = text.slice(at.start + 1 + at.query.length);
  return { text: `${before}${token}${after}`, cursor: before.length + token.length };
}

export interface TextSpan {
  readonly from: number;
  readonly to: number;
}

// Cada token `@ruta` completo: delimitado por espacio o extremo de texto por los dos lados (`@src/a` no es parte de
// `@src/ab`). Es la única regla de qué cuenta como mención en el texto: la usan la ficha y el resaltado del input.
export function mentionTokenSpans(text: string, relPath: string): readonly TextSpan[] {
  const token = mentionToken(relPath);
  const spans: TextSpan[] = [];
  for (let from = text.indexOf(token); from >= 0; from = text.indexOf(token, from + 1)) {
    const endIndex = from + token.length;
    const startsOk = from === 0 || isSpace(text.charAt(from - 1));
    const endsOk = endIndex === text.length || isSpace(text.charAt(endIndex));
    if (startsOk && endsOk) spans.push({ from, to: endIndex });
  }
  return spans;
}

// Indice del primer token `@ruta` completo. -1 si no esta.
function findToken(text: string, relPath: string): number {
  return mentionTokenSpans(text, relPath)[0]?.from ?? -1;
}

// Donde está el token `@ruta` completo (desde su `@` hasta su último carácter), o null si no está.
export function mentionTokenSpan(text: string, relPath: string): TextSpan | null {
  return mentionTokenSpans(text, relPath)[0] ?? null;
}

// Misma referencia si no cambia nada (evita un set de store por cada tecla).
export function reconcileMentions(text: string, mentions: readonly MentionCandidate[]): readonly MentionCandidate[] {
  const kept = mentions.filter((mention) => findToken(text, mention.relPath) >= 0);
  return kept.length === mentions.length ? mentions : kept;
}

// Las fichas viven fuera del historial del editor: cuando deshacer o rehacer devuelve al texto el token de una mención ya
// elegida en este borrador (`known`), su ficha vuelve con él. Sin duplicar por `absPath`, en el orden de su token en el
// texto, y la misma referencia si no vuelve ninguna.
export function restoreMentions(text: string, mentions: readonly MentionCandidate[], known: readonly MentionCandidate[]): readonly MentionCandidate[] {
  const present = new Set(mentions.map((mention) => mention.absPath));
  const returned = new Map<string, MentionCandidate>();
  for (const mention of known) {
    if (present.has(mention.absPath) || returned.has(mention.absPath) || findToken(text, mention.relPath) < 0) continue;
    returned.set(mention.absPath, mention);
  }
  if (returned.size === 0) return mentions;
  const all = [...mentions, ...returned.values()];
  const position = new Map(all.map((mention) => [mention.absPath, findToken(text, mention.relPath)] as const));
  return all.sort((a, b) => (position.get(a.absPath) ?? 0) - (position.get(b.absPath) ?? 0));
}

// Quita el token y un espacio pegado detras si lo hay.
export function removeMentionToken(text: string, relPath: string): string {
  const from = findToken(text, relPath);
  if (from < 0) return text;
  const endIndex = from + mentionToken(relPath).length;
  const cut = text.charAt(endIndex) === ' ' ? endIndex + 1 : endIndex;
  return `${text.slice(0, from)}${text.slice(cut)}`;
}

export function addMention(mentions: readonly MentionCandidate[], candidate: MentionCandidate): readonly MentionCandidate[] {
  return mentions.some((mention) => mention.absPath === candidate.absPath) ? mentions : [...mentions, candidate];
}

const toSlashes = (path: string): string => path.replaceAll('\\', '/');

// Rutas relativas (con `/`) de los ficheros no fallidos que estan dentro de `cwd`. Sin distinguir
// mayusculas solo cuando `cwd` empieza por letra de unidad (Windows).
export function conversationMatches(files: readonly CreatedFile[], cwd: string, query: string, limit: number): readonly string[] {
  const fold = WINDOWS_DRIVE.test(cwd);
  const norm = (path: string): string => (fold ? toSlashes(path).toLowerCase() : toSlashes(path));
  const prefix = `${norm(cwd).replace(TRAILING_SLASHES, '')}/`;
  const relPaths: string[] = [];
  for (const file of files) {
    if (file.failed) continue;
    const full = toSlashes(file.path);
    if (norm(full).startsWith(prefix)) relPaths.push(full.slice(prefix.length));
  }
  return rankPaths(relPaths, query, limit);
}

export const chipDelivery = (kind: MentionKind, bytes: number, provider: string): DeliveryPlan => planDelivery(kind, bytes, provider);

export type MentionSection = 'conversation' | 'files';

// Una fila del popover. `candidate` es null para un fichero de la conversacion que el indice de main no
// devolvio: antes de mencionarlo hay que pedirle su clase y tamano (busqueda por su ruta exacta).
export interface MentionRow {
  readonly relPath: string;
  readonly section: MentionSection;
  readonly candidate: MentionCandidate | null;
}

// Primero «En esta conversacion», despues «Ficheros» sin repetir lo ya listado arriba. Indexado en `Map`.
export function mentionRows(conversationPaths: readonly string[], candidates: readonly MentionCandidate[]): readonly MentionRow[] {
  const byRelPath = new Map(candidates.map((candidate) => [candidate.relPath, candidate] as const));
  const seen = new Set(conversationPaths);
  const conversation = conversationPaths.map((relPath): MentionRow => ({ relPath, section: 'conversation', candidate: byRelPath.get(relPath) ?? null }));
  const files = candidates.filter((candidate) => !seen.has(candidate.relPath)).map((candidate): MentionRow => ({ relPath: candidate.relPath, section: 'files', candidate }));
  return [...conversation, ...files];
}

export type MentionFailure = 'missing' | 'outsideFolder';

// Las menciones que impiden enviar (el fichero ya no existe o esta fuera de la carpeta), por `relPath`.
export function failedMentions(resolution: MentionResolution): ReadonlyMap<string, MentionFailure> {
  const failed = new Map<string, MentionFailure>();
  for (const { relPath, outcome } of resolution.outcomes) {
    if (outcome === 'missing' || outcome === 'outsideFolder') failed.set(relPath, outcome);
  }
  return failed;
}

// Lo que sale hacia main al enviar: texto, imagenes (base64) y documentos por ruta (main los lee del disco).
export interface OutgoingMessage {
  readonly text: string;
  readonly attachments: readonly ImageAttachment[];
  readonly documents: readonly DocumentRef[];
}

// Lo que sale hacia el modelo: el texto del usuario + lo que main anade, sus imagenes + las de las menciones, y sus
// documentos + los de las menciones (PDF y Office, por su ruta real).
export function applyResolution(message: OutgoingMessage, resolution: MentionResolution): OutgoingMessage {
  return {
    text: `${message.text}${resolution.text}`,
    attachments: [...message.attachments, ...resolution.attachments],
    documents: [...message.documents, ...resolution.documents],
  };
}
