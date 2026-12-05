import { describe, expect, it, vi } from 'vitest';
import { localized } from '@shared/i18n/localizedText';
import { agyCommandName, agyResolverDeps, agySpawnCommand, findAgyBinary, resolveAgyBinary, type AgyResolverDeps } from './agyBinaryResolver';

// Ruta MEDIDA en Windows el 2026-08-11: %LOCALAPPDATA%\agy\bin\agy.exe.
const WINDOWS_PATH = 'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe';

function deps(overrides: Partial<AgyResolverDeps> = {}): AgyResolverDeps {
  return {
    platform: 'win32',
    homedir: 'C:\\Users\\u',
    fileExists: () => false,
    commandInPath: () => false,
    ...overrides,
  };
}

describe('agyBinaryResolver', () => {
  it('agyCommandName_porPlataforma_devuelveElNombreDelBinario', () => {
    expect(agyCommandName('win32')).toBe('agy.exe');
    expect(agyCommandName('darwin')).toBe('agy');
    expect(agyCommandName('linux')).toBe('agy');
  });

  it('findAgyBinary_conOverride_ganaSobreTodoLoDemas', () => {
    const found = findAgyBinary(deps({ binOverride: 'D:\\mio\\agy.exe', fileExists: () => true, commandInPath: () => true }));

    expect(found).toBe('D:\\mio\\agy.exe');
  });

  // Como las demás variables de prueba: solo sin empaquetar.
  it.each([
    [false, 'D:\\mio\\agy.exe'],
    [true, undefined],
  ])('agyResolverDeps_empaquetada_%s_mageAgyBin', (isPackaged, expected) => {
    expect(agyResolverDeps(isPackaged, { MAGE_AGY_BIN: 'D:\\mio\\agy.exe' }).binOverride).toBe(expected);
  });

  it('findAgyBinary_overrideVacio_seIgnora', () => {
    const found = findAgyBinary(deps({ binOverride: '', commandInPath: () => true }));

    expect(found).toBe('agy.exe');
  });

  it('findAgyBinary_windowsConLocalAppData_devuelveEsaRuta', () => {
    const found = findAgyBinary(
      deps({ localAppData: 'C:\\Users\\u\\AppData\\Local', fileExists: (path) => path === WINDOWS_PATH }),
    );

    expect(found).toBe(WINDOWS_PATH);
  });

  // Sin %LOCALAPPDATA% en el entorno todavia se prueba su ubicacion convencional bajo HOME.
  it('findAgyBinary_windowsSinLocalAppData_caeAlCandidatoBajoHome', () => {
    const found = findAgyBinary(deps({ fileExists: (path) => path === WINDOWS_PATH }));

    expect(found).toBe(WINDOWS_PATH);
  });

  it('findAgyBinary_sinCandidatoPeroEnElPath_devuelveElNombreDelComando', () => {
    const found = findAgyBinary(deps({ platform: 'linux', homedir: '/home/u', commandInPath: () => true }));

    expect(found).toBe('agy');
  });

  // En POSIX no hay ninguna ruta de instalacion medida: NO se inventa ninguna, se resuelve por PATH.
  it('findAgyBinary_posix_noPruebaRutasNoMedidas', () => {
    const probed: string[] = [];
    findAgyBinary(
      deps({
        platform: 'darwin',
        homedir: '/Users/u',
        fileExists: (path) => {
          probed.push(path);
          return false;
        },
      }),
    );

    expect(probed).toEqual([]);
  });

  it('findAgyBinary_noInstalado_devuelveNull', () => {
    expect(findAgyBinary(deps())).toBeNull();
  });

  it('resolveAgyBinary_instalado_devuelveLaRuta', () => {
    expect(resolveAgyBinary(deps({ commandInPath: () => true }))).toBe('agy.exe');
  });

  // Un `spawn ENOENT` a secas no explica que hay que instalar `agy`: el error dice que hacer (no MAGE_AGY_BIN, que la app
  // instalada ignora).
  it('resolveAgyBinary_noInstalado_lanzaDiciendoComoArreglarlo', () => {
    expect(() => resolveAgyBinary(deps())).toThrow(/agy install/);
    expect(() => resolveAgyBinary(deps())).not.toThrow(/MAGE_AGY_BIN/);
    expect(() => resolveAgyBinary(deps())).toThrow(/agy\.exe/);
    expect(() => resolveAgyBinary(deps())).toThrow(expect.objectContaining({ localized: localized('errors.os.agyNotFound', { command: agyCommandName('win32') }) }));
  });
});

const SCRIPT = 'C:\\repo\\scripts\\fake-agy-acp-server.mjs';
const ELECTRON = 'C:\\repo\\node_modules\\electron\\dist\\electron.exe';
const INSTALLED = 'C:\\Users\\u\\AppData\\Local\\agy\\bin\\agy.exe';

describe('agySpawnCommand', () => {
  it('agySpawnCommand_scriptOverrideUnpackaged_usesElectronNode', () => {
    const log = vi.fn();

    const result = agySpawnCommand(['acp'], { resolver: deps({ binOverride: SCRIPT }), isPackaged: false, execPath: ELECTRON, log });

    expect(result).toEqual({ command: ELECTRON, args: [SCRIPT, 'acp'], env: { ELECTRON_RUN_AS_NODE: '1' } });
    expect(log).not.toHaveBeenCalled();
  });

  it('agySpawnCommand_scriptOverridePackaged_ignoredWithWarning', () => {
    const log = vi.fn();

    const result = agySpawnCommand(['acp'], { resolver: deps({ binOverride: SCRIPT, fileExists: (path) => path === INSTALLED }), isPackaged: true, execPath: ELECTRON, log });

    expect(result).toEqual({ command: INSTALLED, args: ['acp'], env: {} });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('MAGE_AGY_BIN'), { binOverride: SCRIPT });
  });

  // Un binario (no un script) en MAGE_AGY_BIN cambiaba el agy de la app instalada: empaquetada, la variable se ignora.
  it('agySpawnCommand_binarioEnLaVariableConLaAppEmpaquetada_seIgnora', () => {
    vi.stubEnv('MAGE_AGY_BIN', 'C:\\otro\\programa.exe');
    try {
      const result = agySpawnCommand(['acp'], { isPackaged: true, execPath: ELECTRON, log: vi.fn() });

      expect(result.command).not.toBe('C:\\otro\\programa.exe');
    } catch (error) {
      expect(String(error)).not.toContain('programa.exe'); // sin agy instalado en la máquina de los tests: no la usó
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('agySpawnCommand_noOverride_resolvesBinary', () => {
    const result = agySpawnCommand(['acp'], { resolver: deps({ commandInPath: () => true }), isPackaged: false, execPath: ELECTRON, log: vi.fn() });

    expect(result).toEqual({ command: 'agy.exe', args: ['acp'], env: {} });
  });
});
