import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { applyInstallOptions, assertOffered, installOptionsAvailability, startHidden, loginItemSettings, type InstallApplyDeps, type InstallContext } from './installOptions';

const EXEC_DIR = join('C:', 'Users', 'ana', 'AppData', 'Local', 'Programs', 'Mage');
const DESKTOP = join('C:', 'Users', 'ana', 'Desktop');
const UNINSTALLER = join(EXEC_DIR, 'Uninstall Mage.exe');
const SHORTCUT = join(DESKTOP, 'Mage.lnk');

function context(overrides: Partial<InstallContext> = {}, existing: readonly string[] = [UNINSTALLER, SHORTCUT]): InstallContext {
  return {
    platform: 'win32',
    isPackaged: true,
    execPath: join(EXEC_DIR, 'Mage.exe'),
    productName: 'Mage',
    desktopDir: DESKTOP,
    openAtLogin: false,
    exists: (path) => existing.includes(path),
    ...overrides,
  };
}

function applyDeps(overrides: Partial<InstallApplyDeps> = {}): InstallApplyDeps {
  return {
    runPathScript: vi.fn(async () => undefined),
    desktopShortcut: SHORTCUT,
    exists: () => true,
    removeFile: vi.fn(async () => undefined),
    setOpenAtLogin: vi.fn(),
    now: () => 0,
    ...overrides,
  };
}

describe('installOptionsAvailability', () => {
  it('installOptionsAvailability_windowsNsisEmpaquetada_ofreceLasTres', () => {
    const info = installOptionsAvailability(context());
    expect(info.folder).toBe(EXEC_DIR);
    expect(info.options).toEqual([
      { id: 'path', checked: true },
      { id: 'desktopShortcut', checked: true },
      { id: 'openAtLogin', checked: false },
    ]);
  });

  it('installOptionsAvailability_msiSinDesinstaladorNsis_sinPath', () => {
    const ids = installOptionsAvailability(context({}, [SHORTCUT])).options.map((option) => option.id);
    expect(ids).toEqual(['desktopShortcut', 'openAtLogin']);
  });

  it('installOptionsAvailability_sinEmpaquetar_ninguna', () => {
    expect(installOptionsAvailability(context({ isPackaged: false })).options).toEqual([]);
  });

  it('installOptionsAvailability_linux_ninguna', () => {
    expect(installOptionsAvailability(context({ platform: 'linux' })).options).toEqual([]);
  });

  it('installOptionsAvailability_macos_soloInicioConSesion', () => {
    expect(installOptionsAvailability(context({ platform: 'darwin', openAtLogin: true })).options).toEqual([{ id: 'openAtLogin', checked: true }]);
  });

  it('installOptionsAvailability_escritorioSinAcceso_desmarcada', () => {
    const desktop = installOptionsAvailability(context({}, [UNINSTALLER])).options.find((option) => option.id === 'desktopShortcut');
    expect(desktop).toEqual({ id: 'desktopShortcut', checked: false });
  });

  it('installOptionsAvailability_sinEscritorio_ofreceLasDemas', () => {
    const ids = installOptionsAvailability(context({ desktopDir: null })).options.map((option) => option.id);
    expect(ids).toEqual(['path', 'openAtLogin']);
  });
});

describe('applyInstallOptions', () => {
  it('applyInstallOptions_pathFalla_sigueConLasDemasYLoDice', async () => {
    const deps = applyDeps({ runPathScript: vi.fn(async () => Promise.reject(new Error('powershell salió con 1'))) });
    const results = await applyInstallOptions(
      [
        { id: 'path', enable: true },
        { id: 'desktopShortcut', enable: false },
        { id: 'openAtLogin', enable: true },
      ],
      deps,
    );
    expect(results.map((result) => [result.id, result.ok])).toEqual([
      ['path', false],
      ['desktopShortcut', true],
      ['openAtLogin', true],
    ]);
    expect(results[0]?.error).toBe('powershell salió con 1');
    expect(deps.removeFile).toHaveBeenCalledWith(SHORTCUT);
    expect(deps.setOpenAtLogin).toHaveBeenCalledWith(true);
  });

  it('applyInstallOptions_pathDesmarcado_quitaLaCarpeta', async () => {
    const deps = applyDeps();
    await applyInstallOptions([{ id: 'path', enable: false }], deps);
    expect(deps.runPathScript).toHaveBeenCalledWith('remove');
  });

  it('applyInstallOptions_escritorioDesmarcadoYAusente_noHaceNada', async () => {
    const deps = applyDeps({ exists: () => false });
    const results = await applyInstallOptions([{ id: 'desktopShortcut', enable: false }], deps);
    expect(results).toEqual([{ id: 'desktopShortcut', enable: false, ok: true, ms: 0 }]);
    expect(deps.removeFile).not.toHaveBeenCalled();
  });

  it('applyInstallOptions_mideElTiempoDeCadaTarea', async () => {
    let clock = 0;
    const deps = applyDeps({ now: () => (clock += 250) });
    const [result] = await applyInstallOptions([{ id: 'openAtLogin', enable: false }], deps);
    expect(result?.ms).toBe(250);
  });

  it('applyInstallOptions_sinEscritorio_aplicaPathEInicio', async () => {
    const deps = applyDeps({ desktopShortcut: null });
    const results = await applyInstallOptions(
      [
        { id: 'path', enable: true },
        { id: 'openAtLogin', enable: true },
      ],
      deps,
    );
    expect(results.map((result) => [result.id, result.ok])).toEqual([
      ['path', true],
      ['openAtLogin', true],
    ]);
    expect(deps.runPathScript).toHaveBeenCalledWith('add');
    expect(deps.setOpenAtLogin).toHaveBeenCalledWith(true);
  });

  it('applyInstallOptions_sinEscritorio_saltaElAcceso', async () => {
    const deps = applyDeps({ desktopShortcut: null });
    const results = await applyInstallOptions([{ id: 'desktopShortcut', enable: false }], deps);
    expect(results).toEqual([{ id: 'desktopShortcut', enable: false, ok: true, ms: 0 }]);
    expect(deps.removeFile).not.toHaveBeenCalled();
  });

  it('applyInstallOptions_vacia_ningunResultado', async () => {
    expect(await applyInstallOptions([], applyDeps())).toEqual([]);
  });
});

describe('loginItemSettings', () => {
  it('applyInstallOptions_inicioConSesionWindows_pasaHidden', () => {
    expect(loginItemSettings('win32', true)).toEqual({ openAtLogin: true, args: ['--hidden'] });
  });

  it('loginItemSettings_macos_sinArgumentos', () => {
    expect(loginItemSettings('darwin', true)).toEqual({ openAtLogin: true });
  });
});

describe('assertOffered', () => {
  it('assertOffered_noOfrecida_lanzaConLaOpcion', () => {
    expect(() => assertOffered({ id: 'path', enable: true }, { folder: EXEC_DIR, options: [] })).toThrow('path');
  });

  it('assertOffered_ofrecida_noLanza', () => {
    expect(() => assertOffered({ id: 'path', enable: true }, { folder: EXEC_DIR, options: [{ id: 'path', checked: true }] })).not.toThrow();
  });
});

describe('startHidden', () => {
  it('startHidden_conArgYBandeja_noEnseña', () => {
    expect(startHidden({ platform: 'win32', argv: ['Mage.exe', '--hidden'], trayAvailable: true })).toBe(true);
  });

  it('startHidden_sinBandeja_enseña', () => {
    expect(startHidden({ platform: 'win32', argv: ['Mage.exe', '--hidden'], trayAvailable: false })).toBe(false);
  });

  it('startHidden_sinArg_enseña', () => {
    expect(startHidden({ platform: 'win32', argv: ['Mage.exe'], trayAvailable: true })).toBe(false);
  });

  it('startHidden_macos_enseña', () => {
    expect(startHidden({ platform: 'darwin', argv: ['Mage', '--hidden'], trayAvailable: true })).toBe(false);
  });
});
