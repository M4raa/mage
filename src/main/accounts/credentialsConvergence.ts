// Lector del estado de un fichero de credenciales (`.credentials.json`) reducido a metadata: lo usan `adoptLogin` y
// `resolveLoginStatus` para decidir sin tocar el token. Un fichero con el bloque OAuth vaciado (accessToken "",
// refreshToken "", expiresAt 0), que es lo que deja el CLI cuando no puede refrescar, es el mas reciente y a la vez
// inservible: por eso se decide por vigencia del token y nunca por fecha de modificacion. El CLI persiste con
// tmp+rename: un hard link entre ficheros de credenciales moriria sin error ni aviso (medido).
// SEGURIDAD: aqui no viaja ningun token; el lado se describe con metadata (existe, expiresAt, si hay tokens).
// ver docs/arquitectura/cuentas.md

// Estado de un lado (dir de una cuenta) reducido a lo que decide el login. No incluye el mtime a proposito: la fecha
// no participa en la decision.
export interface CredentialsSide {
  readonly path: string;
  readonly exists: boolean;
  readonly expiresAt: number | null; // claudeAiOauth.expiresAt validado (entero > 0); null si no vale
  readonly hasTokens: boolean; // accessToken Y refreshToken presentes y no vacios
}

// --- Frontera de parseo ---------------------------------------------------------------------------

// Metadata del fichero que la capa de FS aporta al parseo (DI: nada de FS aqui dentro).
export interface CredentialsFileMeta {
  readonly path: string;
  readonly exists: boolean;
  readonly json: unknown; // ya leido y parseado; null si no existe / ilegible / JSON inválido
}

// Construye el CredentialsSide validando el JSON externo (nunca se confia en su forma). PURA.
export function parseCredentialsSide(meta: CredentialsFileMeta): CredentialsSide {
  const oauth = readOauthBlock(meta.json);
  return {
    path: meta.path,
    exists: meta.exists,
    expiresAt: readPositiveInteger(oauth?.expiresAt),
    hasTokens: isNonEmptyString(oauth?.accessToken) && isNonEmptyString(oauth?.refreshToken),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOauthBlock(json: unknown): Record<string, unknown> | null {
  if (!isRecord(json) || !isRecord(json.claudeAiOauth)) return null;
  return json.claudeAiOauth;
}

// Entero > 0. Descarta el 0 que escribe el CLI al vaciar el bloque, y cualquier basura no numerica.
function readPositiveInteger(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) return null;
  return value;
}

function isNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}
