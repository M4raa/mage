// Parseo PURO de la salida de git (P-026 3.5). Todo con `-z`: los campos van separados por NUL, asi que
// una ruta con espacios, tabuladores o saltos de linea no rompe nada. Tolerante a lo que no entiende
// (una linea desconocida se salta), estricto con los numeros (un contador que no es entero lanza).

import { posix, win32 } from 'node:path';
import { z } from 'zod';
import type { GitChangeKind, GitChangedFile, GitCommit, GitDiffHunk, GitFileDiffMode, GitLocalBranch, LineDelta } from '@shared/git';
import { foreignText, localized, type LocalizedText } from '@shared/i18n/localizedText';

export interface GitStatusSummary {
  readonly branch: string | null;
  readonly detached: boolean;
  readonly oid: string | null; // null en un repo sin commits (`(initial)`)
  readonly upstream: string | null;
  readonly upstreamGone: boolean; // upstream configurado sin `branch.ab`: ya no existe en el remoto
  readonly ahead: number;
  readonly behind: number;
  readonly changed: number; // entradas `1`, `2` y `u` (seguidos con cambios o en conflicto)
  readonly untracked: number;
}

export interface GitDiffSummary {
  readonly added: number;
  readonly removed: number;
  readonly files: number;
  readonly binaryFiles: number;
}

const NUL = '\u0000';

type MutableStatus = { -readonly [K in keyof GitStatusSummary]: GitStatusSummary[K] };

// `git status --porcelain=v2 --branch -z`: cabeceras `# branch.*` y una entrada por fichero. Una
// entrada `2` (renombrado/copiado) trae DETRAS un campo extra con la ruta de origen, que se salta.
export function parseStatusV2(stdout: string): GitStatusSummary {
  const fields = stdout.split(NUL);
  const acc: MutableStatus = { branch: null, detached: false, oid: null, upstream: null, upstreamGone: false, ahead: 0, behind: 0, changed: 0, untracked: 0 };
  let sawAheadBehind = false;
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? '';
    if (field.startsWith('# ')) sawAheadBehind = applyHeader(acc, field.slice(2)) || sawAheadBehind;
    else if (field.startsWith('1 ') || field.startsWith('u ')) acc.changed += 1;
    else if (field.startsWith('2 ')) {
      acc.changed += 1;
      i += 1; // ruta de origen del renombrado
    } else if (field.startsWith('? ')) acc.untracked += 1;
  }
  // Medido: tras `fetch --prune`, un upstream borrado en el remoto sale con `branch.upstream` y SIN `branch.ab`.
  acc.upstreamGone = acc.upstream !== null && !sawAheadBehind;
  return acc;
}

// Aplica una cabecera `# branch.*`; devuelve true si era `branch.ab`.
function applyHeader(acc: MutableStatus, header: string): boolean {
  const space = header.indexOf(' ');
  if (space < 0) return false;
  const key = header.slice(0, space);
  const value = header.slice(space + 1);
  if (key === 'branch.oid') acc.oid = value === '(initial)' ? null : value;
  else if (key === 'branch.head') {
    acc.detached = value === '(detached)';
    acc.branch = acc.detached ? null : value;
  } else if (key === 'branch.upstream') acc.upstream = value;
  else if (key === 'branch.ab') [acc.ahead, acc.behind] = parseAheadBehind(value);
  return key === 'branch.ab';
}

// Tope de ficheros que viaja por el IPC: una carpeta sin ignorar puede traer miles.
export const MAX_CHANGED_FILES = 500;

// Cabecera de una entrada de fichero del `status --porcelain=v2`: su tipo y el par XY (índice, árbol).
export interface StatusEntryHead {
  readonly tag: '1' | '2' | 'u' | '?';
  readonly xy: string;
}

// La ruta es el ÚLTIMO campo y puede llevar espacios, así que se salta un número fijo de campos antes: tras el
// XY, 6 en una entrada `1`, 7 en una `2` (lleva además el score) y 8 en una `u` (conflicto).
const ENTRY_PATTERNS: Readonly<Record<'1' | '2' | 'u', RegExp>> = {
  '1': /^1 (\S\S) (?:\S+ ){6}(.*)$/s,
  '2': /^2 (\S\S) (?:\S+ ){7}(.*)$/s,
  u: /^u (\S\S) (?:\S+ ){8}(.*)$/s,
};

function readStatusEntry(field: string): (StatusEntryHead & { readonly path: string }) | null {
  if (field.startsWith('? ')) return { tag: '?', xy: '??', path: field.slice(2) };
  const tag = field[0];
  if (tag !== '1' && tag !== '2' && tag !== 'u') return null;
  const match = ENTRY_PATTERNS[tag].exec(field);
  return match === null ? null : { tag, xy: match[1]!, path: match[2]! };
}

const KIND_BY_LETTER: Readonly<Record<string, GitChangeKind>> = {
  M: 'modified',
  T: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'renamed',
};

// Una sola categoría por fichero para la interfaz: conflicto y sin seguir mandan; si no, la letra del árbol de
// trabajo (Y) gana a la del índice (X); un código que no se conoce se enseña como modificado.
export function changeKindOf(entry: StatusEntryHead): GitChangeKind {
  if (entry.tag === 'u') return 'conflict';
  if (entry.tag === '?') return 'untracked';
  const [index = '.', tree = '.'] = entry.xy;
  return KIND_BY_LETTER[tree !== '.' ? tree : index] ?? 'modified';
}

// Los ficheros del MISMO `status --porcelain=v2 --branch -z` que lee `parseStatusV2`. Una entrada `2` trae
// DETRÁS la ruta de origen. Con más de `cap` entradas corta y avisa.
export function parseStatusEntries(stdout: string, cap: number): { readonly files: readonly GitChangedFile[]; readonly truncated: boolean } {
  const fields = stdout.split(NUL);
  const files: GitChangedFile[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const entry = readStatusEntry(fields[i] ?? '');
    if (entry === null) continue;
    const origPath = entry.tag === '2' ? (fields[i + 1] ?? null) : null;
    if (entry.tag === '2') i += 1;
    if (files.length >= cap) return { files, truncated: true };
    files.push({ path: entry.path, origPath, kind: changeKindOf(entry) });
  }
  return { files, truncated: false };
}

// `+3 -1` → [3, 1].
function parseAheadBehind(value: string): [number, number] {
  const match = /^\+(\d+) -(\d+)$/.exec(value);
  if (match === null) throw new Error(`branch.ab con formato inesperado: "${value}"`);
  return [Number(match[1]), Number(match[2])];
}

// `git diff --numstat -z HEAD`: `añadidas\tborradas\truta` por fichero; un binario trae `-\t-`; un
// renombrado deja la ruta VACIA y la mandan los dos campos siguientes (origen y destino).
export function parseNumstat(stdout: string): GitDiffSummary {
  let added = 0;
  let removed = 0;
  let binaryFiles = 0;
  const entries = scanNumstat(stdout);
  for (const entry of entries) {
    if (entry.delta === null) binaryFiles += 1;
    else {
      added += entry.delta.added;
      removed += entry.delta.removed;
    }
  }
  return { added, removed, files: entries.length, binaryFiles };
}

// Lo mismo, por fichero: la clave es la ruta (la NUEVA en un renombrado) y los binarios no entran.
export function parseNumstatFiles(stdout: string): ReadonlyMap<string, LineDelta> {
  const byPath = new Map<string, LineDelta>();
  for (const entry of scanNumstat(stdout)) {
    if (entry.delta !== null) byPath.set(entry.path, entry.delta);
  }
  return byPath;
}

interface NumstatEntry {
  readonly path: string;
  readonly delta: LineDelta | null; // null en un binario
}

function scanNumstat(stdout: string): readonly NumstatEntry[] {
  const fields = stdout.split(NUL);
  const entries: NumstatEntry[] = [];
  for (let i = 0; i < fields.length; i += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(fields[i] ?? '');
    if (match === null) continue;
    let path = match[3] ?? '';
    if (path === '') {
      path = fields[i + 2] ?? '';
      i += 2;
    }
    const binary = match[1] === '-' || match[2] === '-';
    entries.push({ path, delta: binary ? null : { added: Number(match[1]), removed: Number(match[2]) } });
  }
  return entries;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const NO_NEWLINE_MARKER = '\\';

// `git diff --no-color` de un fichero → sus hunks. Lo que va antes del primer `@@` (cabeceras `diff --git`, `index`,
// `---`, `+++`) se salta. Un hunk dura lo que dicen sus contadores, no hasta el siguiente `---`: una línea borrada que
// empiece por `-- ` es una línea, no una cabecera. `\ No newline at end of file` no es una línea. Un `\r` final (fichero
// con CRLF) se quita: la vista no lo pinta.
export function parseUnifiedDiff(stdout: string): readonly GitDiffHunk[] {
  const lines = stdout.split('\n');
  const hunks: GitDiffHunk[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = HUNK_HEADER.exec(lines[i] ?? '');
    if (header === null) continue;
    const hunk = readHunk(header, lines, i + 1);
    hunks.push(hunk.value);
    i = hunk.next - 1;
  }
  return hunks;
}

function readHunk(header: RegExpExecArray, lines: readonly string[], from: number): { readonly value: GitDiffHunk; readonly next: number } {
  const oldLines = header[2] === undefined ? 1 : Number(header[2]);
  const newLines = header[4] === undefined ? 1 : Number(header[4]);
  let oldLeft = oldLines;
  let newLeft = newLines;
  const body: string[] = [];
  let next = from;
  while (next < lines.length && (oldLeft > 0 || newLeft > 0)) {
    const raw = (lines[next] ?? '').replace(/\r$/, '');
    next += 1;
    if (raw.startsWith(NO_NEWLINE_MARKER)) continue;
    const sign = raw.charAt(0);
    if (sign !== '+') oldLeft -= 1;
    if (sign !== '-') newLeft -= 1;
    body.push(raw === '' ? ' ' : raw);
  }
  return { value: { oldStart: Number(header[1]), oldLines, newStart: Number(header[3]), newLines, lines: body }, next };
}

// `git for-each-ref --format=%(refname:short) refs/heads`: una rama por linea.
export function parseBranches(stdout: string): readonly string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

// Una línea de `for-each-ref --format=%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(symref)`.
interface RefLine {
  readonly refname: string;
  readonly upstream: string;
  readonly track: string;
  readonly symref: string;
}

const REF_LINE_FIELDS = 4;
const HEADS_PREFIX = 'refs/heads/';
const REMOTES_PREFIX = 'refs/remotes/';

function parseRefLines(stdout: string): readonly RefLine[] {
  const lines: RefLine[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (line.length === 0) continue;
    const [refname, upstream, track, symref, ...extra] = line.split(NUL);
    if (refname === undefined || upstream === undefined || track === undefined || symref === undefined || extra.length > 0) {
      throw new Error(`for-each-ref con formato inesperado (se esperaban ${REF_LINE_FIELDS} campos): "${line}"`);
    }
    lines.push({ refname, upstream, track, symref });
  }
  return lines;
}

// `%(upstream:track,nobracket)`: vacío (al día o sin upstream), `ahead N`, `behind M`, `ahead N, behind M` o `gone`.
const TRACK_PATTERN = /^(?:ahead (\d+)(?:, behind (\d+))?|behind (\d+))$/;

function parseTrack(track: string): { readonly ahead: number; readonly behind: number; readonly gone: boolean } {
  if (track === '') return { ahead: 0, behind: 0, gone: false };
  if (track === 'gone') return { ahead: 0, behind: 0, gone: true };
  const match = TRACK_PATTERN.exec(track);
  if (match === null) throw new Error(`upstream:track con formato inesperado: "${track}"`);
  return { ahead: Number(match[1] ?? 0), behind: Number(match[2] ?? match[3] ?? 0), gone: false };
}

// Las ramas locales de la salida de `for-each-ref` sobre `refs/heads` y `refs/remotes` (una sola llamada).
export function parseLocalBranches(stdout: string): readonly GitLocalBranch[] {
  return parseRefLines(stdout)
    .filter((line) => line.refname.startsWith(HEADS_PREFIX))
    .map((line) => ({ name: line.refname.slice(HEADS_PREFIX.length), upstream: line.upstream === '' ? null : line.upstream, ...parseTrack(line.track) }));
}

// Las ramas remotas (`origin/x`) de esa misma salida, sin `origin/HEAD` (la única con `symref`).
export function parseRemoteBranches(stdout: string): readonly string[] {
  return parseRefLines(stdout)
    .filter((line) => line.refname.startsWith(REMOTES_PREFIX) && line.symref === '')
    .map((line) => line.refname.slice(REMOTES_PREFIX.length));
}

const UNIT_SEPARATOR = '\u001f';
const COMMIT_FIELDS = 5;
const MS_PER_SECOND = 1000;
// SHA-1 (40) o SHA-256 (64).
const COMMIT_HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// El modo de `git:fileDiff` que llega por IPC: ausente = `full`; cualquier otro valor lanza con el recibido.
export function parseFileDiffMode(value: unknown): GitFileDiffMode {
  if (value === undefined || value === 'full') return 'full';
  if (value === 'hunks') return 'hunks';
  throw new Error(`Modo de diff no válido: ${String(value)}`);
}

const isRepoRelative = (path: string): boolean => !posix.isAbsolute(path) && !win32.isAbsolute(path) && !path.split(/[\\/]/).includes('..');
const origPathSchema = z.string().min(1).refine(isRepoRelative);

// La ruta de origen de `git:fileDiff` (la que da el estado: relativa a la raíz del repo). Ausente = sin ella; vacía,
// absoluta, con un segmento `..` o que no sea texto lanza con el valor recibido.
export function parseOrigPath(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const parsed = origPathSchema.safeParse(value);
  if (!parsed.success) throw new Error(`Ruta de origen no válida para el diff: ${JSON.stringify(value)}`);
  return parsed.data;
}

// `git log -z --format=%H%x1f%h%x1f%an%x1f%at%x1f%s`: un registro por commit, terminado en NUL.
export function parseLog(stdout: string): readonly GitCommit[] {
  return stdout.split(NUL).filter((record) => record.length > 0).map(parseCommitRecord);
}

function parseCommitRecord(record: string): GitCommit {
  const fields = record.split(UNIT_SEPARATOR);
  const [hash, short, author, timestamp, subject] = fields;
  if (fields.length !== COMMIT_FIELDS || hash === undefined || short === undefined || author === undefined || timestamp === undefined || subject === undefined) {
    throw new Error(`log con formato inesperado (se esperaban ${COMMIT_FIELDS} campos): "${record}"`);
  }
  if (!COMMIT_HASH_PATTERN.test(hash)) throw new Error(`hash de commit no valido: "${hash}"`);
  if (!/^\d+$/.test(timestamp)) throw new Error(`fecha de commit no valida: "${timestamp}"`);
  return { hash, short, author, at: Number(timestamp) * MS_PER_SECOND, subject };
}

// Solo se cambia a una rama que ESTA en la lista que main acaba de leer, y nunca a algo que git
// pudiera leer como opcion. Devuelve el motivo del rechazo, o null si vale.
// Los dos primeros motivos son de contrato (C, el renderer no los provoca): castellano fijo como texto ajeno.
export function switchTargetError(name: string, branches: readonly string[]): LocalizedText | null {
  if (name.length === 0) return foreignText('rama vacía');
  if (name.startsWith('-')) return foreignText(`rama no válida: "${name}"`);
  if (!branches.includes(name)) return localized('errors.git.branchMissing', { name });
  return null;
}

// Nombre de una rama NUEVA. Sin `checkRefFormatStdout` solo mira lo que se decide sin ejecutar nada; con
// él (la salida de `git check-ref-format --branch <nombre>`, que ya salio con 0) exige ademas que git
// devuelva EL MISMO nombre: medido, `@{-1}` sale con 0 y se expande a la rama anterior. `@` tambien pasa
// por git, y `switch -c @` crearia una rama llamada `@`. Devuelve el motivo, o null si vale.
export function branchNameError(name: string, checkRefFormatStdout: string | null): LocalizedText | null {
  const invalid = localized('errors.git.branchNameInvalid', { name });
  if (name.length === 0 || name.startsWith('-') || name === '@') return invalid;
  if (checkRefFormatStdout !== null && checkRefFormatStdout.replace(/\r?\n$/, '') !== name) return invalid;
  return null;
}

const DEFAULT_PUBLISH_REMOTE = 'origin';

// Remoto al que publica una rama nueva: `origin` si esta; si no, el unico que haya; con varios y sin
// `origin`, null (Mage no adivina) y sin ninguno, null.
export function publishRemote(remotes: readonly string[]): string | null {
  if (remotes.includes(DEFAULT_PUBLISH_REMOTE)) return DEFAULT_PUBLISH_REMOTE;
  return remotes.length === 1 ? remotes[0]! : null;
}

export const MAX_FAILURE_LINES = 6;
export const MAX_FAILURE_CHARS = 500;
const ELLIPSIS = '…';
// `esquema://usuario:contraseña@host`: se quita todo hasta la ULTIMA arroba de la autoridad (una contraseña
// con `@` sin codificar no deja resto). Git 2.55 ya lo hace; versiones viejas no.
const URL_USERINFO = /([a-z][a-z0-9+.-]*:\/\/)[^/\s]*@/gi;

// El texto que sale al usuario cuando un git falla: stdout y stderr (en ese orden, el de `push --porcelain`
// trae el rechazo en stdout), sin las lineas `hint:` (consejos de git sobre su propia configuracion), sin las
// credenciales de una URL, y recortado a las ultimas lineas y a un maximo de caracteres.
export function gitFailureText(stderr: string, stdout: string): string {
  const lines = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .map((line) => line.replace(URL_USERINFO, '$1').trimEnd())
    .filter((line) => line.trim().length > 0 && !line.startsWith('hint:'));
  const text = lines.slice(-MAX_FAILURE_LINES).join('\n');
  return text.length <= MAX_FAILURE_CHARS ? text : `${text.slice(0, MAX_FAILURE_CHARS - ELLIPSIS.length)}${ELLIPSIS}`;
}

// Remoto de GitHub (o de cualquier host) reducido a lo que Mage necesita: host, dueño y repo. NUNCA lleva
// las credenciales que una URL `https://usuario:token@host/...` pueda traer incrustadas: se descartan aqui
// y no se copian a ningun sitio.
export interface GitRemoteRef {
  readonly host: string; // en minusculas, sin puerto
  readonly owner: string;
  readonly repo: string; // sin `.git`
}

// `git@host:dueño/repo.git` (forma scp de ssh). El usuario delante de la arroba es opcional.
const SCP_REMOTE = /^(?:[^@/\s]+@)?([^:/\s]+):([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/;

// Las tres formas de remoto: `https://host/dueño/repo(.git)`, `ssh://git@host[:puerto]/dueño/repo` y la de
// scp. Cualquier otra cosa (ruta local, `file://`, mas o menos segmentos) es null.
export function parseRemoteUrl(raw: string): GitRemoteRef | null {
  const url = raw.trim();
  if (/^(https?|ssh|git):\/\//i.test(url)) return parseSchemeRemote(url);
  const scp = SCP_REMOTE.exec(url);
  if (scp === null || /^[a-z]$/i.test(scp[1]!)) return null; // `C:/repo` es una ruta de Windows
  return { host: scp[1]!.toLowerCase(), owner: scp[2]!, repo: scp[3]! };
}

function parseSchemeRemote(url: string): GitRemoteRef | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0);
  if (segments.length !== 2 || parsed.hostname.length === 0) return null;
  return { host: parsed.hostname.toLowerCase(), owner: segments[0]!, repo: segments[1]!.replace(/\.git$/, '') };
}

// `git remote -v` (`nombre\turl (fetch)` por linea) → el remoto que manda: el de la rama (`upstream`, ya
// leido aparte) y, sin el, `origin`. Sin ninguno de los dos, null: Mage no adivina entre varios remotos.
export function pickRemoteUrl(remoteVerbose: string, upstreamRemote: string): string | null {
  const urls = new Map<string, string>();
  for (const line of remoteVerbose.split(/\r?\n/)) {
    const match = /^(\S+)\t(\S+) \(fetch\)$/.exec(line.trim());
    if (match !== null) urls.set(match[1]!, match[2]!);
  }
  return urls.get(upstreamRemote.trim()) ?? urls.get('origin') ?? null;
}

// `git worktree list --porcelain`: bloques separados por linea en blanco con `worktree <ruta>`,
// `HEAD <sha>` y `branch refs/heads/<rama>` (o `detached`). Medido con git 2.55: rutas con `/` tambien en
// Windows.
export interface GitWorktreeEntry {
  readonly path: string;
  readonly branch: string | null;
}

export function parseWorktreeList(stdout: string): readonly GitWorktreeEntry[] {
  const entries: GitWorktreeEntry[] = [];
  for (const block of stdout.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path === undefined || path.length === 0) continue;
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length) ?? null;
    entries.push({ path, branch: ref?.startsWith('refs/heads/') === true ? ref.slice('refs/heads/'.length) : null });
  }
  return entries;
}

const SLUG_MAX_WORDS = 4;
const SLUG_MAX_CHARS = 40;
const SLUG_FALLBACK = 'sesion';

// Nombre del worktree y de su rama a partir del primer mensaje (DN-5: local, sin gastar un turno en que
// lo invente un modelo): ASCII en minusculas, hasta 4 palabras unidas por guiones. «Arreglar el login
// de Google» → `arreglar-el-login-de`.
export function worktreeSlug(text: string): string {
  const words = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0)
    .slice(0, SLUG_MAX_WORDS);
  const slug = words.join('-').slice(0, SLUG_MAX_CHARS).replace(/-+$/, '');
  return slug.length > 0 ? slug : SLUG_FALLBACK;
}
