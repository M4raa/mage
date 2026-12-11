// Arnés de las subsesiones con la creadora cerrada: coordinador, registro de delegaciones, cierre y puerto del MCP
// REALES, con sesiones falsas (ningún proceso). No es un test (vitest solo recoge `*.test.ts`), se importa.
import { vi } from 'vitest';
import type { CreateSessionParams, SessionEventPayload } from '@shared/ipc';
import type { MageEvent } from '@shared/events';
import { SessionCoordinator, type CoordinatedSessions, type SequencedSessionEvent } from '../coordination/sessionCoordinator';
import { DelegatedCloser } from './delegatedCloser';
import { DelegationLog, type DelegatedRelaunch } from './delegationLog';
import { HostSessionsPort, type HostSessionsPortDeps } from './hostSessionsPort';
import { PendingLaunches } from './pendingLaunches';

export const ACCOUNT = '/home/u/.claude';
export const CWD = '/proj';
export const REQUEST = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-09T10:00:00.000Z';
const RELAUNCH: DelegatedRelaunch = {
  request: { commandId: REQUEST, provider: 'claude', accountId: ACCOUNT, cwd: CWD, trust: { acknowledged: false } },
  permissionMode: 'default', onDone: 'close', resumeOnReset: false,
};

export const assistant = (text: string): MageEvent => ({ kind: 'assistant_text', text });
export const running: MageEvent = { kind: 'session_state', state: 'running' };
export const result = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } } as MageEvent;

// A (antepasada) creó C (la creadora), que creó S (la subsesión). Los ids de conversación son los de sesión (Claude).
export function subsessionWorld() {
  const sinks = new Map<string, (payload: SessionEventPayload) => void>();
  let next = 0;
  const sessions: CoordinatedSessions = {
    create: vi.fn((params: CreateSessionParams, sink: (payload: SessionEventPayload) => void) => {
      const id = params.resumeSessionId ?? `s${++next}`;
      sinks.set(id, sink);
      return id;
    }),
    stop: vi.fn((id: string) => { sinks.delete(id); }),
    sendMessage: vi.fn(), steerMessage: vi.fn(), engineRequest: vi.fn(), interrupt: vi.fn(), answerPermission: vi.fn(), answerElicitation: vi.fn(),
    stopOwnedBy: vi.fn().mockReturnValue([]), stopByConfigDir: vi.fn().mockReturnValue([]), stopAll: vi.fn(),
  };
  let now = 0;
  let ids = 0;
  const timers: { fn: () => void; ms: number; cancelled: boolean }[] = [];
  const setTimer = (fn: () => void, ms: number) => {
    const timer = { fn, ms, cancelled: false };
    timers.push(timer);
    return () => { timer.cancelled = true; };
  };
  const coordinator = new SessionCoordinator({
    sessions, index: { resolveConversation: (ref) => ({ conversationId: ref.nativeId, lastSeq: 0 }), recordLastSeq: vi.fn(), recordProviderUsage: vi.fn() },
    now: () => now, log: vi.fn(), newId: () => `cmd-${++ids}`, alwaysAllowTools: () => [], defer: (fn) => fn(), setTimer,
  });
  const closer: DelegatedCloser = new DelegatedCloser({
    now: () => now, setTimer, retire: (id) => log.retire(id), close: (id) => coordinator.closeByMage(id), excludeFromKeepAlive: vi.fn(), log: vi.fn(),
  });
  const log: DelegationLog = new DelegationLog({ coordinator, now: () => now, onTurnDone: (child, delivered) => closer.turnDone(child.sessionId, delivered) });
  const nativeRefs = new Map<string, string>();
  const tabOf = new Map<string, SequencedSessionEvent[]>();

  const create = (params: Partial<CreateSessionParams> = {}): string => {
    const received: SequencedSessionEvent[] = [];
    const id = coordinator.create({ accountDir: ACCOUNT, cwd: CWD, provider: 'claude', model: 'haiku', ...params } as CreateSessionParams, (payload) => received.push(payload));
    tabOf.set(id, received);
    nativeRefs.set(id, id);
    return id;
  };
  const ancestor = create();
  const creator = create();
  const subsession = create();
  log.watch({
    sessionId: subsession, conversationId: subsession, creatorSessionId: creator, creatorConversationId: creator, title: 'Subsesión',
    provider: 'claude', accountId: ACCOUNT, projectId: 'none', createdBy: { conversationId: creator, requestId: REQUEST, at: AT },
    creatorChain: [ancestor, creator], relaunch: RELAUNCH,
  });
  closer.register(subsession, 'close');

  // El puerto del MCP de la conexión de `caller` (como `createHostSessionsPort` de main).
  const portFor = (caller: string): HostSessionsPort => new HostSessionsPort({
    caller: { sessionId: caller, conversationId: caller, accountId: ACCOUNT },
    log,
    index: {
      recordDelegation: vi.fn(), delegationOf: vi.fn(() => ({ createdBy: null, creatorChain: [] })),
      nativeRefOf: (id: string) => (nativeRefs.has(id) ? { provider: 'claude', nativeId: id } : null), loadPrefs: vi.fn(() => null), savePrefs: vi.fn(),
    } as unknown as HostSessionsPortDeps['index'],
    coordinator,
    accounts: () => [{ id: ACCOUNT, provider: 'claude' }],
    projects: () => [],
    launch: (_request, _createdBy, _title, options) => create(options?.resumeSessionId === undefined ? {} : { resumeSessionId: options.resumeSessionId }),
    setTimer,
    creatorSettings: () => null, modelCatalog: () => [], logWarn: vi.fn(), setPermissionMode: vi.fn(), creatorFacts: () => null,
    pending: new PendingLaunches(), newId: () => `id-${++ids}`,
    usage: { accounts: () => [], read: vi.fn(async () => null), readAgy: vi.fn() },
    setResumeOnReset: vi.fn(),
    closer,
  });

  const emit = (id: string, ...events: MageEvent[]): void => {
    for (const event of events) sinks.get(id)?.({ sessionId: id, event });
  };
  return {
    coordinator, sessions, log, closer, timers, ancestor, creator, subsession, portFor, emit, create, tabOf,
    advance: (ms: number) => { now += ms; },
    fireTimers: () => { for (const timer of timers.splice(0)) if (!timer.cancelled) timer.fn(); },
    // La creadora deja de existir (pestaña cerrada sin trabajo, caducada en segundo plano o proceso soltado).
    closeCreator: () => coordinator.stop(creator),
  };
}
