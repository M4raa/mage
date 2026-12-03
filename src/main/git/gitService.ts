import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { GitCommit, GitFileDiff, GitRefs, GitRepoState, GitSnapshot } from '@shared/git';
import { localized, localizedWithParts, UserFacingError } from '@shared/i18n/localizedText';
import {
  MAX_CHANGED_FILES,
  parseBranches,
  parseLocalBranches,
  parseLog,
  parseNumstat,
  parseNumstatFiles,
  parseRemoteBranches,
  parseRemoteUrl,
  parseStatusEntries,
  parseStatusV2,
  parseUnifiedDiff,
  pickRemoteUrl,
  switchTargetError,
  type GitRemoteRef,
} from './gitParse';

// Git de la carpeta de una conversacion (P-026 3.5, fase A): estado, ramas y cambio de rama. Todo
// inyectado (binario, runner, confianza, deteccion del repo) para poder testear sin procesos.
//
// Seguridad: argumentos SIEMPRE en array y sin shell (lo garantiza el runner). En las lecturas,
// `core.fsmonitor=false` (el fsmonitor de un repo es un comando que git ejecutaria) y sin textconv ni
// diff externo; en el entorno, `GIT_OPTIONAL_LOCKS=0` para no quitarle el `index.lock` al agente que
// trabaja en esa misma carpeta, y `GIT_TERMINAL_PROMPT=0` para que nada se quede esperando en un tty.

export type GitRunner = (bin: string, args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }) => Promise<string>;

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
  switchBranch(cwd: string, accountDir: string, name: string): Promise<void>;
  // Remoto de la rama actual (o `origin`), ya sin credenciales. null sin git, sin repo, sin confianza,
  // con la HEAD suelta o sin un remoto reconocible.
  remote(cwd: string, accountDir: string): Promise<GitRemoteRef | null>;
  // El diff de un fichero contra HEAD (con el fichero entero como contexto si no es grande). Lanza con la ruta si cae
  // fuera del repo; sin git, sin repo o sin confianza lo dice en `kind` y no ejecuta nada.
  fileDiff(cwd: string, accountDir: string, path: string): Promise<GitFileDiff>;
}

const READ_FLAGS = ['-c', 'core.fsmonitor=false'] as const;
const HEAD_SHORT_CHARS = 7;
// El diff de un fichero se pide con el fichero ENTERO como contexto salvo que sea grande: entonces solo 3 líneas.
const FULL_CONTEXT_FLAG = '-U1000000';
const SHORT_CONTEXT_FLAG = '-U3';
export const FULL_DIFF_MAX_BYTES = 512 * 1024;
const BINARY_DIFF = /^Binary files .* differ$/m;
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
function memoizeBin(findBin: () => string | null): () => string | null {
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

  async switchBranch(cwd: string, accountDir: string, name: string): Promise<void> {
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) throw new UserFacingError(localized('errors.git.unavailable', { cwd, reason: gated.kind }));
    // Se revalida TODO aqui: el renderer ya lo comprobo, pero main no se fia (D26 y el nombre).
    const rejected = switchTargetError(name, await this.listBranches(gated.git, cwd));
    if (rejected !== null) throw new UserFacingError(localizedWithParts('errors.git.switchRejected', {}, { detail: rejected }));
    const current = await this.readStatus(cwd, accountDir);
    if (current.kind === 'repo' && current.dirty) throw new UserFacingError(localized('errors.git.switchDirty', { cwd }));
    this.cache.delete(cwd);
    await this.deps.run(gated.git, ['switch', name], { cwd, env: this.env });
    this.cache.delete(cwd);
  }

  async fileDiff(cwd: string, accountDir: string, path: string): Promise<GitFileDiff> {
    if (path.trim().length === 0) throw new Error(`Ruta de fichero vacía al pedir su diff: ${JSON.stringify(path)}`);
    const gated = this.gate(cwd, accountDir);
    if (!('git' in gated)) return { kind: gated.kind };
    const absolute = resolve(cwd, path);
    const pathspec = repoPathspec(gated.repoRoot, absolute, path);
    const status = parseStatusV2(await this.read(gated.git, cwd, ['status', '--porcelain=v2', '--branch', '-z', '--', pathspec]));
    if (status.untracked > 0) return { kind: 'untracked' };
    // Sin commits no hay HEAD contra la que comparar.
    if (status.oid === null) return { kind: 'clean' };
    const full = this.deps.byteLength(absolute) <= FULL_DIFF_MAX_BYTES;
    const context = full ? FULL_CONTEXT_FLAG : SHORT_CONTEXT_FLAG;
    const stdout = await this.read(gated.git, cwd, ['diff', '--no-color', '--no-textconv', '--no-ext-diff', context, 'HEAD', '--', pathspec]);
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

  // `--path-format=absolute`: desde una subcarpeta, la ruta a secas saldria relativa a ella (medido).
  private async fetchHeadPath(git: string, cwd: string): Promise<string> {
    const known = this.fetchHeadPaths.get(cwd);
    if (known !== undefined) return known;
    const path = (await this.read(git, cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'FETCH_HEAD'])).trim();
    this.fetchHeadPaths.set(cwd, path);
    return path;
  }

  private read(git: string, cwd: string, args: readonly string[]): Promise<string> {
    return this.deps.run(git, [...READ_FLAGS, ...args], { cwd, env: this.env });
  }

  private async listBranches(git: string, cwd: string): Promise<readonly string[]> {
    return parseBranches(await this.read(git, cwd, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']));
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
  return `:(top,literal)${inside.split(sep).join('/')}`;
}

// Raiz del repo sin ejecutar nada: sube por los padres buscando `.git` (directorio, o fichero en un
// worktree o submodulo). Es lo que permite decir «hay repo, pero no es de confianza» sin lanzar git.
export function findRepoRootWith(cwd: string, exists: (path: string) => boolean): string | null {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (exists(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return null;
  }
}
