import type { AboutInfo } from '@shared/ipc';

// Datos de «Acerca de»: versiones y dónde leer los avisos de terceros. `THIRD-PARTY-NOTICES.md` lo genera
// `pnpm notices` y viaja junto al ejecutable (`extraFiles`); la app lo enseña en GitHub, fijado al tag de su
// versión para que lo que se lee sea lo de la copia instalada.

const REPO_BLOB_URL = 'https://github.com/M4raa/mage/blob';
const NOTICES_FILENAME = 'THIRD-PARTY-NOTICES.md';
// Sin empaquetar no hay tag que corresponda a lo que corre: se enseña la rama principal.
const UNPACKAGED_REF = 'main';
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface AboutVersions {
  readonly app: string;
  readonly electron: string;
  readonly chromium: string;
  readonly node: string;
}

export function thirdPartyNoticesUrl(version: string, isPackaged: boolean): string {
  if (!SEMVER.test(version)) throw new Error(`Versión de la app que no es semver: ${JSON.stringify(version)}`);
  const ref = isPackaged ? `v${version}` : UNPACKAGED_REF;
  return `${REPO_BLOB_URL}/${ref}/${NOTICES_FILENAME}`;
}

export function buildAboutInfo(versions: AboutVersions, isPackaged: boolean): AboutInfo {
  return { versions, licensesUrl: thirdPartyNoticesUrl(versions.app, isPackaged) };
}
