import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { installerWithoutRelaunch, pathsOutside, realProfileLeftovers, testProfileEnv } from './updateTestProfile.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const PROFILE = path.resolve('/tmp/mage-update-test-x');

describe('testProfileEnv', () => {
  it('testProfileEnv_perfilAbsoluto_apuntaLasCuatroVariablesDentro', () => {
    // Arrange
    const base = { PATH: 'p', USERPROFILE: 'C:\\Users\\real', HOME: 'C:\\Users\\real' };
    // Act
    const env = testProfileEnv(base, PROFILE);
    // Assert
    expect(env).toEqual({
      PATH: 'p',
      USERPROFILE: PROFILE,
      HOME: PROFILE,
      APPDATA: path.join(PROFILE, 'AppData', 'Roaming'),
      LOCALAPPDATA: path.join(PROFILE, 'AppData', 'Local'),
    });
    expect(base.USERPROFILE).toBe('C:\\Users\\real');
  });

  it.each([undefined, '', 'relativo'])('testProfileEnv_perfilNoAbsoluto_lanzaConElValor (%j)', (dir) => {
    // Arrange / Act / Assert
    expect(() => testProfileEnv({}, dir)).toThrow(/no absoluto/);
  });
});

describe('pathsOutside', () => {
  it('pathsOutside_mezcla_devuelveSoloLasDeFuera', () => {
    // Arrange
    const inside = path.join(PROFILE, '.claude');
    const insideOtherCase = path.join(PROFILE.toUpperCase(), '.codex');
    const sibling = `${PROFILE}-otro`;
    const real = path.resolve('/Users/real/.claude');
    // Act / Assert
    expect(pathsOutside([inside, insideOtherCase, sibling, real], PROFILE)).toEqual([sibling, real]);
  });

  it('pathsOutside_vacia_devuelveVacia', () => {
    // Arrange / Act / Assert
    expect(pathsOutside([], PROFILE)).toEqual([]);
  });
});

describe('installerWithoutRelaunch', () => {
  it('installerWithoutRelaunch_conCustomInstall_saleAlFinalDelBloque', () => {
    // Arrange
    const nsh = '!macro customHeader\n  X\n!macroend\n\n!macro customInstall\n  A\n!macroend\n\n!macro customUnInstall\n  B\n!macroend\n';
    // Act
    const result = installerWithoutRelaunch(nsh);
    // Assert
    expect(result).toBe('!macro customHeader\n  X\n!macroend\n\n!macro customInstall\n  A\n  !insertmacro quitSuccess\n!macroend\n\n!macro customUnInstall\n  B\n!macroend\n');
  });

  it('installerWithoutRelaunch_finDeLineaWindows_tambien', () => {
    // Arrange / Act
    const result = installerWithoutRelaunch('!macro customInstall\r\n  A\r\n!macroend\r\n');
    // Assert
    expect(result).toContain('  A\r\n  !insertmacro quitSuccess\n!macroend');
  });

  it.each([undefined, '', '!macro customUnInstall\n!macroend\n'])('installerWithoutRelaunch_sinCustomInstall_lanza (%j)', (nsh) => {
    // Arrange / Act / Assert
    expect(() => installerWithoutRelaunch(nsh)).toThrow(/customInstall/);
  });

  it('installerWithoutRelaunch_elDeMage_saleUnaVez', () => {
    // Arrange
    const nsh = readFileSync(path.join(REPO_ROOT, 'resources', 'brand', 'installer.nsh'), 'utf-8');
    // Act
    const result = installerWithoutRelaunch(nsh);
    // Assert
    expect(result.match(/quitSuccess/g)).toHaveLength(1);
    expect(result.indexOf('quitSuccess')).toBeLessThan(result.indexOf('!macro customUnInstall'));
  });
});

describe('realProfileLeftovers', () => {
  const REAL = { APPDATA: path.resolve('/real/Roaming'), LOCALAPPDATA: path.resolve('/real/Local') };
  const APP_DATA_DIR = path.join(REAL.APPDATA, 'MageUpdateTest');
  const UPDATER_DIR = path.join(REAL.LOCALAPPDATA, 'mage-update-test-updater');
  const reader = (listing) => (dir) => listing[dir] ?? null;

  it('realProfileLeftovers_nada_vacio', () => {
    // Arrange / Act / Assert
    expect(realProfileLeftovers(REAL, reader({}))).toEqual({ remove: [], unexpected: [] });
  });

  it('realProfileLeftovers_soloLoDelFrom_seBorran', () => {
    // Arrange
    const listing = { [APP_DATA_DIR]: ['installer-language'], [UPDATER_DIR]: ['installer.exe'] };
    // Act / Assert
    expect(realProfileLeftovers(REAL, reader(listing))).toEqual({ remove: [APP_DATA_DIR, UPDATER_DIR], unexpected: [] });
  });

  it('realProfileLeftovers_laAppEscribio_inesperadoYNoSeBorra', () => {
    // Arrange
    const listing = { [APP_DATA_DIR]: ['installer-language', 'settings.json', 'logs'], [UPDATER_DIR]: ['installer.exe', 'pending'] };
    // Act
    const result = realProfileLeftovers(REAL, reader(listing));
    // Assert
    expect(result.remove).toEqual([]);
    expect(result.unexpected).toEqual([path.join(APP_DATA_DIR, 'settings.json'), path.join(APP_DATA_DIR, 'logs'), path.join(UPDATER_DIR, 'pending')]);
  });

  it('realProfileLeftovers_carpetaVacia_seBorra', () => {
    // Arrange / Act / Assert
    expect(realProfileLeftovers(REAL, reader({ [UPDATER_DIR]: [] })).remove).toEqual([UPDATER_DIR]);
  });

  it.each([{}, { APPDATA: '', LOCALAPPDATA: 'x' }])('realProfileLeftovers_sinVariable_lanza (%j)', (env) => {
    // Arrange / Act / Assert
    expect(() => realProfileLeftovers(env, reader({}))).toThrow(/Falta la variable APPDATA/);
  });
});
