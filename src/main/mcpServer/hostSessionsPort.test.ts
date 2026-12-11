import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { AgentSession, type SpawnFn } from '../engine/agentSession';
import { CodexAdapter } from '../engine/codexAdapter';
import { createSessionFor } from '../engine/sessionFactory';
import { SessionManager } from '../engine/sessionManager';
import { resolveHostLaunchParams, type HostControlDeps } from '../host/hostControl';
import type { AnswerReceipt, ConversationSnapshot, CoordinatedState, PendingRequest, SendReceipt } from '@shared/coordination';
import type { MageEvent, PermissionDecision, PermissionRequest } from '@shared/events';
import type { ProviderModel } from '@shared/providers';
import type { SessionListener } from '../coordination/sessionCoordinator';
import { TrustRequiredError, UnknownAccountError } from '../host/hostErrors';
import type { SessionSettings } from './delegatedSettings';
import type { DelegatedRelaunch, DelegatedSession, DelegationView } from './delegationLog';
import type { HostCreateRequest } from '../host/hostProtocol';
import { CONVERSATION_ID_TIMEOUT_MS, ExternalSessionsPort, HostSessionsPort, NO_PROJECT_ID, NOT_LAUNCHED_TEXT } from './hostSessionsPort';
import type { HostSessionsPortDeps } from './hostSessionsPort';
import { MageToolHandlers } from './handlers';
import { MemoryIdempotencyStore } from './idempotencyStore';
import { MagePolicyError, MageValidationError } from './errors';
import { snapshotScope } from './scope';
import type { CreateSessionCommand } from './sessionsPort';
import type { ConversationPrefs, DelegationRecord } from '@shared/conversationIndex';
import type { CreatorFacts } from './launchCard';
import { PendingLaunches } from './pendingLaunches';
import { sessionResultMessage } from '@shared/systemWrappers';
import type { AgyUsageSnapshot } from '@shared/usage';

const noAgyUsage = vi.fn(async (): Promise<AgyUsageSnapshot> => ({ status: 'unavailable', reason: 'sin agy', fetchedAt: 0 }));
const CWD = resolve('/work/proj');
const FAKE_CODEX = fileURLToPath(new URL('../../../scripts/fake-codex-app-server.mjs', import.meta.url));
const REQUEST = '11111111-1111-4111-8111-111111111111';
const AT = '2026-11-03T10:00:00.000Z';
const QUESTION_INPUT = { questions: [{ question: '¿Rojo o azul?', header: 'Color', options: [{ label: 'Rojo', description: '' }], multiSelect: false }] };
const permissionRequest = (input: Record<string, unknown> = { command: 'ls' }): PermissionRequest => (
  { requestId: 'perm1', toolUseId: 't', toolName: 'Bash', input, description: null, requiresUserInteraction: false, displayName: null });
const permission = (input?: Record<string, unknown>): PendingRequest => ({ kind: 'permission', request: permissionRequest(input) });
const elicitation = { kind: 'elicitation', request: { requestId: 'e1' } } as unknown as PendingRequest;
const snap = (conversationId: string | null, state: CoordinatedState = 'idle', pending: readonly PendingRequest[] = []): ConversationSnapshot => (
  { sessionId: 'child-s', provider: 'claude', conversationId, nativeRef: null, lastSeq: 0, state, queue: [], pending, background: false });

const child = (overrides: Partial<DelegatedSession> = {}): DelegatedSession => ({
  sessionId: 'child-s', conversationId: 'child-c', creatorSessionId: 'caller-s', creatorConversationId: 'caller-c', title: 't', provider: 'claude', accountId: 'acc1',
  projectId: 'p1', createdBy: { conversationId: 'caller-c', requestId: REQUEST, at: AT }, creatorChain: ['caller-c'], ...overrides,
});
const view = (overrides: Partial<DelegationView> & { child?: DelegatedSession } = {}): DelegationView => (
  { child: child(), state: 'working', turnCount: 0, lastEventAt: AT, closed: false, ...overrides });

function setup(options: {
  views?: DelegationView[]; snapshot?: ConversationSnapshot; launch?: HostSessionsPortDeps['launch']; accounts?: HostSessionsPortDeps['accounts'];
  log?: Partial<HostSessionsPortDeps['log']>; creator?: SessionSettings | null; catalog?: readonly ProviderModel[];
  facts?: CreatorFacts | null; pending?: PendingLaunches; index?: ReturnType<typeof fakeIndex>; ownerAlive?: boolean; usage?: HostSessionsPortDeps['usage'];
  projects?: readonly { id: string; name?: string; cwd: string | null; sessionIds: readonly string[] }[];
} = {}) {
  const views = options.views ?? [view()];
  const listeners: SessionListener[] = [];
  const announced: { sessionId: string; event: MageEvent }[] = [];
  const answers: { requestId: string; decision: PermissionDecision }[] = [];
  const cancelTimer = vi.fn();
  const timers: { fn: () => void; ms: number }[] = [];
  const deps = {
    caller: { sessionId: 'caller-s', conversationId: 'caller-c', accountId: 'acc1' },
    log: {
      watch: vi.fn(), reopen: vi.fn(), recordInstruction: vi.fn(), messagesAfter: vi.fn(() => []), readMessages: vi.fn(() => []),
      get: (id: string) => views.find((v) => v.child.conversationId === id) ?? null, list: () => views,
      recordQuestion: vi.fn((): 'recorded' | 'to_user' => 'recorded'), settleQuestion: vi.fn(() => false),
      ...options.log,
    },
    index: options.index ?? fakeIndex(),
    coordinator: {
      ownerOf: vi.fn(() => (options.ownerAlive === false ? undefined : 1)),
      subscribe: vi.fn((_id: string, listener: SessionListener) => { listeners.push(listener); return { snapshot: options.snapshot ?? snap(null), unsubscribe: vi.fn() }; }),
      snapshot: vi.fn(() => options.snapshot ?? snap('child-c')),
      send: vi.fn((): SendReceipt => ({ status: 'accepted', commandId: REQUEST })),
      interrupt: vi.fn(() => []),
      answerPermission: vi.fn((_s: string, requestId: string, decision: PermissionDecision): AnswerReceipt => { answers.push({ requestId, decision }); return { status: 'accepted' }; }),
      announce: vi.fn((sessionId: string, event: MageEvent) => { announced.push({ sessionId, event }); }),
    },
    accounts: options.accounts ?? (() => [{ id: 'acc1', provider: 'claude' }, { id: 'acc2', provider: 'codex' }, { id: 'acc3', provider: 'codex' }]),
    projects: () => (options.projects ?? [{ id: 'p1', cwd: CWD, sessionIds: [] }, { id: 'p2', cwd: null, sessionIds: [] }]).map((project) => ({ name: project.id, ...project })),
    launch: options.launch ?? vi.fn(() => 'child-s'),
    setTimer: vi.fn((fn: () => void, ms: number) => { timers.push({ fn, ms }); return cancelTimer; }),
    creatorSettings: vi.fn(() => options.creator ?? null),
    modelCatalog: vi.fn(() => options.catalog ?? []),
    setPermissionMode: vi.fn(),
    creatorFacts: vi.fn(() => options.facts ?? null),
    pending: options.pending ?? new PendingLaunches(),
    newId: vi.fn(() => 'pend-1'),
    usage: options.usage ?? { accounts: () => [], read: vi.fn(async () => null), readAgy: noAgyUsage },
    setResumeOnReset: vi.fn(),
    closer: { register: vi.fn(), closeNow: vi.fn() },
    logWarn: vi.fn(),
  };
  return { port: new HostSessionsPort(deps), deps, listeners, announced, answers, timers, cancelTimer };
}
// Índice en memoria: una conversación con preferencias guardadas por la tarjeta no tiene sesión nativa; las demás, sí.
function fakeIndex() {
  const records = new Map<string, DelegationRecord>();
  const prefs = new Map<string, ConversationPrefs>();
  return {
    recordDelegation: vi.fn((id: string, record: DelegationRecord) => { records.set(id, record); }),
    delegationOf: (id: string): DelegationRecord => records.get(id) ?? { createdBy: null, creatorChain: [] },
    nativeRefOf: (id: string) => (prefs.has(id) ? null : { provider: 'claude', accountDir: 'acc1', nativeId: id }),
    loadPrefs: (id: string) => prefs.get(id) ?? null,
    savePrefs: vi.fn((id: string, value: ConversationPrefs) => { prefs.set(id, { ...prefs.get(id), ...value }); }),
  };
}
const command = (overrides: Partial<CreateSessionCommand> = {}): CreateSessionCommand => ({
  target: { projectId: 'p1', accountId: 'acc1', provider: 'claude', cwd: CWD }, prompt: 'Haz algo\nsegunda línea', requestId: REQUEST,
  createdBy: { conversationId: 'caller-c', requestId: REQUEST, at: AT }, creatorChain: ['caller-c'], ...overrides,
});
const sendInput = (mode: 'direct' | 'queue' = 'queue') => ({ requestId: REQUEST, conversationId: 'child-c', text: 'sí', mode });

describe('HostSessionsPort.getUsage', () => {
  const info = (fiveHour: number) => ({ fiveHour: { utilization: fiveHour, resetsAt: Date.UTC(2026, 10, 19, 15) }, sevenDay: { utilization: 3, resetsAt: null }, limits: [], apiCreditsMinor: null, fetchedAt: 0 });
  const accounts = [
    { id: 'acc1', provider: 'claude', name: '.claude', billing: 'subscription' as const },
    { id: 'api1', provider: 'claude', name: 'api', billing: 'api-key' as const },
    { id: 'acc2', provider: 'codex', name: '.codex', billing: 'subscription' as const },
  ];
  it('getUsage_unaCuentaFalla_noTumbaLasDemas', async () => {
    const read = vi.fn(async (id: string) => { if (id === 'acc1') throw new Error('HTTP 401'); return info(12.4); });
    const { port } = setup({ usage: { accounts: () => accounts, read, readAgy: noAgyUsage } });
    const entries = await port.getUsage({ accountIds: ['acc1', 'acc2'] });
    expect(entries[0]).toMatchObject({ accountId: 'acc1', fiveHour: null, weekly: null, error: 'usage_unavailable: HTTP 401' });
    expect(entries[1]).toMatchObject({ accountId: 'acc2', fiveHour: { percent: 12 }, weekly: { percent: 3 } });
    expect(entries[1]).not.toHaveProperty('error');
  });
  it('getUsage_cuentaDeApi_ventanasNull', async () => {
    const { port } = setup({ usage: { accounts: () => accounts, read: async () => info(0), readAgy: noAgyUsage } });
    expect(await port.getUsage({ accountIds: ['api1'] })).toEqual([{ accountId: 'api1', provider: 'claude', name: 'api', billing: 'api-key', fiveHour: null, weekly: null }]);
  });
  it('getUsage_cuentaDesconocida_noSale', async () => {
    const read = vi.fn(async () => info(1));
    const { port } = setup({ usage: { accounts: () => accounts, read, readAgy: noAgyUsage } });
    expect(await port.getUsage({ accountIds: ['nope'] })).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
  it('getUsage_sinCuentas_vacio', async () => {
    expect(await setup().port.getUsage({ accountIds: [] })).toEqual([]);
  });
  it('getUsage_resetsAtEnIso', async () => {
    const { port } = setup({ usage: { accounts: () => accounts, read: async () => info(10), readAgy: noAgyUsage } });
    expect((await port.getUsage({ accountIds: ['acc1'] }))[0]?.fiveHour?.resetsAt).toBe('2026-11-19T15:00:00.000Z');
  });

  describe('cuentas de agy', () => {
    const agyAccounts = [
      { id: 'agy1', provider: 'agy', name: 'agy-gemini', billing: 'subscription' as const },
      { id: 'agy2', provider: 'agy', name: 'agy-clave', billing: 'api-key' as const },
    ];
    const weeklySnapshot: AgyUsageSnapshot = { status: 'ok', fetchedAt: 1, groups: [{ name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', name: 'w', window: 'weekly', usedPercent: 7, resetsAt: Date.UTC(2026, 11, 11, 11, 34, 42) }] }] };

    it('getUsage_agyPorSuscripcion_semanalDelCuboDeGeminiYSinCincoHoras', async () => {
      const readAgy = vi.fn(async () => weeklySnapshot);
      const { port } = setup({ usage: { accounts: () => agyAccounts, read: vi.fn(async () => null), readAgy } });

      expect(await port.getUsage({ accountIds: ['agy1'] })).toEqual([
        { accountId: 'agy1', provider: 'agy', name: 'agy-gemini', billing: 'subscription', fiveHour: null, weekly: { percent: 7, resetsAt: '2026-12-11T11:34:42.000Z' } },
      ]);
      expect(readAgy).toHaveBeenCalledExactlyOnceWith('agy1');
    });

    it('getUsage_agyPorClave_ventanasNullSinLanzarAgy', async () => {
      const readAgy = vi.fn(async () => weeklySnapshot);
      const { port } = setup({ usage: { accounts: () => agyAccounts, read: vi.fn(async () => null), readAgy } });

      expect(await port.getUsage({ accountIds: ['agy2'] })).toEqual([{ accountId: 'agy2', provider: 'agy', name: 'agy-clave', billing: 'api-key', fiveHour: null, weekly: null }]);
      expect(readAgy).not.toHaveBeenCalled();
    });

    it('getUsage_agySinSesion_errorConElMotivoYLasDemasSiguen', async () => {
      const readAgy = vi.fn(async (): Promise<AgyUsageSnapshot> => ({ status: 'unavailable', reason: 'Error: Please sign in', fetchedAt: 1 }));
      const { port } = setup({ usage: { accounts: () => [...accounts, ...agyAccounts], read: async () => info(12), readAgy } });

      const entries = await port.getUsage({ accountIds: ['agy1', 'acc1'] });

      expect(entries[0]).toMatchObject({ accountId: 'agy1', weekly: null, error: 'usage_unavailable: Error: Please sign in' });
      expect(entries[1]).toMatchObject({ accountId: 'acc1', fiveHour: { percent: 12 } });
    });
  });
});

describe('HostSessionsPort.createSession: resumeOnReset', () => {
  const accounts = [
    { id: 'acc1', provider: 'claude', name: '.claude', billing: 'subscription' as const },
    { id: 'api1', provider: 'claude', name: 'api', billing: 'api-key' as const },
    { id: 'acc2', provider: 'codex', name: '.codex', billing: 'subscription' as const },
  ];
  const withAccounts = { accounts: () => accounts, read: async () => null, readAgy: noAgyUsage };
  const target = (accountId: string, provider: 'claude' | 'codex') => ({ projectId: 'p1', accountId, provider, cwd: CWD });
  it('createSession_claudePorSuscripcion_enciendeLaOpcionEnLaSesionLanzada', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), usage: withAccounts });
    await port.createSession(command({ model: 'm1', resumeOnReset: true }));
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('child-s', true);
  });
  it('createSession_sinResumeOnReset_noTocaLaOpcion', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), usage: withAccounts });
    await port.createSession(command({ model: 'm1' }));
    await port.createSession(command({ model: 'm1', requestId: 'otra', resumeOnReset: false }));
    expect(deps.setResumeOnReset).not.toHaveBeenCalled();
  });
  it.each([
    ['codex', target('acc2', 'codex'), 'codex/subscription'],
    ['cuenta de API', target('api1', 'claude'), 'claude/api-key'],
    ['cuenta desconocida', target('nope', 'claude'), 'claude/unknown'],
  ])('createSession_%s_rechazaAntesDeLanzar', async (_name, creation, received) => {
    const { port, deps } = setup({ snapshot: snap('child-c'), usage: withAccounts });
    await expect(port.createSession(command({ target: creation, model: 'm1', resumeOnReset: true }))).rejects.toThrow(`resume_on_reset_unsupported: ${received}`);
    expect(deps.launch).not.toHaveBeenCalled();
    expect(deps.setResumeOnReset).not.toHaveBeenCalled();
  });
  it('createSession_rechazo_esUnErrorDeValidacionQueNoGastaElRequestId', async () => {
    const { port } = setup({ usage: withAccounts });
    await expect(port.createSession(command({ target: target('acc2', 'codex'), resumeOnReset: true }))).rejects.toBeInstanceOf(MageValidationError);
  });
  it('createSession_sinModeloConElUsuarioDelante_laOpcionSeAplicaAlLanzarDesdeLaTarjeta', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), usage: withAccounts, facts: { isTaskRun: false, creatorChain: [], ultracode: false } });
    const held = await port.createSession(command({ resumeOnReset: true }));
    expect(held.state).toBe('awaiting_launch');
    expect(deps.setResumeOnReset).not.toHaveBeenCalled();
    await deps.pending.launch(held.conversationId, { model: 'm1', effort: 'low' });
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('child-s', true);
  });
});

describe('HostSessionsPort.resolveCreationTarget', () => {
  it('resolveCreationTarget_relativeCwd_invalidCwd', async () => {
    await expect(setup().port.resolveCreationTarget({ provider: 'claude', cwd: 'rel/dir' })).rejects.toThrow('invalid_cwd: rel/dir');
  });
  it('resolveCreationTarget_explicitAccountOtherProvider_unknownAccount', async () => {
    await expect(setup().port.resolveCreationTarget({ provider: 'claude', accountId: 'acc2', cwd: CWD })).rejects.toThrow('unknown_account: acc2');
  });
  it('resolveCreationTarget_noAccount_callerAccountIfSameProvider', async () => {
    expect(await setup().port.resolveCreationTarget({ provider: 'claude', cwd: CWD })).toMatchObject({ accountId: 'acc1' });
  });
  it('resolveCreationTarget_noAccountOtherProvider_firstOfProvider', async () => {
    expect(await setup().port.resolveCreationTarget({ provider: 'codex', cwd: CWD })).toMatchObject({ accountId: 'acc2', provider: 'codex' });
  });
  it('resolveCreationTarget_noAccountsOfProvider_noAccount', async () => {
    const { port } = setup({ accounts: () => [{ id: 'acc1', provider: 'claude' }] });
    await expect(port.resolveCreationTarget({ provider: 'codex', cwd: CWD })).rejects.toThrow('no_account: codex');
  });
  it('resolveCreationTarget_creadoraEnUnProyectoYOtraCarpeta_heredaSuProyecto', async () => {
    const { port } = setup({ projects: [{ id: 'p1', cwd: CWD, sessionIds: [] }, { id: 'p2', cwd: null, sessionIds: ['caller-c'] }] });

    const target = await port.resolveCreationTarget({ provider: 'claude', cwd: resolve('/elsewhere') });

    expect(target.projectId).toBe('p2');
  });
  it('resolveCreationTarget_creadoraConSuSesionVivaEnElProyecto_heredaSuProyecto', async () => {
    const { port } = setup({ projects: [{ id: 'p2', cwd: null, sessionIds: ['caller-s'] }] });

    const target = await port.resolveCreationTarget({ provider: 'codex', cwd: CWD });

    expect(target.projectId).toBe('p2');
  });
  it('resolveCreationTarget_creadoraSinProyectoEnLaCarpetaDeUno_sinProyecto', async () => {
    const { port } = setup({ projects: [{ id: 'p1', cwd: CWD, sessionIds: ['otra-c'] }] });

    const target = await port.resolveCreationTarget({ provider: 'claude', cwd: CWD });

    expect(target.projectId).toBe(NO_PROJECT_ID);
  });
  it('resolveCreationTarget_creadoraEsSubsesionDeUnProyecto_heredaElQueHeredoElla', async () => {
    const creator = view({ child: child({ conversationId: 'caller-c', projectId: 'p2' }) });
    const { port } = setup({ views: [creator], projects: [{ id: 'p2', cwd: null, sessionIds: [] }] });

    const target = await port.resolveCreationTarget({ provider: 'claude', cwd: CWD });

    expect(target.projectId).toBe('p2');
  });
  it('resolveCreationTarget_creadoraEsSubsesionDeUnProyectoBorrado_sinProyecto', async () => {
    const creator = view({ child: child({ conversationId: 'caller-c', projectId: 'borrado' }) });
    const { port } = setup({ views: [creator], projects: [] });

    const target = await port.resolveCreationTarget({ provider: 'claude', cwd: CWD });

    expect(target.projectId).toBe(NO_PROJECT_ID);
  });
});

describe('HostSessionsPort.createSession', () => {
  it('createSession_launchesWithCreatorAndRecordsDelegation', async () => {
    const { port, deps, announced } = setup({ snapshot: snap('child-c') });
    const result = await port.createSession(command({ model: 'm1' }));
    expect(result).toEqual({ conversationId: 'child-c', state: 'running' });
    expect(deps.launch).toHaveBeenCalledWith(
      { commandId: REQUEST, provider: 'claude', accountId: 'acc1', cwd: CWD, model: 'm1', permissionMode: 'default', trust: { acknowledged: false } }, { conversationId: 'caller-c', sessionId: 'caller-s' }, 'Haz algo');
    expect(deps.index.recordDelegation).toHaveBeenCalledWith('child-c', { createdBy: command().createdBy, creatorChain: ['caller-c'] });
    expect(deps.log.watch).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'child-s', conversationId: 'child-c', creatorSessionId: 'caller-s', title: 'Haz algo' }));
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'child-s', text: 'Haz algo\nsegunda línea', commandId: REQUEST });
    expect(announced).toEqual([
      { sessionId: 'caller-s', event: { kind: 'delegation_created', childId: 'child-c', requestId: REQUEST } },
      { sessionId: 'child-s', event: { kind: 'delegation_message', fromId: 'caller-c', toId: 'child-c', messageKind: 'instruction', text: 'Haz algo\nsegunda línea' } },
    ]);
  });
  it('createSession_sinParametros_lanzaConLoHeredadoDeLaCreadora', async () => {
    const creator = { provider: 'claude', model: 'sonnet', effort: 'high', permissionMode: 'plan' };
    const { port, deps } = setup({ snapshot: snap('child-c'), creator });
    await port.createSession(command());
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ model: 'sonnet', effort: 'high', permissionMode: 'plan' }), expect.anything(), expect.anything());
    expect(deps.setPermissionMode).not.toHaveBeenCalled();
  });
  it('create_conTitle_elResultadoLoUsa', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ title: 'Hola 1' }));
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Hola 1');
    expect(deps.log.watch).toHaveBeenCalledWith(expect.objectContaining({ title: 'Hola 1' }));
  });
  it('create_sinTitle_primeraLineaDelPrompt', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command());
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'Haz algo');
    expect(deps.log.watch).toHaveBeenCalledWith(expect.objectContaining({ title: 'Haz algo' }));
  });
  it('createSession_modoMasPermisivoQueLaCreadora_rechazaSinLanzarNiEnviar', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), creator: { provider: 'claude', permissionMode: 'default' } });
    await expect(port.createSession(command({ permissionMode: 'bypassPermissions' }))).rejects.toThrow(/^permission_mode_exceeds_creator:/);
    expect(deps.launch).not.toHaveBeenCalled();
    expect(deps.coordinator.send).not.toHaveBeenCalled();
  });
  it('createSession_haciaCodex_modoTraducidoAntesDelPrimerMensaje', async () => {
    const creator = { provider: 'claude', model: 'sonnet', effort: 'high', permissionMode: 'plan' };
    const { port, deps } = setup({ snapshot: snap('child-c'), creator });
    await port.createSession(command({ target: { projectId: 'p1', accountId: 'acc2', provider: 'codex', cwd: CWD } }));
    const launched = vi.mocked(deps.launch).mock.calls[0]?.[0];
    expect(launched).not.toHaveProperty('model');
    expect(launched).not.toHaveProperty('effort');
    expect(launched).not.toHaveProperty('permissionMode');
    expect(deps.setPermissionMode).toHaveBeenCalledWith('child-s', ':read-only|never');
    const modeOrder = vi.mocked(deps.setPermissionMode).mock.invocationCallOrder[0] as number;
    const sendOrder = vi.mocked(deps.coordinator.send).mock.invocationCallOrder[0] as number;
    expect(modeOrder).toBeLessThan(sendOrder);
  });
  it('createSession_deAgyAAgy_lanzaConSuModeloYSuModoDesdeElArranque', async () => {
    const creator = { provider: 'agy', model: 'gemini-4-hydrogen-medium', permissionMode: 'acceptEdits' };
    const accounts = () => [{ id: 'acc1', provider: 'claude' }, { id: 'agy1', provider: 'agy' }];
    const { port, deps } = setup({ snapshot: snap('child-c'), creator, accounts });
    const target = await port.resolveCreationTarget({ provider: 'agy', accountId: 'agy1', cwd: CWD });
    await port.createSession(command({ target, effort: 'medium' }));
    expect(deps.launch).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'agy', accountId: 'agy1', model: 'gemini-4-hydrogen-medium', permissionMode: 'acceptEdits' }), expect.anything(), expect.anything());
    expect(deps.setPermissionMode).not.toHaveBeenCalled();
  });
  it('createSession_launchLanzaErrorComun_launchFailedConElMotivo', async () => {
    const launch = vi.fn((): string => { throw new Error('No hay modelo por defecto para codex: indica uno'); });

    const pending = setup({ launch }).port.createSession(command());

    await expect(pending).rejects.toBeInstanceOf(MagePolicyError);
    await expect(pending).rejects.toThrow('launch_failed: No hay modelo por defecto para codex: indica uno');
  });
  it('createSession_fijarModoDeCodexLanza_launchFailedConElMotivo', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), creator: { provider: 'claude', permissionMode: 'plan' } });
    deps.setPermissionMode.mockImplementation(() => { throw new Error('sesion cerrada'); });

    await expect(port.createSession(command({ target: { projectId: 'p1', accountId: 'acc2', provider: 'codex', cwd: CWD } })))
      .rejects.toThrow('launch_failed: sesion cerrada');
  });
  it('createSession_claudeACodexSinCatalogoNiModelo_lanzaSinModelo', async () => {
    const creator = { provider: 'claude', model: 'sonnet', permissionMode: 'plan' };
    const { port, deps } = setup({ snapshot: snap('child-c'), creator, catalog: [] });

    await port.createSession(command({ target: { projectId: 'p1', accountId: 'acc2', provider: 'codex', cwd: CWD } }));

    expect(vi.mocked(deps.launch).mock.calls[0]?.[0]).not.toHaveProperty('model');
  });
  // El modelo vacío no impide que la hija nazca (no acaba en `launch_failed`). Cadena real:
  // puerto MCP -> resolveHostLaunchParams -> SessionManager -> CodexAdapter -> app-server falso.
  it('createSession_codexSinModeloContraElAppServerFalso_laHijaNaceSinModelo', async () => {
    // Arrange
    const sent: string[] = [];
    const tap: SpawnFn = (cmd, args, options) => {
      const proc = spawn(cmd, args, options);
      const write = proc.stdin.write.bind(proc.stdin) as (chunk: string) => boolean;
      proc.stdin.write = ((chunk: string) => { sent.push(chunk); return write(chunk); }) as typeof proc.stdin.write;
      return proc;
    };
    const adapter = new CodexAdapter({ spawnCommand: (args) => ({ command: process.execPath, args: [FAKE_CODEX, ...args], env: { MAGE_FAKE_CODEX_SCENARIO: 'approval' } }), resolveAccount: () => null });
    const manager = new SessionManager(
      (provider, base) => createSessionFor(provider, base, { buildAdapter: () => adapter, buildRuntime: () => { throw new Error('sin runtime'); }, createAgentSession: (agentDeps) => new AgentSession({ ...agentDeps, spawn: tap }) }),
      { homedir: tmpdir(), fileExists: () => false, listHome: () => [], resolveShared: () => ({ mcpServers: [], settingsFragment: null, claudeAiConnectors: false }) },
    );
    const host = { listAccounts: () => [{ configDir: 'acc2', providerId: 'codex', defaultModel: null }], defaultModels: () => ({}), isTrusted: () => true, canonicalPath: (path: string) => path } as unknown as HostControlDeps;
    const launch: HostSessionsPortDeps['launch'] = (request) => manager.create(resolveHostLaunchParams(host, { ...request, cwd: tmpdir() }, { cliDefaultModel: true }), () => undefined);
    const { port } = setup({ snapshot: snap('child-c'), catalog: [], launch });
    const threadStart = () => sent.map((line) => JSON.parse(line) as { method?: string; params?: Record<string, unknown> }).find((m) => m.method === 'thread/start');

    try {
      // Act
      await port.createSession(command({ target: { projectId: 'p1', accountId: 'acc2', provider: 'codex', cwd: CWD } }));
      await vi.waitFor(() => expect(threadStart()).toBeDefined(), { timeout: 10_000 });

      // Assert
      expect(threadStart()?.params).not.toHaveProperty('model');
    } finally {
      manager.stopAll();
    }
  });
  it('createSession_modeloFueraDelCatalogo_lanzaConEseModeloYLoAnotaEnElLog', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), catalog: [{ id: 'sonnet', label: 'Sonnet' }] });
    await port.createSession(command({ model: 'otro' }));
    expect(deps.modelCatalog).toHaveBeenCalledWith('acc1');
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ model: 'otro' }), expect.anything(), expect.anything());
    expect(deps.logWarn).toHaveBeenCalledWith(expect.stringContaining('catálogo'), { model: 'otro', accountId: 'acc1', provider: 'claude' });
  });
  it('createSession_modeloEnElCatalogo_noAnotaNada', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), catalog: [{ id: 'sonnet', label: 'Sonnet' }] });
    await port.createSession(command({ model: 'sonnet' }));
    expect(deps.launch).toHaveBeenCalledTimes(1);
    expect(deps.logWarn).not.toHaveBeenCalled();
  });
  it('createSession_idDeModeloMalformado_rechazaSinLanzar', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), catalog: [{ id: 'sonnet', label: 'Sonnet' }] });
    await expect(port.createSession(command({ model: 'sonnet\n--x' }))).rejects.toThrow(/^invalid_model: "sonnet\\n--x"/);
    expect(deps.launch).not.toHaveBeenCalled();
    expect(deps.logWarn).not.toHaveBeenCalled();
  });
  it('createSession_trustRequired_policyError', async () => {
    const launch = () => { throw new TrustRequiredError(CWD); };
    await expect(setup({ launch }).port.createSession(command())).rejects.toThrow(`trust_required: ${CWD}`);
  });
  it('createSession_unknownAccount_policyError', async () => {
    const launch = () => { throw new UnknownAccountError('x', 'claude'); };
    await expect(setup({ launch }).port.createSession(command())).rejects.toThrow('unknown_account: x');
  });
  it('createSession_conversationIdLater_waitsForEvent', async () => {
    const { port, listeners, deps } = setup({ snapshot: snap(null) });
    const pending = port.createSession(command());
    await vi.waitFor(() => expect(listeners).toHaveLength(1));
    listeners[0]?.sink({ sessionId: 'child-s', event: { kind: 'thinking_delta', text: '' }, conversationId: 'late-c', seq: 1, at: 1 });
    expect(await pending).toEqual({ conversationId: 'late-c', state: 'running' });
    expect(deps.index.recordDelegation).toHaveBeenCalledWith('late-c', expect.anything());
  });
  it('createSession_conversationIdNever_timeoutError', async () => {
    const { port, timers, listeners } = setup({ snapshot: snap(null) });
    const pending = port.createSession(command());
    const assertion = expect(pending).rejects.toThrow('conversation_id_timeout: child-s');
    await vi.waitFor(() => expect(timers).toHaveLength(1));
    expect(timers[0]?.ms).toBe(CONVERSATION_ID_TIMEOUT_MS);
    timers[0]?.fn();
    await assertion;
    expect(listeners).toHaveLength(1);
  });
});

describe('HostSessionsPort alcance', () => {
  it('getSession_notDescendant_notFound', async () => {
    const { port } = setup({ views: [view({ child: child({ creatorChain: ['other'] }) })] });
    await expect(port.getSession('child-c')).rejects.toThrow('not_found: child-c');
    await expect(port.getSession('missing')).rejects.toThrow('not_found: missing');
  });
  it('getSession_grandchild_allowed', async () => {
    const { port } = setup({ views: [view({ child: child({ creatorChain: ['caller-c', 'middle'] }) })] });
    expect(await port.getSession('child-c')).toMatchObject({ conversationId: 'child-c', isPrivate: false, creatorChain: ['caller-c', 'middle'] });
  });
  it('listSessions_onlyDescendants', async () => {
    const mine = view();
    const foreign = view({ child: child({ conversationId: 'foreign-c', creatorChain: ['other'] }) });
    const sessions = await setup({ views: [mine, foreign] }).port.listSessions({});
    expect(sessions.map((s) => s.conversationId)).toEqual(['child-c']);
  });
});

describe('HostSessionsPort.send', () => {
  it('send_pendingQuestion_answersWithTextAndAccepted', async () => {
    const { port, answers, announced, deps } = setup({ snapshot: snap('child-c', 'requires_action', [permission(QUESTION_INPUT)]) });
    expect(await port.send(sendInput())).toEqual({ receipt: 'accepted' });
    expect(answers).toEqual([{ requestId: 'perm1', decision: { behavior: 'allow', updatedInput: { ...QUESTION_INPUT, answers: { '¿Rojo o azul?': 'sí' } } } }]);
    expect(deps.log.recordInstruction).toHaveBeenCalledWith('child-s', 'sí');
    expect(announced).toEqual([{ sessionId: 'child-s', event: { kind: 'delegation_message', fromId: 'caller-c', toId: 'child-c', messageKind: 'answer', text: 'sí' } }]);
    expect(deps.coordinator.send).not.toHaveBeenCalled();
  });
  it('send_pendingPermission_rejectedPermissionRequiresUser', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c', 'requires_action', [permission()]) });
    expect(await port.send(sendInput())).toEqual({ receipt: 'rejected', reason: 'permission_requires_user' });
    expect(deps.coordinator.answerPermission).not.toHaveBeenCalled();
  });
  it('send_pendingElicitation_rejected', async () => {
    const { port } = setup({ snapshot: snap('child-c', 'requires_action', [elicitation]) });
    expect(await port.send(sendInput())).toEqual({ receipt: 'rejected', reason: 'elicitation_requires_user' });
  });
  it('send_direct_steerMode', async () => {
    const { port, deps } = setup();
    expect(await port.send(sendInput('direct'))).toEqual({ receipt: 'accepted' });
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'child-s', text: 'sí', commandId: REQUEST, mode: 'steer' });
  });
  it('send_queue_noMode', async () => {
    const { port, deps } = setup();
    deps.coordinator.send.mockReturnValue({ status: 'queued', commandId: REQUEST });
    expect(await port.send(sendInput('queue'))).toEqual({ receipt: 'queued' });
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'child-s', text: 'sí', commandId: REQUEST });
  });
  it('send_closed_rejected', async () => {
    const { port } = setup({ views: [view({ closed: true })] });
    expect(await port.send(sendInput())).toEqual({ receipt: 'rejected', reason: 'session_closed' });
  });
});

describe('HostSessionsPort: onDone, cerrar y reabrir', () => {
  const relaunch = (overrides: Partial<DelegatedRelaunch> = {}): DelegatedRelaunch => ({
    request: { commandId: REQUEST, provider: 'claude', accountId: 'acc1', cwd: CWD, model: 'm1', trust: { acknowledged: false } } as HostCreateRequest,
    permissionMode: 'default', onDone: 'close', resumeOnReset: false, ...overrides,
  });
  // Una cerrada a propósito que `reopen` del registro devuelve a la vida con otro sessionId (como Codex).
  function reopenable(overrides: Partial<DelegatedRelaunch> = {}, provider = 'claude') {
    const closed = view({ closed: true, retired: true, state: 'done', child: child({ provider, relaunch: relaunch(overrides) }) });
    const open = view({ child: child({ provider, sessionId: 'child-s2', relaunch: relaunch(overrides) }) });
    const holder = { current: closed };
    const log = { get: (id: string) => (id === 'child-c' ? holder.current : null), reopen: vi.fn(() => { holder.current = open; }) };
    return { ...setup({ views: [], log, snapshot: snap('child-c'), launch: vi.fn(() => 'child-s2') }), log };
  }

  it('createSession_sinOnDone_seRegistraConCloseYGuardaConQueSeLanzo', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ model: 'm1' }));
    expect(deps.closer.register).toHaveBeenCalledWith('child-s', 'close');
    expect(deps.log.watch).toHaveBeenCalledWith(expect.objectContaining({ relaunch: expect.objectContaining({ onDone: 'close', resumeOnReset: false, permissionMode: 'default' }) }));
  });
  it('createSession_onDoneKeepAlive_seRegistraConKeepAlive', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ model: 'm1', onDone: 'keepAlive' }));
    expect(deps.closer.register).toHaveBeenCalledWith('child-s', 'keepAlive');
  });
  it('createSession_registraAntesDeVigilarLaSesion', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ model: 'm1' }));
    expect(vi.mocked(deps.closer.register).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(deps.log.watch).mock.invocationCallOrder[0] ?? 0);
  });

  it('closeSession_viva_laCierraYa', async () => {
    const { port, deps } = setup();
    expect(await port.closeSession({ conversationId: 'child-c' })).toEqual({ closed: true });
    expect(deps.closer.closeNow).toHaveBeenCalledWith('child-s');
  });
  it('closeSession_yaCerrada_noEsErrorYNoHaceNada', async () => {
    const { port, deps } = setup({ views: [view({ closed: true, retired: true })] });
    expect(await port.closeSession({ conversationId: 'child-c' })).toEqual({ closed: false });
    expect(deps.closer.closeNow).not.toHaveBeenCalled();
  });
  it('closeSession_esperandoALanzarse_closedFalse', async () => {
    const pending = new PendingLaunches();
    const { port, deps } = setup({ views: [], pending, facts: { isTaskRun: false, creatorChain: [], ultracode: false } });
    const held = await port.createSession(command());
    expect(await port.closeSession({ conversationId: held.conversationId })).toEqual({ closed: false });
    expect(deps.closer.closeNow).not.toHaveBeenCalled();
  });
  it('closeSession_noEsDescendiente_notFound', async () => {
    const { port, deps } = setup({ views: [view({ child: child({ creatorChain: ['otra'] }) })] });
    await expect(port.closeSession({ conversationId: 'child-c' })).rejects.toThrow('not_found: child-c');
    expect(deps.closer.closeNow).not.toHaveBeenCalled();
  });

  it('send_cerradaAPropositoConRelaunch_laReabreConResumeYEntregaElMensaje', async () => {
    const { port, deps, log } = reopenable();
    expect(await port.send(sendInput())).toEqual({ receipt: 'accepted' });
    expect(deps.launch).toHaveBeenCalledWith({ ...relaunch().request, commandId: 'pend-1' }, { conversationId: 'caller-c', sessionId: 'caller-s' }, 't', { resumeSessionId: 'child-c' });
    expect(log.reopen).toHaveBeenCalledWith('child-s', 'child-s2');
    expect(deps.closer.register).toHaveBeenCalledWith('child-s2', 'close');
    expect(deps.coordinator.send).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'child-s2', text: 'sí' }));
  });
  it('send_reabierta_conservaLaPoliticaYLaOpcionDeReanudar', async () => {
    const { port, deps } = reopenable({ onDone: 'keepAlive', resumeOnReset: true });
    await port.send(sendInput());
    expect(deps.closer.register).toHaveBeenCalledWith('child-s2', 'keepAlive');
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('child-s2', true);
  });
  it('send_reabiertaDeCodex_fijaElModoTrasLanzar', async () => {
    const { port, deps } = reopenable({ permissionMode: ':workspace' }, 'codex');
    await port.send(sendInput());
    expect(deps.setPermissionMode).toHaveBeenCalledWith('child-s2', ':workspace');
  });
  it('send_cerradaQueNoCerroMage_rechazadaSinLanzar', async () => {
    const { port, deps } = setup({ views: [view({ closed: true, child: child({ relaunch: relaunch() }) })] });
    expect(await port.send(sendInput())).toEqual({ receipt: 'rejected', reason: 'session_closed' });
    expect(deps.launch).not.toHaveBeenCalled();
  });
  it('send_cerradaAPropositoSinSaberConQueSeLanzo_rechazada', async () => {
    const { port, deps } = setup({ views: [view({ closed: true, retired: true })] });
    expect(await port.send(sendInput())).toEqual({ receipt: 'rejected', reason: 'session_closed' });
    expect(deps.launch).not.toHaveBeenCalled();
  });
  it('send_reabrirFalla_lanzaLaunchFailedYNoEntregaNada', async () => {
    const { port, deps } = reopenable();
    deps.launch = vi.fn(() => { throw new Error('sin memoria'); });
    await expect(port.send(sendInput())).rejects.toThrow(/^launch_failed: sin memoria/);
    expect(deps.coordinator.send).not.toHaveBeenCalled();
  });
});

describe('HostSessionsPort.send con pregunta a la creadora', () => {
  it('send_childAwaitingCreator_announcesAnswer', async () => {
    const { port, deps, announced } = setup({ log: { settleQuestion: vi.fn(() => true) } });
    const outcome = await port.send(sendInput());
    expect(outcome).toEqual({ receipt: 'accepted' });
    expect(deps.coordinator.send).toHaveBeenCalled();
    expect(announced).toEqual([{ sessionId: 'child-s', event: { kind: 'delegation_message', fromId: 'caller-c', toId: 'child-c', messageKind: 'answer', text: 'sí' } }]);
  });
  it('send_childNotAwaiting_announcesInstruction', async () => {
    const { port, announced } = setup();
    await port.send(sendInput());
    expect(announced).toEqual([{ sessionId: 'child-s', event: { kind: 'delegation_message', fromId: 'caller-c', toId: 'child-c', messageKind: 'instruction', text: 'sí' } }]);
  });
});

describe('HostSessionsPort.askCreator', () => {
  const asDelegate = () => [view({ child: child({
    sessionId: 'caller-s', conversationId: 'caller-c', creatorSessionId: 'root-s', creatorConversationId: 'root-c', creatorChain: ['root-c'],
  }) })];
  const ask = { requestId: REQUEST, text: '¿Rojo?' };
  it('askCreator_callerIsDelegate_recordsQuestionAndAccepted', async () => {
    const { port, deps } = setup({ views: asDelegate() });
    const outcome = await port.askCreator(ask);
    expect(outcome).toEqual({ receipt: 'accepted' });
    expect(deps.log.recordQuestion).toHaveBeenCalledWith('caller-s', '¿Rojo?');
  });
  it('askCreator_callerNotDelegated_notDelegatedWithValue', async () => {
    const { port, deps } = setup();
    await expect(port.askCreator(ask)).rejects.toThrow('not_delegated: caller-c');
    expect(deps.log.recordQuestion).not.toHaveBeenCalled();
  });
  it('askCreator_creatorClosed_toUser', async () => {
    const { port } = setup({ views: asDelegate(), log: { recordQuestion: vi.fn((): 'recorded' | 'to_user' => 'to_user') } });
    await expect(port.askCreator(ask)).resolves.toEqual({ receipt: 'to_user' });
  });
  it('askCreator_externalCaller_mageExternalCaller', async () => {
    await expect(new ExternalSessionsPort().askCreator()).rejects.toThrow(/^mage_external_caller:/);
  });
});

describe('HostSessionsPort.cancel', () => {
  it('cancel_working_interrupts', async () => {
    const { port, deps } = setup();
    expect(await port.cancel({ conversationId: 'child-c', scope: 'turn' })).toEqual({ cancelled: true });
    expect(deps.coordinator.interrupt).toHaveBeenCalledWith('child-s');
  });
  it('cancel_done_false', async () => {
    const { port, deps } = setup({ views: [view({ state: 'done' })] });
    expect(await port.cancel({ conversationId: 'child-c', scope: 'turn' })).toEqual({ cancelled: false });
    expect(deps.coordinator.interrupt).not.toHaveBeenCalled();
  });
});

describe('ExternalSessionsPort', () => {
  it('externalPort_anyMethod_externalCallerError', async () => {
    const port = new ExternalSessionsPort();
    await expect(port.listSessions()).rejects.toThrow(/^mage_external_caller:/);
    await expect(port.createSession()).rejects.toThrow(/^mage_external_caller:/);
    await expect(port.cancel()).rejects.toThrow(/^mage_external_caller:/);
  });
});

describe('MageToolHandlers.askCreator con el puerto de main', () => {
  const ask = { requestId: REQUEST, text: '¿Rojo?' };
  const delegateHandlers = () => {
    const delegate = view({ child: child({ sessionId: 'caller-s', conversationId: 'caller-c', creatorSessionId: 'root-s', creatorConversationId: 'root-c', creatorChain: ['root-c'] }) });
    const { port, deps } = setup({ views: [delegate] });
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: ['root-c'] } });
    return { deps, handlers: new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT }) };
  };
  it('askCreatorHandler_sameRequestIdTwice_recordsOnce', async () => {
    const { handlers, deps } = delegateHandlers();
    const first = await handlers.askCreator(ask);
    const second = await handlers.askCreator(ask);
    expect([first, second]).toEqual([{ receipt: 'accepted' }, { receipt: 'accepted' }]);
    expect(deps.log.recordQuestion).toHaveBeenCalledTimes(1);
  });
  it('askCreatorHandler_sameRequestIdOtherText_idempotencyConflict', async () => {
    const { handlers } = delegateHandlers();
    await handlers.askCreator(ask);
    await expect(handlers.askCreator({ ...ask, text: 'otra' })).rejects.toThrow(/idempotency/i);
  });
});

describe('MageToolHandlers con el puerto de main', () => {
  const handlersFor = (creatorChain: readonly string[], maxDepth: number) => {
    const { port } = setup();
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain } });
    return new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT, maxDepth });
  };
  const input = { requestId: REQUEST, provider: 'claude' as const, cwd: CWD, prompt: 'x' };
  it('create_conEsfuerzoYModo_llegaAlPuerto', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), creator: { provider: 'claude', model: 'sonnet', permissionMode: 'plan' } });
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: [] } });
    const handlers = new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT });
    await handlers.create({ ...input, effort: 'high', permissionMode: 'plan' });
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ effort: 'high', permissionMode: 'plan' }), expect.anything(), expect.anything());
  });
  it('create_rechazoPorModoYReintentoMismoRequestId_crea', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), creator: { provider: 'claude', model: 'sonnet', permissionMode: 'default' } });
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: [] } });
    const handlers = new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT });

    await expect(handlers.create({ ...input, permissionMode: 'bypassPermissions' })).rejects.toThrow(/^permission_mode_exceeds_creator:/);
    const created = await handlers.create({ ...input, permissionMode: 'default' });

    expect(created).toEqual({ conversationId: 'child-c', state: 'running', project: null });
    expect(deps.launch).toHaveBeenCalledTimes(1);
  });
  it('handlers_createFromChildAtMaxDepth_depthExceeded', async () => {
    await expect(handlersFor(['a', 'b'], 3).create(input)).rejects.toThrow('delegation_depth_exceeded');
  });
  it('handlers_createWithCallerInOwnChain_cycle', async () => {
    await expect(handlersFor(['x', 'caller-c'], 5).create(input)).rejects.toThrow('delegation_cycle');
  });
});

describe('HostSessionsPort tarjeta Lanzar', () => {
  const HUMAN: CreatorFacts = { isTaskRun: false, creatorChain: [], ultracode: false };
  const CATALOG: ProviderModel[] = [{ id: 'haiku', label: 'Haiku', supportedEfforts: ['low', 'high'] }, { id: 'sonnet', label: 'Sonnet', supportedEfforts: ['low', 'high'] }];
  const creator = { provider: 'claude', model: 'sonnet', effort: 'high', permissionMode: 'default' };

  it('createSession_sinModeloConUsuario_quedaPendienteSinArrancarElCli', async () => {
    // Arrange
    const { port, deps, announced } = setup({ facts: HUMAN, creator, catalog: CATALOG });
    // Act
    const result = await port.createSession(command({ title: 'Hija' }));
    // Assert
    expect(result).toEqual({ conversationId: 'pend-1', state: 'awaiting_launch' });
    expect(deps.launch).not.toHaveBeenCalled();
    expect(deps.coordinator.send).not.toHaveBeenCalled();
    expect(announced).toEqual([{ sessionId: 'caller-s', event: {
      kind: 'delegation_launch', childId: 'pend-1', title: 'Hija', provider: 'claude', accountId: 'acc1', model: 'sonnet', effort: 'high',
      models: [{ id: 'haiku', label: 'Haiku', efforts: ['low', 'high'] }, { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] }], detached: false,
    } }]);
    expect(await port.getStatus('pend-1')).toEqual({ state: 'awaiting_launch', turnCount: 0, lastEventAt: AT });
    expect(await port.send({ ...sendInput(), conversationId: 'pend-1' })).toEqual({ receipt: 'rejected', reason: 'awaiting_launch' });
    expect(await port.cancel({ conversationId: 'pend-1', scope: 'turn' })).toEqual({ cancelled: false });
  });
  it('createSession_conModeloYEsfuerzo_arrancaSinTarjeta', async () => {
    const { port, deps } = setup({ facts: HUMAN, snapshot: snap('child-c') });
    const result = await port.createSession(command({ model: 'haiku', effort: 'low' }));
    expect(result).toEqual({ conversationId: 'child-c', state: 'running' });
    expect(deps.launch).toHaveBeenCalledTimes(1);
  });
  it('createSession_creadoraTareaProgramada_arrancaSinTarjeta', async () => {
    const { port, deps } = setup({ facts: { ...HUMAN, isTaskRun: true }, snapshot: snap('child-c') });
    await port.createSession(command());
    expect(deps.launch).toHaveBeenCalledTimes(1);
  });
  it('lanzar_conLoElegido_arrancaPorElCaminoDeSiempreYLoAnuncia', async () => {
    // Arrange
    const pending = new PendingLaunches();
    const { port, deps, announced } = setup({ facts: HUMAN, creator, catalog: CATALOG, snapshot: snap('child-c'), pending });
    await port.createSession(command());
    // Act
    await pending.launch('pend-1', { model: 'haiku', effort: 'low' });
    // Assert
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ model: 'haiku', effort: 'low', permissionMode: 'default' }), expect.anything(), 'Haz algo');
    expect(deps.log.watch).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'child-c', launchId: 'pend-1' }));
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'child-s', text: 'Haz algo\nsegunda línea', commandId: REQUEST });
    expect(announced.map((entry) => entry.event)).toContainEqual({
      kind: 'delegation_launch_settled', childId: 'pend-1', outcome: { launched: true, model: 'haiku', effort: 'low', conversationId: 'child-c' },
    });
    expect(pending.find('pend-1')).toBeNull();
  });
  it('lanzar_modeloFueraDelCatalogo_loLanzaYLoAnotaEnElLog', async () => {
    const pending = new PendingLaunches();
    const { port, deps } = setup({ facts: HUMAN, creator, catalog: CATALOG, snapshot: snap('child-c'), pending });
    await port.createSession(command());
    await pending.launch('pend-1', { model: 'gpt-5' });
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-5' }), expect.anything(), 'Haz algo');
    expect(deps.logWarn).toHaveBeenCalledWith(expect.stringContaining('catálogo'), { model: 'gpt-5', accountId: 'acc1', provider: 'claude' });
    expect(pending.find('pend-1')).toBeNull();
  });
  it('lanzar_idDeModeloMalformado_rechazaYSigueEsperando', async () => {
    const pending = new PendingLaunches();
    const { port, deps } = setup({ facts: HUMAN, creator, catalog: CATALOG, pending });
    await port.createSession(command());
    await expect(pending.launch('pend-1', { model: 'gpt\n5' })).rejects.toThrow('invalid_model: "gpt\\n5"');
    expect(deps.launch).not.toHaveBeenCalled();
    expect(pending.find('pend-1')?.status).toBe('pending');
  });
  it('lanzar_esfuerzoNoAdmitido_rechaza', async () => {
    const pending = new PendingLaunches();
    const { port } = setup({ facts: HUMAN, creator, catalog: CATALOG, pending });
    await port.createSession(command());
    await expect(pending.launch('pend-1', { model: 'haiku', effort: 'max' })).rejects.toThrow('invalid_effort: max');
  });
  it('cancelar_entregaALaCreadoraQueNoSeLanzo', async () => {
    // Arrange
    const pending = new PendingLaunches();
    const { port, deps, announced } = setup({ facts: HUMAN, creator, pending });
    await port.createSession(command({ title: 'Hija' }));
    // Act
    pending.cancel('pend-1');
    // Assert
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'caller-s', text: sessionResultMessage({ title: 'Hija', conversationId: 'pend-1', text: NOT_LAUNCHED_TEXT }), announce: true });
    expect(announced.map((entry) => entry.event)).toContainEqual({ kind: 'delegation_launch_settled', childId: 'pend-1', outcome: { launched: false } });
    expect(deps.launch).not.toHaveBeenCalled();
    expect((await port.getStatus('pend-1')).state).toBe('interrupted');
  });
  it('cancelar_creadoraCerrada_noEnviaNada', async () => {
    const pending = new PendingLaunches();
    const { port, deps } = setup({ facts: HUMAN, creator, pending, ownerAlive: false });
    await port.createSession(command());
    pending.cancel('pend-1');
    expect(deps.coordinator.send).not.toHaveBeenCalled();
  });
  it('cancelar_dosVeces_laSegundaLanza', async () => {
    const pending = new PendingLaunches();
    await setup({ facts: HUMAN, creator, pending }).port.createSession(command());
    pending.cancel('pend-1');
    expect(() => pending.cancel('pend-1')).toThrow('ya no espera a lanzarse (estado: cancelled)');
  });
  it('createSession_mismoRequestIdDosVeces_unaSolaTarjeta', async () => {
    const { port, announced } = setup({ facts: HUMAN, creator });
    const first = await port.createSession(command());
    const second = await port.createSession(command());
    expect([first, second]).toEqual([{ conversationId: 'pend-1', state: 'awaiting_launch' }, { conversationId: 'pend-1', state: 'awaiting_launch' }]);
    expect(announced.filter((entry) => entry.event.kind === 'delegation_launch')).toHaveLength(1);
  });
  it('createHandler_mismoRequestIdDosVeces_unaSolaTarjeta', async () => {
    const { port, deps } = setup({ facts: HUMAN, creator });
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: [] } });
    const handlers = new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT });
    const input = { requestId: REQUEST, provider: 'claude' as const, cwd: CWD, prompt: 'x' };
    const results = [await handlers.create(input), await handlers.create(input)];
    expect(results).toEqual([{ conversationId: 'pend-1', state: 'awaiting_launch', project: null }, { conversationId: 'pend-1', state: 'awaiting_launch', project: null }]);
    expect(deps.newId).toHaveBeenCalledTimes(1);
    expect(await handlers.status({ conversationId: 'pend-1' })).toEqual({ state: 'awaiting_launch', turnCount: 0, lastEventAt: AT });
  });
  it('reinicio_pendienteDeAntes_quedaInterrumpidaYNoArranca', async () => {
    // Arrange: el mismo índice y un registro de pendientes nuevo (otro arranque de Mage).
    const index = fakeIndex();
    await setup({ facts: HUMAN, creator, index }).port.createSession(command());
    const { port, deps } = setup({ facts: HUMAN, creator, index, views: [] });
    // Act
    const status = await port.getStatus('pend-1');
    // Assert
    expect(status).toEqual({ state: 'interrupted', turnCount: 0, lastEventAt: AT });
    expect(await port.readResult({ conversationId: 'pend-1', afterSeq: 0 })).toEqual([]);
    expect(deps.launch).not.toHaveBeenCalled();
  });
  it('getStatus_pendienteDeOtraCreadora_notFound', async () => {
    const pending = new PendingLaunches();
    const { port } = setup({ facts: HUMAN, creator, pending, views: [] });
    await port.createSession(command({ createdBy: { conversationId: 'otra-c', requestId: REQUEST, at: AT }, creatorChain: ['otra-c'] }));
    await expect(port.getStatus('pend-1')).rejects.toThrow('not_found: pend-1');
  });
});

describe('HostSessionsPort.createSession: detached', () => {
  const HUMAN: CreatorFacts = { isTaskRun: false, creatorChain: [], ultracode: false };
  const accounts = [{ id: 'acc1', provider: 'claude', name: '.claude', billing: 'subscription' as const }];
  const withAccounts = { accounts: () => accounts, read: async () => null, readAgy: noAgyUsage };

  it('createSession_detached_lanzaSinCreadoraNiRegistroNiCierre', async () => {
    // Arrange
    const { port, deps, announced } = setup({ snapshot: snap('child-c') });
    // Act
    const result = await port.createSession(command({ model: 'm1', detached: true, title: 'Suelta' }));
    // Assert: solo anota su profundidad, sin «Encargada por» (`createdBy` null)
    expect(result).toEqual({ conversationId: 'child-c', state: 'running' });
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), null, 'Suelta', { projectId: 'p1' });
    expect(deps.log.watch).not.toHaveBeenCalled();
    expect(deps.log.recordInstruction).not.toHaveBeenCalled();
    expect(deps.index.recordDelegation).toHaveBeenCalledTimes(1);
    expect(deps.index.recordDelegation).toHaveBeenCalledWith('child-c', { createdBy: null, creatorChain: ['caller-c'] });
    expect(deps.closer.register).not.toHaveBeenCalled();
    expect(deps.coordinator.send).toHaveBeenCalledTimes(1);
    expect(deps.coordinator.send).toHaveBeenCalledWith({ sessionId: 'child-s', text: 'Haz algo\nsegunda línea', commandId: REQUEST });
    expect(announced).toEqual([]);
  });
  it('createSession_detached_noSaleEnLaListaDeLaCreadora', async () => {
    const { port } = setup({ snapshot: snap('child-c'), views: [] });
    await port.createSession(command({ model: 'm1', detached: true }));
    expect(await port.listSessions({})).toEqual([]);
    await expect(port.getStatus('child-c')).rejects.toThrow('not_found: child-c');
  });
  it('createSession_detachedConResumeOnReset_enciendeLaOpcionYNoRegistraCierre', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c'), usage: withAccounts });
    await port.createSession(command({ model: 'm1', detached: true, resumeOnReset: true }));
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('child-s', true);
    expect(deps.closer.register).not.toHaveBeenCalled();
  });
  it('createSession_detachedCodex_fijaElModoComoLasDemas', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ target: { projectId: 'p1', accountId: 'acc2', provider: 'codex', cwd: CWD }, model: 'm1', detached: true }));
    expect(deps.setPermissionMode).toHaveBeenCalledTimes(1);
  });
  it('createSession_detachedSinModeloConUsuario_esperaALaTarjetaYAlLanzarSeAbreSuelta', async () => {
    // Arrange
    const pending = new PendingLaunches();
    const { port, deps, announced } = setup({ facts: HUMAN, snapshot: snap('child-c'), pending, views: [] });
    // Act
    const held = await port.createSession(command({ detached: true }));
    // Assert: pendiente, sin CLI y fuera de la lista de la creadora
    expect(held).toEqual({ conversationId: 'pend-1', state: 'awaiting_launch' });
    expect(deps.launch).not.toHaveBeenCalled();
    expect(deps.index.recordDelegation).not.toHaveBeenCalled();
    expect(await port.listSessions({})).toEqual([]);
    await expect(port.getStatus('pend-1')).rejects.toThrow('not_found: pend-1');
    // Act: el usuario la lanza desde la tarjeta
    await pending.launch('pend-1', { model: 'haiku', effort: 'low' });
    // Assert: al lanzarse anota su profundidad (no antes: una pendiente aún no existe como conversación)
    expect(deps.index.recordDelegation).toHaveBeenCalledWith('child-c', { createdBy: null, creatorChain: ['caller-c'] });
    expect(deps.launch).toHaveBeenCalledWith(expect.objectContaining({ model: 'haiku', effort: 'low' }), null, 'Haz algo', { projectId: 'p1', focus: true });
    expect(deps.log.watch).not.toHaveBeenCalled();
    expect(deps.closer.register).not.toHaveBeenCalled();
    expect(announced.map((entry) => entry.event)).toEqual([
      { kind: 'delegation_launch', childId: 'pend-1', title: 'Haz algo', provider: 'claude', accountId: 'acc1', model: null, effort: null, models: [], detached: true },
      { kind: 'delegation_launch_settled', childId: 'pend-1', outcome: { launched: true, model: 'haiku', effort: 'low', conversationId: 'child-c' } },
    ]);
  });
  it('createSession_detachedDescartada_laTarjetaSeCierraSinResultadoParaLaCreadora', async () => {
    const pending = new PendingLaunches();
    const { port, deps, announced } = setup({ facts: HUMAN, pending });
    await port.createSession(command({ detached: true }));
    pending.cancel('pend-1');
    expect(deps.coordinator.send).not.toHaveBeenCalled();
    expect(announced.map((entry) => entry.event)).toContainEqual({ kind: 'delegation_launch_settled', childId: 'pend-1', outcome: { launched: false } });
  });
  it('createSession_detachedMismoRequestIdDosVeces_unaSolaTarjeta', async () => {
    const { port, announced } = setup({ facts: HUMAN });
    const first = await port.createSession(command({ detached: true }));
    const second = await port.createSession(command({ detached: true }));
    expect([first, second]).toEqual([{ conversationId: 'pend-1', state: 'awaiting_launch' }, { conversationId: 'pend-1', state: 'awaiting_launch' }]);
    expect(announced.filter((entry) => entry.event.kind === 'delegation_launch')).toHaveLength(1);
  });
  it('createSession_detachedConTarjeta_alLanzarPasaProyectoYFocus', async () => {
    // Arrange
    const pending = new PendingLaunches();
    const { port, deps } = setup({ facts: HUMAN, snapshot: snap('child-c'), pending, views: [] });
    await port.createSession(command({ target: { projectId: 'p2', projectName: 'Dos', accountId: 'acc1', provider: 'claude', cwd: CWD }, detached: true }));
    // Act
    await pending.launch('pend-1', { model: 'haiku', effort: 'low' });
    // Assert
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), null, 'Haz algo', { projectId: 'p2', focus: true });
  });
  it('createSession_detachedSinTarjeta_pasaProyectoSinFocus', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ target: { projectId: 'p2', projectName: 'Dos', accountId: 'acc1', provider: 'claude', cwd: CWD }, model: 'm1', detached: true }));
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), null, 'Haz algo', { projectId: 'p2' });
  });
  it('createSession_detachedSinProyecto_noPasaProyecto', async () => {
    const { port, deps } = setup({ snapshot: snap('child-c') });
    await port.createSession(command({ target: { projectId: NO_PROJECT_ID, accountId: 'acc1', provider: 'claude', cwd: CWD }, model: 'm1', detached: true }));
    expect(deps.launch).toHaveBeenCalledWith(expect.anything(), null, 'Haz algo', {});
  });
});

describe('HostSessionsPort.resolveCreationTarget: proyecto', () => {
  const projects = [{ id: 'p1', name: 'Uno', cwd: CWD, sessionIds: [] }, { id: 'p2', name: 'Dos', cwd: null, sessionIds: ['caller-c'] }];
  it('resolveCreationTarget_pedidoPorNombre_eseProyectoConSuNombre', async () => {
    const target = await setup({ projects }).port.resolveCreationTarget({ provider: 'claude', cwd: resolve('/elsewhere'), project: 'uno' });
    expect(target).toMatchObject({ projectId: 'p1', projectName: 'Uno' });
  });
  it('resolveCreationTarget_detachedEnLaCarpetaDeOtro_elDeLaCarpeta', async () => {
    const target = await setup({ projects }).port.resolveCreationTarget({ provider: 'claude', cwd: resolve(CWD, 'src'), detached: true });
    expect(target).toMatchObject({ projectId: 'p1', projectName: 'Uno' });
  });
  it('resolveCreationTarget_subsesionEnLaCarpetaDeOtro_elDeLaCreadora', async () => {
    const target = await setup({ projects }).port.resolveCreationTarget({ provider: 'claude', cwd: resolve(CWD, 'src') });
    expect(target).toMatchObject({ projectId: 'p2', projectName: 'Dos' });
  });
  it('resolveCreationTarget_desconocido_unknownProject', async () => {
    await expect(setup({ projects }).port.resolveCreationTarget({ provider: 'claude', cwd: CWD, project: 'Tres' })).rejects.toThrow(new MageValidationError('unknown_project: Tres'));
  });
  it('resolveCreationTarget_sinProyecto_sinNombre', async () => {
    const target = await setup({ projects: [] }).port.resolveCreationTarget({ provider: 'claude', cwd: CWD, detached: true });
    expect(target).toEqual({ projectId: NO_PROJECT_ID, accountId: 'acc1', provider: 'claude', cwd: CWD });
  });
});

describe('MageToolHandlers.create: proyecto en la respuesta', () => {
  const input = { requestId: REQUEST, provider: 'claude' as const, cwd: CWD, prompt: 'x', model: 'm1' };
  const handlersFor = (harness: ReturnType<typeof setup>) => (
    new MageToolHandlers({ port: harness.port, scope: snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: [] } }), store: new MemoryIdempotencyStore(), now: () => AT })
  );

  it('create_conProject_respuestaDiceElProyecto', async () => {
    const harness = setup({ snapshot: snap('child-c'), projects: [{ id: 'p1', name: 'Uno', cwd: null, sessionIds: [] }] });
    const result = await handlersFor(harness).create({ ...input, project: 'UNO', detached: true });
    expect(result).toEqual({ conversationId: 'child-c', state: 'running', project: { id: 'p1', name: 'Uno' } });
  });
  it('create_conTarjeta_laRespuestaTambienDiceElProyecto', async () => {
    const harness = setup({ facts: { isTaskRun: false, creatorChain: [], ultracode: false }, projects: [{ id: 'p1', name: 'Uno', cwd: CWD, sessionIds: [] }] });
    const { model: _model, ...withoutModel } = input;
    const result = await handlersFor(harness).create({ ...withoutModel, detached: true });
    expect(result).toEqual({ conversationId: 'pend-1', state: 'awaiting_launch', project: { id: 'p1', name: 'Uno' } });
  });
  it('create_sinProyecto_projectNull', async () => {
    const harness = setup({ snapshot: snap('child-c'), projects: [] });
    expect(await handlersFor(harness).create(input)).toEqual({ conversationId: 'child-c', state: 'running', project: null });
  });
});

// El tope de profundidad cuenta una `detached` como hija de su creadora aunque no tenga cadena de resultado.
describe('MageToolHandlers.create: detached y tope de profundidad', () => {
  const input = { requestId: REQUEST, provider: 'claude' as const, cwd: CWD, prompt: 'x', model: 'm1' };
  const handlersFor = (harness: ReturnType<typeof setup>, caller: { conversationId: string; creatorChain: readonly string[] }, maxDepth: number) => (
    new MageToolHandlers({ port: harness.port, scope: snapshotScope({ accountIds: ['acc1'], caller }), store: new MemoryIdempotencyStore(), now: () => AT, maxDepth })
  );

  it('create_detachedDesdeCreadoraEnProfundidadN_laNuevaQuedaEnProfundidadNMasUno', async () => {
    // Arrange: la creadora ya cuelga de «root-c» (cadena de 1)
    const harness = setup({ snapshot: snap('child-c') });
    // Act
    await handlersFor(harness, { conversationId: 'caller-c', creatorChain: ['root-c'] }, 5).create({ ...input, detached: true });
    // Assert: su cadena es la de la creadora más ella misma; sin «Encargada por»
    expect(harness.deps.index.delegationOf('child-c')).toEqual({ createdBy: null, creatorChain: ['root-c', 'caller-c'] });
  });
  it('create_detachedDesdeCreadoraEnElTope_falla', async () => {
    const harness = setup({ snapshot: snap('child-c') });
    const failure = handlersFor(harness, { conversationId: 'caller-c', creatorChain: ['a', 'b'] }, 3).create({ ...input, detached: true });
    await expect(failure).rejects.toThrow('delegation_depth_exceeded');
    expect(harness.deps.launch).not.toHaveBeenCalled();
  });
  it('create_subsesionDesdeUnaDetachedEnElTope_falla', async () => {
    // Arrange: una `detached` creada a profundidad 2 (maxDepth 3: ella es la última que puede crear)
    const harness = setup({ snapshot: snap('child-c') });
    await handlersFor(harness, { conversationId: 'caller-c', creatorChain: ['root-c'] }, 3).create({ ...input, detached: true });
    const { creatorChain } = harness.deps.index.delegationOf('child-c');
    // Act + Assert: la propia `detached` ya no puede crear ninguna, ni subsesión ni otra `detached`
    const fromDetached = handlersFor(harness, { conversationId: 'child-c', creatorChain }, 3);
    await expect(fromDetached.create({ ...input, requestId: '22222222-2222-4222-8222-222222222222' })).rejects.toThrow('delegation_depth_exceeded');
    await expect(fromDetached.create({ ...input, requestId: '33333333-3333-4333-8333-333333333333', detached: true })).rejects.toThrow('delegation_depth_exceeded');
  });
});

describe('HostSessionsPort.setResumeOnReset: sobre la propia sesión', () => {
  const accounts = [
    { id: 'acc1', provider: 'claude', name: '.claude', billing: 'subscription' as const },
    { id: 'api1', provider: 'claude', name: 'api', billing: 'api-key' as const },
    { id: 'acc2', provider: 'codex', name: '.codex', billing: 'subscription' as const },
  ];
  const as = (accountId: string) => {
    const harness = setup({ usage: { accounts: () => accounts, read: async () => null, readAgy: noAgyUsage } });
    return { ...harness, port: new HostSessionsPort({ ...harness.deps, caller: { sessionId: 'caller-s', conversationId: 'caller-c', accountId } }) };
  };

  it.each([[true], [false]])('setResumeOnReset_claudePorSuscripcion_%s_actuaSobreLaSesionDelLlamante', async (enabled) => {
    // Arrange
    const { port, deps, announced } = as('acc1');
    // Act
    const result = await port.setResumeOnReset({ enabled });
    // Assert
    expect(result).toEqual({ enabled });
    expect(deps.setResumeOnReset).toHaveBeenCalledTimes(1);
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('caller-s', enabled);
    expect(announced).toEqual([{ sessionId: 'caller-s', event: { kind: 'resume_on_reset_changed', enabled } }]);
  });
  it('handlerSetResumeOnReset_cuerpoConIdAjeno_soloActuaSobreLaSesionDelLlamante', async () => {
    // Arrange: el cuerpo trae el id de OTRA sesión (aunque el esquema ya lo rechaza, el handler no debe leerlo).
    const { port, deps } = as('acc1');
    const scope = snapshotScope({ accountIds: ['acc1'], caller: { conversationId: 'caller-c', creatorChain: [] } });
    const handlers = new MageToolHandlers({ port, scope, store: new MemoryIdempotencyStore(), now: () => AT });
    // Act
    const result = await handlers.setResumeOnReset({ enabled: true, conversationId: 'child-c', sessionId: 'child-s' } as never);
    // Assert
    expect(result).toEqual({ enabled: true });
    expect(deps.setResumeOnReset).toHaveBeenCalledTimes(1);
    expect(deps.setResumeOnReset).toHaveBeenCalledWith('caller-s', true);
  });
  it.each([
    ['codex', 'acc2', 'codex/subscription'],
    ['cuenta de API', 'api1', 'claude/api-key'],
    ['cuenta desconocida', 'nope', 'unknown/unknown'],
  ])('setResumeOnReset_%s_rechazaConLoRecibidoYNoTocaNada', async (_name, accountId, received) => {
    const { port, deps, announced } = as(accountId);
    const failure = port.setResumeOnReset({ enabled: true });
    await expect(failure).rejects.toThrow(`resume_on_reset_unsupported: ${received}`);
    await expect(failure).rejects.toBeInstanceOf(MageValidationError);
    expect(deps.setResumeOnReset).not.toHaveBeenCalled();
    expect(announced).toEqual([]);
  });
});
