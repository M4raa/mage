import { describe, expect, it } from 'vitest';
import { testOnlyEnv } from './testOnlyEnv';

describe('testOnlyEnv', () => {
  it.each([
    [false, 'D:\\x\\cli.exe', 'D:\\x\\cli.exe'],
    [true, 'D:\\x\\cli.exe', undefined],
    [false, undefined, undefined],
    [true, undefined, undefined],
  ])('testOnlyEnv_empaquetada_%s_valor_%s_devuelve_%s', (isPackaged, value, expected) => {
    expect(testOnlyEnv(isPackaged, value)).toBe(expected);
  });
});
