import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { GitCommit, GitFileDiff, GitFileDiffOptions, GitRefs, GitRepoState, GitSnapshot } from '@shared/git';
import {
  MAX_CHANGED_FILES,
  parseBranches,
  parseLocalBranches,
  parseLog,
  parseNumstat,
  parseNumstatFiles,
  parseOrigPath,
  parseRemoteBranches,
  parseRemoteUrl,
  parseStatusEntries,
  parseStatusV2,
  parseUnifiedDiff,
  pickRemoteUrl,
  type GitRemoteRef,
} from './gitParse';

// Git de la carpeta de una conversacion: estado, ramas y commits (lecturas; las
// escrituras viven en `gitActions.ts`). Todo inyectado (binario, runner, confianza, deteccion del repo)
// para poder testear sin procesos.
//
// Seguridad: argumentos SIEMPRE en array y sin shell (lo garantiza el runner). En las lecturas,
// `core.fsmonitor=false` (el fsmonitor de un repo es un comando que git ejecutaria) y sin textconv ni
// diff externo; en el entorno, `GIT_OPTIONAL_LOCKS=0` para no quitarle el `index.lock` al agente que
// trabaja en esa misma carpeta, y `GIT_TERMINAL_PROMPT=0` para que nada se quede esperando en un tty.

// Rechaza con el `Error` del proceso, que trae `stderr`, `stdout`, `code` (salida) y `killed` (cortado por el
// tiempo). `timeoutMs` ausente = el de las lecturas locales.
export interface GitRunOptions {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}
export type GitRunner = (bin: string, args: readonly string[], options: GitRunOptions) => Promise<string>;

export interface GitServiceDeps {
  readonly findBin: () => string | null;
  readonly run: GitRunner;
  readonly isTrusted: (cwd: string, accountDir: string) => boolean;
  readonly findRepoRoot: (cwd: string) => string | null;
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly now: () => number;
  // Hora de modificacion (ms UTC) de un fichero, o null si no existe.
  readonly statMtime: (path: string) => number | null;
  // Tamaño en bytes de un fichero del disco: decide si su diff lleva el fichero entero como contexto.
  readonly byteLength: (path: string) => number;
}

export interface GitService {
  status(cwd: string, accountDir: string): Promise<GitSnapshot>;
  // Ramas locales (con adelanto y retraso), remotas y remotos, y la hora del ultimo fetch. Vacio sin git,
  // sin repo o sin confianza.
  refs(cwd: string, accountDir: string): Promise<GitRefs>;
  // Ultimos commits de la rama actual. Vacio sin git, sin repo, sin confianza o en un repo sin commits.
  log(cwd: string, accountDir: string): Promise<readonly GitCommit[]>;
  // Olvida el estado en cache (lo llaman las escrituras: el siguiente `status` vuelve a leer).
  invalidate(): void;
  // Remoto de la rama actual (o `origin`), ya sin credenciales. null sin git, sin repo, sin confianza,
  // con la HEAD suelta o sin un remoto reconocible.
  remote(cwd: string, accountDir: string): Promise<GitRemoteRef | null>;
  // El diff de un fichero contra HEAD: con el fichero entero como contexto si no es grande (`full`, lo de siempre) o
  // solo con 3 líneas alrededor de cada cambio (`hunks`). Lanza con la ruta si cae fuera del repo; sin git, sin repo o
  // sin confianza lo dice en `kind` y no ejecuta nada.
  fileDiff(cwd: string, accountDir: string, path: string, options?: GitFileDiffOptions): Promise<GitFileDiff>;
}

const READ_FLAGS = ['-c', 'core.fsmonitor=false'] as const;
const HEAD_SHORT_CHARS = 7;
// El diff de un fichero se pide con el fichero ENTERO como contexto salvo que sea grande: entonces solo 3 líneas.
const FULL_CONTEXT_FLAG = '-U1000000';
const SHORT_CONTEXT_FLAG = '-U3';
export const FULL_DIFF_MAX_BYTES = 512 * 1024;
const TOP_LITERAL = ':(top,literal)';
const BINARY_DIFF =/^Binary files .* differ$/m;
// Dos pestañas en split sobre el mismo repo piden a la vez: dentro de esta ventana se devuelve la
// MISMA promesa (en vuelo o recien resuelta). El refresco va por eventos, asi que no hace falta mas.
const STATUS_FRESH_MS = 1_500;

export type Gate = { readonly git: string; readonly repoRoot: string } | Exclude<GitSnapshot, GitRepoState>;

// Precondiciones comunes de todo lo que ejecuta git: hay git, hay repo y la carpeta es de confianza. Si
// falta algo, el motivo (sin confianza no se ejecuta nada, D28).
export function gateGit(deps: Pick<GitServiceDeps, 'findBin' | 'findRepoRoot' | 'isTrusted'>, cwd: string, accountDir: string): Gate {
  const git = deps.findBin();
  if (git === null) return { kind: 'unavailable' };
  const repoRoot = deps.findRepoRoot(cwd);
  if (repoRoot === null) return { kind: 'no-repo' };
  if (!deps.isTrusted(cwd, accountDir)) return { kind: 'untrusted', repoRoot };
  return { git, repoRoot };
}

export function createGitService(deps: GitServiceDeps): GitService {
  return new CachedGitService(deps);
}

// El binario se busca la primera vez y se recuerda (tambien la ausencia).
export function memoizeBin(findBin: () => string | null): () => string | null {
  let bin: string | null | undefined;
  return () => (bin === undefined ? (bin = findBin()) : bin);
}

const LOG_LIMIT = 20;
const LOG_FORMAT = '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s';
const REFS_FORMAT = '--format=%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(symref)';

class CachedGitService implements GitService {
  private readonly cache = new Map<string, { readonly at: number; readonly promise: Promise<GitSnapshot> }>();
  // Ruta absoluta de FETCH_HEAD por carpeta: no cambia, asi que se pregunta a git una sola vez.
  private readonly fetchHeadPaths = new Map<string, string>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly gateDeps: Pick<GitServiceDeps, 'findBin' | 'findRepoRoot' | 'isTrusted'>;

  constructor(private readonly deps: GitServiceDeps) {
    this.env = { ...deps.baseEnv, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
    this.gateDeps = { findBin: memoizeBin(deps.findBin), findRepoRoot: deps.findRepoRoot, isTrusted: deps.isTrusted };
  }

  status(cwd: string, accountDir: string): Promise<GitSnapshot> {
    // La caché comparte datos del repo, nunca una autorización de otra cuenta o ya revocada.
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return Promise.resolve(gated);
    const hit = this.cache.get(cwd);
    if (hit !== undefined && this.deps.now() - hit.at < STATUS_FRESH_MS) return hit.promise;
    const promise = this.readStatus(cwd, accountDir);
    this.cache.set(cwd, { at: this.deps.now(), promise });
    // Solo se queda en cache un repo leido: un fallo se reintenta en el siguiente evento, y «sin
    // confianza» tiene que cambiar EN CUANTO el usuario la concede (no ejecuta nada, no cuesta).
    const forget = (): void => void this.cache.delete(cwd);
    promise.then((snapshot) => (snapshot.kind === 'repo' ? undefined : forget()), forget);
    return promise;
  }

  async refs(cwd: string, accountDir: string): Promise<GitRefs> {
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return { local: [], remote: [], remotes: [], lastFetchAt: null };
    // Una sola lectura de ramas (locales y remotas) y una de remotos; se leen a la vez.
    const [listing, remotes, fetchHead] = await Promise.all([
      this.read(gated.git, cwd, ['for-each-ref', REFS_FORMAT, 'refs/heads', 'refs/remotes']),
      this.read(gated.git, cwd, ['remote']),
      this.fetchHeadPath(gated.git, cwd),
    ]);
    return { local: parseLocalBranches(listing), remote: parseRemoteBranches(listing), remotes: parseBranches(remotes), lastFetchAt: this.deps.statMtime(fetchHead) };
  }

  async log(cwd: string, accountDir: string): Promise<readonly GitCommit[]> {
    // Sin commits `git log` sale con 128: el estado (en cache) ya dice si hay HEAD.
    const status = await this.status(cwd, accountDir);
    const gated = this.gate(cwd, accountDir);
    if (status.kind !== 'repo' || status.headShort === null || !('git' in gated)) return [];
    // `log.showSignature` lanzaria gpg por cada commit.
    const out = await this.read(gated.git, cwd, ['-c', 'log.showSignature=false', 'log', '-n', String(LOG_LIMIT), '-z', '--no-color', LOG_FORMAT]);
    return parseLog(out);
  }

  invalidate(): void {
    this.cache.clear();
  }

  async fileDiff(cwd: string, accountDir: string, path: string, options: GitFileDiffOptions = {}): Promise<GitFileDiff> {
    if (path.trim().length === 0) throw new Error(`Ruta de fichero vacía al pedir su diff: ${JSON.stringify(path)}`);
    const origin = parseOrigPath(options.origPath);
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return { kind: gated.kind };
    const absolute = resolve(cwd, path);
    const pathspec = repoPathspec(gated.repoRoot, absolute, path);
    // Con la ruta de origen van las DOS: sin la vieja, git no puede emparejar el renombrado y el fichero sale entero como añadido.
    const pathspecs = origin === undefined ? [pathspec] : [`${TOP_LITERAL}${origin}`, pathspec];
    const status = parseStatusV2(await this.read(gated.git, cwd, ['status', '--porcelain=v2', '--branch', '-z', '--', ...pathspecs]));
    if (status.untracked > 0) return { kind: 'untracked' };
    // Sin commits no hay HEAD contra la que comparar.
    if (status.oid === null) return { kind: 'clean' };
    const full = (options.mode ?? 'full') === 'full' && this.deps.byteLength(absolute) <= FULL_DIFF_MAX_BYTES;
    const flags = [...(origin === undefined ? [] : ['-M']), full ? FULL_CONTEXT_FLAG : SHORT_CONTEXT_FLAG];
    const stdout = await this.read(gated.git, cwd, ['diff', '--no-color', '--no-textconv', '--no-ext-diff', ...flags, 'HEAD', '--', ...pathspecs]);
    const hunks = parseUnifiedDiff(stdout);
    if (hunks.length > 0) return { kind: 'changes', hunks, full };
    return { kind: BINARY_DIFF.test(stdout) ? 'binary' : 'clean' };
  }

  async remote(cwd: string, accountDir: string): Promise<GitRemoteRef | null> {
    const status = await this.status(cwd, accountDir);
    if (status.kind !== 'repo' || status.branch === null) return null;
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return null;
    // Las dos salen con 0 aunque no haya remotos ni upstream (no hay que distinguir fallos por stderr).
    const upstream = await this.read(gated.git, cwd, ['for-each-ref', '--format=%(upstream:remotename)', `refs/heads/${status.branch}`]);
    const url = pickRemoteUrl(await this.read(gated.git, cwd, ['remote', '-v']), upstream);
    return url === null ? null : parseRemoteUrl(url);
  }

  private gate(cwd: string, accountDir: string): Gate {
    return gateGit(this.gateDeps, cwd, accountDir);
  }

  // Dos vias: `--path-format=absolute` (git 2.31 o posterior; desde una subcarpeta, la ruta a secas saldria
  // relativa a ella, medido) y, si git no la conoce, la ruta sin ese flag resuelta contra `cwd` (una ya
  // absoluta queda igual). Si tambien falla la segunda, el error sale tal cual.
  private async fetchHeadPath(git: string, cwd: string): Promise<string> {
    const known = this.fetchHeadPaths.get(cwd);
    if (known !== undefined) return known;
    const path = await this.readFetchHeadPath(git, cwd);
    this.fetchHeadPaths.set(cwd, path);
    return path;
  }

  private async readFetchHeadPath(git: string, cwd: string): Promise<string> {
    try {
      return (await this.read(git, cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'FETCH_HEAD'])).trim();
    } catch {
      return resolve(cwd, (await this.read(git, cwd, ['rev-parse', '--git-path', 'FETCH_HEAD'])).trim());
    }
  }

  private read(git: string, cwd: string, args: readonly string[]): Promise<string> {
    return this.deps.run(git, [...READ_FLAGS, ...args], { cwd, env: this.env });
  }

  private async readStatus(cwd: string, accountDir: string): Promise<GitSnapshot> {
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return gated;
    const statusOut = await this.read(gated.git, cwd, ['status', '--porcelain=v2', '--branch', '-z']);
    const status = parseStatusV2(statusOut);
    const entries = parseStatusEntries(statusOut, MAX_CHANGED_FILES);
    // Sin commits no hay HEAD contra la que comparar: solo cuentan los ficheros.
    const numstat = status.oid === null ? '' : await this.read(gated.git, cwd, ['diff', '--numstat', '-z', '--no-textconv', '--no-ext-diff', 'HEAD']);
    const diff = parseNumstat(numstat);
    return {
      kind: 'repo',
      repoRoot: gated.repoRoot,
      fileStats: Object.fromEntries(parseNumstatFiles(numstat)),
      branch: status.branch,
      detached: status.detached,
      headShort: status.oid === null ? null : status.oid.slice(0, HEAD_SHORT_CHARS),
      upstream: status.upstream,
      upstreamGone: status.upstreamGone,
      ahead: status.ahead,
      behind: status.behind,
      dirty: status.changed + status.untracked > 0,
      added: diff.added,
      removed: diff.removed,
      changedFiles: status.changed,
      untracked: status.untracked,
      files: entries.files,
      filesTruncated: entries.truncated,
    };
  }
}

// La ruta como pathspec de git DESDE LA RAÍZ del repo y literal: `:(top,literal)<ruta>` (medido: desde una subcarpeta
// `git diff HEAD -- raiz.txt` sale vacío y con código 0, porque la pathspec es relativa al cwd; `literal` evita que un
// nombre con `*` o `:(` se lea como patrón). Lanza con la ruta recibida si el fichero cae fuera del repo.
function repoPathspec(repoRoot: string, absolute: string, received: string): string {
  const inside = relative(repoRoot, absolute);
  if (inside === '' || /^\.\.(?:[\\/]|$)/.test(inside) || isAbsolute(inside)) {
    throw new Error(`El fichero no está dentro del repo ${repoRoot}: ${received}`);
  }
  return `${TOP_LITERAL}${inside.split(sep).join('/')}`;
}

// Raiz del repo sin ejecutar nada: sube por los padres buscando `.git` (directorio, o fichero en un
// worktree o submodulo). Es lo que permite decir «hay repo, pero no es de confianza» sin lanzar git.
export function findRepoRootWith(cwd: string, exists: (path: string) => boolean): string | null {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (exists(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return null;
  }
}
