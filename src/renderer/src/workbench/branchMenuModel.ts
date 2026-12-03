import type { GitLocalBranch, GitRefs, GitRepoState } from '@shared/git';

// Lo que pinta el selector de rama: filas locales y remotas ya filtradas, y si se ofrece crear una rama con lo
// escrito. PURO: las acciones (Fetch, Pull…) las decide `gitActionsModel`; aquí solo las filas de rama.

export const MENU_WIDTH_PX = 300;
export const MENU_MAX_HEIGHT_PX = 420;
const MENU_GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;

export interface BranchMenuInput {
  readonly snapshot: GitRepoState;
  readonly refs: GitRefs | null; // null mientras no se han leído: solo la rama actual
  readonly query: string;
  readonly switchReason: string | null; // por qué no se puede cambiar de rama ahora; null si se puede
}

export interface BranchRow {
  readonly name: string;
  readonly current: boolean;
  readonly badge: string | null; // `↓N ↑M`
  readonly reason: string | null; // por qué la fila no se puede elegir
}

export interface RemoteRow {
  readonly ref: string;
  readonly reason: string | null;
}

export interface BranchMenuModel {
  readonly locals: readonly BranchRow[];
  readonly remotes: readonly RemoteRow[];
  readonly createName: string | null; // la rama que ofrece crear la fila «Crear rama…»
}

export function aheadBehindBadge(ahead: number, behind: number): string | null {
  const parts = [behind > 0 ? `↓${behind}` : null, ahead > 0 ? `↑${ahead}` : null].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(' ');
}

const matches = (name: string, needle: string): boolean => name.toLowerCase().includes(needle);

// Con la HEAD suelta no hay rama actual; sin ramas leídas, solo ella (con lo que ya sabe el estado).
function localBranches(snapshot: GitRepoState, refs: GitRefs | null): readonly GitLocalBranch[] {
  if (refs !== null) return refs.local;
  if (snapshot.branch === null) return [];
  return [{ name: snapshot.branch, upstream: snapshot.upstream, ahead: snapshot.ahead, behind: snapshot.behind, gone: snapshot.upstreamGone }];
}

function localRows(input: BranchMenuInput, needle: string): readonly BranchRow[] {
  const current = input.snapshot.branch;
  const rows = localBranches(input.snapshot, input.refs)
    .filter((branch) => matches(branch.name, needle))
    .map((branch): BranchRow => {
      const isCurrent = branch.name === current;
      return { name: branch.name, current: isCurrent, badge: aheadBehindBadge(branch.ahead, branch.behind), reason: isCurrent ? null : input.switchReason };
    });
  return [...rows.filter((row) => row.current), ...rows.filter((row) => !row.current)];
}

// `origin/x` → `x` (lo de detrás del primer `/`, como hace main al seguir una remota).
const localNameOf = (ref: string): string => ref.slice(ref.indexOf('/') + 1);

// Las remotas que ya tienen una local (porque la sigue o porque se llama igual) no se ofrecen otra vez.
function remoteRows(input: BranchMenuInput, needle: string): readonly RemoteRow[] {
  if (input.refs === null) return [];
  const taken = new Set(input.refs.local.map((branch) => branch.name));
  const tracked = new Set(input.refs.local.flatMap((branch) => (branch.upstream === null ? [] : [branch.upstream])));
  return input.refs.remote
    .filter((ref) => matches(ref, needle) && !tracked.has(ref) && !taken.has(localNameOf(ref)))
    .map((ref) => ({ ref, reason: input.switchReason }));
}

export function branchMenuModel(input: BranchMenuInput): BranchMenuModel {
  const typed = input.query.trim();
  const needle = typed.toLowerCase();
  const exists = localBranches(input.snapshot, input.refs).some((branch) => branch.name.toLowerCase() === needle);
  return {
    locals: localRows(input, needle),
    remotes: remoteRows(input, needle),
    createName: typed.length === 0 || exists ? null : typed,
  };
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Placement {
  readonly left: number;
  readonly direction: 'up' | 'down';
  readonly edge: number; // `top` si baja, `bottom` si sube (desde el borde inferior de la ventana)
  readonly maxHeight: number;
}

// Dónde va el menú respecto al disparador: debajo si cabe entero; si no, hacia el lado con más sitio, anclado
// al disparador, y con la altura recortada al hueco.
export function branchMenuPlacement(rect: Rect, viewport: { readonly width: number; readonly height: number }): Placement {
  const below = viewport.height - rect.bottom - MENU_GAP_PX - VIEWPORT_MARGIN_PX;
  const above = rect.top - MENU_GAP_PX - VIEWPORT_MARGIN_PX;
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.left, viewport.width - MENU_WIDTH_PX - VIEWPORT_MARGIN_PX));
  if (below >= MENU_MAX_HEIGHT_PX || below >= above) {
    return { left, direction: 'down', edge: rect.bottom + MENU_GAP_PX, maxHeight: Math.min(MENU_MAX_HEIGHT_PX, below) };
  }
  return { left, direction: 'up', edge: viewport.height - rect.top + MENU_GAP_PX, maxHeight: Math.min(MENU_MAX_HEIGHT_PX, above) };
}
