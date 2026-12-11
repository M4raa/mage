// Estado de git de la carpeta de una conversación. Cruza el IPC: solo datos, nada de rutas del binario ni
// salidas crudas.

// Estado de un fichero para la interfaz: una sola letra y color por fila.
export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'conflict' | 'untracked';

export interface GitChangedFile {
  readonly path: string; // relativa a la raiz del repo, con '/'
  readonly origPath: string | null; // solo en renombrados y copiados
  readonly kind: GitChangeKind;
}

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
  readonly upstreamGone: boolean; // hay upstream configurado pero ya no existe en el remoto
  readonly ahead: number;
  readonly behind: number;
  readonly dirty: boolean;
  readonly added: number; // lineas, de `diff --numstat HEAD`
  readonly removed: number;
  readonly changedFiles: number; // seguidos con cambios (incluye los binarios)
  readonly untracked: number;
  readonly files: readonly GitChangedFile[]; // como mucho MAX_CHANGED_FILES
  readonly filesTruncated: boolean;
}

export interface GitLocalBranch {
  readonly name: string;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly gone: boolean;
}

export interface GitRefs {
  readonly local: readonly GitLocalBranch[];
  readonly remote: readonly string[]; // 'origin/x', sin 'origin/HEAD'
  readonly remotes: readonly string[]; // nombres de remotos
  readonly lastFetchAt: number | null; // ms UTC (mtime de FETCH_HEAD); null si nunca
}

export interface GitCommit {
  readonly hash: string; // completo
  readonly short: string;
  readonly author: string;
  readonly at: number; // ms UTC
  readonly subject: string;
}

export type GitSnapshot =
  | { readonly kind: 'unavailable' } // no hay binario de git
  | { readonly kind: 'no-repo' }
  // Hay repo, pero la carpeta no es de confianza: sus hooks y su fsmonitor pueden ejecutar código, así
  // que no se lanza git.
  | { readonly kind: 'untrusted'; readonly repoRoot: string }
  | GitRepoState;

export interface GitParams {
  readonly cwd: string;
  readonly accountDir: string; // para la confianza: suma la de Mage y la del CLI de esa cuenta
}

// Acciones de escritura que main ejecuta contra el repositorio de la carpeta. El renderer nunca construye
// argumentos de git: manda una de estas y main la valida contra lo que acaba de leer.
export type GitAction =
  | { readonly kind: 'fetch' }
  | { readonly kind: 'pull' }
  | { readonly kind: 'publish' }
  | { readonly kind: 'push' } // sube la rama a la de su upstream, sin forzar
  | { readonly kind: 'createBranch'; readonly name: string }
  | { readonly kind: 'switch'; readonly name: string }
  | { readonly kind: 'trackRemote'; readonly ref: string }; // `origin/x`: crea la local `x` siguiendo a la remota
export type GitActionKind = GitAction['kind'];

export interface GitActionParams extends GitParams {
  readonly action: GitAction;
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

// `full`: el fichero ENTERO como contexto (salvo que sea grande); `hunks`: solo 3 líneas de contexto alrededor de cada cambio.
export type GitFileDiffMode = 'full' | 'hunks';

export interface GitFileDiffOptions {
  // Ausente = `full`.
  readonly mode?: GitFileDiffMode;
  // Ruta de origen de un renombrado o copia, tal cual la da el estado (relativa a la raíz del repo): con ella el diff
  // se pide con detección de renombrados y enseña solo lo que cambió, no el fichero entero como añadido. main rechaza
  // una ruta absoluta o con `..`.
  readonly origPath?: string;
}

export interface GitFileDiffParams extends GitParams, GitFileDiffOptions {
  // Ruta del fichero, absoluta o relativa a `cwd`; main exige que caiga dentro del repo y lanza con ella si no.
  readonly path: string;
}

// El diff de UN fichero contra HEAD, para marcar sus líneas cambiadas en Ficheros:
//   - `unavailable` / `no-repo` / `untrusted` -> sin git, sin repo o sin confianza (no se ejecuta nada).
//   - `untracked` -> git no lo sigue (creado): no hay contra qué comparar.
//   - `clean`     -> sin cambios respecto a HEAD (o ignorado).
//   - `binary`    -> git lo trata como binario.
//   - `changes`   -> los hunks; `full` = con el fichero ENTERO como contexto, o solo con 3 líneas de contexto si es grande
//                    o si se pidió el modo `hunks`.
export type GitFileDiff =
  | { readonly kind: 'unavailable' | 'no-repo' | 'untrusted' | 'untracked' | 'clean' | 'binary' }
  | { readonly kind: 'changes'; readonly hunks: readonly GitDiffHunk[]; readonly full: boolean };
