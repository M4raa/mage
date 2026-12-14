import { describe, expect, it, vi } from 'vitest';
import { ensureMicrophoneAccess } from './microphoneAccess';

function preferences(status: string, asked: boolean) {
  return { getMediaAccessStatus: vi.fn(() => status), askForMediaAccess: vi.fn(async () => asked) };
}

describe('ensureMicrophoneAccess', () => {
  it('ensureMicrophoneAccess_macConcedido_noPregunta', async () => {
    const systemPreferences = preferences('granted', false);

    await expect(ensureMicrophoneAccess({ platform: 'darwin', systemPreferences })).resolves.toBe(true);

    expect(systemPreferences.askForMediaAccess).not.toHaveBeenCalled();
  });

  it('ensureMicrophoneAccess_macSinDecidir_pregunta', async () => {
    const systemPreferences = preferences('not-determined', true);

    await expect(ensureMicrophoneAccess({ platform: 'darwin', systemPreferences })).resolves.toBe(true);

    expect(systemPreferences.askForMediaAccess).toHaveBeenCalledWith('microphone');
  });

  it('ensureMicrophoneAccess_macDenegado_false', async () => {
    const systemPreferences = preferences('denied', false);

    await expect(ensureMicrophoneAccess({ platform: 'darwin', systemPreferences })).resolves.toBe(false);
  });

  it('ensureMicrophoneAccess_windowsDenegado_false', async () => {
    const systemPreferences = preferences('denied', true);

    await expect(ensureMicrophoneAccess({ platform: 'win32', systemPreferences })).resolves.toBe(false);
  });

  it('ensureMicrophoneAccess_windowsConcedido_true', async () => {
    const systemPreferences = preferences('granted', false);

    await expect(ensureMicrophoneAccess({ platform: 'win32', systemPreferences })).resolves.toBe(true);
  });

  it('ensureMicrophoneAccess_windowsDesconocido_true', async () => {
    const systemPreferences = preferences('unknown', false);

    await expect(ensureMicrophoneAccess({ platform: 'win32', systemPreferences })).resolves.toBe(true);
  });

  it('ensureMicrophoneAccess_windowsNoPregunta_noLlamaAAskForMediaAccess', async () => {
    const systemPreferences = preferences('not-determined', true);

    await ensureMicrophoneAccess({ platform: 'win32', systemPreferences });

    expect(systemPreferences.getMediaAccessStatus).toHaveBeenCalledWith('microphone');
    expect(systemPreferences.askForMediaAccess).not.toHaveBeenCalled();
  });

  it('ensureMicrophoneAccess_linux_true', async () => {
    const systemPreferences = preferences('denied', false);

    await expect(ensureMicrophoneAccess({ platform: 'linux', systemPreferences })).resolves.toBe(true);

    expect(systemPreferences.getMediaAccessStatus).not.toHaveBeenCalled();
    expect(systemPreferences.askForMediaAccess).not.toHaveBeenCalled();
  });
});
