import { describe, expect, it } from 'vitest';
import { firstExistingPath, testBinOverride } from './agentBinaryResolver';

describe('testBinOverride', () => {
  it.each([
    [false, 'D:\\x\\cli.exe', 'D:\\x\\cli.exe'],
    [true, 'D:\\x\\cli.exe', undefined],
    [false, undefined, undefined],
    [true, undefined, undefined],
  ])('testBinOverride_empaquetada_%s_valor_%s_devuelve_%s', (isPackaged, value, expected) => {
    expect(testBinOverride(isPackaged, value)).toBe(expected);
  });
});

describe('firstExistingPath', () => {
  it('primeraCandidataExiste_laDevuelve', () => {
    expect(firstExistingPath(['/a', '/b'], (p) => p === '/a')).toBe('/a');
  });

  it('soloLaSegundaExiste_devuelveLaSegunda', () => {
    expect(firstExistingPath(['/a', '/b'], (p) => p === '/b')).toBe('/b');
  });

  it('ningunaExiste_devuelveNull', () => {
    expect(firstExistingPath(['/a', '/b'], () => false)).toBeNull();
  });

  it('listaVacia_devuelveNull', () => {
    expect(firstExistingPath([], () => true)).toBeNull();
  });
});
