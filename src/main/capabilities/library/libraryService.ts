// Lo que queda de la biblioteca: quitar las skills que copiaron las versiones que traían catálogo propio. Siguen en las
// cuentas de quien las instaló, con su registro en `library.json` y en el de propiedad; quitarlas desde Ajustes › Skills
// borra solo lo propio. Mage ya no instala nada: no hay catálogo. Todo llega inyectado y se prueba en memoria.
import type { CapabilityFs } from '../capabilityFs';
import type { CapabilityEngine } from '../capabilityPackage';
import { installRouteFor, skillRoot } from '../installRoute';
import { uninstallOwnedFiles, type OwnedFilesContext } from '../legacyOwnedFiles';
import { ownershipRegistryPath } from '../ownershipRegistry';
import { findInstall, libraryStatePath, loadLibraryState, sameAccountDir, saveLibraryState, withoutInstall, type LibraryKey, type LibraryState } from './libraryState';

export type LibraryTarget = LibraryKey;

export type LibraryRemoveResult =
  | { readonly status: 'done' }
  | { readonly status: 'modifiedByUser'; readonly items: readonly string[] };

export interface LibraryServiceDeps {
  readonly fs: CapabilityFs;
  readonly userDataDir: string;
  readonly caseInsensitivePaths: boolean;
}

const DONE: LibraryRemoveResult = { status: 'done' };

export class LibraryService {
  constructor(private readonly deps: LibraryServiceDeps) {}

  // La skill copiada que dejó la carpeta `<cuenta>/skills/<base>`, si la hay. Solo cuentan los registros de skills: un MCP
  // o un plugin con el mismo id no es de esa carpeta.
  skillInstallOf(engine: CapabilityEngine, accountDir: string, base: string): LibraryTarget | null {
    const record = this.load().installs.find(
      (item) =>
        item.packageId === base &&
        item.engine === engine &&
        sameAccountDir(item.accountDir, accountDir, this.deps.caseInsensitivePaths) &&
        installRouteFor(item.package, item.engine) === 'ownedFiles',
    );
    return record === undefined ? null : { packageId: record.packageId, engine: record.engine, accountDir: record.accountDir };
  }

  // `discardChanges` solo lo pide Ajustes › Skills tras una segunda confirmación: si el usuario editó la skill, se pierden
  // sus cambios. Sin él, una skill editada no se toca (`modifiedByUser`).
  removeSkill(target: LibraryTarget, discardChanges = false): LibraryRemoveResult {
    const state = this.load();
    const record = findInstall(state, target, this.deps.caseInsensitivePaths);
    if (record === null) throw new Error(`La skill ${target.packageId} no está en la biblioteca de ${target.accountDir}`);
    if (installRouteFor(record.package, record.engine) !== 'ownedFiles') {
      throw new Error(`${target.packageId} no es una skill copiada: la biblioteca solo quita esas`);
    }
    if (record.enabled) {
      const result = this.uninstallFiles(record, discardChanges);
      if (result.status !== 'done') return result;
    }
    saveLibraryState(this.deps.fs, this.statePath(), withoutInstall(state, record, this.deps.caseInsensitivePaths));
    return DONE;
  }

  private uninstallFiles(key: LibraryKey, discardChanges: boolean): LibraryRemoveResult {
    const targetRoot = skillRoot(key.accountDir, key.packageId);
    const target = { packageId: key.packageId, engine: key.engine, scope: 'user' as const, targetRoot };
    const result = uninstallOwnedFiles(this.ownedCtx(), target, discardChanges);
    return result.status === 'modifiedByUser' ? { status: 'modifiedByUser', items: result.paths } : DONE;
  }

  private ownedCtx(): OwnedFilesContext {
    const { fs, userDataDir, caseInsensitivePaths } = this.deps;
    return { fs, registryPath: ownershipRegistryPath(userDataDir), caseInsensitivePaths };
  }

  private load(): LibraryState {
    return loadLibraryState(this.deps.fs, this.statePath());
  }

  private statePath(): string {
    return libraryStatePath(this.deps.userDataDir);
  }
}
