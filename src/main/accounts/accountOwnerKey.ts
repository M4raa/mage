import { createHmac } from 'node:crypto';

// Clave estable y no sensible de la cuenta de Claude con la que corrió una conversación. El CLI anota el
// `accountUuid` de `oauthAccount` en sus transcripciones (líneas `session-owner`), y ese uuid no debe llegar a disco,
// logs ni renderer: lo que se guarda y se compara es su HMAC-SHA-256 con una clave aleatoria local (ver ownerKeys.ts),
// así que la clave no se puede enlazar con el uuid ni entre máquinas aunque se filtre la caché de consumo.
// Ver docs/arquitectura/uso.md#invariantes-y-trampas.

const DOMAIN = 'mage-usage-owner:';
const KEY_HEX_CHARS = 32;

// Resumen de un uuid de cuenta con la clave local ya enlazada.
export type OwnerKeyer = (accountUuid: string) => string;

export function accountOwnerKey(accountUuid: string, secret: Buffer): string {
  if (accountUuid.trim().length === 0) throw new Error(`accountUuid vacio al calcular la clave de dueño: ${JSON.stringify(accountUuid)}`);
  if (secret.length === 0) throw new Error('Clave local vacia al calcular la clave de dueño');
  return createHmac('sha256', secret).update(`${DOMAIN}${accountUuid}`).digest('hex').slice(0, KEY_HEX_CHARS);
}

// Cuenta de Mage por clave. Dos cuentas con el mismo login comparten clave y no se puede saber desde cuál se lanzó:
// esa clave no va a ninguna (su consumo queda sin atribuir antes que adivinar).
export function accountsByOwnerKey(entries: readonly { readonly accountId: string; readonly ownerKey: string | null }[]): ReadonlyMap<string, string> {
  const byKey = new Map<string, string>();
  const shared = new Set<string>();
  for (const { accountId, ownerKey } of entries) {
    if (ownerKey === null) continue;
    if (byKey.has(ownerKey)) shared.add(ownerKey);
    byKey.set(ownerKey, accountId);
  }
  for (const key of shared) byKey.delete(key);
  return byKey;
}
