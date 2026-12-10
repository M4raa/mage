import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathsOutside, testProfileEnv } from './updateTestProfile.mjs';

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
