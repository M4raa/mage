// Estado de git de la carpeta de una conversacion (P-026 3.5, fase A). Cruza el IPC: solo datos, nada
// de rutas del binario ni salidas crudas.

// Estado de un fichero para la interfaz: una sola letra y color por fila.
export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'conflict' | 'untracked';

export interface GitChangedFile {
  readonly path: string; // relativa a la raiz del repo, con '/'
  readonly origPath: string | null; // solo en renombrados y copiados
  readonly kind: GitChangeKind;
}

export interface GitRepoState {
  readonly kind: 'repo';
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
  // Hay repo, pero la carpeta no es de confianza: sus hooks y su fsmonitor pueden ejecutar codigo, asi
  // que no se lanza git (D28).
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
  | { readonly kind: 'createBranch'; readonly name: string }
  | { readonly kind: 'switch'; readonly name: string }
  | { readonly kind: 'trackRemote'; readonly ref: string }; // `origin/x`: crea la local `x` siguiendo a la remota
export type GitActionKind = GitAction['kind'];

export interface GitActionParams extends GitParams {
  readonly action: GitAction;
}
