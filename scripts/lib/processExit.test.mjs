import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readRecordedPids, recordPid, waitForPidsToExit } from './processExit.mjs';

const children = [];
const dirs = [];

afterEach(() => {
  for (const child of children.splice(0)) child.kill();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function startNode(code) {
  const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore', windowsHide: true });
  children.push(child);
  return child;
}

describe('waitForPidsToExit', () => {
  it('waitForPidsToExit_procesoQueSale_devuelveVacio', async () => {
    const child = startNode('setTimeout(() => {}, 300)');

    const alive = await waitForPidsToExit([child.pid], { timeoutMs: 10_000, pollMs: 50 });

    expect(alive).toEqual([]);
  });

  it('waitForPidsToExit_procesoQueSigueVivo_loDevuelveAlAgotarElTope', async () => {
    const child = startNode('setTimeout(() => {}, 60_000)');

    const alive = await waitForPidsToExit([child.pid], { timeoutMs: 200, pollMs: 50 });

    expect(alive).toEqual([child.pid]);
  });

  it('waitForPidsToExit_sinPids_devuelveVacio', async () => {
    expect(await waitForPidsToExit([], { timeoutMs: 200, pollMs: 50 })).toEqual([]);
  });
});

describe('recordPid y readRecordedPids', () => {
  it('readRecordedPids_dosProcesosApuntados_devuelveSusPids', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mage-pids-')), 'pids');
    dirs.push(path.dirname(dir));

    recordPid(dir, 111);
    recordPid(dir, 222);

    expect(readRecordedPids(dir).sort((a, b) => a - b)).toEqual([111, 222]);
  });

  it('readRecordedPids_carpetaQueNoExiste_vacio', () => {
    expect(readRecordedPids(path.join(os.tmpdir(), 'mage-pids-no-existe-xyz'))).toEqual([]);
  });
});
