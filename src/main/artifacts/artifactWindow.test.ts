import { beforeEach, describe, expect, it, vi } from 'vitest';

// Ventanas de mentira: cada `new BrowserWindow(...)` se anota con su partición, y solo `focus`/`show` y los
// eventos que usa `openArtifactWindow` hacen algo.
const created = vi.hoisted(() => [] as { partition: string | undefined; focus: () => void; destroyed: boolean }[]);
vi.mock('electron', () => ({
  screen: { getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 100, height: 100 } }] },
  BrowserWindow: class {
    private readonly self: { partition: string | undefined; focus: () => void; destroyed: boolean };
    readonly webContents = { session: {} };
    constructor(options: { webPreferences: { partition?: string } }) {
      this.self = { partition: options.webPreferences.partition, focus: vi.fn(), destroyed: false };
      created.push(this.self);
    }
    setMenuBarVisibility = vi.fn();
    on = vi.fn();
    loadURL = vi.fn(async () => undefined);
    isDestroyed = () => this.self.destroyed;
    isMinimized = () => false;
    restore = vi.fn();
    focus = () => this.self.focus();
    show = vi.fn();
    close = vi.fn();
  },
}));
vi.mock('./claudeWeb', () => ({ hardenClaudeWebSession: vi.fn(), hardenClaudeWebContents: vi.fn() }));

import { closeWindowsOf, openArtifactWindow, partitionForAccount } from './artifactWindow';

const URL_A = 'https://claude.ai/artifact/vgCreadoA';
const OPTIONS = { onExternal: vi.fn(), backgroundTest: false };

describe('openArtifactWindow', () => {
  beforeEach(() => {
    created.length = 0;
  });

  it('openArtifactWindow_mismaUrlOtraCuenta_abreOtraVentana', () => {
    // Arrange + Act
    openArtifactWindow(URL_A, 'cuenta-uno', OPTIONS);
    openArtifactWindow(URL_A, 'cuenta-dos', OPTIONS);

    // Assert: dos ventanas, cada una en la partición de su cuenta
    expect(created).toHaveLength(2);
    expect(created[0]?.partition).toBe(partitionForAccount('cuenta-uno'));
    expect(created[1]?.partition).toBe(partitionForAccount('cuenta-dos'));
  });

  it('openArtifactWindow_mismaUrlMismaCuenta_enfocaLaQueHay', () => {
    // Arrange
    openArtifactWindow(URL_A, 'cuenta-tres', OPTIONS);

    // Act
    openArtifactWindow(URL_A, 'cuenta-tres', OPTIONS);

    // Assert
    expect(created).toHaveLength(1);
    expect(created[0]?.focus).toHaveBeenCalledTimes(1);
  });

  it('openArtifactWindow_mismaUrlMismaCuentaEnPrueba_noEnfoca', () => {
    // Arrange
    openArtifactWindow(URL_A, 'cuenta-cuatro', { onExternal: vi.fn(), backgroundTest: true });

    // Act
    openArtifactWindow(URL_A, 'cuenta-cuatro', { onExternal: vi.fn(), backgroundTest: true });

    // Assert
    expect(created).toHaveLength(1);
    expect(created[0]?.focus).not.toHaveBeenCalled();
  });

  it('openArtifactWindow_urlAjena_lanzaConElValor', () => {
    expect(() => openArtifactWindow('https://evil.example/artifact/x', 'cuenta-cinco', OPTIONS)).toThrow(/evil\.example/);
    expect(created).toHaveLength(0);
  });
});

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
