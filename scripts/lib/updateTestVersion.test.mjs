import { describe, expect, it } from 'vitest';
import { appVersionFromFileVersion, nextPatchVersion } from './updateTestVersion.mjs';

describe('nextPatchVersion', () => {
  it('nextPatchVersion_0_1_9_0_1_10', () => {
    expect(nextPatchVersion('0.1.9')).toBe('0.1.10');
  });

  it('nextPatchVersion_parcheDeVariasCifras_suma', () => {
    expect(nextPatchVersion('1.20.99')).toBe('1.20.100');
  });

  it.each(['0.1', '0.1.9-beta.1', '', 'v0.1.9', null])('nextPatchVersion_noSemver_lanzaConElValor %j', (version) => {
    expect(() => nextPatchVersion(version)).toThrow(`Versión no semver (x.y.z): ${JSON.stringify(version)}`);
  });
});

describe('appVersionFromFileVersion', () => {
  it('appVersionFromFileVersion_cuatroNumeros_quitaElCuarto', () => {
    expect(appVersionFromFileVersion('0.1.10.0')).toBe('0.1.10');
  });

  it.each(['0.1.10', '0.1.10.1', '', null])('appVersionFromFileVersion_otraForma_lanzaConElValor %j', (version) => {
    expect(() => appVersionFromFileVersion(version)).toThrow(`ProductVersion inesperada (x.y.z.0): ${JSON.stringify(version)}`);
  });
});
