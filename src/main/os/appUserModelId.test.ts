import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_ID_FILE_NAME, resolveAppUserModelId } from './appUserModelId';

// El hook de empaquetado es un .mjs sin tipos: se carga por ruta y se le da la forma que este test usa.
const APP_ID_SCRIPT = new URL('../../../scripts/lib/appIdFile.mjs', import.meta.url).href;
const { APP_ID_FILE_NAME: SCRIPT_APP_ID_FILE_NAME } = (await import(/* @vite-ignore */ APP_ID_SCRIPT)) as { APP_ID_FILE_NAME: string };

const RESOURCES = resolve('/apps/Mage/resources');
const EXEC = resolve('/apps/Mage/Mage.exe');

function input(isPackaged: boolean, files: Record<string, string>) {
  return {
    isPackaged,
    execPath: EXEC,
    resourcesPath: RESOURCES,
    readFile: (path: string): string => {
      const text = files[path];
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text;
    },
  };
}

describe('resolveAppUserModelId', () => {
  it('resolveAppUserModelId_empaquetada_usaElAppIdDeSuBuild', () => {
    // Arrange
    const files = { [join(RESOURCES, APP_ID_FILE_NAME)]: 'com.m4raa.mage.updatetest' };
    // Act / Assert
    expect(resolveAppUserModelId(input(true, files))).toBe('com.m4raa.mage.updatetest');
  });

  it('resolveAppUserModelId_sinEmpaquetar_usaElEjecutable', () => {
    // Arrange / Act / Assert
    expect(resolveAppUserModelId(input(false, {}))).toBe(EXEC);
  });

  it('resolveAppUserModelId_empaquetadaSinFichero_lanza', () => {
    // Arrange / Act / Assert
    expect(() => resolveAppUserModelId(input(true, {}))).toThrow(/ENOENT/);
  });

  it.each(['', '  ', 'com.m4raa mage', '-x'])('resolveAppUserModelId_empaquetadaConIdNoValido_lanzaConElValor (%j)', (text) => {
    // Arrange
    const files = { [join(RESOURCES, APP_ID_FILE_NAME)]: text };
    // Act / Assert
    expect(() => resolveAppUserModelId(input(true, files))).toThrow(/AppUserModelID no válido/);
  });

  it('appIdFile_mismoNombreQueElHookDeEmpaquetado', () => {
    // Arrange / Act / Assert
    expect(APP_ID_FILE_NAME).toBe(SCRIPT_APP_ID_FILE_NAME);
  });

  // La Mage real NO puede cambiar de id: las notificaciones y el inicio con sesión ya registrados van con este.
  it('electronBuilder_appIdDeMage_siguenSiendoComM4raaMage', () => {
    // Arrange
    const config = readFileSync(new URL('../../../electron-builder.yml', import.meta.url), 'utf8');
    // Act / Assert
    expect(/^appId: (.+)$/m.exec(config)?.[1]?.trim()).toBe('com.m4raa.mage');
  });
});
