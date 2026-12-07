import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accountOwnerKey, accountsByOwnerKey } from './accountOwnerKey';

const UUID_A = '11111111-2222-4333-8444-555555555555';
const UUID_B = '66666666-7777-4888-9999-000000000000';
const SECRET_A = Buffer.alloc(32, 1);
const SECRET_B = Buffer.alloc(32, 2);

describe('accountOwnerKey', () => {
  it('accountOwnerKey_mismoUuidYMismaClave_mismoResultadoSinElUuid', () => {
    const key = accountOwnerKey(UUID_A, SECRET_A);

    expect(key).toBe(accountOwnerKey(UUID_A, SECRET_A));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).not.toContain(UUID_A.slice(0, 8));
  });

  it('accountOwnerKey_claveDistinta_resultadoDistinto', () => {
    expect(accountOwnerKey(UUID_A, SECRET_A)).not.toBe(accountOwnerKey(UUID_A, SECRET_B));
  });

  it('accountOwnerKey_uuidsDistintos_clavesDistintas', () => {
    expect(accountOwnerKey(UUID_A, SECRET_A)).not.toBe(accountOwnerKey(UUID_B, SECRET_A));
  });

  it('accountOwnerKey_noEsElResumenSinSalDelUuid_aunqueSeConozcaElUuid', () => {
    const unsalted = createHash('sha256').update(`mage-usage-owner:${UUID_A}`).digest('hex').slice(0, 32);

    expect(accountOwnerKey(UUID_A, SECRET_A)).not.toBe(unsalted);
  });

  it('accountOwnerKey_vacio_lanza', () => {
    expect(() => accountOwnerKey('  ', SECRET_A)).toThrow(/accountUuid/);
  });

  it('accountOwnerKey_claveVacia_lanza', () => {
    expect(() => accountOwnerKey(UUID_A, Buffer.alloc(0))).toThrow(/clave/);
  });
});

describe('accountsByOwnerKey', () => {
  it('accountsByOwnerKey_cadaClaveASuCuenta_lasSinClaveFuera', () => {
    const map = accountsByOwnerKey([{ accountId: 'a', ownerKey: 'k1' }, { accountId: 'b', ownerKey: 'k2' }, { accountId: 'c', ownerKey: null }]);

    expect([...map.entries()]).toEqual([['k1', 'a'], ['k2', 'b']]);
  });

  it('accountsByOwnerKey_dosCuentasConLaMismaClave_ningunaSeLlevaLaClave', () => {
    // Dos config dirs con el mismo login: no se puede saber desde cuál se lanzó, así que no se adivina.
    const map = accountsByOwnerKey([{ accountId: 'a', ownerKey: 'k1' }, { accountId: 'b', ownerKey: 'k1' }, { accountId: 'c', ownerKey: 'k3' }]);

    expect([...map.entries()]).toEqual([['k3', 'c']]);
  });

  it('accountsByOwnerKey_vacio_mapaVacio', () => {
    expect(accountsByOwnerKey([]).size).toBe(0);
  });
});
