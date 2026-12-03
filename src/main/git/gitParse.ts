// Parseo PURO de la salida de git (P-026 3.5). Todo con `-z`: los campos van separados por NUL, asi que
// una ruta con espacios, tabuladores o saltos de linea no rompe nada. Tolerante a lo que no entiende
// (una linea desconocida se salta), estricto con los numeros (un contador que no es entero lanza).

import type { GitDiffHunk, LineDelta } from '@shared/git';
import { foreignText, localized, type LocalizedText } from '@shared/i18n/localizedText';

export interface GitStatusSummary {
  readonly branch: string | null;
  readonly detached: boolean;
  readonly oid: string | null; // null en un repo sin commits (`(initial)`)
  readonly upstream: string | null;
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
  const acc: MutableStatus = { branch: null, detached: false, oid: null, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0 };
  for (let i = 0; i < fields.length; i += 1) {
    const field = fields[i] ?? '';
    if (field.startsWith('# ')) applyHeader(acc, field.slice(2));
    else if (field.startsWith('1 ') || field.startsWith('u ')) acc.changed += 1;
    else if (field.startsWith('2 ')) {
      acc.changed += 1;
      i += 1; // ruta de origen del renombrado
    } else if (field.startsWith('? ')) acc.untracked += 1;
  }
  return acc;
}

function applyHeader(acc: MutableStatus, header: string): void {
  const space = header.indexOf(' ');
  if (space < 0) return;
  const key = header.slice(0, space);
  const value = header.slice(space + 1);
  if (key === 'branch.oid') acc.oid = value === '(initial)' ? null : value;
  else if (key === 'branch.head') {
    acc.detached = value === '(detached)';
    acc.branch = acc.detached ? null : value;
  } else if (key === 'branch.upstream') acc.upstream = value;
  else if (key === 'branch.ab') [acc.ahead, acc.behind] = parseAheadBehind(value);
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

// Solo se cambia a una rama que ESTA en la lista que main acaba de leer, y nunca a algo que git
// pudiera leer como opcion. Devuelve el motivo del rechazo, o null si vale.
// Los dos primeros motivos son de contrato (C, el renderer no los provoca): castellano fijo como texto ajeno.
export function switchTargetError(name: string, branches: readonly string[]): LocalizedText | null {
  if (name.length === 0) return foreignText('rama vacía');
  if (name.startsWith('-')) return foreignText(`rama no válida: "${name}"`);
  if (!branches.includes(name)) return localized('errors.git.branchMissing', { name });
  return null;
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
