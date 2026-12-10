import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// `Update-PathValue` de resources/installer/mage-path.ps1, ejecutada en el PowerShell de Windows (el que lanzan Mage y
// el desinstalador) sin tocar el registro: añadir y quitar la carpeta deja el PATH del usuario idéntico.

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'resources', 'installer', 'mage-path.ps1');
const DIR = 'C:\\App\\resources\\bin';

function updatePath(current, mode) {
  const fn = /function Update-PathValue[\s\S]*?\n\}/.exec(readFileSync(SCRIPT, 'utf8').replace(/\r\n/g, '\n'))?.[0];
  if (fn === undefined) throw new Error(`No está Update-PathValue en ${SCRIPT}`);
  const call = `${fn}\n[Console]::Out.Write((Update-PathValue $env:MAGE_PATH_CURRENT $env:MAGE_PATH_DIR $env:MAGE_PATH_MODE))`;
  const powershell = path.join(process.env.SystemRoot ?? '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', call], {
    encoding: 'utf8',
    env: { ...process.env, MAGE_PATH_CURRENT: current, MAGE_PATH_DIR: DIR, MAGE_PATH_MODE: mode },
  });
}

describe.skipIf(process.platform !== 'win32')('mage-path.ps1 Update-PathValue', () => {
  it.each([
    ['a;b', 'add', `a;b;${DIR}`],
    ['a;;b', 'add', `a;;b;${DIR}`],
    ['a;', 'add', `a;${DIR};`],
    ['', 'add', DIR],
    [`a;${DIR}\\;b;${DIR.toUpperCase()}`, 'add', `a;b;${DIR}`],
    [`a;${DIR}\\;b`, 'remove', 'a;b'],
    ['a;b', 'remove', 'a;b'],
  ])('updatePathValue_%j_%s_soloTocaLaCarpeta', (current, mode, expected) => {
    expect(updatePath(current, mode)).toBe(expected);
  });

  it.each(['a;b', 'a;;b', 'a;', ';a', 'x;;y;'])('updatePathValue_anadirYQuitar_%j_identico', (value) => {
    expect(updatePath(updatePath(value, 'add'), 'remove')).toBe(value);
  });
});
