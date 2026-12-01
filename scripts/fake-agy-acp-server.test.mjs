// Servidor ACP falso de agy: por stdin/stdout, sin red. Un mismo proceso sirve varios turnos según la marca del texto.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SERVER = fileURLToPath(new URL('./fake-agy-acp-server.mjs', import.meta.url));
const NO_SESSION_ID = 'fake-acp-no-existe';
let child = null;

// Arranca el falso; `send` escribe un mensaje y `next` espera el siguiente que escribe el servidor.
function start() {
  child = spawn(process.execPath, [SERVER, 'acp'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [];
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    const resolve = waiting.shift();
    if (resolve === undefined) lines.push(message);
    else resolve(message);
  });
  return {
    send: (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`),
    next: () => (lines.length > 0 ? Promise.resolve(lines.shift()) : new Promise((resolve) => waiting.push(resolve))),
  };
}

// Abre una sesión nueva y devuelve su id (initialize + session/new, con sus dos respuestas ya leídas).
async function openSession(server) {
  server.send({ id: 1, method: 'initialize', params: { protocolVersion: 1 } });
  await server.next();
  server.send({ id: 2, method: 'session/new', params: { cwd: process.cwd(), mcpServers: [] } });
  return (await server.next()).result.sessionId;
}

const textPrompt = (sessionId, id, text) => ({ id, method: 'session/prompt', params: { sessionId, prompt: [{ type: 'text', text }] } });

afterEach(async () => {
  if (child === null) return;
  child.kill();
  await once(child, 'exit');
  child = null;
});

describe('fake-agy-acp-server', () => {
  it('fakeAcp_textPrompt_streamsChunkAndEndTurnWithUsage', async () => {
    const server = start();
    const sessionId = await openSession(server);
    server.send(textPrompt(sessionId, 3, 'hola'));

    const chunk = await server.next();
    const usage = await server.next();
    const done = await server.next();

    expect(sessionId).toMatch(/^fake-acp-/);
    expect(chunk.params.update).toMatchObject({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } });
    expect(usage.params.update).toMatchObject({ sessionUpdate: 'usage_update', size: 1048576 });
    expect(done).toMatchObject({ id: 3, result: { stopReason: 'end_turn', usage: { outputTokens: 1 } } });
    expect(done.result.usage.totalTokens).toBe(usage.params.update.used);
  });

  it('fakeAcp_permPrompt_requestsPermissionWithStringId', async () => {
    const server = start();
    const sessionId = await openSession(server);
    server.send(textPrompt(sessionId, 3, '[perm] ejecuta algo'));

    const toolCall = await server.next();
    const request = await server.next();
    server.send({ id: request.id, result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
    const completed = await server.next();

    expect(toolCall.params.update).toMatchObject({ sessionUpdate: 'tool_call', kind: 'execute', status: 'pending' });
    expect(typeof request.id).toBe('string');
    expect(request).toMatchObject({ method: 'session/request_permission', params: { options: [{ kind: 'allow_once' }, { kind: 'reject_once' }] } });
    expect(completed.params.update).toMatchObject({ sessionUpdate: 'tool_call_update', status: 'completed', toolCallId: toolCall.params.update.toolCallId });
  });

  it('fakeAcp_slowPromptCancel_returnsCancelled', async () => {
    const server = start();
    const sessionId = await openSession(server);
    server.send(textPrompt(sessionId, 3, '[slow]'));
    await server.next();

    server.send({ method: 'session/cancel', params: { sessionId } });
    let message = await server.next();
    while (message.id !== 3) message = await server.next();

    expect(message.result.stopReason).toBe('cancelled');
  });

  it('fakeAcp_loadUnknown_returnsSessionNotFound', async () => {
    const server = start();
    await openSession(server);
    server.send({ id: 3, method: 'session/load', params: { sessionId: NO_SESSION_ID, cwd: process.cwd(), mcpServers: [] } });

    const reply = await server.next();

    expect(reply).toMatchObject({ id: 3, error: { code: -32002, message: 'Session not found' } });
  });

  it('fakeAcp_setModeUnknown_returnsUnknownMode', async () => {
    const server = start();
    const sessionId = await openSession(server);
    server.send({ id: 3, method: 'session/set_mode', params: { sessionId, modeId: 'bypassPermissions' } });

    const reply = await server.next();

    expect(reply).toMatchObject({ id: 3, error: { code: -32602, message: 'Unknown mode: bypassPermissions' } });
  });
});
