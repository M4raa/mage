import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import type { ImageAttachment } from '@shared/ipc';
import { AgentSession, type SpawnFn } from './agentSession';
import { AgyAdapter } from './agyAdapter';
import type { RestartPolicy } from './restartPolicy';

// AgentSession + AgyAdapter contra el servidor ACP FALSO (scripts/fake-agy-acp-server.mjs): el motor de produccion de
// punta a punta, con procesos de verdad y sin agy ni red. Corre en `pnpm test`. El servidor elige el escenario por el
// texto del prompt (`[perm]`, `[slow]`…) y anota en MAGE_FAKE_AGY_LOG cada mensaje que recibe.
const FAKE_SERVER = join(__dirname, '..', '..', '..', 'scripts', 'fake-agy-acp-server.mjs');
const WAIT_TIMEOUT_MS = 8_000;
const POLL_MS = 10;
const RED_PIXEL: ImageAttachment = { mediaType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC' };
// Reinicio casi inmediato: el test de «matar el hijo» no espera el segundo del backoff real.
const FAST_RESTART = { maxAttempts: 5, baseDelayMs: 10, maxDelayMs: 10, healthyUptimeMs: 60_000 };
// Espera de reinicio larga para poder escribir mientras dura.
const SLOW_BACKOFF_MS = 400;

interface LoggedMessage {
  readonly method?: string;
  readonly params?: Record<string, unknown>;
}

interface Harness {
  readonly session: AgentSession;
  readonly events: MageEvent[];
  readonly children: ChildProcessWithoutNullStreams[];
  readonly logged: () => LoggedMessage[];
}

const harnesses: Array<{ readonly session: AgentSession; readonly root: string; readonly children: readonly ChildProcessWithoutNullStreams[] }> = [];

// En Windows no se puede borrar una carpeta que es el cwd de un proceso vivo: `stop()` mata al hijo pero no lo espera.
// Tope por hijo; al agotarse no se lanza nada y el `rmSync` con reintentos decide.
const CHILD_EXIT_TIMEOUT_MS = 5_000;
const RM_MAX_RETRIES = 20;
const RM_RETRY_DELAY_MS = 100;

function waitForExit(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      child.off('exit', finish);
      resolve();
    };
    const timer = setTimeout(finish, CHILD_EXIT_TIMEOUT_MS);
    child.once('exit', finish);
  });
}

afterEach(async () => {
  for (const { session, root, children } of harnesses.splice(0)) {
    session.stop();
    await Promise.all(children.map(waitForExit));
    rmSync(root, { recursive: true, force: true, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
  }
});

function startHarness(restartPolicy: RestartPolicy = FAST_RESTART): Harness {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-agy-acp-')));
  const cwd = join(root, 'ws');
  mkdirSync(cwd);
  const logFile = join(root, 'received.log');
  const env = { MAGE_FAKE_AGY_LOG: logFile, MAGE_FAKE_AGY_STATE: join(root, 'state.json') };
  const children: ChildProcessWithoutNullStreams[] = [];
  const recordingSpawn: SpawnFn = (command, args, options) => {
    const child = spawn(command, args, options) as ChildProcessWithoutNullStreams;
    children.push(child);
    return child;
  };
  const events: MageEvent[] = [];
  const session = new AgentSession({
    adapter: new AgyAdapter({ spawnCommand: (args) => ({ command: process.execPath, args: [FAKE_SERVER, ...args], env }) }),
    params: { sessionId: 'acp-it', accountDir: '', model: 'gemini-3.8-flash-low', cwd },
    emit: (event) => events.push(event),
    spawn: recordingSpawn,
    restartPolicy,
  });
  harnesses.push({ session, root, children });
  const logged = (): LoggedMessage[] =>
    existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line) as LoggedMessage) : [];
  session.start();
  return { session, events, children, logged };
}

async function waitFor(condition: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Tiempo agotado esperando: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

const ofKind = <K extends MageEvent['kind']>(events: readonly MageEvent[], kind: K): Array<Extract<MageEvent, { kind: K }>> =>
  events.filter((event): event is Extract<MageEvent, { kind: K }> => event.kind === kind);
const results = (events: readonly MageEvent[]): Array<Extract<MageEvent, { kind: 'result' }>> => ofKind(events, 'result');
const deltas = (events: readonly MageEvent[]): string[] => ofKind(events, 'stream_delta').map((event) => event.text);

async function turn(harness: Harness, text: string, attachments: readonly ImageAttachment[] = []): Promise<void> {
  const before = results(harness.events).length;
  harness.session.sendUserMessage(text, attachments);
  await waitFor(() => results(harness.events).length > before, `result de «${text}»`);
}

async function permissionCard(harness: Harness, text: string): Promise<string> {
  const before = ofKind(harness.events, 'permission_request').length;
  harness.session.sendUserMessage(text);
  await waitFor(() => ofKind(harness.events, 'permission_request').length > before, `tarjeta de «${text}»`);
  return ofKind(harness.events, 'permission_request')[before]?.request.requestId ?? '';
}

describe('AgentSession + AgyAdapter por ACP (servidor falso)', () => {
  it('acpSession_textTurn_emitsInitDeltasAndResultWithUsage', async () => {
    const harness = startHarness();

    await turn(harness, 'hola');

    expect(ofKind(harness.events, 'session_init')).toHaveLength(1);
    expect(deltas(harness.events)).toEqual(['ok']);
    expect(ofKind(harness.events, 'assistant_text')).toEqual([{ kind: 'assistant_text', text: 'ok' }]);
    expect(results(harness.events)[0]?.result).toMatchObject({ isError: false, subtype: 'success', usage: { inputTokens: 1001, outputTokens: 1, totalTokens: 1002 } });
  });

  it('acpSession_permissionAllow_toolCompletes', async () => {
    const harness = startHarness();
    const requestId = await permissionCard(harness, '[perm]');

    harness.session.answerPermission(requestId, { behavior: 'allow' });
    await waitFor(() => results(harness.events).length === 1, 'result tras permitir');

    expect(ofKind(harness.events, 'tool_result')[0]?.result).toMatchObject({ isError: false, output: 'mage-acp-ok\n' });
  });

  it('acpSession_permissionDeny_toolFails', async () => {
    const harness = startHarness();
    const requestId = await permissionCard(harness, '[perm]');

    harness.session.answerPermission(requestId, { behavior: 'deny', message: 'no' });
    await waitFor(() => results(harness.events).length === 1, 'result tras denegar');

    expect(ofKind(harness.events, 'tool_result')[0]?.result).toMatchObject({ isError: true, output: 'user denied permission' });
  });

  it('acpSession_allowForSession_secondSameCommandWithoutCard', async () => {
    const harness = startHarness();
    const requestId = await permissionCard(harness, '[perm]');
    harness.session.answerPermission(requestId, { behavior: 'allow', scope: 'session' });
    await waitFor(() => results(harness.events).length === 1, 'primer result');

    await turn(harness, '[perm] otra vez');

    expect(ofKind(harness.events, 'permission_request')).toHaveLength(1);
    expect(ofKind(harness.events, 'tool_result').map((event) => event.result.isError)).toEqual([false, false]);
  });

  it('acpSession_interrupt_resultInterruptedAndProcessAlive', async () => {
    const harness = startHarness();
    harness.session.sendUserMessage('[slow]');
    await waitFor(() => deltas(harness.events).length > 0, 'primer trozo lento');

    harness.session.interrupt();
    await waitFor(() => results(harness.events).length === 1, 'result interrumpido');
    await turn(harness, 'sigue');

    expect(results(harness.events).map((event) => event.result.subtype)).toEqual(['interrupted', 'success']);
    expect(harness.children).toHaveLength(1);
    expect(harness.children[0]?.exitCode).toBeNull();
  });

  it('acpSession_interruptWithPendingPermission_cardCancelled', async () => {
    const harness = startHarness();
    const requestId = await permissionCard(harness, '[perm]');

    harness.session.interrupt();
    await waitFor(() => results(harness.events).length === 1, 'result interrumpido');

    const kinds = harness.events.map((event) => event.kind);
    expect(harness.events).toContainEqual({ kind: 'permission_cancelled', requestId });
    expect(kinds.indexOf('permission_cancelled')).toBeLessThan(kinds.indexOf('result'));
    expect(results(harness.events)[0]?.result.subtype).toBe('interrupted');
    expect(harness.logged()).toContainEqual(expect.objectContaining({ result: { outcome: { outcome: 'cancelled' } } }));
  });

  it('acpSession_imageAttachment_serverReceivesImageBlock', async () => {
    const harness = startHarness();

    await turn(harness, '¿de qué color?', [RED_PIXEL]);

    const prompt = harness.logged().find((message) => message.method === 'session/prompt');
    expect(prompt?.params?.prompt).toContainEqual({ type: 'image', mimeType: 'image/png', data: RED_PIXEL.data });
    expect(deltas(harness.events)).toEqual(['rojo']);
  });

  it('acpSession_childKilled_relaunchLoadsSameSessionWithoutReplay', async () => {
    const harness = startHarness();
    await turn(harness, 'hola');
    const firstId = ofKind(harness.events, 'session_init')[0]?.sessionId;

    harness.children[0]?.kill();
    await waitFor(() => ofKind(harness.events, 'session_init').length === 2, 'session_init del relanzado');
    await turn(harness, 'sigue');

    expect(harness.children).toHaveLength(2);
    expect(ofKind(harness.events, 'session_init')[1]?.sessionId).toBe(firstId);
    expect(harness.logged()).toContainEqual(expect.objectContaining({ method: 'session/load', params: expect.objectContaining({ sessionId: firstId }) }));
    expect(deltas(harness.events)).toEqual(['ok', 'ok']);
  });

  // Durante la espera del reinicio la pestaña esta en reposo y el usuario puede escribir: el mensaje sale en el relanzado.
  it('acpSession_messageDuringRestartBackoff_isSentAfterRelaunch', async () => {
    const harness = startHarness({ ...FAST_RESTART, baseDelayMs: SLOW_BACKOFF_MS, maxDelayMs: SLOW_BACKOFF_MS });
    await turn(harness, 'hola');
    harness.children[0]?.kill();
    await waitFor(() => ofKind(harness.events, 'session_restarting').length === 1, 'session_restarting');

    harness.session.sendUserMessage('durante el reinicio');
    await waitFor(() => results(harness.events).length === 2, 'result del mensaje escrito durante el reinicio');

    const prompts = harness.logged().filter((message) => message.method === 'session/prompt').map((message) => JSON.stringify(message.params?.prompt));
    expect(prompts.some((prompt) => prompt.includes('durante el reinicio'))).toBe(true);
    expect(ofKind(harness.events, 'error')).toEqual([]);
  });

  // Tras rendirse el reinicio no hay proceso ni lo habra: un mensaje da el error de «no esta activa», con como murio,
  // en vez de perderse.
  it('acpSession_messageAfterRestartGaveUp_throwsSessionNotActive', async () => {
    const harness = startHarness({ ...FAST_RESTART, maxAttempts: 0 });
    await waitFor(() => ofKind(harness.events, 'session_init').length === 1, 'session_init');
    harness.children[0]?.kill();
    await waitFor(() => ofKind(harness.events, 'error').length === 1, 'aviso de reinicio abandonado');

    expect(() => harness.session.sendUserMessage('nadie')).toThrow(
      expect.objectContaining({ localized: expect.objectContaining({ key: 'errors.engine.sessionNotActiveBecause', values: expect.objectContaining({ sessionId: 'acp-it' }) }) }),
    );
  });

  it('acpSession_hotSettings_sendsSetModelSetConfigSetMode', async () => {
    const harness = startHarness();
    await waitFor(() => ofKind(harness.events, 'session_init').length === 1, 'session_init');

    harness.session.setModel('claude-sonnet-4-6');
    harness.session.setEffort('medium');
    harness.session.setPermissionMode('acceptEdits');
    await waitFor(() => harness.events.some((event) => event.kind === 'permission_mode' && event.mode === 'acceptEdits'), 'modo aplicado');

    const sent = harness.logged();
    expect(sent).toContainEqual(expect.objectContaining({ method: 'session/set_model', params: expect.objectContaining({ modelId: 'claude-sonnet-4-6' }) }));
    expect(sent).toContainEqual(expect.objectContaining({ method: 'session/set_config_option', params: expect.objectContaining({ configId: 'thought_level', value: 'medium' }) }));
    expect(sent).toContainEqual(expect.objectContaining({ method: 'session/set_mode', params: expect.objectContaining({ modeId: 'accept-edits' }) }));
    expect(harness.children).toHaveLength(1);
  });
});
