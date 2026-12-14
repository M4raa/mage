import { inspect } from 'node:util';
import { z } from 'zod';
import type { GitAction, GitActionKind, GitRepoState } from '@shared/git';
import { foreignText, localized, localizedWithParts, UserFacingError } from '@shared/i18n/localizedText';
import { branchNameError, gitFailureText, publishRemote, switchTargetError } from './gitParse';
import { gateGit, memoizeBin, type GitRunner, type GitService, type GitServiceDeps } from './gitService';

// Escrituras de git en la carpeta de una conversacion: fetch, pull, publicar, subir, nueva rama, cambiar de rama
// y seguir una remota. El renderer manda una `GitAction` y main la valida contra lo que ACABA de leer de git
// (estado, ramas, remotos): nunca se construyen argumentos con texto del renderer, salvo el nombre de la
// rama, que pasa antes por `check-ref-format`.
//
// Solo una accion por repositorio a la vez: la segunda se RECHAZA (no se encola, haria algo que el usuario
// ya no ve). Las lecturas no esperan. Mage no toca credenciales: git usa las del sistema y sin terminal
// (`GIT_TERMINAL_PROMPT=0`); un fallo de red o de acceso sale con el consejo de configurarlas.

const MAX_REF_CHARS = 255;
const MS_PER_SECOND = 1000;
const BRANCH_REF_PREFIX = 'refs/heads/';
const CONFIG_KEY_MISSING = 1;

const refName = z.string().min(1).max(MAX_REF_CHARS);
const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fetch') }),
  z.object({ kind: z.literal('pull') }),
  z.object({ kind: z.literal('publish') }),
  z.object({ kind: z.literal('push') }),
  z.object({ kind: z.literal('createBranch'), name: refName }),
  z.object({ kind: z.literal('switch'), name: refName }),
  z.object({ kind: z.literal('trackRemote'), ref: refName }),
]);

// Frontera del IPC: lo que no es una accion conocida lanza con el valor recibido.
export function parseGitAction(value: unknown): GitAction {
  const parsed = actionSchema.safeParse(value);
  if (!parsed.success) throw new Error(`Acción de git no válida: ${inspect(value, { depth: 2, breakLength: Infinity })}`);
  return parsed.data;
}

export interface GitActionsDeps extends Pick<GitServiceDeps, 'findBin' | 'run' | 'isTrusted' | 'findRepoRoot' | 'baseEnv'> {
  // Lecturas frescas (estado y ramas) y olvido de la cache de estado, que las escrituras vacian al acabar.
  readonly reads: Pick<GitService, 'status' | 'refs' | 'invalidate'>;
  // Tiempo maximo de un git local y de uno que habla con un remoto (da margen a la ventana de credenciales).
  readonly localTimeoutMs: number;
  readonly networkTimeoutMs: number;
  readonly platform: NodeJS.Platform;
}

export interface GitActions {
  // Lanza `UserFacingError` si la accion no procede o git falla; no devuelve nada.
  run(cwd: string, accountDir: string, action: GitAction): Promise<void>;
}

export function createGitActions(deps: GitActionsDeps): GitActions {
  return new RepoGitActions(deps);
}

interface ActionContext {
  readonly git: string;
  readonly cwd: string;
  readonly accountDir: string;
}

type Scope = 'local' | 'network';

interface ProcessFailure {
  readonly stderr: string;
  readonly stdout: string;
  readonly killed: boolean;
  readonly exitCode: number | null; // null: no llego a salir (cortado, binario ausente)
}

// El rechazo de `execFile` trae `stderr`, `stdout`, `code` y `killed`; no se supone, se lee con guardas. Sin
// salida de git se usa el mensaje del propio proceso.
function readProcessFailure(err: unknown): ProcessFailure {
  const fields: Record<string, unknown> = typeof err === 'object' && err !== null ? { ...err } : {};
  const stderr = typeof fields.stderr === 'string' ? fields.stderr : '';
  const stdout = typeof fields.stdout === 'string' ? fields.stdout : '';
  const message = err instanceof Error ? err.message : String(err);
  return { stderr: stderr === '' && stdout === '' ? message : stderr, stdout, killed: fields.killed === true, exitCode: typeof fields.code === 'number' ? fields.code : null };
}

class RepoGitActions implements GitActions {
  private readonly busy = new Map<string, GitActionKind>();
  private readonly env: NodeJS.ProcessEnv;
  private readonly gateDeps: Pick<GitServiceDeps, 'findBin' | 'findRepoRoot' | 'isTrusted'>;

  constructor(private readonly deps: GitActionsDeps) {
    this.env = { ...deps.baseEnv, GIT_TERMINAL_PROMPT: '0' };
    this.gateDeps = { findBin: memoizeBin(deps.findBin), findRepoRoot: deps.findRepoRoot, isTrusted: deps.isTrusted };
  }

  async run(cwd: string, accountDir: string, action: GitAction): Promise<void> {
    const gated = gateGit(this.gateDeps, cwd, accountDir);
    if (!('git' in gated)) throw new UserFacingError(localized('errors.git.unavailable', { cwd, reason: gated.kind }));
    const key = this.lockKey(cwd);
    const running = this.busy.get(key);
    if (running !== undefined) throw new UserFacingError(localized('errors.git.busy', { action: running }));
    this.busy.set(key, action.kind);
    try {
      await this.execute({ git: gated.git, cwd, accountDir }, action);
    } finally {
      this.busy.delete(key);
      // Tambien si fallo: el `fetch` de un pull pudo haber movido referencias.
      this.deps.reads.invalidate();
    }
  }

  // Raiz del repo (dos carpetas del mismo repo comparten candado); en Windows no distingue mayusculas.
  private lockKey(cwd: string): string {
    const root = this.deps.findRepoRoot(cwd);
    if (root === null) throw new Error(`Sin repositorio de git en ${cwd}`);
    return this.deps.platform === 'win32' ? root.toLowerCase() : root;
  }

  private execute(ctx: ActionContext, action: GitAction): Promise<void> {
    switch (action.kind) {
      case 'fetch':
        return this.fetch(ctx);
      case 'pull':
        return this.pull(ctx);
      case 'publish':
        return this.publish(ctx);
      case 'push':
        return this.push(ctx);
      case 'createBranch':
        return this.createBranch(ctx, action.name);
      case 'switch':
        return this.switchTo(ctx, action.name);
      case 'trackRemote':
        return this.trackRemote(ctx, action.ref);
    }
  }

  private async fetch(ctx: ActionContext): Promise<void> {
    // Medido: `git fetch` en un repo sin remotos sale con 0 sin hacer nada; mejor decirlo.
    const refs = await this.deps.reads.refs(ctx.cwd, ctx.accountDir);
    if (refs.remotes.length === 0) throw new UserFacingError(localized('errors.git.noRemote'));
    await this.exec(ctx, ['fetch'], 'network');
  }

  // `fetch` (red) + `merge --ff-only @{upstream}` (local), no `pull --ff-only`: medido, con `pull.rebase=true`
  // este ultimo intenta un rebase. Asi un fallo de red y uno local se distinguen sin leer el texto de git.
  private async pull(ctx: ActionContext): Promise<void> {
    const status = await this.freshStatus(ctx);
    if (status.branch === null) throw new UserFacingError(localized('chat.git.detachedAction'));
    if (status.upstream === null) throw new UserFacingError(localized('chat.git.noUpstreamAction'));
    if (status.upstreamGone) throw new UserFacingError(localized('chat.git.upstreamGone'));
    await this.exec(ctx, ['fetch'], 'network');
    try {
      await this.spawn(ctx, ['merge', '--ff-only', '@{upstream}'], 'local');
    } catch (err) {
      throw await this.mergeFailure(ctx, err);
    }
  }

  // El texto de git sale en el idioma del usuario: la divergencia se decide por los contadores, no por stderr.
  private async mergeFailure(ctx: ActionContext, err: unknown): Promise<UserFacingError> {
    const after = await this.freshStatus(ctx);
    if (after.upstream !== null && after.ahead > 0 && after.behind > 0) {
      return new UserFacingError(localized('errors.git.pullDiverged', { upstream: after.upstream, ahead: after.ahead, behind: after.behind }));
    }
    return this.failure(err, 'local');
  }

  private async publish(ctx: ActionContext): Promise<void> {
    const status = await this.freshStatus(ctx);
    if (status.branch === null) throw new UserFacingError(localized('chat.git.detachedAction'));
    if (status.headShort === null) throw new UserFacingError(localized('chat.git.unborn'));
    if (status.upstream !== null) throw new UserFacingError(localized('errors.git.publishHasUpstream', { upstream: status.upstream }));
    const remote = publishRemote((await this.deps.reads.refs(ctx.cwd, ctx.accountDir)).remotes);
    if (remote === null) throw new UserFacingError(localized('errors.git.publishNoRemote'));
    // Siempre `refs/heads/<rama>` (un nombre no puede colar un `+` inicial) y nunca `--force`.
    await this.exec(ctx, ['push', '--porcelain', '--set-upstream', remote, `refs/heads/${status.branch}`], 'network');
  }

  // Sube la rama a la de su upstream. Con commits por traer no se intenta (el remoto lo rechazaria) y nunca se
  // fuerza: si alguien subio entre medias, el rechazo del remoto sale como cualquier fallo de red.
  private async push(ctx: ActionContext): Promise<void> {
    const status = await this.freshStatus(ctx);
    if (status.branch === null) throw new UserFacingError(localized('chat.git.detachedAction'));
    if (status.upstream === null) throw new UserFacingError(localized('chat.git.noUpstreamAction'));
    if (status.upstreamGone) throw new UserFacingError(localized('chat.git.upstreamGone'));
    if (status.ahead === 0) throw new UserFacingError(localized('errors.git.pushNothing', { upstream: status.upstream }));
    if (status.behind > 0) throw new UserFacingError(localized('errors.git.pushBehind', { behind: status.behind }));
    const target = await this.pushTarget(ctx, status.branch);
    await this.exec(ctx, ['push', '--porcelain', target.remote, `refs/heads/${status.branch}:${target.merge}`], 'network');
  }

  // El destino sale de la configuracion de la rama, no del texto `origin/x` del upstream: un remoto puede llevar
  // `/` en el nombre. `git push` a secas tampoco: con `push.default=matching` subiria otras ramas.
  private async pushTarget(ctx: ActionContext, branch: string): Promise<{ readonly remote: string; readonly merge: string }> {
    const remoteKey = `branch.${branch}.remote`;
    const mergeKey = `branch.${branch}.merge`;
    const remote = await this.readConfig(ctx, remoteKey);
    const { remotes } = await this.deps.reads.refs(ctx.cwd, ctx.accountDir);
    // Un remoto que empezara por `-` lo leeria git como una opcion.
    if (remote === null || remote.startsWith('-') || !remotes.includes(remote)) {
      throw new UserFacingError(localized('errors.git.pushTargetInvalid', { key: remoteKey, value: remote ?? '' }));
    }
    const merge = await this.readConfig(ctx, mergeKey);
    if (merge === null || !merge.startsWith(BRANCH_REF_PREFIX) || merge.length === BRANCH_REF_PREFIX.length) {
      throw new UserFacingError(localized('errors.git.pushTargetInvalid', { key: mergeKey, value: merge ?? '' }));
    }
    return { remote, merge };
  }

  // Medido: `git config --get` sale con 1 si la clave no existe; cualquier otra salida es un fallo de verdad.
  private async readConfig(ctx: ActionContext, key: string): Promise<string | null> {
    try {
      return (await this.spawn(ctx, ['config', '--local', '--get', key], 'local')).trim();
    } catch (err) {
      if (readProcessFailure(err).exitCode === CONFIG_KEY_MISSING) return null;
      throw this.failure(err, 'local');
    }
  }

  private async createBranch(ctx: ActionContext, name: string): Promise<void> {
    const status = await this.freshStatus(ctx);
    if (status.headShort === null) throw new UserFacingError(localized('chat.git.unborn'));
    await this.assertBranchName(ctx, name);
    const refs = await this.deps.reads.refs(ctx.cwd, ctx.accountDir);
    if (refs.local.some((branch) => branch.name === name)) throw new UserFacingError(localized('errors.git.branchExists', { name }));
    await this.exec(ctx, ['switch', '-c', name], 'local');
  }

  // Primero lo que se decide sin ejecutar; luego `check-ref-format` (que sale con codigo si no vale) y que
  // devuelva EL MISMO nombre.
  private async assertBranchName(ctx: ActionContext, name: string): Promise<void> {
    const early = branchNameError(name, null);
    if (early !== null) throw new UserFacingError(early);
    const invalid = new UserFacingError(localized('errors.git.branchNameInvalid', { name }));
    let stdout: string;
    try {
      stdout = await this.spawn(ctx, ['check-ref-format', '--branch', name], 'local');
    } catch (err) {
      // Solo una salida con codigo es «nombre no valido»; un corte por tiempo o un git ausente son otra cosa.
      throw readProcessFailure(err).exitCode === null ? this.failure(err, 'local') : invalid;
    }
    if (branchNameError(name, stdout) !== null) throw invalid;
  }

  private async switchTo(ctx: ActionContext, name: string): Promise<void> {
    // Se revalida TODO aqui: el renderer ya lo comprobo, pero main no se fia (nombre y arbol limpio).
    const refs = await this.deps.reads.refs(ctx.cwd, ctx.accountDir);
    const rejected = switchTargetError(name, refs.local.map((branch) => branch.name));
    if (rejected !== null) throw new UserFacingError(localizedWithParts('errors.git.switchRejected', {}, { detail: rejected }));
    await this.assertClean(ctx);
    await this.exec(ctx, ['switch', name], 'local');
  }

  // `origin/x` → la local `x` (lo de detras del primer `/`, que puede llevar mas: `origin/release/2.4`).
  private async trackRemote(ctx: ActionContext, ref: string): Promise<void> {
    const refs = await this.deps.reads.refs(ctx.cwd, ctx.accountDir);
    if (!refs.remote.includes(ref)) {
      throw new UserFacingError(localizedWithParts('errors.git.switchRejected', {}, { detail: localized('errors.git.branchMissing', { name: ref }) }));
    }
    const local = ref.slice(ref.indexOf('/') + 1);
    if (refs.local.some((branch) => branch.name === local)) throw new UserFacingError(localized('errors.git.branchExists', { name: local }));
    await this.assertClean(ctx);
    await this.exec(ctx, ['switch', '--track', ref], 'local');
  }

  private async assertClean(ctx: ActionContext): Promise<void> {
    const status = await this.freshStatus(ctx);
    if (status.dirty) throw new UserFacingError(localized('errors.git.switchDirty', { cwd: ctx.cwd }));
  }

  // Estado leido ahora mismo, sin la cache de 1,5 s.
  private async freshStatus(ctx: ActionContext): Promise<GitRepoState> {
    this.deps.reads.invalidate();
    const status = await this.deps.reads.status(ctx.cwd, ctx.accountDir);
    if (status.kind !== 'repo') throw new UserFacingError(localized('errors.git.unavailable', { cwd: ctx.cwd, reason: status.kind }));
    return status;
  }

  private spawn(ctx: ActionContext, args: readonly string[], scope: Scope): ReturnType<GitRunner> {
    return this.deps.run(ctx.git, args, { cwd: ctx.cwd, env: this.env, timeoutMs: this.timeoutOf(scope) });
  }

  // Un git que falla sale como error de Mage: sin reintentos, con el texto de git y, si hablaba con un remoto,
  // con el consejo de las credenciales.
  private async exec(ctx: ActionContext, args: readonly string[], scope: Scope): Promise<void> {
    try {
      await this.spawn(ctx, args, scope);
    } catch (err) {
      throw this.failure(err, scope);
    }
  }

  private failure(err: unknown, scope: Scope): UserFacingError {
    const failure = readProcessFailure(err);
    if (failure.killed) return new UserFacingError(localized('errors.git.timeout', { seconds: this.timeoutOf(scope) / MS_PER_SECOND }));
    const detail = foreignText(gitFailureText(failure.stderr, failure.stdout));
    return new UserFacingError(localizedWithParts(scope === 'network' ? 'errors.git.remoteFailed' : 'errors.git.localFailed', {}, { detail }));
  }

  private timeoutOf(scope: Scope): number {
    return scope === 'network' ? this.deps.networkTimeoutMs : this.deps.localTimeoutMs;
  }
}
