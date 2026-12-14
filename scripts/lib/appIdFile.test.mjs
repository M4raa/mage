import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_ID_FILE_NAME, writeAppIdFile } from './appIdFile.mjs';

const dirs = [];
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-app-id-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeAppIdFile', () => {
  it('writeAppIdFile_appIdValido_loEscribeTalCual', () => {
    // Arrange
    const dir = tempDir();
    // Act
    const file = writeAppIdFile(dir, 'com.m4raa.mage.updatetest');
    // Assert
    expect(file).toBe(path.join(dir, APP_ID_FILE_NAME));
    expect(fs.readFileSync(file, 'utf8')).toBe('com.m4raa.mage.updatetest');
  });

  it.each([undefined, '', 'com.m4raa mage', '-com.m4raa.mage'])('writeAppIdFile_appIdNoValido_lanzaConElValor (%j)', (appId) => {
    // Arrange
    const dir = tempDir();
    // Act / Assert
    expect(() => writeAppIdFile(dir, appId)).toThrow(/appId no válido/);
    expect(fs.existsSync(path.join(dir, APP_ID_FILE_NAME))).toBe(false);
  });
});
