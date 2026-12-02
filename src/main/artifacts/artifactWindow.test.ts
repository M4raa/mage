import { describe, expect, it, vi } from 'vitest';
import { closeWindowsOf, partitionForAccount } from './artifactWindow';

// Solo la parte PURA: la ventana en si depende de Electron y se revisa a mano (mismo criterio que
// oauthWindow). Lo que si hay que blindar es la partition, porque de ella depende que dos cuentas NO
// compartan sesion de claude.ai — que es el punto entero de 2.4.

describe('partitionForAccount', () => {
  const ACCOUNT = 'C:\\Users\\usuario\\.claude-p';

  it('partitionForAccount_mismaCuenta_devuelveSiempreLoMismo', () => {
    // Si el hash cambiara entre versiones, el usuario tendria que volver a iniciar sesion en todas sus
    // cuentas: la estabilidad es parte del contrato.
    expect(partitionForAccount(ACCOUNT)).toBe(partitionForAccount(ACCOUNT));
    expect(partitionForAccount(ACCOUNT)).toMatch(/^persist:mage-artifact-[0-9a-f]{16}$/);
  });

  it('partitionForAccount_cuentasDistintas_partitionsDistintas', () => {
    expect(partitionForAccount(ACCOUNT)).not.toBe(partitionForAccount('C:\\Users\\usuario\\.claude'));
  });

  it('partitionForAccount_rutaConCaracteresRaros_devuelvePartitionValida', () => {
    // El config dir trae separadores, dos puntos y puede traer espacios o acentos: nada de eso vale en
    // el nombre de una partition.
    const partition = partitionForAccount('/home/usuario ñ/.claude:raro');

    expect(partition).toMatch(/^persist:mage-artifact-[0-9a-f]{16}$/);
  });

  it('partitionForAccount_cadenaVacia_lanza', () => {
    expect(() => partitionForAccount('')).toThrow(/config dir vacio.*""/i);
    expect(() => partitionForAccount('   ')).toThrow(/config dir vacio/i);
  });
});

describe('closeWindowsOf', () => {
  function entry(accountDir: string, destroyed = false) {
    return { accountDir, window: { isDestroyed: vi.fn(() => destroyed), close: vi.fn() } };
  }

  it('closeWindowsOf_twoAccounts_closesOnlyThatAccount', () => {
    const mine = entry('cuenta-a');
    const other = entry('cuenta-b');
    const windows = new Map([['https://claude.ai/artifact/1', mine], ['https://claude.ai/artifact/2', other]]);

    const closed = closeWindowsOf(windows, 'cuenta-a');

    expect(closed).toBe(1);
    expect(mine.window.close).toHaveBeenCalledTimes(1);
    expect(other.window.close).not.toHaveBeenCalled();
  });

  it('closeWindowsOf_destroyedWindow_isSkipped', () => {
    const gone = entry('cuenta-a', true);

    const closed = closeWindowsOf(new Map([['https://claude.ai/artifact/1', gone]]), 'cuenta-a');

    expect(closed).toBe(0);
    expect(gone.window.close).not.toHaveBeenCalled();
  });

  it('closeWindowsOf_noWindows_zero', () => {
    expect(closeWindowsOf(new Map(), 'cuenta-a')).toBe(0);
  });
});
