// Mide, SIN turnos, si cada CLI real lee EN ORDEN y ENTERA una conversación escrita por los escritores de la migración de
// Mage (`src/main/conversations/nativeWriters.ts` y la escritura SQLite de agy) cuando todos sus mensajes comparten la misma
// hora: el escritor los separa 1 ms. Todo en carpetas temporales (nunca los perfiles del usuario) y ningún mensaje llega a
// un modelo:
// - Claude: `--resume` en stream-json, sin mensaje de usuario, y la petición de control `export_conversation`, que devuelve
//   los mensajes que el CLI cargó. ANTHROPIC_BASE_URL apunta a un servidor local que cuenta TODA petición.
// - Codex: `codex app-server` con `thread/read` (o, si no existe, `thread/resume` + `thread/turns/list`); su proveedor es un
//   servidor local que rechaza y cuenta toda petición.
// - agy: `agy acp` con `session/load`, que reemite el historial antes de responder.
// La salida solo lleva versiones, recuentos, el orden de las marcas sintéticas y booleanos.
// Claude y Codex llevan la guarda de `scripts/lib/codexNetGuard.mjs`: un intento de salida PARA la prueba con código 2. El
// caso agy NO lleva guarda: no se ha medido si `agy acp` sale a Internet al cargar la sesión (su CLI es el real, con su
// perfil temporal), así que no se ha ejecutado desde que existe la guarda.
// Uso: node spike/migration-order-spike.mjs [claude|codex|agy ...]   (sin nombres: los tres)
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromRepo = createRequire(join(repo, 'package.json'));
const esbuild = createRequire(requireFromRepo.resolve('vite/package.json'))('esbuild');

const workdir = mkdtempSync(join(tmpdir(), 'mage-order-'));
const bundle = join(workdir, 'writers.mjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/main/conversations/nativeWriters.ts'; export * from './src/main/conversations/agySqliteStore.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*'], logLevel: 'error',
});
const writers = await import(pathToFileURL(bundle).href);

const LOCAL_APP_DATA = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
// Rutas medidas en Windows (las mismas que `codexBinaryResolver` y `agyBinaryResolver`); se pueden sustituir por variable.
const BINARIES = {
  claude: process.env.MAGE_SPIKE_CLAUDE ?? 'claude',
  codex: process.env.MAGE_SPIKE_CODEX ?? (process.platform === 'win32' ? join(LOCAL_APP_DATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe') : 'codex'),
  agy: process.env.MAGE_SPIKE_AGY ?? (process.platform === 'win32' ? join(LOCAL_APP_DATA, 'agy', 'bin', 'agy.exe') : 'agy'),
};
const RPC_TIMEOUT_MS = 60_000;
const SHARED_AT_MS = Date.UTC(2026, 11, 4, 10, 0, 0);

// Ocho elementos con la MISMA hora: siete mensajes con una marca cada uno, en orden, y una herramienta en medio.
const MARKERS = ['MGORD01', 'MGORD02', 'MGORD03', 'MGORD04', 'MGORD05', 'MGORD06', 'MGORD07'];
const cwd = mkdtempSync(join(tmpdir(), 'mage-order-cwd-'));
const conversation = {
  cwd, title: 'orden',
  items: [
    { kind: 'user', text: `${MARKERS[0]} primera pregunta`, atMs: SHARED_AT_MS },
    { kind: 'assistant', text: `${MARKERS[1]} primera respuesta`, atMs: SHARED_AT_MS },
    { kind: 'tool', id: 'call_order1', name: 'exec', input: { command: 'ls' }, output: 'MGORDTOOL a.txt', isError: false, atMs: SHARED_AT_MS },
    { kind: 'assistant', text: `${MARKERS[2]} tras la herramienta`, atMs: SHARED_AT_MS },
    { kind: 'user', text: `${MARKERS[3]} segunda pregunta`, atMs: SHARED_AT_MS },
    { kind: 'assistant', text: `${MARKERS[4]} segunda respuesta`, atMs: SHARED_AT_MS },
    { kind: 'user', text: `${MARKERS[5]} tercera pregunta`, atMs: SHARED_AT_MS },
    { kind: 'assistant', text: `${MARKERS[6]} tercera respuesta`, atMs: SHARED_AT_MS },
  ],
};
const clock = { baseMs: SHARED_AT_MS };
const cleanups = [workdir, cwd];
const guard = await startEgressGuard();
guard.cleanOnTrip(...cleanups);

// Dónde aparece cada marca en lo que devolvió el CLI: enteras = todas; en orden = posiciones estrictamente crecientes.
function markerOrder(text) {
  const positions = MARKERS.map((marker) => text.indexOf(marker));
  const found = positions.filter((at) => at >= 0).length;
  const inOrder = found === MARKERS.length && positions.every((at, i) => i === 0 || at > positions[i - 1]);
  const sequence = MARKERS.map((marker, i) => ({ marker, at: positions[i] })).filter((p) => p.at >= 0).sort((a, b) => a.at - b.at).map((p) => p.marker.slice(-2));
  return { found, inOrder, sequence: sequence.join(','), tool: text.includes('MGORDTOOL') };
}

// Diferencias en ms entre horas consecutivas escritas (para confirmar el paso de 1 ms).
function stepsOf(stamps) {
  return [...new Set(stamps.slice(1).map((at, i) => at - stamps[i]))].join('/');
}

function versionOf(command) {
  const run = spawnSync(command, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  return (run.stdout ?? '').trim().split('\n')[0] || `sin versión (código ${run.status})`;
}

// Servidor local que cuenta toda petición por ruta y responde lo que diga `reply`.
async function countingServer(reply) {
  const hits = new Map();
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const route = (req.url ?? '').split('?')[0];
      hits.set(route, (hits.get(route) ?? 0) + 1);
      reply(req, res);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { port: server.address().port, hits, close: () => { server.closeAllConnections(); server.close(); } };
}

const rejectAll = (_req, res) => {
  res.writeHead(400, { 'content-type': 'application/json' });
  res.end('{"error":{"message":"Mage: medicion local sin modelo","type":"invalid_request_error"}}');
};

function killTree(child) {
  guard.unwatch(child);
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

// Líneas JSON de stdout de un hijo, a un manejador.
function onJsonLines(child, handle) {
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const raw of lines) {
      if (raw.trim().length === 0) continue;
      try { handle(JSON.parse(raw)); } catch { /* una línea que no es JSON (aviso del CLI) no es del protocolo */ }
    }
  });
}

function withTimeout(promise, what) {
  return Promise.race([promise, new Promise((_, fail) => setTimeout(() => fail(new Error(`sin respuesta a ${what} en ${RPC_TIMEOUT_MS} ms`)), RPC_TIMEOUT_MS))]);
}

// --- Claude ------------------------------------------------------------------------------------------------------------

async function claudeCase() {
  const profile = mkdtempSync(join(tmpdir(), 'mage-order-claude-'));
  cleanups.push(profile);
  const sessionId = randomUUID();
  const text = writers.claudeTranscriptText(conversation, { sessionId, newId: () => randomUUID(), clock });
  const file = join(profile, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  const written = text.trim().split('\n').map((line) => JSON.parse(line)).filter((line) => typeof line.timestamp === 'string').map((line) => Date.parse(line.timestamp));
  const fake = await countingServer(rejectAll);
  const env = guard.env({ ...process.env, CLAUDE_CONFIG_DIR: profile, ANTHROPIC_BASE_URL: `http://127.0.0.1:${fake.port}`, ANTHROPIC_API_KEY: 'sk-ant-api03-mage-order-fake' });
  for (const name of ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX']) delete env[name];
  const child = spawn(BINARIES.claude, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--resume', sessionId, '--model', 'haiku'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  child.stderr.resume();
  const waiting = new Map();
  onJsonLines(child, (message) => {
    if (message.type !== 'control_response') return;
    const id = message.response?.request_id;
    waiting.get(id)?.(message.response);
  });
  const control = (requestId, request) => withTimeout(new Promise((done) => {
    waiting.set(requestId, done);
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: requestId, request })}\n`);
  }), request.subtype);
  try {
    const init = await control('order-init', { subtype: 'initialize' });
    if (init.subtype === 'error') return { provider: 'claude', ok: false, detail: `initialize: ${init.error}` };
    const exported = await control('order-export', { subtype: 'export_conversation' });
    if (exported.subtype === 'error') return { provider: 'claude', ok: false, detail: `export_conversation no lee sin turno: ${exported.error}` };
    const order = markerOrder(JSON.stringify(exported.response ?? {}));
    const shape = Object.fromEntries(Object.entries(exported.response ?? {}).map(([key, value]) => [key, typeof value === 'string' ? `texto de ${value.length}` : typeof value]));
    const modelCalls = [...fake.hits].filter(([route]) => route.includes('/messages')).reduce((sum, [, n]) => sum + n, 0);
    return { provider: 'claude', method: 'export_conversation', shape, steps: stepsOf(written), ...order, serverHits: Object.fromEntries(fake.hits), ok: order.inOrder && modelCalls === 0 };
  } finally {
    child.stdin.end();
    killTree(child);
    fake.close();
  }
}

// --- Codex -------------------------------------------------------------------------------------------------------------

function rpcClient(child) {
  const waiting = new Map();
  const notifications = [];
  onJsonLines(child, (message) => {
    if (message.id !== undefined && message.method === undefined) waiting.get(message.id)?.(message);
    else if (message.method !== undefined && message.id === undefined) notifications.push(message);
  });
  let nextId = 0;
  const call = (method, params) => withTimeout(new Promise((done) => {
    nextId += 1;
    waiting.set(nextId, done);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`);
  }), method);
  const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  return { call, notify, notifications };
}

// Codex arma los turnos de su API con las líneas `event_msg` del rollout, no con los `response_item` que recibe el modelo
// (medido en 0.164.0): sin ellas, `thread/read`, `thread/resume` y `thread/turns/list` devuelven 0 turnos, y
// `thread/items/list` «is not supported yet». El escritor las escribe (`spike/codex-migrated-events-spike.mjs`).
// Ninguna de estas llamadas lanza un turno.
async function codexRead(rpc, threadId) {
  const read = await rpc.call('thread/read', { threadId, includeTurns: true });
  const readTurns = read.result?.thread?.turns?.length ?? 0;
  if (read.error === undefined && readTurns > 0) return { method: 'thread/read', result: read.result };
  const resumed = await rpc.call('thread/resume', { threadId, cwd, excludeTurns: true });
  if (resumed.error !== undefined) return { method: 'thread/resume', error: JSON.stringify(resumed.error) };
  const turns = await rpc.call('thread/turns/list', { threadId });
  if (turns.error !== undefined) return { method: 'thread/turns/list', error: JSON.stringify(turns.error) };
  return { method: `thread/read (${readTurns} turnos sin cargar) + thread/resume + thread/turns/list`, result: turns.result };
}

async function codexCase() {
  const home = mkdtempSync(join(tmpdir(), 'mage-order-codex-'));
  cleanups.push(home);
  const threadId = randomUUID();
  const rel = writers.codexRolloutRelativePath(threadId, clock.baseMs);
  const text = writers.codexRolloutText(conversation, { threadId, modelProvider: 'mage-order', clock });
  mkdirSync(dirname(join(home, ...rel)), { recursive: true });
  writeFileSync(join(home, ...rel), text);
  // Las horas de los elementos: el `event_msg` de cada mensaje repite la del suyo.
  const written = text.trim().split('\n').slice(1).map((line) => JSON.parse(line)).filter((line) => line.type !== 'event_msg').map((line) => Date.parse(line.timestamp));
  const fake = await countingServer(rejectAll);
  const env = guard.env({ ...process.env, CODEX_HOME: home, MAGE_ORDER_FAKE_KEY: 'k' });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[name];
  const provider = `model_providers.mage-order={name="Fake",base_url="http://127.0.0.1:${fake.port}/v1",env_key="MAGE_ORDER_FAKE_KEY",wire_api="responses"}`;
  // Sin plugins (al arrancar sincronizan desde github.com en 0.164.0) y con el `openai` integrado en loopback.
  const offline = codexOfflineArgs({ openaiBaseUrl: `http://127.0.0.1:${fake.port}/v1` });
  const child = spawn(BINARIES.codex, ['app-server', '-c', provider, '-c', 'model_provider="mage-order"', ...offline], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  child.stderr.resume();
  const rpc = rpcClient(child);
  try {
    const init = await rpc.call('initialize', { clientInfo: { name: 'mage-order', version: '0' }, capabilities: { experimentalApi: true } });
    if (init.error !== undefined) return { provider: 'codex', ok: false, detail: `initialize: ${JSON.stringify(init.error)}` };
    rpc.notify('initialized');
    const read = await codexRead(rpc, threadId);
    if (read.error !== undefined) return { provider: 'codex', ok: false, method: read.method, detail: read.error };
    const order = markerOrder(JSON.stringify(read.result));
    const turnStarted = rpc.notifications.some((n) => n.method === 'turn/started');
    return { provider: 'codex', method: read.method, steps: stepsOf(written), ...order, serverHits: Object.fromEntries(fake.hits), turnStarted, ok: order.inOrder && fake.hits.size === 0 && !turnStarted };
  } finally {
    killTree(child);
    fake.close();
  }
}

// --- agy ---------------------------------------------------------------------------------------------------------------

// El texto de una actualización de `session/update` de los mensajes del historial reemitido.
function historyChunk(notification) {
  const update = notification.params?.update;
  if (update === undefined) return null;
  const kind = update.sessionUpdate;
  if (kind !== 'user_message_chunk' && kind !== 'agent_message_chunk') return null;
  return typeof update.content?.text === 'string' ? `[${kind}]${update.content.text}` : null;
}

async function agyCase() {
  const profile = mkdtempSync(join(tmpdir(), 'mage-order-agy-'));
  cleanups.push(profile);
  const conversationId = randomUUID();
  const content = writers.agyDbContent(conversation, { conversationId, trajectoryId: randomUUID(), newId: () => randomUUID(), clock });
  writers.writeAgyConversationDb(join(profile, '.gemini', 'antigravity-cli', 'conversations', `${conversationId}.db`), content);
  const written = content.steps.map((step) => step.idx);
  const child = spawn(BINARIES.agy, ['acp'], { cwd, env: { ...process.env, USERPROFILE: profile, HOME: homedir() }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stderr.resume();
  const rpc = rpcClient(child);
  try {
    const init = await rpc.call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    if (init.error !== undefined) return { provider: 'agy', ok: false, detail: `initialize: ${JSON.stringify(init.error)}` };
    const load = await rpc.call('session/load', { sessionId: conversationId, cwd, mcpServers: [] });
    if (load.error !== undefined) return { provider: 'agy', ok: false, method: 'session/load', detail: JSON.stringify(load.error) };
    const replayed = rpc.notifications.map(historyChunk).filter((chunk) => chunk !== null);
    const order = markerOrder(replayed.join('\n'));
    const prompted = rpc.notifications.some((n) => n.params?.update?.sessionUpdate === 'agent_thought_chunk');
    return { provider: 'agy', method: 'session/load', steps: `idx ${written.join(',')}`, ...order, chunks: replayed.length, ok: order.inOrder && !prompted };
  } finally {
    killTree(child);
  }
}

const named = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const wanted = named.length > 0 ? named : ['claude', 'codex', 'agy'];
const cases = { claude: claudeCase, codex: codexCase, agy: agyCase };
const results = [];
try {
  for (const name of wanted) {
    const version = versionOf(BINARIES[name]);
    try {
      results.push({ version, ...(await cases[name]()) });
    } catch (error) {
      results.push({ provider: name, version, ok: false, detail: String(error?.message ?? error) });
    }
  }
} finally {
  guard.close();
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
for (const result of results) console.log(`${result.ok ? '✓' : '✗'} ${JSON.stringify(result)}`);
console.log('intentos de salida fuera de loopback (claude y codex):', guard.attempts.length);
process.exit(results.every((result) => result.ok) && guard.attempts.length === 0 ? 0 : 1);
