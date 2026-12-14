import { describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '@shared/i18n/localizedText';
import type { ClaudeBinary } from './claudeBinaryResolver';
import { checkCliHealth, ClaudeCliMonitor } from './claudeCliStatus';

const BINARY: ClaudeBinary = { path: 'C:\\Users\\ana\\.local\\bin\\claude.exe', source: 'native' };

describe('checkCliHealth', () => {
  it('claudeCliStatus_sinBinario_missing', async () => {
    const runVersion = vi.fn();

    const status = await checkCliHealth({ find: () => null, runVersion });

    expect(status).toEqual({ state: 'missing' });
    expect(runVersion).not.toHaveBeenCalled();
  });

  it('claudeCliStatus_versionNoResponde_broken', async () => {
    const status = await checkCliHealth({ find: () => BINARY, runVersion: () => Promise.reject(new Error('spawnSync claude.exe ETIMEDOUT')) });

    expect(status).toEqual({ state: 'broken', ...BINARY, detail: 'spawnSync claude.exe ETIMEDOUT' });
  });

  it('claudeCliStatus_salidaSinVersion_brokenConLaSalida', async () => {
    const status = await checkCliHealth({ find: () => BINARY, runVersion: () => Promise.resolve('Error: platform package missing\n') });

    expect(status.state).toBe('broken');
    expect(status.state === 'broken' && status.detail).toContain('platform package missing');
  });

  it('claudeCliStatus_versionContesta_ok', async () => {
    const status = await checkCliHealth({ find: () => BINARY, runVersion: () => Promise.resolve('2.1.335 (Claude Code)\n') });

    expect(status).toEqual({ state: 'ok', ...BINARY, version: '2.1.335' });
  });
});

describe('checkCliHealth con un binario sin origen', () => {
  const AGY = { path: 'C:\\Users\\ana\\AppData\\Local\\agy\\bin\\agy.exe' };

  it('checkCliHealth_sinBinario_missing', async () => {
    const runVersion = vi.fn();

    const status = await checkCliHealth({ find: () => null, runVersion });

    expect(status).toEqual({ state: 'missing' });
    expect(runVersion).not.toHaveBeenCalled();
  });

  it('checkCliHealth_versionValida_ok', async () => {
    const status = await checkCliHealth({ find: () => AGY, runVersion: () => Promise.resolve('1.0.3\n') });

    expect(status).toEqual({ state: 'ok', ...AGY, version: '1.0.3' });
  });

  it('checkCliHealth_salidaSinVersion_brokenConLaSalida', async () => {
    const status = await checkCliHealth({ find: () => AGY, runVersion: () => Promise.resolve('usage: agy [flags]\n') });

    expect(status).toEqual({ state: 'broken', ...AGY, detail: '--version: "usage: agy [flags]"' });
  });

  it('checkCliHealth_procesoFalla_brokenConElMotivo', async () => {
    const status = await checkCliHealth({ find: () => AGY, runVersion: () => Promise.reject(new Error('spawn agy.exe ENOENT')) });

    expect(status).toEqual({ state: 'broken', ...AGY, detail: 'spawn agy.exe ENOENT' });
  });
});

describe('ClaudeCliMonitor', () => {
  it('claudeCliStatus_recheckTrasInstalar_pasaAOk', async () => {
    let installed: ClaudeBinary | null = null;
    const onRecheck = vi.fn();
    const monitor = new ClaudeCliMonitor({ find: () => installed, runVersion: () => Promise.resolve('2.1.335 (Claude Code)'), onRecheck });
    expect(await monitor.status()).toEqual({ state: 'missing' });

    installed = BINARY;
    const cached = await monitor.status();
    const rechecked = await monitor.recheck();

    expect(cached).toEqual({ state: 'missing' });
    expect(rechecked).toEqual({ state: 'ok', ...BINARY, version: '2.1.335' });
    expect(onRecheck).toHaveBeenCalledOnce();
    expect(() => monitor.assertLaunchable()).not.toThrow();
  });

  it('assertLaunchable_medidoMissing_lanzaClaudeNotFound', async () => {
    const monitor = new ClaudeCliMonitor({ find: () => null, runVersion: vi.fn(), onRecheck: vi.fn() });
    await monitor.status();

    expect(() => monitor.assertLaunchable()).toThrow(expect.objectContaining({ localized: { key: 'errors.os.claudeNotFound' } }));
  });

  it('assertLaunchable_medidoBroken_lanzaClaudeBrokenConRutaYMotivo', async () => {
    const monitor = new ClaudeCliMonitor({ find: () => BINARY, runVersion: () => Promise.reject(new Error('EACCES')), onRecheck: vi.fn() });
    await monitor.status();

    expect(() => monitor.assertLaunchable()).toThrow(
      expect.objectContaining({ localized: { key: 'errors.os.claudeBroken', values: { path: BINARY.path, detail: 'EACCES' } } }),
    );
  });

  it('assertLaunchable_sinMedirYSinBinario_lanzaSinEsperarAlArranque', () => {
    const monitor = new ClaudeCliMonitor({ find: () => null, runVersion: vi.fn(), onRecheck: vi.fn() });

    expect(() => monitor.assertLaunchable()).toThrow(UserFacingError);
  });

  it('assertLaunchable_sinMedirConBinario_dejaLanzar', () => {
    const monitor = new ClaudeCliMonitor({ find: () => BINARY, runVersion: vi.fn(), onRecheck: vi.fn() });

    expect(() => monitor.assertLaunchable()).not.toThrow();
  });

  it('status_findLanza_noSeQuedaCacheadoElFallo', async () => {
    let fail = true;
    const find = (): ClaudeBinary | null => {
      if (fail) throw new Error('EIO');
      return null;
    };
    const monitor = new ClaudeCliMonitor({ find, runVersion: vi.fn(), onRecheck: vi.fn() });

    await expect(monitor.status()).rejects.toThrow('EIO');
    fail = false;

    expect(await monitor.status()).toEqual({ state: 'missing' });
  });

  it('recheck_medidaViejaAcabaTarde_noPisaLaNueva', async () => {
    let release: (stdout: string) => void = () => undefined;
    const slow = new Promise<string>((resolve) => (release = resolve));
    const runVersion = vi.fn().mockReturnValueOnce(slow).mockRejectedValueOnce(new Error('ENOENT'));
    const monitor = new ClaudeCliMonitor({ find: () => BINARY, runVersion, onRecheck: vi.fn() });

    const first = monitor.status();
    await monitor.recheck();
    release('2.1.335');
    await first;

    expect(() => monitor.assertLaunchable()).toThrow(expect.objectContaining({ localized: expect.objectContaining({ key: 'errors.os.claudeBroken' }) }));
  });
});
