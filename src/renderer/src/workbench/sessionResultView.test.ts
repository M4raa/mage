import { describe, expect, it } from 'vitest';
import { sessionResultMessage } from '@shared/systemWrappers';
import type { BackgroundSession } from './backgroundWork';
import { liveSubsessionStatus, sessionResultSummary, subsessionInfo, type SubsessionLookup } from './sessionResultView';
import type { AccountConversation } from './sidebarModel';
import type { Tab } from './types';

const tab = (over: Partial<Tab>): Tab => ({ id: 't1', accountId: 'a', accountAlias: 'a', cwd: '/p', model: 'm', provider: 'claude', title: 'x', ...over });
const entry = (sessionId: string, providerId?: 'codex'): AccountConversation => ({
  item: { sessionId, configDir: 'a', cwd: '/p', title: 'h', updatedAtMs: 1, sizeBytes: 1, isScheduled: false, ...(providerId === undefined ? {} : { providerId }) },
  accountId: 'a',
});
const lookup = (over: Partial<SubsessionLookup>): SubsessionLookup => ({
  tabs: [], sessionIdByChat: {}, statusByChat: {}, history: [], backgroundSessions: {}, accountProviders: {}, ...over,
});
const background = (over: Partial<BackgroundSession>): Readonly<Record<string, BackgroundSession>> => ({
  s1: { sessionId: 's1', conversationId: 'c-1', title: 't', accountId: 'acc-codex', state: 'working', sinceMs: 1, ...over },
});

describe('liveSubsessionStatus', () => {
  const live = (tabId: string | null) => ({ sessionId: 's1', tabId });

  it('liveSubsessionStatus_pestanaTransmitiendo_working', () => {
    expect(liveSubsessionStatus(live('t9'), lookup({ statusByChat: { t9: 'streaming' } }))).toBe('working');
  });

  it('liveSubsessionStatus_pestanaPidePermiso_needsAction', () => {
    expect(liveSubsessionStatus(live('t9'), lookup({ statusByChat: { t9: 'needs_permission' } }))).toBe('needs_action');
  });

  it('liveSubsessionStatus_pestanaConError_error', () => {
    expect(liveSubsessionStatus(live('t9'), lookup({ statusByChat: { t9: 'error' } }))).toBe('error');
  });

  it('liveSubsessionStatus_segundoPlanoTerminada_done', () => {
    expect(liveSubsessionStatus(live(null), lookup({ backgroundSessions: background({ state: 'done' }) }))).toBe('done');
  });

  it('liveSubsessionStatus_esperaASuCreadora_needsAction', () => {
    expect(liveSubsessionStatus(live(null), lookup({ backgroundSessions: background({ state: 'working', awaitingCreator: true }) }))).toBe('needs_action');
  });

  it('liveSubsessionStatus_sinPestanaNiSegundoPlano_closed', () => {
    expect(liveSubsessionStatus(live(null), lookup({}))).toBe('closed');
  });
});

describe('subsessionInfo', () => {
  it('subsessionInfo_pestanaEscribiendo_proveedorDeLaPestanaYTrabajando', () => {
    const info = subsessionInfo('c-1', lookup({ tabs: [tab({ id: 't9', provider: 'codex', resumeSessionId: 'c-1' })], statusByChat: { t9: 'streaming' } }));

    expect(info).toEqual({ providerId: 'codex', status: 'working' });
  });

  it.each([
    ['needs_permission', 'needs_action'],
    ['idle', 'done'],
    ['error', 'error'],
  ] as const)('subsessionInfo_pestanaEn_%s_estado_%s', (chatStatus, status) => {
    const info = subsessionInfo('c-1', lookup({ tabs: [tab({ id: 't9', resumeSessionId: 'c-1' })], statusByChat: { t9: chatStatus } }));

    expect(info.status).toBe(status);
  });

  it('subsessionInfo_pestanaSinEstadoTodavia_hecha', () => {
    const info = subsessionInfo('c-1', lookup({ tabs: [tab({ id: 't9', resumeSessionId: 'c-1' })] }));

    expect(info.status).toBe('done');
  });

  it('subsessionInfo_segundoPlano_proveedorDeSuCuentaYSuEstado', () => {
    const info = subsessionInfo('c-1', lookup({ backgroundSessions: background({ state: 'needs_action' }), accountProviders: { 'acc-codex': 'codex' } }));

    expect(info).toEqual({ providerId: 'codex', status: 'needs_action' });
  });

  it('subsessionInfo_soloEnHistorialSinProveedor_claudeYCerrada', () => {
    const info = subsessionInfo('c-1', lookup({ history: [entry('c-1')] }));

    expect(info).toEqual({ providerId: 'claude', status: 'closed' });
  });

  it('subsessionInfo_soloEnHistorialDeCodex_proveedorDeLaFila', () => {
    const info = subsessionInfo('c-1', lookup({ history: [entry('c-1', 'codex')] }));

    expect(info).toEqual({ providerId: 'codex', status: 'closed' });
  });

  it('subsessionInfo_enNingunSitio_sinProveedorYCerrada', () => {
    expect(subsessionInfo('c-1', lookup({}))).toEqual({ providerId: null, status: 'closed' });
  });
});

describe('sessionResultSummary', () => {
  it('sessionResultSummary_respuestaDeSubsesion_tituloIdYPrimeraLinea', () => {
    const text = sessionResultMessage({ title: 'Saludo', conversationId: 'c-1', text: '\n\nhola 7\nsegunda línea' });

    expect(sessionResultSummary(text)).toEqual({ name: 'Saludo', conversationId: 'c-1', firstLine: 'hola 7' });
  });

  it('sessionResultSummary_cuerpoVacio_primeraLineaVacia', () => {
    expect(sessionResultSummary(sessionResultMessage({ title: 'T', conversationId: 'c', text: '   ' }))?.firstLine).toBe('');
  });

  it('sessionResultSummary_textoNormal_null', () => {
    expect(sessionResultSummary('hola, revisa esto')).toBeNull();
  });

  it('sessionResultSummary_otroEnvoltorio_null', () => {
    expect(sessionResultSummary('<system-reminder>\nx\n</system-reminder>')).toBeNull();
  });
});
