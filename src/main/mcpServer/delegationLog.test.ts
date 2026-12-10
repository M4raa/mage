import { describe, expect, it } from 'vitest';
import type { ConversationSnapshot, CoordinatedState, PendingRequest } from '@shared/coordination';
import type { MageEvent, PermissionRequest } from '@shared/events';
import { sessionResultMessage } from '@shared/systemWrappers';
import type { SequencedSessionEvent, SessionListener } from '../coordination/sessionCoordinator';
import {
  DelegationLog, EMPTY_TURN_TEXT, LAST_TEXT_BEFORE_ERROR, MAX_ANNOUNCED_TEXT_CHARS, MAX_MESSAGES_PER_SESSION, MAX_PENDING_RESULTS_PER_CREATOR, mcpStateOf,
  TURN_ERROR_TEXT, turnErrorOf,
} from './delegationLog';
import type { DelegatedSession } from './delegationLog';

const QUESTION_INPUT = { questions: [{ question: '¿Rojo o azul?', header: 'Color', options: [{ label: 'Rojo', description: '' }], multiSelect: false }] };
const permissionRequest = (input: Record<string, unknown> = { command: 'ls' }): PermissionRequest => (
  { requestId: 'r1', toolUseId: 't1', toolName: 'Bash', input, description: null, requiresUserInteraction: false, displayName: null });
const permission = (input?: Record<string, unknown>): PendingRequest => ({ kind: 'permission', request: permissionRequest(input) });
const elicitation = { kind: 'elicitation', request: { requestId: 'e1' } } as unknown as PendingRequest;
const snap = (state: CoordinatedState, pending: readonly PendingRequest[] = []): ConversationSnapshot => (
  { sessionId: 'child', provider: 'claude', conversationId: 'conv-child', nativeRef: null, lastSeq: 0, state, queue: [], pending, background: false });

const CHILD: DelegatedSession = {
  sessionId: 'child', conversationId: 'conv-child', creatorSessionId: 'parent', creatorConversationId: 'conv-parent', title: 't', provider: 'claude',
  accountId: 'a', projectId: 'p', createdBy: { conversationId: 'conv-parent', requestId: '11111111-1111-4111-8111-111111111111', at: '2026-11-03T10:00:00.000Z' }, creatorChain: ['conv-parent'],
};

function setup(options: { creatorAlive?: boolean; liveCreatorSession?: string; onTurnDone?: (child: DelegatedSession, resultDelivered: boolean) => void } = {}) {
  const warnings: string[] = [];
  let current = snap('idle');
  let listener: SessionListener | null = null;
  let unsubscribed = 0;
  const announced: MageEvent[] = [];
  const announcedTo: { sessionId: string; event: MageEvent }[] = [];
  const sent: { sessionId: string; text: string; announce?: true }[] = [];
  const coordinator = {
    send: (params: { sessionId: string; text: string; announce?: true }) => { sent.push({ sessionId: params.sessionId, text: params.text, ...(params.announce === undefined ? {} : { announce: params.announce }) }); return { kind: 'sent', messageId: 'm' } as never; },
    subscribe: (_id: string, l: SessionListener) => { listener = l; return { snapshot: current, unsubscribe: () => { unsubscribed += 1; } }; },
    snapshot: () => current,
    announce: (id: string, event: MageEvent) => { announced.push(event); announcedTo.push({ sessionId: id, event }); },
    ownerOf: () => (options.creatorAlive === false ? undefined : 1),
    liveSessionOfConversation: () => options.liveCreatorSession,
  };
  const log = new DelegationLog({ coordinator, now: () => Date.parse('2026-11-03T10:00:00.000Z'), log: (_level, message) => { warnings.push(message); }, ...(options.onTurnDone === undefined ? {} : { onTurnDone: options.onTurnDone }) });
  const emit = (event: MageEvent, next?: ConversationSnapshot) => {
    if (next !== undefined) current = next;
    const payload: SequencedSessionEvent = { sessionId: 'child', event, conversationId: 'conv-child', seq: 1, at: Date.parse('2026-11-03T10:05:00.000Z') };
    listener?.sink(payload);
  };
  return { log, emit, announced, announcedTo, sent, warnings, close: () => listener?.onClosed(), unsubscribed: () => unsubscribed };
}
const result = { kind: 'result', result: {} } as unknown as MageEvent;

describe('mcpStateOf', () => {
  it.each([
    ['closed', null, true, 0, 'interrupted'],
    ['snapshotNull', null, false, 0, 'interrupted'],
    ['elicitation', snap('requires_action', [elicitation]), false, 1, 'permission_pending'],
    ['questionPermission', snap('requires_action', [permission(QUESTION_INPUT)]), false, 1, 'waiting_answer'],
    ['otherPermission', snap('requires_action', [permission()]), false, 1, 'permission_pending'],
    ['running', snap('running'), false, 0, 'working'],
    ['starting', snap('starting'), false, 0, 'working'],
    ['requiresActionWithoutPending', snap('requires_action'), false, 0, 'permission_pending'],
    ['error', snap('error'), false, 1, 'interrupted'],
    ['idleWithTurns', snap('idle'), false, 1, 'done'],
    ['idleWithoutTurns', snap('idle'), false, 0, 'working'],
  ] as const)('mcpStateOf_eachCase_asSpecified_%s', (_name, snapshot, closed, turnCount, expected) => {
    expect(mcpStateOf({ snapshot, closed, turnCount })).toBe(expected);
  });
});

describe('mcpStateOf_retired', () => {
  it('mcpStateOf_cerradaAPropositoSinSesion_done', () => {
    expect(mcpStateOf({ snapshot: null, closed: true, turnCount: 1, retired: true })).toBe('done');
  });
  it('mcpStateOf_cerradaSinRetirar_interrupted', () => {
    expect(mcpStateOf({ snapshot: null, closed: true, turnCount: 1, retired: false })).toBe('interrupted');
  });
  it('mcpStateOf_retiradaPeroViva_siguePorSuEstadoReal', () => {
    expect(mcpStateOf({ snapshot: snap('running'), closed: false, turnCount: 1, retired: true })).toBe('working');
  });
});

describe('DelegationLog: cierre a propósito y reapertura', () => {
  it('retire_luegoCierre_estadoDoneYSeAnunciaALaCreadora', () => {
    const { log, close, announcedTo } = setup();
    log.watch(CHILD);
    log.retire('child');
    close();
    expect(log.get('conv-child')).toMatchObject({ closed: true, retired: true, state: 'done' });
    expect(announcedTo).toContainEqual({ sessionId: 'parent', event: { kind: 'delegation_state', childId: 'conv-child', state: 'done' } });
  });
  it('cierre_sinRetirar_sigueInterrupted', () => {
    const { log, close } = setup();
    log.watch(CHILD);
    close();
    expect(log.get('conv-child')).toMatchObject({ closed: true, retired: false, state: 'interrupted' });
  });
  it('retire_sesionDesconocida_lanzaConElId', () => {
    expect(() => setup().log.retire('nope')).toThrow('nope');
  });
  it('reopen_cerradaAPropositoConOtroSessionId_vuelveAVivirConsuHistorial', () => {
    const { log, emit, close } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'hecho' }, snap('running'));
    emit(result, snap('idle'));
    log.retire('child');
    close();
    log.reopen('child', 'child-2');
    const view = log.get('conv-child');
    expect(view).toMatchObject({ closed: false, retired: false, turnCount: 1, child: { sessionId: 'child-2', conversationId: 'conv-child' } });
    expect(log.messagesAfter('conv-child', 0)).toEqual([{ seq: 1, role: 'assistant', text: 'hecho' }]);
    expect(log.list().map((item) => item.child.sessionId)).toEqual(['child-2']);
    expect(log.watchCount('child-2')).toBe(1);
    expect(log.watchCount('child')).toBe(0);
  });
  it('reopen_mismoSessionId_comoEnClaude_conservaLaEntrada', () => {
    const { log, close } = setup();
    log.watch(CHILD);
    log.retire('child');
    close();
    log.reopen('child', 'child');
    expect(log.get('conv-child')).toMatchObject({ closed: false, child: { sessionId: 'child' } });
    expect(log.list()).toHaveLength(1);
  });
  it('reopen_conLaTarjeta_seSigueEncontrandoPorAmbosIds', () => {
    const { log, close } = setup();
    log.watch({ ...CHILD, launchId: 'pend-1' });
    log.retire('child');
    close();
    log.reopen('child', 'child-2');
    expect(log.get('pend-1')?.child.sessionId).toBe('child-2');
    expect(log.get('conv-child')?.child.sessionId).toBe('child-2');
  });
  it('reopen_reabiertaSigueEntregandoResultadosYContandoTurnos', () => {
    const { log, emit, close, sent } = setup();
    log.watch(CHILD);
    log.retire('child');
    close();
    log.reopen('child', 'child-2');
    emit({ kind: 'assistant_text', text: 'otra vez' }, snap('running'));
    emit(result, snap('idle'));
    expect(log.get('conv-child')?.turnCount).toBe(1);
    expect(sent).toHaveLength(1);
  });
  it('reopen_cerradaSinRetirar_lanza', () => {
    const { log, close } = setup();
    log.watch(CHILD);
    close();
    expect(() => log.reopen('child', 'child-2')).toThrow('child');
  });
  it('reopen_viva_lanza', () => {
    const { log } = setup();
    log.watch(CHILD);
    expect(() => log.reopen('child', 'child-2')).toThrow('child');
  });
});

describe('DelegationLog: onTurnDone', () => {
  const run = (options: { creatorAlive?: boolean; read?: boolean; text?: string | null; question?: boolean } = {}) => {
    const calls: boolean[] = [];
    const h = setup({ creatorAlive: options.creatorAlive, onTurnDone: (_child, delivered) => { calls.push(delivered); } });
    h.log.watch(CHILD);
    if (options.question === true) h.log.recordQuestion('child', '¿sigo?');
    if (options.text !== null) h.emit({ kind: 'assistant_text', text: options.text ?? 'hecho' }, snap('running'));
    if (options.read === true) h.log.readMessages('conv-child', 0);
    h.emit(result, snap('idle'));
    return calls;
  };
  it('onTurnDone_resultadoEntregadoALaCreadora_true', () => {
    expect(run()).toEqual([true]);
  });
  it('onTurnDone_turnoSinTexto_entregaElAvisoYTrue', () => {
    expect(run({ text: null })).toEqual([true]);
  });
  it('onTurnDone_preguntoASuCreadoraSinTexto_false', () => {
    expect(run({ text: null, question: true })).toEqual([false]);
  });
  it('onTurnDone_creadoraCerradaYSinLeer_entregadoANadie_true', () => {
    // Sin creadora no hay a quién entregar: si contara como no entregado, la subsesión no se cerraría nunca sola.
    expect(run({ creatorAlive: false })).toEqual([true]);
  });
  it('onTurnDone_creadoraYaLoLeyo_true', () => {
    expect(run({ creatorAlive: false, read: true })).toEqual([true]);
  });
  it('onTurnDone_esperaLaRespuestaDeSuCreadora_false', () => {
    expect(run({ question: true })).toEqual([false]);
  });
  it('onTurnDone_sinGancho_noLanza', () => {
    const { log, emit } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'hecho' }, snap('running'));
    expect(() => emit(result, snap('idle'))).not.toThrow();
  });
});

describe('DelegationLog: turnos cortados por un error de la API', () => {
  const apiError = { kind: 'error', localized: { key: 'events.cli.apiError', values: { detail: 'safeguards stopped the response' } } } as MageEvent;
  const toolUse = { kind: 'tool_use', tool: {} } as unknown as MageEvent;
  const resultOf = (text: string) => sessionResultMessage({ title: 't', conversationId: 'conv-child', text });
  const cutTurn = (h: ReturnType<typeof setup>, text?: string) => {
    if (text !== undefined) h.emit({ kind: 'assistant_text', text }, snap('running'));
    else h.emit({ kind: 'request_started' }, snap('running'));
    h.emit(apiError, snap('error'));
    h.emit(result, snap('idle'));
  };
  it('secuencia427_tresTurnosCortados_tresResultadosConElError', () => {
    // Arrange
    const turns: boolean[] = [];
    const h = setup({ onTurnDone: (_child, delivered) => { turns.push(delivered); } });
    h.log.watch(CHILD);
    // Act: turno 1 con texto y herramienta, cortado; luego un queue y un direct, cortados los dos.
    h.emit({ kind: 'assistant_text', text: 'Cierre: tanda completa de tests.' }, snap('running'));
    h.emit(toolUse, snap('running'));
    h.emit(apiError, snap('error'));
    h.emit(result, snap('idle'));
    h.log.recordInstruction('child', 'sigue (queue)');
    h.emit({ kind: 'request_started' }, snap('running'));
    h.emit(apiError, snap('error'));
    h.emit(result, snap('idle'));
    h.log.recordInstruction('child', 'sigue (direct)');
    h.emit({ kind: 'request_started' }, snap('running'));
    h.emit(apiError, snap('error'));
    h.emit(result, snap('idle'));
    // Assert
    const onlyError = `${TURN_ERROR_TEXT}safeguards stopped the response`;
    expect(h.sent.map((s) => s.text)).toEqual([
      resultOf(`${onlyError}${LAST_TEXT_BEFORE_ERROR}Cierre: tanda completa de tests.`),
      resultOf(onlyError),
      resultOf(onlyError),
    ]);
    expect(turns).toEqual([true, true, true]);
    expect(h.log.get('conv-child')).toMatchObject({ state: 'interrupted', turnCount: 3 });
  });
  it('onResult_turnoConErrorTrasTexto_entregaElErrorYElUltimoTexto', () => {
    const h = setup();
    h.log.watch(CHILD);
    cutTurn(h, 'voy por la mitad');
    expect(h.sent.map((s) => s.text)).toEqual([resultOf(`${TURN_ERROR_TEXT}safeguards stopped the response${LAST_TEXT_BEFORE_ERROR}voy por la mitad`)]);
    expect(h.log.messagesAfter('conv-child', 0)).toEqual([
      { seq: 1, role: 'assistant', text: 'voy por la mitad' },
      { seq: 2, role: 'error', text: 'safeguards stopped the response' },
    ]);
  });
  it('onResult_turnoSoloConError_entregaElError', () => {
    const h = setup();
    h.log.watch(CHILD);
    cutTurn(h);
    expect(h.sent.map((s) => s.text)).toEqual([resultOf(`${TURN_ERROR_TEXT}safeguards stopped the response`)]);
  });
  it('onResult_turnoSinTextoNiError_entregaAvisoDeTurnoVacio', () => {
    const h = setup();
    h.log.watch(CHILD);
    h.emit({ kind: 'request_started' }, snap('running'));
    h.emit(result, snap('idle'));
    expect(h.sent.map((s) => s.text)).toEqual([resultOf(EMPTY_TURN_TEXT)]);
    expect(h.log.get('conv-child')).toMatchObject({ state: 'done' });
  });
  it('onResult_turnoConError_armaElCierre', () => {
    const turns: boolean[] = [];
    const h = setup({ onTurnDone: (_child, delivered) => { turns.push(delivered); } });
    h.log.watch(CHILD);
    cutTurn(h, 'x');
    expect(turns).toEqual([true]);
  });
  it('onResult_errorYLuegoTexto_elTurnoSeRecuperoYEntregaElTexto', () => {
    const h = setup();
    h.log.watch(CHILD);
    h.emit(apiError, snap('error'));
    h.emit({ kind: 'assistant_text', text: 'reintentado' }, snap('running'));
    h.emit(result, snap('idle'));
    expect(h.sent.map((s) => s.text)).toEqual([resultOf('reintentado')]);
    expect(h.log.get('conv-child')).toMatchObject({ state: 'done' });
  });
  it('onResult_limiteDeUso_entregaSuResumenComoError', () => {
    const h = setup();
    h.log.watch(CHILD);
    h.emit({ kind: 'rate_limit', summary: 'Límite de 5 h alcanzado', resetsAtMs: null }, snap('running'));
    h.emit(result, snap('idle'));
    expect(h.sent.map((s) => s.text)).toEqual([resultOf(`${TURN_ERROR_TEXT}Límite de 5 h alcanzado`)]);
  });
  it('mcpStateOf_ultimoTurnoConError_interrupted', () => {
    const h = setup();
    h.log.watch(CHILD);
    cutTurn(h, 'x');
    expect(h.log.get('conv-child')!.state).toBe('interrupted');
    expect(mcpStateOf({ snapshot: snap('idle'), closed: false, turnCount: 1, lastTurnFailed: true })).toBe('interrupted');
    expect(mcpStateOf({ snapshot: null, closed: true, turnCount: 1, retired: true, lastTurnFailed: true })).toBe('interrupted');
  });
  it('mcpStateOf_turnoSiguienteSinError_done', () => {
    const h = setup();
    h.log.watch(CHILD);
    cutTurn(h, 'x');
    h.emit({ kind: 'request_started' }, snap('running'));
    expect(h.log.get('conv-child')!.state).toBe('working');
    h.emit({ kind: 'assistant_text', text: 'ya' }, snap('running'));
    h.emit(result, snap('idle'));
    expect(h.log.get('conv-child')!.state).toBe('done');
  });
});

describe('turnErrorOf', () => {
  it.each([
    ['errorConDetalle', { kind: 'error', localized: { key: 'events.cli.apiError', values: { detail: 'corte' } } }, 'corte'],
    ['errorSinDetalle', { kind: 'error', localized: { key: 'events.cli.processDied' } }, 'events.cli.processDied'],
    ['errorDetalleVacio', { kind: 'error', localized: { key: 'events.cli.apiError', values: { detail: '' } } }, 'events.cli.apiError'],
    ['limite', { kind: 'rate_limit', summary: 'tope', resetsAtMs: null }, 'tope'],
    ['texto', { kind: 'assistant_text', text: 'hola' }, null],
  ] as const)('turnErrorOf_%s_asSpecified', (_name, event, expected) => {
    expect(turnErrorOf(event as unknown as MageEvent)).toBe(expected);
  });
});

describe('mcpStateOf_awaitingCreator', () => {
  it.each([
    ['idleWithTurn', snap('idle'), false, 1, 'waiting_answer'],
    ['running', snap('running'), false, 0, 'waiting_answer'],
    ['requiresActionWithPermission', snap('requires_action', [permission()]), false, 1, 'permission_pending'],
    ['closed', null, true, 1, 'interrupted'],
  ] as const)('mcpStateOf_awaitingCreator_asSpecified_%s', (_name, snapshot, closed, turnCount, expected) => {
    expect(mcpStateOf({ snapshot, closed, turnCount, awaitingCreator: true })).toBe(expected);
  });
});

describe('DelegationLog', () => {
  it('watch_assistantThenResult_messageAndResultAnnounced', () => {
    const { log, emit, announced } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'hecho' }, snap('running'));
    emit(result, snap('idle'));
    expect(log.messagesAfter('conv-child', 0)).toEqual([{ seq: 1, role: 'assistant', text: 'hecho' }]);
    expect(log.get('conv-child')).toMatchObject({ state: 'done', turnCount: 1, lastEventAt: '2026-11-03T10:05:00.000Z' });
    expect(announced).toContainEqual({ kind: 'delegation_message', fromId: 'conv-child', toId: 'conv-parent', messageKind: 'result', text: 'hecho' });
  });
  it('watch_resultConRespuesta_seLaEntregaALaCreadoraComoMensaje', () => {
    const { log, emit, sent } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'hola 7' }, snap('running'));
    emit(result, snap('idle'));
    expect(sent).toEqual([{ sessionId: 'parent', text: sessionResultMessage({ title: 't', conversationId: 'conv-child', text: 'hola 7' }), announce: true }]);
  });
  it('watch_lanzadaDesdeSuTarjeta_seEncuentraPorAmbosIdsYLaRespuestaLlevaElDeLaTarjeta', () => {
    // Arrange
    const { log, emit, sent } = setup();
    log.watch({ ...CHILD, launchId: 'pend-1' });
    // Act
    emit({ kind: 'assistant_text', text: 'hola 7' }, snap('running'));
    emit(result, snap('idle'));
    // Assert
    expect(log.get('pend-1')?.child.conversationId).toBe('conv-child');
    expect(log.get('conv-child')?.child.launchId).toBe('pend-1');
    expect(sent).toEqual([{ sessionId: 'parent', text: sessionResultMessage({ title: 't', conversationId: 'pend-1', text: 'hola 7' }), announce: true }]);
  });
  it('watch_creadoraYaLeyoLaRespuesta_noLeMandaElAviso', () => {
    const { log, emit, sent } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'hola 7' }, snap('running'));
    expect(log.readMessages('conv-child', 0)).toEqual([{ seq: 1, role: 'assistant', text: 'hola 7' }]);
    emit(result, snap('idle'));
    expect(sent).toEqual([]);
  });
  it('watch_creadoraLeyoAntesDeLaRespuesta_siLeMandaElAviso', () => {
    const { log, emit, sent } = setup();
    log.watch(CHILD);
    log.readMessages('conv-child', 0);
    emit({ kind: 'assistant_text', text: 'hola 7' }, snap('running'));
    emit(result, snap('idle'));
    expect(sent).toHaveLength(1);
  });
  it('watch_creadoraCerrada_noEntregaNada', () => {
    const { log, emit, sent } = setup({ creatorAlive: false });
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'x' }, snap('running'));
    emit(result, snap('idle'));
    expect(sent).toEqual([]);
  });
  const finishTurn = (emit: ReturnType<typeof setup>['emit'], text: string) => {
    emit({ kind: 'assistant_text', text }, snap('running'));
    emit(result, snap('idle'));
  };
  const resultFor = (text: string) => sessionResultMessage({ title: 't', conversationId: 'conv-child', text });
  it('deliverResult_sinCreadoraViva_guardaPendiente', () => {
    // Arrange
    const { log, emit, sent } = setup({ creatorAlive: false });
    log.watch(CHILD);
    // Act
    finishTurn(emit, 'uno');
    log.deliverPending('conv-parent', 'parent-2');
    // Assert
    expect(sent).toEqual([{ sessionId: 'parent-2', text: resultFor('uno'), announce: true }]);
  });
  it('deliverResult_creadoraVueltaConOtroId_seLeEntregaALaViva', () => {
    const { log, emit, sent } = setup({ creatorAlive: false, liveCreatorSession: 'parent-2' });
    log.watch(CHILD);
    finishTurn(emit, 'uno');
    expect(sent).toEqual([{ sessionId: 'parent-2', text: resultFor('uno'), announce: true }]);
  });
  it('creadoraVuelveConProceso_recibePendientesEnOrden', () => {
    // Arrange
    const { log, emit, sent } = setup({ creatorAlive: false });
    log.watch(CHILD);
    finishTurn(emit, 'uno');
    finishTurn(emit, 'dos');
    // Act
    log.deliverPending('conv-parent', 'parent-2');
    log.deliverPending('conv-parent', 'parent-2');
    // Assert
    expect(sent.map((s) => s.text)).toEqual([resultFor('uno'), resultFor('dos')]);
  });
  it('creadoraVuelveConProceso_otraConversacion_noRecibeNada', () => {
    const { log, emit, sent } = setup({ creatorAlive: false });
    log.watch(CHILD);
    finishTurn(emit, 'uno');
    log.deliverPending('conv-otra', 'otra');
    expect(sent).toEqual([]);
  });
  it('creadoraCerrada_descartaPendientes', () => {
    // Arrange
    const { log, emit, sent } = setup({ creatorAlive: false });
    log.watch(CHILD);
    finishTurn(emit, 'uno');
    // Act
    log.discardPending('conv-parent');
    log.deliverPending('conv-parent', 'parent-2');
    // Assert
    expect(sent).toEqual([]);
  });
  it('pendientes_pasaDelTope_descartaElMasViejo', () => {
    // Arrange
    const { log, emit, sent, warnings } = setup({ creatorAlive: false });
    log.watch(CHILD);
    // Act
    for (let i = 0; i <= MAX_PENDING_RESULTS_PER_CREATOR; i += 1) finishTurn(emit, `r${i}`);
    log.deliverPending('conv-parent', 'parent-2');
    // Assert
    expect(sent).toHaveLength(MAX_PENDING_RESULTS_PER_CREATOR);
    expect(sent[0]?.text).toBe(resultFor('r1'));
    expect(warnings).toHaveLength(1);
  });
  it('watch_question_waitingAnswerAndQuestionAnnounced', () => {
    const { log, emit, announced } = setup();
    log.watch(CHILD);
    const pending = permission(QUESTION_INPUT);
    emit({ kind: 'permission_request', request: permissionRequest(QUESTION_INPUT) }, snap('requires_action', [pending]));
    expect(log.messagesAfter('conv-child', 0)).toEqual([{ seq: 1, role: 'question', text: '¿Rojo o azul?' }]);
    expect(log.get('conv-child')?.state).toBe('waiting_answer');
    expect(announced).toContainEqual({ kind: 'delegation_message', fromId: 'conv-child', toId: 'conv-parent', messageKind: 'question', text: '¿Rojo o azul?' });
  });
  it('watch_stateChange_delegationStateAnnouncedOnce', () => {
    const { log, emit, announced } = setup();
    log.watch(CHILD);
    const pending = permission();
    emit({ kind: 'thinking_delta', text: 'a' }, snap('requires_action', [pending]));
    emit({ kind: 'thinking_delta', text: 'b' }, snap('requires_action', [pending]));
    expect(announced).toEqual([{ kind: 'delegation_state', childId: 'conv-child', state: 'permission_pending' }]);
  });
  it('watch_creatorGone_noAnnounceNoThrow', () => {
    const { log, emit, announced } = setup({ creatorAlive: false });
    log.watch(CHILD);
    expect(() => { emit({ kind: 'assistant_text', text: 'x' }, snap('running')); emit(result, snap('idle')); }).not.toThrow();
    expect(announced).toEqual([]);
  });
  it('watch_closed_interruptedAndWatchCountZero', () => {
    const { log, close, unsubscribed } = setup();
    log.watch(CHILD);
    expect(log.watchCount('child')).toBe(1);
    close();
    expect(log.get('conv-child')).toMatchObject({ state: 'interrupted', closed: true });
    expect(log.watchCount('child')).toBe(0);
    expect(unsubscribed()).toBe(1);
  });
  it('watch_duplicate_throws', () => {
    const { log } = setup();
    log.watch(CHILD);
    expect(() => log.watch(CHILD)).toThrow('child');
  });
  it('messages_overLimit_oldestDroppedSeqKeepsGrowing', () => {
    const { log } = setup();
    log.watch(CHILD);
    for (let i = 0; i < MAX_MESSAGES_PER_SESSION + 2; i += 1) log.recordInstruction('child', `m${i}`);
    const messages = log.messagesAfter('conv-child', 0);
    expect(messages).toHaveLength(MAX_MESSAGES_PER_SESSION);
    expect(messages[0]?.seq).toBe(3);
    expect(messages.at(-1)?.seq).toBe(MAX_MESSAGES_PER_SESSION + 2);
  });
  it('recordInstruction_unknownSession_throws', () => {
    expect(() => setup().log.recordInstruction('nope', 'x')).toThrow('nope');
  });
  it('messagesAfter_afterSeq_exclusive', () => {
    const { log } = setup();
    log.watch(CHILD);
    log.recordInstruction('child', 'a');
    log.recordInstruction('child', 'b');
    expect(log.messagesAfter('conv-child', 1).map((m) => m.text)).toEqual(['b']);
  });
  it('result_longAssistantText_announcedTruncated', () => {
    const { log, emit, announced } = setup();
    log.watch(CHILD);
    emit({ kind: 'assistant_text', text: 'x'.repeat(MAX_ANNOUNCED_TEXT_CHARS + 50) }, snap('running'));
    emit(result, snap('idle'));
    const message = announced.find((e) => e.kind === 'delegation_message');
    expect(message).toMatchObject({ messageKind: 'result' });
    expect((message as { text: string }).text).toHaveLength(MAX_ANNOUNCED_TEXT_CHARS);
  });
  describe('mage_ask_creator', () => {
    const waitingOf = (announcedTo: { sessionId: string; event: MageEvent }[]) => announcedTo
      .filter((item) => item.sessionId === 'child' && item.event.kind === 'delegation_waiting')
      .map((item) => (item.event as { waiting: boolean }).waiting);
    const queuedSent = { kind: 'queued_message_sent', message: {} } as unknown as MageEvent;

    it('recordQuestion_creatorAlive_recordsQuestionAnnouncesAndWaits', () => {
      const { log, announced, announcedTo } = setup();
      log.watch(CHILD);
      const outcome = log.recordQuestion('child', '¿Cuál?');
      expect(outcome).toBe('recorded');
      expect(log.messagesAfter('conv-child', 0).at(-1)).toEqual({ seq: 1, role: 'question', text: '¿Cuál?' });
      expect(announced).toContainEqual({ kind: 'delegation_message', fromId: 'conv-child', toId: 'conv-parent', messageKind: 'question', text: '¿Cuál?' });
      expect(announcedTo).toContainEqual({ sessionId: 'child', event: { kind: 'delegation_waiting', creatorId: 'conv-parent', waiting: true } });
      expect(log.get('conv-child')!.state).toBe('waiting_answer');
      expect(announced).toContainEqual({ kind: 'delegation_state', childId: 'conv-child', state: 'waiting_answer' });
    });
    it('recordQuestion_creatorClosed_laPreguntaEsParaElUsuarioYLaPestanaEspera', () => {
      const { log, announcedTo } = setup({ creatorAlive: false });
      log.watch(CHILD);
      const outcome = log.recordQuestion('child', '¿Cuál?');
      expect(outcome).toBe('to_user');
      expect(log.messagesAfter('conv-child', 0).filter((m) => m.role === 'question').map((m) => m.text)).toEqual(['¿Cuál?']);
      expect(waitingOf(announcedTo)).toEqual([true]);
      expect(log.get('conv-child')!.state).toBe('waiting_answer');
      expect(announcedTo.filter((entry) => entry.sessionId !== 'child')).toEqual([]);
    });
    it('recordQuestion_unknownSession_throwsWithValue', () => {
      expect(() => setup().log.recordQuestion('nope', 'x')).toThrow('nope');
    });
    it('settleQuestion_waiting_returnsTrueAndStopsWaiting', () => {
      const { log, announcedTo } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      const settled = log.settleQuestion('child');
      expect(settled).toBe(true);
      expect(waitingOf(announcedTo)).toEqual([true, false]);
      expect(log.get('conv-child')!.state).not.toBe('waiting_answer');
    });
    it('settleQuestion_notWaiting_returnsFalse', () => {
      const { log, announcedTo } = setup();
      log.watch(CHILD);
      const settled = log.settleQuestion('child');
      expect(settled).toBe(false);
      expect(waitingOf(announcedTo)).toEqual([]);
    });
    it('settleQuestion_twice_secondReturnsFalse', () => {
      const { log } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      const results = [log.settleQuestion('child'), log.settleQuestion('child')];
      expect(results).toEqual([true, false]);
    });
    it('onEvent_eventsInsideQuestionTurn_keepsWaiting', () => {
      const { log, emit, announcedTo } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      emit({ kind: 'assistant_text', text: 'pregunto' }, snap('running'));
      emit({ kind: 'tool_use', tool: {} } as unknown as MageEvent, snap('running'));
      expect(log.get('conv-child')!.state).toBe('waiting_answer');
      expect(waitingOf(announcedTo)).toEqual([true]);
    });
    it('onEvent_newTurnAfterQuestionTurn_clearsWaitingOnce', () => {
      const { log, emit, announcedTo } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      emit(result, snap('idle'));
      expect(log.get('conv-child')!.state).toBe('waiting_answer');
      emit({ kind: 'request_started' }, snap('running'));
      expect(log.get('conv-child')!.state).toBe('working');
      expect(waitingOf(announcedTo)).toEqual([true, false]);
      expect(log.settleQuestion('child')).toBe(false);
    });
    it('onEvent_queuedMessageSentAfterResult_clearsWaiting', () => {
      const { log, emit, announcedTo } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      emit(result, snap('idle'));
      emit(queuedSent, snap('running'));
      expect(log.get('conv-child')!.state).toBe('working');
      expect(waitingOf(announcedTo)).toEqual([true, false]);
    });
    it('onEvent_elicitacionDeHijaEsperandoCreadora_noAlternaConWaiting', () => {
      const { log, emit, announced } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿?');
      emit({ kind: 'elicitation_request', request: { requestId: 'e1' } } as unknown as MageEvent, snap('requires_action', [elicitation]));
      const withElicitation = announced.filter((event) => event.kind === 'delegation_state').map((event) => (event as { state: string }).state);
      emit({ kind: 'thinking_delta', text: 'x' }, snap('running'));
      const states = announced.filter((event) => event.kind === 'delegation_state').map((event) => (event as { state: string }).state);
      expect(withElicitation[withElicitation.length - 1]).toBe('permission_pending');
      expect(states).not.toContain('working');
    });
    it('onClosed_whileWaiting_interruptedWithoutWaitingAnnounce', () => {
      const { log, close, announcedTo } = setup();
      log.watch(CHILD);
      log.recordQuestion('child', '¿Cuál?');
      close();
      expect(log.get('conv-child')!.state).toBe('interrupted');
      expect(waitingOf(announcedTo)).toEqual([true]);
    });
  });
});
