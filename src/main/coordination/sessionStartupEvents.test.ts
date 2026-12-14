import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import type { CreateSessionParams } from '@shared/ipc';
import { AgentSession } from '../engine/agentSession';
import { fakeAdapter } from '../engine/agentSession.harness';
import type { ProviderAdapter } from '../engine/providerAdapter';
import { SessionManager } from '../engine/sessionManager';
import { SessionCoordinator, type SequencedSessionEvent } from './sessionCoordinator';

// Un binario que no existe en ninguna maquina: Node emite `error` (ENOENT) sin llegar a lanzar nada.
const MISSING_BINARY = join(tmpdir(), 'mage-binario-que-no-existe', 'claude-ausente.exe');

function adapterForMissingBinary(): ProviderAdapter {
  const { adapter } = fakeAdapter();
  return { ...adapter, buildSpawnPlan: () => ({ command: MISSING_BINARY, args: [], env: {} }) };
}

// Coordinador y gestor reales con una AgentSession real y el `spawn` de Node: lo que hace main al crear una sesion.
function coordinatorWithRealSpawn(): SessionCoordinator {
  const manager = new SessionManager(
    (_provider, base) => new AgentSession({ ...base, adapter: adapterForMissingBinary() }),
    { homedir: tmpdir(), fileExists: () => true, listHome: () => [], resolveShared: () => ({ mcpServers: [], settingsFragment: null, claudeAiConnectors: true }) },
  );
  let ids = 0;
  return new SessionCoordinator({
    sessions: manager,
    index: { resolveConversation: () => ({ conversationId: 'conv', lastSeq: 0 }), recordLastSeq: () => undefined, recordProviderUsage: () => undefined },
    now: () => Date.now(),
    log: () => undefined,
    newId: () => `cmd-${++ids}`,
    alwaysAllowTools: () => [],
    defer: (fn) => queueMicrotask(fn),
    setTimer: () => () => undefined,
  });
}

describe('eventos del arranque de una sesion cuyo CLI no llega a lanzarse', () => {
  it('create_binarioInexistente_elErrorLlegaAlSumideroDespuesDeCreateYAntesDeLaRespuesta', async () => {
    const coordinator = coordinatorWithRealSpawn();
    const received: SequencedSessionEvent[] = [];
    const params = { accountDir: join(tmpdir(), '.claude'), model: 'haiku', provider: 'claude', cwd: tmpdir() } as CreateSessionParams;

    // Como el `ipcMain.handle` de crear sesion: corre en su propia macrotarea y responde en una microtarea. Node vacia
    // los `nextTick` (donde emite el `error` del spawn) antes que las microtareas.
    const { sessionId, startSeq, receivedBeforeReply } = await new Promise<{ sessionId: string; startSeq: number; receivedBeforeReply: number }>((resolve) => {
      setImmediate(() => {
        const id = coordinator.create(params, (payload) => received.push(payload));
        const seq = coordinator.snapshot(id).lastSeq;
        void Promise.resolve().then(() => resolve({ sessionId: id, startSeq: seq, receivedBeforeReply: received.length }));
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(startSeq).toBe(0);
    expect(receivedBeforeReply).toBe(1);
    expect(received.map((payload) => [payload.sessionId, payload.seq, payload.event.kind])).toEqual([[sessionId, 1, 'error']]);
    coordinator.stop(sessionId);
  });
});
