import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { logStdinErrors } from './childStdin';

describe('logStdinErrors', () => {
  it('logStdinErrors_stdinEpipe_seAnotaSoloElCodeYNoLanza', () => {
    const stdin = new EventEmitter();
    const log = vi.fn();
    logStdinErrors({ stdin }, log, 'codex-login');

    expect(() => stdin.emit('error', Object.assign(new Error('write EPIPE 4/0SecretCode'), { code: 'EPIPE' }))).not.toThrow();

    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith('warn', 'Escritura en el stdin de un proceso fallida (ya había terminado)', { process: 'codex-login', code: 'EPIPE' });
  });

  it('logStdinErrors_errorSinCode_seAnotaConCodeIndefinido', () => {
    const stdin = new EventEmitter();
    const log = vi.fn();
    logStdinErrors({ stdin }, log, 'p');

    stdin.emit('error', new Error('algo'));

    expect(log).toHaveBeenCalledWith('warn', expect.any(String), { process: 'p', code: undefined });
  });
});
