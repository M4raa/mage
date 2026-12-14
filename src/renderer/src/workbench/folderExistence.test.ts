import { describe, expect, it, vi } from 'vitest';
import { EXISTS_DIRS_MAX } from '@shared/ipc';
import { existingDirs } from './folderExistence';

describe('existingDirs', () => {
  it('existingDirs_masDeSesentaYCuatro_partesEnTrozosDelTope', async () => {
    // Arrange
    const paths = Array.from({ length: EXISTS_DIRS_MAX + 6 }, (_, i) => `C:\\d${i}`);
    const existsDirs = vi.fn(async (chunk: readonly string[]) => chunk.map((path) => !path.endsWith('5')));

    // Act
    const exists = await existingDirs([...paths, paths[0] as string], existsDirs);

    // Assert
    expect(existsDirs.mock.calls.map(([chunk]) => chunk.length)).toEqual([EXISTS_DIRS_MAX, 6]);
    expect(exists.size).toBe(paths.length);
    expect(exists.get('C:\\d5')).toBe(false);
    expect(exists.get(`C:\\d${EXISTS_DIRS_MAX + 2}`)).toBe(true);
    expect(exists.get(`C:\\d${EXISTS_DIRS_MAX + 1}`)).toBe(false);
  });

  it('existingDirs_listaVacia_noLlamaAMain', async () => {
    const existsDirs = vi.fn();

    const exists = await existingDirs([], existsDirs);

    expect(exists.size).toBe(0);
    expect(existsDirs).not.toHaveBeenCalled();
  });

  it('existingDirs_fallaUnTrozo_lanzaConElError', async () => {
    const paths = Array.from({ length: EXISTS_DIRS_MAX + 1 }, (_, i) => `C:\\d${i}`);
    const existsDirs = vi.fn(async (chunk: readonly string[]) => {
      if (chunk.length === 1) throw new Error('IPC caído');
      return chunk.map(() => true);
    });

    await expect(existingDirs(paths, existsDirs)).rejects.toThrow('IPC caído');
  });

  it('existingDirs_respuestaCorta_laRutaSinRespuestaNoEntra', async () => {
    const exists = await existingDirs(['C:\\a', 'C:\\b'], async () => [false]);

    expect([...exists]).toEqual([['C:\\a', false]]);
  });
});
