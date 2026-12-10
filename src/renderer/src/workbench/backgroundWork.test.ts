import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { foreignText } from '@shared/i18n/localizedText';
import {
  backgroundLabel,
  backgroundMetaPatch,
  backgroundMoveBlockedReason,
  backgroundOfConversation,
  countBackgroundWork,
  countWorkingConversations,
  endsBackgroundEntry,
  nextBackgroundState,
  shouldBackgroundOnClose,
  tabCloseDecision,
  tabMoveBlockedReason,
  type BackgroundSession,
} from './backgroundWork';

// Evento minimo del tipo pedido (los campos que no mira `nextBackgroundState` van con lo justo).
function event(kind: MageEvent['kind']): MageEvent {
  if (kind === 'result') {
    return { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } };
  }
  if (kind === 'error') return { kind: 'error', localized: foreignText('roto') };
  if (kind === 'permission_cancelled') return { kind: 'permission_cancelled', requestId: 'r1' };
  if (kind === 'permission_request') {
    return {
      kind: 'permission_request',
      request: {
        requestId: 'r1',
        toolUseId: 't1',
        toolName: 'Bash',
        input: {},
        description: null,
        requiresUserInteraction: false,
        displayName: null,
      },
    };
  }
  return { kind: 'stream_delta', text: 'hola' };
}

describe('shouldBackgroundOnClose', () => {
  it('shouldBackgroundOnClose_agenteTrabajando_devuelveTrue', () => {
    expect(shouldBackgroundOnClose('streaming')).toBe(true);
  });

  it('shouldBackgroundOnClose_permisoPendiente_devuelveTrue', () => {
    expect(shouldBackgroundOnClose('needs_permission')).toBe(true);
  });

  it('shouldBackgroundOnClose_conversacionParadaOSinEstado_devuelveFalse', () => {
    expect(shouldBackgroundOnClose('idle')).toBe(false);
    expect(shouldBackgroundOnClose('error')).toBe(false);
    expect(shouldBackgroundOnClose(undefined)).toBe(false);
  });
});

describe('tabCloseDecision', () => {
  it('tabCloseDecision_sinTrabajo_close', () => {
    expect(tabCloseDecision('idle', true, 'ask')).toBe('close');
    expect(tabCloseDecision(undefined, true, 'stop')).toBe('close');
  });

  it('tabCloseDecision_sinSesion_close', () => {
    expect(tabCloseDecision('streaming', false, 'ask')).toBe('close');
  });

  it('tabCloseDecision_streamingYAsk_ask', () => {
    expect(tabCloseDecision('streaming', true, 'ask')).toBe('ask');
  });

  it('tabCloseDecision_permisoPendienteYStop_stop', () => {
    expect(tabCloseDecision('needs_permission', true, 'stop')).toBe('stop');
  });

  it('tabCloseDecision_streamingYBackground_background', () => {
    expect(tabCloseDecision('streaming', true, 'background')).toBe('background');
  });
});

describe('nextBackgroundState', () => {
  it('nextBackgroundState_finDeTurno_pasaAPendienteDeRevision', () => {
    expect(nextBackgroundState('working', event('result'))).toBe('done');
  });

  it('nextBackgroundState_error_tambienCierraElTrabajo', () => {
    expect(nextBackgroundState('working', event('error'))).toBe('done');
  });

  it('nextBackgroundState_peticionDePermiso_pasaAPendienteDeAccion', () => {
    expect(nextBackgroundState('working', event('permission_request'))).toBe('needs_action');
  });

  it('nextBackgroundState_permisoCancelado_vuelveATrabajando', () => {
    expect(nextBackgroundState('needs_action', event('permission_cancelled'))).toBe('working');
  });

  it('nextBackgroundState_permisoCanceladoSinPermisoPendiente_noCambiaNada', () => {
    expect(nextBackgroundState('done', event('permission_cancelled'))).toBe('done');
  });

  it('nextBackgroundState_eventoDeRuido_devuelveElMismoEstado', () => {
    expect(nextBackgroundState('working', event('stream_delta'))).toBe('working');
  });

  it('nextBackgroundState_terminadaYLlegaActividad_vuelveATrabajando', () => {
    expect(nextBackgroundState('done', { kind: 'stream_delta', text: 'x' })).toBe('working');
  });

  it('nextBackgroundState_trabajandoYLlegaTexto_sinCambio', () => {
    expect(nextBackgroundState('working', { kind: 'assistant_text', text: 'x' })).toBe('working');
  });
});

describe('backgroundMetaPatch', () => {
  const entry: BackgroundSession = { sessionId: 's1', conversationId: undefined, title: 't', accountId: 'a', state: 'working', sinceMs: 1 };
  const init: MageEvent = { kind: 'session_init', sessionId: 'hilo-1', model: 'm', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [] };

  it('backgroundMetaPatch_sessionInitSinConversacion_laApunta', () => {
    expect(backgroundMetaPatch(entry, init)).toEqual({ ...entry, conversationId: 'hilo-1' });
  });

  it('backgroundMetaPatch_esperaACreadora_laMarca', () => {
    const patched = backgroundMetaPatch(entry, { kind: 'delegation_waiting', creatorId: 'c', waiting: true });
    expect(patched?.awaitingCreator).toBe(true);
  });

  it('backgroundMetaPatch_textoNormal_null', () => {
    expect(backgroundMetaPatch(entry, { kind: 'stream_delta', text: 'x' })).toBeNull();
  });
});

describe('endsBackgroundEntry', () => {
  it('endsBackgroundEntry_closedByMage_true', () => {
    expect(endsBackgroundEntry({ kind: 'closed_by_mage' })).toBe(true);
  });

  it('endsBackgroundEntry_backgroundExpired_true', () => {
    expect(endsBackgroundEntry({ kind: 'background_expired' })).toBe(true);
  });

  it('endsBackgroundEntry_result_false', () => {
    expect(endsBackgroundEntry(event('result'))).toBe(false);
  });
});

describe('backgroundLabel', () => {
  it('backgroundLabel_cadaEstado_tieneSuTextoEnCastellano', () => {
    expect(backgroundLabel('working')).toBe('en segundo plano');
    expect(backgroundLabel('needs_action')).toBe('pendiente de acción');
    expect(backgroundLabel('done')).toBe('pendiente de revisión');
  });
});

describe('tabMoveBlockedReason', () => {
  it('tabMoveBlockedReason_turnoEnMarcha_daElMotivo', () => {
    expect(tabMoveBlockedReason('streaming')).toMatch(/turno en marcha/);
    expect(tabMoveBlockedReason('needs_permission')).toMatch(/turno en marcha/);
  });

  it('tabMoveBlockedReason_ociosaOSinEstado_null', () => {
    expect(tabMoveBlockedReason('idle')).toBeNull();
    expect(tabMoveBlockedReason(undefined)).toBeNull();
  });
});

describe('backgroundMoveBlockedReason', () => {
  const session = (state: BackgroundSession['state']): BackgroundSession => ({
    sessionId: 's',
    conversationId: 's',
    title: 't',
    accountId: 'a',
    state,
    sinceMs: 0,
  });

  it('backgroundMoveBlockedReason_trabajandoOPendiente_daElMotivo', () => {
    expect(backgroundMoveBlockedReason(session('working'))).toMatch(/segundo plano/);
    expect(backgroundMoveBlockedReason(session('needs_action'))).toMatch(/segundo plano/);
  });

  it('backgroundMoveBlockedReason_terminadaOSinSesion_null', () => {
    expect(backgroundMoveBlockedReason(session('done'))).toBeNull();
    expect(backgroundMoveBlockedReason(undefined)).toBeNull();
  });
});

describe('backgroundOfConversation', () => {
  const codex: BackgroundSession = { sessionId: 'uuid-mage', conversationId: 'thread-1', title: 't', accountId: 'a', state: 'working', sinceMs: 0 };
  const sinHilo: BackgroundSession = { ...codex, sessionId: 'uuid-2', conversationId: undefined };

  it('backgroundOfConversation_hiloDeCodex_encuentraLaSesionViva', () => {
    expect(backgroundOfConversation({ [codex.sessionId]: codex }, 'thread-1')?.sessionId).toBe('uuid-mage');
  });

  it('backgroundOfConversation_idDeSesionVivaOSinHilo_noEncuentraNada', () => {
    expect(backgroundOfConversation({ [codex.sessionId]: codex, [sinHilo.sessionId]: sinHilo }, 'uuid-mage')).toBeUndefined();
    expect(backgroundOfConversation({}, 'thread-1')).toBeUndefined();
  });
});

describe('countWorkingConversations', () => {
  const session = (state: BackgroundSession['state']): BackgroundSession => ({
    sessionId: state,
    conversationId: state,
    title: 't',
    accountId: 'a',
    state,
    sinceMs: 0,
  });

  it('countWorkingConversations_turnosEnMarchaYSegundoPlanoVivo_losSuma', () => {
    const total = countWorkingConversations(['streaming', 'needs_permission', 'idle', 'error', undefined], [session('working'), session('needs_action'), session('done')]);

    expect(total).toBe(4);
  });

  it('countWorkingConversations_nadaTrabajando_cero', () => {
    expect(countWorkingConversations([], [])).toBe(0);
    expect(countWorkingConversations(['idle'], [session('done')])).toBe(0);
  });
});

describe('countBackgroundWork', () => {
  const entry = (state: BackgroundSession['state']): BackgroundSession => ({ sessionId: state, conversationId: state, title: 't', accountId: 'a', state, sinceMs: 0 });

  it('countBackgroundWork_trabajandoEsperandoYTerminada_soloCuentaLasVivas', () => {
    const sessions = { w: entry('working'), n: entry('needs_action'), d: entry('done') };

    expect(countBackgroundWork(sessions)).toBe(2);
  });

  it('countBackgroundWork_vacio_cero', () => {
    expect(countBackgroundWork({})).toBe(0);
  });
});
