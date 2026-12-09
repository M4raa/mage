import { describe, expect, it } from 'vitest';
import { UserFacingError } from '@shared/i18n/localizedText';
import { claudeResolverDeps, findClaudeBinary, isClaudeDesktopBundled, resolveClaudeBinary, type ResolverDeps } from './claudeBinaryResolver';

describe('claudeResolverDeps', () => {
  // Variable de prueba: solo sin empaquetar; instalada, Mage lanza el Claude que encuentra.
  it.each([
    [false, 'D:\\mio\\claude.exe'],
    [true, undefined],
  ])('claudeResolverDeps_empaquetada_%s_mageClaudeBin', (isPackaged, expected) => {
    expect(claudeResolverDeps(isPackaged, { MAGE_CLAUDE_BIN: 'D:\\mio\\claude.exe' }).binOverride).toBe(expected);
  });
});

const HOME = 'C:\\Users\\ana';
const APPDATA = 'C:\\Users\\ana\\AppData\\Roaming';
const NPM_PKG = `${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code`;
const DESKTOP_EXE = 'C:\\Users\\ana\\AppData\\Local\\Claude-Data\\claude_ab12cd\\claude-code\\2.1.335\\b4d854cb6e07\\claude.exe';

function existing(paths: readonly string[]): (path: string) => boolean {
  return (path) => paths.includes(path);
}

function windowsDeps(overrides: Partial<ResolverDeps>): ResolverDeps {
  return { platform: 'win32', homedir: HOME, fileExists: () => false, arch: 'x64', appData: APPDATA, pathMatches: () => [], ...overrides };
}

function posixDeps(overrides: Partial<ResolverDeps>): ResolverDeps {
  return { platform: 'linux', homedir: '/home/ana', fileExists: () => false, arch: 'x64', pathMatches: () => [], ...overrides };
}

describe('findClaudeBinary', () => {
  it('findClaudeBinary_instaladorOficial_loDevuelveConOrigenNative', () => {
    const official = `${HOME}\\.local\\bin\\claude.exe`;

    const result = findClaudeBinary(windowsDeps({ fileExists: existing([official, `${NPM_PKG}\\bin\\claude.exe`]) }));

    expect(result).toEqual({ path: official, source: 'native' });
  });

  it('findClaudeBinary_soloNpmConNativoAnidado_devuelveElNativo', () => {
    const nested = `${NPM_PKG}\\node_modules\\@anthropic-ai\\claude-code-win32-x64\\claude.exe`;

    const result = findClaudeBinary(windowsDeps({ fileExists: existing([nested, `${NPM_PKG}\\bin\\claude.exe`]) }));

    expect(result).toEqual({ path: nested, source: 'npm' });
  });

  it('findClaudeBinary_soloNpmConNativoAlLado_devuelveElNativo', () => {
    const sibling = `${APPDATA}\\npm\\node_modules\\@anthropic-ai\\claude-code-win32-x64\\claude.exe`;

    expect(findClaudeBinary(windowsDeps({ fileExists: existing([sibling]) }))).toEqual({ path: sibling, source: 'npm' });
  });

  it('findClaudeBinary_soloNpmConBinDelPaquete_devuelveBinClaudeExe', () => {
    const bin = `${NPM_PKG}\\bin\\claude.exe`;

    expect(findClaudeBinary(windowsDeps({ fileExists: existing([bin]) }))).toEqual({ path: bin, source: 'npm' });
  });

  it('findClaudeBinary_npmEnPrefijoPropioPorClaudeCmdEnPath_loEncuentra', () => {
    const prefix = 'D:\\herramientas\\node';
    const native = `${prefix}\\node_modules\\@anthropic-ai\\claude-code\\node_modules\\@anthropic-ai\\claude-code-win32-x64\\claude.exe`;
    const pathMatches = (bin: string): readonly string[] => (bin === 'claude.cmd' ? [`${prefix}\\claude.cmd`] : []);

    const result = findClaudeBinary(windowsDeps({ appData: undefined, pathMatches, fileExists: existing([native]) }));

    expect(result).toEqual({ path: native, source: 'npm' });
  });

  it('findClaudeBinary_arm64_usaElPaqueteArm64', () => {
    const x64 = `${NPM_PKG}\\node_modules\\@anthropic-ai\\claude-code-win32-x64\\claude.exe`;
    const arm64 = `${NPM_PKG}\\node_modules\\@anthropic-ai\\claude-code-win32-arm64\\claude.exe`;

    const result = findClaudeBinary(windowsDeps({ arch: 'arm64', fileExists: existing([x64, arm64]) }));

    expect(result).toEqual({ path: arm64, source: 'npm' });
  });

  it('findClaudeBinary_pathMuerto_null', () => {
    // `pathMatches` ya descarta las carpetas que no existen: un PATH que solo apunta a carpetas muertas no da nada.
    expect(findClaudeBinary(windowsDeps({ pathMatches: () => [] }))).toBeNull();
  });

  it('findClaudeBinary_soloCopiaDeClaudeDesktopEnPath_null', () => {
    const pathMatches = (bin: string): readonly string[] => (bin === 'claude.exe' ? [DESKTOP_EXE] : []);

    expect(findClaudeBinary(windowsDeps({ pathMatches }))).toBeNull();
  });

  it('findClaudeBinary_desktopYOtroEnPath_devuelveElOtro', () => {
    const other = 'D:\\bin\\claude.exe';
    const pathMatches = (bin: string): readonly string[] => (bin === 'claude.exe' ? [DESKTOP_EXE, other] : []);

    expect(findClaudeBinary(windowsDeps({ pathMatches }))).toEqual({ path: other, source: 'path' });
  });

  it('findClaudeBinary_override_ganaATodo', () => {
    const result = findClaudeBinary(windowsDeps({ binOverride: 'D:\\mio\\claude.exe', fileExists: () => true }));

    expect(result).toEqual({ path: 'D:\\mio\\claude.exe', source: 'override' });
  });

  it('findClaudeBinary_overrideInexistente_nullSinCaerAOtro', () => {
    const official = `${HOME}\\.local\\bin\\claude.exe`;

    expect(findClaudeBinary(windowsDeps({ binOverride: 'D:\\no-existe\\claude.exe', fileExists: existing([official]) }))).toBeNull();
  });

  it('findClaudeBinary_posixEnPath_loDevuelve', () => {
    const pathMatches = (bin: string): readonly string[] => (bin === 'claude' ? ['/home/ana/.npm-global/bin/claude'] : []);

    expect(findClaudeBinary(posixDeps({ pathMatches }))).toEqual({ path: '/home/ana/.npm-global/bin/claude', source: 'path' });
  });

  it('findClaudeBinary_posixInstaladorOficial_antesQueHomebrew', () => {
    const result = findClaudeBinary(posixDeps({ platform: 'darwin', fileExists: existing(['/home/ana/.local/bin/claude', '/opt/homebrew/bin/claude']) }));

    expect(result).toEqual({ path: '/home/ana/.local/bin/claude', source: 'native' });
  });

  it('findClaudeBinary_posixHomebrew_devuelveRutaAbsoluta', () => {
    expect(findClaudeBinary(posixDeps({ platform: 'darwin', fileExists: existing(['/opt/homebrew/bin/claude']) }))).toEqual({ path: '/opt/homebrew/bin/claude', source: 'path' });
  });
});

describe('resolveClaudeBinary', () => {
  it('resolveClaudeBinary_nada_lanzaClaudeNotFound', () => {
    expect(() => resolveClaudeBinary(windowsDeps({}))).toThrow(UserFacingError);
    expect(() => resolveClaudeBinary(windowsDeps({}))).toThrow(expect.objectContaining({ localized: { key: 'errors.os.claudeNotFound' } }));
  });

  it('resolveClaudeBinary_instalado_devuelveLaRuta', () => {
    const official = `${HOME}\\.local\\bin\\claude.exe`;

    expect(resolveClaudeBinary(windowsDeps({ fileExists: existing([official]) }))).toBe(official);
  });
});

describe('isClaudeDesktopBundled', () => {
  it('isClaudeDesktopBundled_rutaDeDesktop_true', () => {
    expect(isClaudeDesktopBundled(DESKTOP_EXE)).toBe(true);
  });

  it('isClaudeDesktopBundled_rutaNormal_false', () => {
    expect(isClaudeDesktopBundled(`${HOME}\\.local\\bin\\claude.exe`)).toBe(false);
    expect(isClaudeDesktopBundled('/home/ana/.local/bin/claude')).toBe(false);
  });
});
