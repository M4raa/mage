import type { GitAction, GitActionKind, GitRefs, GitRepoState } from '@shared/git';
import { t } from '../i18n/uiLanguage';
import { canSwitchBranch } from './canSwitchBranch';

// Qué acciones de git se ofrecen en la carpeta de una conversación, cuáles se pueden pulsar ahora y por qué no. PURO
// y compartido entre la interfaz (deshabilita con el motivo en el tooltip) y el store (no se fía de la interfaz).
// Main vuelve a comprobarlo todo contra git antes de ejecutar nada.

// Las que tienen boton propio; cambiar de rama y seguir una remota van en las filas de rama.
export type GitButtonKind = Extract<GitActionKind, 'fetch' | 'pull' | 'publish' | 'push' | 'createBranch'>;

export interface GitActionState {
  readonly kind: GitButtonKind;
  readonly visible: boolean;
  readonly enabled: boolean;
  readonly reason: string | null; // por que esta deshabilitada; null si se puede pulsar
  readonly badge: string | null; // `↓N` en Pull cuando hay commits por traer; `↑N` en Subir
}

export interface GitActionsContext {
  readonly snapshot: GitRepoState;
  readonly refs: GitRefs | null; // null mientras no se han leido (no se sabe si hay remotos: se deja pulsar)
  readonly turnActive: boolean; // el agente esta trabajando en esa carpeta
  readonly busy: GitActionKind | null; // una accion de Mage en curso en esa carpeta
  readonly worktree: boolean; // la pestaña trabaja en un worktree de Mage
}

interface OwnRule {
  readonly visible: boolean;
  readonly reason: string | null;
  readonly badge: string | null;
}

// Publicar y Subir nunca salen a la vez: una pide rama sin upstream y la otra con él.
const BUTTON_ORDER: readonly GitButtonKind[] = ['fetch', 'pull', 'publish', 'push', 'createBranch'];

// Con el agente trabajando o con otra accion en curso, ninguna; es la misma regla (y el mismo texto) que
// cambiar de rama.
function blockedReason(context: GitActionsContext): string | null {
  if (context.turnActive) return t('history.branchSwitch.turnActive');
  if (context.busy !== null) return t('chat.git.busy');
  return null;
}

const hasNoRemotes = (refs: GitRefs | null): boolean => refs !== null && refs.remotes.length === 0;

function fetchRule(context: GitActionsContext): OwnRule {
  return { visible: true, reason: hasNoRemotes(context.refs) ? t('chat.git.noRemote') : null, badge: null };
}

function pullRule({ snapshot }: GitActionsContext): OwnRule {
  const badge = snapshot.behind > 0 ? `↓${snapshot.behind}` : null;
  if (snapshot.branch === null) return { visible: true, reason: t('chat.git.detachedAction'), badge };
  if (snapshot.upstream === null) return { visible: true, reason: t('chat.git.noUpstreamAction'), badge };
  if (snapshot.upstreamGone) return { visible: true, reason: t('chat.git.upstreamGone'), badge };
  return { visible: true, reason: null, badge };
}

// Solo se publica una rama sin upstream (y sin uno que ya no existe): con upstream, el boton no tiene sentido.
function publishRule({ snapshot, refs }: GitActionsContext): OwnRule {
  const visible = snapshot.upstream === null && !snapshot.upstreamGone;
  if (snapshot.branch === null) return { visible, reason: t('chat.git.detachedAction'), badge: null };
  if (snapshot.headShort === null) return { visible, reason: t('chat.git.unborn'), badge: null };
  return { visible, reason: hasNoRemotes(refs) ? t('chat.git.noRemote') : null, badge: null };
}

// Solo con upstream vivo y commits por subir; con commits por traer, el mismo motivo que daria main.
function pushRule({ snapshot }: GitActionsContext): OwnRule {
  const visible = snapshot.upstream !== null && !snapshot.upstreamGone && snapshot.ahead > 0;
  const badge = snapshot.ahead > 0 ? `↑${snapshot.ahead}` : null;
  if (snapshot.branch === null) return { visible, reason: t('chat.git.detachedAction'), badge };
  if (snapshot.behind > 0) return { visible, reason: t('errors.git.pushBehind', { behind: snapshot.behind }), badge };
  return { visible, reason: null, badge };
}

// En un worktree de Mage cambiaria la rama del worktree; sin commits no hay desde donde crearla.
function createBranchRule({ snapshot, worktree }: GitActionsContext): OwnRule {
  if (worktree) return { visible: true, reason: t('history.branchSwitch.worktree'), badge: null };
  if (snapshot.headShort === null) return { visible: true, reason: t('chat.git.unborn'), badge: null };
  return { visible: true, reason: null, badge: null };
}

const OWN_RULES: Readonly<Record<GitButtonKind, (context: GitActionsContext) => OwnRule>> = {
  fetch: fetchRule,
  pull: pullRule,
  publish: publishRule,
  push: pushRule,
  createBranch: createBranchRule,
};

// Por que NO se puede lanzar esta accion ahora (null si se puede). El store lo vuelve a preguntar antes de
// llamar a main: cambiar de rama y seguir una remota siguen la misma regla que el selector de rama.
export function gitActionRefusal(action: GitAction, context: GitActionsContext): string | null {
  if (action.kind === 'switch' || action.kind === 'trackRemote') {
    const { snapshot } = context;
    const verdict = canSwitchBranch({ turnActive: context.turnActive, dirty: snapshot.dirty, detached: snapshot.detached, worktree: context.worktree });
    if (!verdict.allowed) return verdict.reason;
    return context.busy === null ? null : t('chat.git.busy');
  }
  return gitActionsView(context).find((state) => state.kind === action.kind)?.reason ?? null;
}

export function gitActionsView(context: GitActionsContext): readonly GitActionState[] {
  const blocked = blockedReason(context);
  return BUTTON_ORDER.map((kind) => {
    const own = OWN_RULES[kind](context);
    const reason = blocked ?? own.reason;
    // Una accion que no se ofrece tampoco se puede pulsar.
    return { kind, visible: own.visible, enabled: own.visible && reason === null, reason, badge: own.badge };
  });
}
