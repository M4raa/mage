// Estado de git de la carpeta de una conversacion (P-026 3.5, fase A). Cruza el IPC: solo datos, nada
// de rutas del binario ni salidas crudas.

// Líneas añadidas y borradas de un fichero respecto a HEAD.
export interface LineDelta {
  readonly added: number;
  readonly removed: number;
}

export interface GitRepoState {
  readonly kind: 'repo';
  readonly repoRoot: string; // raíz del repo (con las barras del SO); las rutas de `fileStats` cuelgan de ella
  // Líneas por fichero seguido y con cambios, de `diff --numstat HEAD`: clave = ruta relativa a `repoRoot` con `/`
  // (la ruta nueva en un renombrado; los binarios no entran).
  readonly fileStats: Readonly<Record<string, LineDelta>>;
  readonly branch: string | null; // null con la HEAD suelta
  readonly detached: boolean;
  readonly headShort: string | null; // 7 caracteres del commit; null en un repo sin commits
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly dirty: boolean;
  readonly added: number; // lineas, de `diff --numstat HEAD`
  readonly removed: number;
  readonly changedFiles: number; // seguidos con cambios (incluye los binarios)
  readonly untracked: number;
}

export type GitSnapshot =
  | { readonly kind: 'unavailable' } // no hay binario de git
  | { readonly kind: 'no-repo' }
  // Hay repo, pero la carpeta no es de confianza: sus hooks y su fsmonitor pueden ejecutar codigo, asi
  // que no se lanza git (D28).
  | { readonly kind: 'untrusted'; readonly repoRoot: string }
  | GitRepoState;

export interface GitParams {
  readonly cwd: string;
  readonly accountDir: string; // para la confianza: suma la de Mage y la del CLI de esa cuenta
}

// Un hunk del diff de un fichero, con la forma que ya entiende `parseStructuredPatch`: `lines` van prefijadas con
// `+`, `-` o un espacio (el contexto).
export interface GitDiffHunk {
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly string[];
}

export interface GitFileDiffParams extends GitParams {
  // Ruta del fichero, absoluta o relativa a `cwd`; main exige que caiga dentro del repo y lanza con ella si no.
  readonly path: string;
}

// El diff de UN fichero contra HEAD, para marcar sus líneas cambiadas en Ficheros:
//   - `unavailable` / `no-repo` / `untrusted` -> sin git, sin repo o sin confianza (no se ejecuta nada).
//   - `untracked` -> git no lo sigue (creado): no hay contra qué comparar.
//   - `clean`     -> sin cambios respecto a HEAD (o ignorado).
//   - `binary`    -> git lo trata como binario.
//   - `changes`   -> los hunks; `full` = con el fichero ENTERO como contexto, o solo con 3 líneas de contexto si es grande.
export type GitFileDiff =
  | { readonly kind: 'unavailable' | 'no-repo' | 'untrusted' | 'untracked' | 'clean' | 'binary' }
  | { readonly kind: 'changes'; readonly hunks: readonly GitDiffHunk[]; readonly full: boolean };

export interface GitSwitchParams extends GitParams {
  readonly name: string;
}
