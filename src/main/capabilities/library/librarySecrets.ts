// Id en la bóveda de la clave de un MCP con clave que instaló el catálogo de una versión anterior. Solo se usa para
// pasarlo a los MCP comunes y borrar la clave vieja (`legacyLibraryMcp`).
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { LibraryKey } from './libraryState';

const ACCOUNT_HASH_HEX_CHARS = 16;

// `library|<motor>|<huella de la cuenta>|<paquete>|<nombre>`: una clave por cuenta, motor y paquete.
export function librarySecretId(key: LibraryKey, name: string, caseInsensitive: boolean): string {
  const dir = resolve(key.accountDir);
  const normalized = caseInsensitive ? dir.toLowerCase() : dir;
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, ACCOUNT_HASH_HEX_CHARS);
  return `library|${key.engine}|${hash}|${key.packageId}|${name}`;
}
