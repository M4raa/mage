import { describe, expect, it, vi } from 'vitest';
import type { WebContents } from 'electron';
import { decidePermission, installMediaPermissionHandlers, type PermissionSession } from './mediaPermissions';

const WORKBENCH = {} as WebContents;
const OTHER_WINDOW = {} as WebContents;
const RENDERER_URL = 'file:///app/renderer/index.html';

type RequestHandler = Parameters<PermissionSession['setPermissionRequestHandler']>[0];
type CheckHandler = Parameters<PermissionSession['setPermissionCheckHandler']>[0];

function install() {
  let request: RequestHandler | null = null;
  let check: CheckHandler | null = null;
  const session: PermissionSession = {
    setPermissionRequestHandler: (handler) => {
      request = handler;
    },
    setPermissionCheckHandler: (handler) => {
      check = handler;
    },
  };
  const log = vi.fn();
  installMediaPermissionHandlers(session, (contents) => contents === WORKBENCH, (url) => url === RENDERER_URL, log);
  // `isMainFrame`: por defecto el marco principal; 'unknown' = Electron no dice de qué marco viene. `requestingUrl`: por
  // defecto la del renderer de Mage; `null` = Electron no la manda.
  const ask = (
    contents: WebContents,
    permission: string,
    mediaTypes?: readonly string[],
    isMainFrame: boolean | 'unknown' = true,
    requestingUrl: string | null = RENDERER_URL,
  ): boolean => {
    const callback = vi.fn();
    request?.(contents, permission, callback, {
      ...(mediaTypes !== undefined && { mediaTypes }),
      ...(isMainFrame !== 'unknown' && { isMainFrame }),
      ...(requestingUrl !== null && { requestingUrl }),
    });
    return callback.mock.calls[0]?.[0] as boolean;
  };
  const query = (
    contents: WebContents | null,
    permission: string,
    mediaType?: string,
    isMainFrame: boolean | 'unknown' = true,
    requestingUrl: string | null = RENDERER_URL,
  ): boolean =>
    check?.(contents, permission, 'file://', {
      ...(mediaType !== undefined && { mediaType }),
      ...(isMainFrame !== 'unknown' && { isMainFrame }),
      ...(requestingUrl !== null && { requestingUrl }),
    }) ?? false;
  return { ask, query, log };
}

describe('decidePermission', () => {
  it('decidePermission_audioDesdeWorkbench_concede', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio'], requester: 'workbench' })).toBe(true);
  });

  it('decidePermission_audioYVideo_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio', 'video'], requester: 'workbench' })).toBe(false);
  });

  it('decidePermission_soloVideo_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['video'], requester: 'workbench' })).toBe(false);
  });

  it('decidePermission_audioDesdeOtraVentana_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio'], requester: 'other' })).toBe(false);
  });

  it('decidePermission_subframeDelWorkbench_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio'], requester: 'workbench-subframe' })).toBe(false);
  });

  it('decidePermission_portapapelesDesdeSubframeDelWorkbench_concede', () => {
    expect(decidePermission({ permission: 'clipboard-sanitized-write', mediaTypes: [], requester: 'workbench-subframe' })).toBe(true);
  });

  it('decidePermission_audioDeUnMarcoPrincipalConOrigenAjeno_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio'], requester: 'workbench-foreign-origin' })).toBe(false);
  });

  it('decidePermission_mediaSinTipos_deniega', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: [], requester: 'workbench' })).toBe(false);
    expect(decidePermission({ permission: 'media', mediaTypes: ['unknown'], requester: 'workbench' })).toBe(false);
  });

  it('decidePermission_portapapelesEscritura_concede', () => {
    expect(decidePermission({ permission: 'clipboard-sanitized-write', mediaTypes: [], requester: 'workbench' })).toBe(true);
    expect(decidePermission({ permission: 'clipboard-sanitized-write', mediaTypes: [], requester: 'other' })).toBe(true);
  });

  it('decidePermission_portapapelesLectura_deniega', () => {
    expect(decidePermission({ permission: 'clipboard-read', mediaTypes: [], requester: 'workbench' })).toBe(false);
  });

  it('decidePermission_sinWebContents_deniegaTodo', () => {
    expect(decidePermission({ permission: 'media', mediaTypes: ['audio'], requester: 'none' })).toBe(false);
    expect(decidePermission({ permission: 'clipboard-sanitized-write', mediaTypes: [], requester: 'none' })).toBe(false);
  });
});

describe('installMediaPermissionHandlers', () => {
  it('installMediaPermissionHandlers_peticionDeAudio_soloLaConcedeAlWorkbench', () => {
    const { ask, log } = install();

    expect(ask(WORKBENCH, 'media', ['audio'])).toBe(true);
    expect(ask(OTHER_WINDOW, 'media', ['audio'])).toBe(false);
    expect(ask(WORKBENCH, 'media', ['audio', 'video'])).toBe(false);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('installMediaPermissionHandlers_audioDesdeSubframeDelWorkbench_deniegaYAvisaComoElResto', () => {
    const { ask, query, log } = install();

    expect(ask(WORKBENCH, 'media', ['audio'], false)).toBe(false);
    expect(query(WORKBENCH, 'media', 'audio', false)).toBe(false);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), { permission: 'media:audio' });
  });

  it.each(['https://evil.example/', 'file:///x', 'about:blank', '', null])(
    'installMediaPermissionHandlers_marcoPrincipalConOrigenAjeno_deniegaElAudio (%j)',
    (requestingUrl) => {
      const { ask, query, log } = install();

      expect(ask(WORKBENCH, 'media', ['audio'], true, requestingUrl)).toBe(false);
      expect(query(WORKBENCH, 'media', 'audio', true, requestingUrl)).toBe(false);
      expect(log).toHaveBeenCalledWith('warn', expect.any(String), { permission: 'media:audio' });
    },
  );

  it('installMediaPermissionHandlers_origenAjeno_noQuitaElPortapapeles', () => {
    const { ask } = install();

    expect(ask(WORKBENCH, 'clipboard-sanitized-write', undefined, true, 'https://evil.example/')).toBe(true);
  });

  it('installMediaPermissionHandlers_audioSinSaberElMarco_deniega', () => {
    const { ask, query } = install();

    expect(ask(WORKBENCH, 'media', ['audio'], 'unknown')).toBe(false);
    expect(query(WORKBENCH, 'media', 'audio', 'unknown')).toBe(false);
  });

  it('installMediaPermissionHandlers_notificaciones_deniegaYAvisaUnaVez', () => {
    const { ask, log } = install();

    expect(ask(WORKBENCH, 'notifications')).toBe(false);
    expect(ask(WORKBENCH, 'notifications')).toBe(false);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), { permission: 'notifications' });
  });

  it('installMediaPermissionHandlers_mediaDeAudioYDeVideo_avisaPorSeparado', () => {
    const { ask, log } = install();

    ask(WORKBENCH, 'media', ['video']);
    ask(OTHER_WINDOW, 'media', ['audio']);
    ask(WORKBENCH, 'media', ['video']);

    expect(log.mock.calls.map((call) => (call[2] as { permission: string }).permission)).toEqual(['media:video', 'media:audio']);
  });

  it('installMediaPermissionHandlers_concesion_noAvisa', () => {
    const { ask, query, log } = install();

    ask(WORKBENCH, 'media', ['audio']);
    ask(WORKBENCH, 'clipboard-sanitized-write');
    query(WORKBENCH, 'media', 'audio');

    expect(log).not.toHaveBeenCalled();
  });

  it('installMediaPermissionHandlers_consultaSinWebContents_deniega', () => {
    const { query } = install();

    expect(query(null, 'media', 'audio')).toBe(false);
    expect(query(null, 'clipboard-sanitized-write')).toBe(false);
  });

  it('installMediaPermissionHandlers_consultaDeMedia_usaSuUnicoTipo', () => {
    const { query } = install();

    expect(query(WORKBENCH, 'media', 'audio')).toBe(true);
    expect(query(WORKBENCH, 'media', 'video')).toBe(false);
    expect(query(WORKBENCH, 'media', 'unknown')).toBe(false);
    expect(query(WORKBENCH, 'media')).toBe(false);
    expect(query(OTHER_WINDOW, 'media', 'audio')).toBe(false);
  });
});
