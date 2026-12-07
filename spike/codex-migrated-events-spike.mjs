// Mide, con `codex app-server` REAL contra un servidor Responses FALSO local (ningún turno llega a un modelo), si escribir
// en un rollout migrado las líneas `event_msg` con las que Codex arma `thread/read` y `thread/turns/list` cambia lo que
// recibe el modelo en el turno siguiente. Cada caso con su CODEX_HOME temporal:
// 1. referencia: un hilo nuevo y un turno; se listan los tipos de línea que escribe el propio CLI (sin texto).
// 2. el rollout que escribe la migración (`codexRolloutText` de `nativeWriters.ts`) tal cual («con») y sin sus líneas
//    `event_msg` («sin», dos veces: el par «sin»/«sin2» demuestra que la comparación no depende de la ejecución); de cada
//    uno, los turnos que dan `thread/read` y `thread/turns/list` y la PRIMERA petición que llega al servidor falso al
//    lanzar un turno con la misma pregunta.
// 3. comparación con «sin»: el `input` sin lo que cambia de una ejecución a otra, y el resto de campos de la petición.
// La salida solo lleva versiones, tipos de línea, recuentos, marcas sintéticas y booleanos. Sale con 1 si algo no cuadra.
// NADA sale de la máquina (guarda de `scripts/lib/codexNetGuard.mjs`): cualquier intento de salida PARA la prueba con código 2.
// Uso: node spike/codex-migrated-events-spike.mjs
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { codexBinary, codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromRepo = createRequire(join(repo, 'package.json'));
const esbuild = createRequire(requireFromRepo.resolve('vite/package.json'))('esbuild');

const workdir = mkdtempSync(join(tmpdir(), 'mage-codex-events-'));
const bundle = join(workdir, 'writers.mjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/main/conversations/nativeWriters.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*'], logLevel: 'error',
});
const writers = await import(pathToFileURL(bundle).href);

const CODEX = codexBinary();
const RPC_TIMEOUT_MS = 60_000;
const BASE_MS = Date.UTC(2026, 11, 4, 10, 0, 0);
const THREAD_ID = '0193d1c2-5a6b-7c8d-9e0f-1a2b3c4d5e6f';
const QUESTION = 'MGEVQ pregunta tras migrar';
const ANSWER = 'MGEVA respuesta del servidor falso';
const MARKERS = ['MGEV01', 'MGEV02', 'MGEV03', 'MGEV04', 'MGEV05'];
const FAKE_PROVIDER = 'mage-events';

const cwd = mkdtempSync(join(tmpdir(), 'mage-codex-events-cwd-'));
const cleanups = [workdir, cwd];
const guard = await startEgressGuard();
guard.cleanOnTrip(...cleanups);
const conversation = {
  cwd, title: 'eventos',
  items: [
    { kind: 'user', text: `${MARKERS[0]} primera pregunta`, atMs: BASE_MS },
    { kind: 'assistant', text: `${MARKERS[1]} primera respuesta`, atMs: BASE_MS + 1000 },
    { kind: 'tool', id: 'call_ev1', name: 'Read', input: { file_path: 'a.txt' }, output: 'MGEVTOOL contenido', isError: false, atMs: BASE_MS + 2000 },
    { kind: 'assistant', text: `${MARKERS[2]} tras la herramienta`, atMs: BASE_MS + 3000 },
    { kind: 'user', text: `${MARKERS[3]} segunda pregunta`, atMs: BASE_MS + 4000 },
    { kind: 'assistant', text: `${MARKERS[4]} segunda respuesta`, atMs: BASE_MS + 5000 },
  ],
};

// Servidor Responses falso: guarda cada petición y contesta con un mensaje fijo en SSE.
async function fakeResponses() {
  const bodies = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      seenRequests.push(`${req.method} ${req.url}`);
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      bodies.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const id = `resp_${bodies.length}`;
      const events = [
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${bodies.length}`, content: [{ type: 'output_text', text: ANSWER }] } },
        { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
      ];
      res.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { bodies, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

// Para el diagnóstico de una espera agotada: qué pidió el CLI al servidor falso y qué avisó por el app-server.
const seenRequests = [];
let lastNotifications = [];

function rpcClient(child) {
  const waiting = new Map();
  const notifications = [];
  lastNotifications = notifications;
  let buffer = '';
  let nextId = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const raw of lines) {
      if (raw.trim().length === 0) continue;
      const message = JSON.parse(raw);
      if (message.id !== undefined && message.method === undefined) waiting.get(message.id)?.(message);
      else if (message.method !== undefined) notifications.push(message);
    }
  });
  const call = (method, params) => new Promise((done, fail) => {
    nextId += 1;
    const timer = setTimeout(() => fail(new Error(`sin respuesta a ${method}; peticiones al servidor falso: ${JSON.stringify(seenRequests)}`)), RPC_TIMEOUT_MS);
    waiting.set(nextId, (message) => { clearTimeout(timer); done(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`);
  });
  const notify = (method) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  return { call, notify, notifications };
}

// Un app-server sobre `home` con el servidor falso como proveedor; `fn` recibe el cliente y el servidor.
async function withAppServer(home, fn) {
  const fake = await fakeResponses();
  // Codex reanuda con el proveedor del hilo: el rollout declara el falso. El `openai` integrado también apunta aquí
  // (`OPENAI_BASE_URL` no basta en 0.164.0: hace falta `openai_base_url`), y los plugins, que sincronizan desde
  // github.com al arrancar, van apagados (todo en `codexOfflineArgs`).
  const env = guard.env({ ...process.env, CODEX_HOME: home, MAGE_EVENTS_FAKE_KEY: 'k' });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[name];
  const provider = `model_providers.${FAKE_PROVIDER}={name="Fake",base_url="http://127.0.0.1:${fake.port}/v1",env_key="MAGE_EVENTS_FAKE_KEY",wire_api="responses"}`;
  const offline = codexOfflineArgs({ openaiBaseUrl: `http://127.0.0.1:${fake.port}/v1` });
  const child = spawn(CODEX, ['app-server', '-c', provider, '-c', `model_provider="${FAKE_PROVIDER}"`, ...offline], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  child.stderr.resume();
  const rpc = rpcClient(child);
  try {
    const init = await rpc.call('initialize', { clientInfo: { name: 'mage-events', version: '0' }, capabilities: { experimentalApi: true } });
    if (init.error !== undefined) throw new Error(`initialize: ${JSON.stringify(init.error)}`);
    rpc.notify('initialized');
    return await fn(rpc, fake);
  } finally {
    guard.unwatch(child);
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    fake.close();
  }
}

async function waitFor(predicate, what) {
  for (let i = 0; i < 300; i += 1) {
    if (predicate()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`no llegó: ${what}; peticiones: ${JSON.stringify(seenRequests)}; avisos: ${JSON.stringify(lastNotifications.map((n) => n.method === 'error' || n.method?.includes('error') ? n : n.method))}`);
}

async function runTurn(rpc, fake, threadId) {
  const before = fake.bodies.length;
  const turn = await rpc.call('turn/start', { threadId, input: [{ type: 'text', text: QUESTION, text_elements: [] }] });
  if (turn.error !== undefined) throw new Error(`turn/start: ${JSON.stringify(turn.error)}`);
  await waitFor(() => {
    // Un error del turno (p. ej. un proveedor que no es el falso) para el spike en el acto, sin dejar que reintente.
    const failed = rpc.notifications.find((n) => n.method === 'error');
    if (failed !== undefined) throw new Error(`error del turno: ${failed.params?.error?.message}`);
    return fake.bodies.length > before;
  }, 'la petición al servidor falso');
  await waitFor(() => rpc.notifications.some((n) => n.method === 'turn/completed'), 'turn/completed');
  return fake.bodies[before];
}

function rolloutLines(home) {
  const files = [];
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { if (entry.isDirectory()) walk(join(dir, entry.name)); else if (entry.name.endsWith('.jsonl')) files.push(join(dir, entry.name)); } };
  walk(join(home, 'sessions'));
  return files.flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)));
}

// 1. Qué tipos de línea escribe el propio CLI en un turno (solo tipos y nombres de campo, nunca texto).
async function referenceShape() {
  const home = mkdtempSync(join(tmpdir(), 'mage-codex-events-ref-'));
  cleanups.push(home);
  return withAppServer(home, async (rpc, fake) => {
    const started = await rpc.call('thread/start', { cwd });
    if (started.error !== undefined) throw new Error(`thread/start: ${JSON.stringify(started.error)}`);
    await runTurn(rpc, fake, started.result.thread.id);
    return rolloutLines(home).map((line) => `${line.type}:${line.payload?.type ?? '-'}${line.type === 'event_msg' ? `{${Object.keys(line.payload).join(',')}}` : ''}`);
  });
}

function markersIn(value) {
  const text = JSON.stringify(value ?? null);
  return { markers: MARKERS.filter((m) => text.includes(m)).map((m) => m.slice(-2)).join(','), tool: text.includes('MGEVTOOL') };
}

// El rollout del escritor sin sus líneas `event_msg`: lo que escribía la migración antes de añadirlas.
function withoutEvents(rollout) {
  return rollout.trim().split('\n').filter((raw) => JSON.parse(raw).type !== 'event_msg').join('\n') + '\n';
}

// El `input` de una petición sin lo que cambia de una ejecución a otra: el id de cada elemento y el CODEX_HOME temporal.
function normalizedInput(body, home) {
  // Por el nombre de la carpeta: Codex escribe la ruta larga y `mkdtemp` la da en forma corta 8.3.
  const text = JSON.stringify(body.input ?? []).replaceAll(basename(home), '<CODEX_HOME>');
  return JSON.parse(text).map(({ id: _id, ...rest }) => rest);
}

// 2. Un rollout migrado (con o sin eventos): lo que leen `thread/read` y `thread/turns/list`, y la primera petición del turno.
async function migratedCase(withEvents) {
  const home = mkdtempSync(join(tmpdir(), `mage-codex-events-${withEvents ? 'con' : 'sin'}-`));
  cleanups.push(home);
  const rel = writers.codexRolloutRelativePath(THREAD_ID, BASE_MS);
  const written = writers.codexRolloutText(conversation, { threadId: THREAD_ID, modelProvider: FAKE_PROVIDER, clock: { baseMs: BASE_MS } });
  mkdirSync(dirname(join(home, ...rel)), { recursive: true });
  writeFileSync(join(home, ...rel), withEvents ? written : withoutEvents(written));
  return withAppServer(home, async (rpc, fake) => {
    const read = await rpc.call('thread/read', { threadId: THREAD_ID, includeTurns: true });
    const resumed = await rpc.call('thread/resume', { threadId: THREAD_ID, cwd, modelProvider: FAKE_PROVIDER });
    if (resumed.error !== undefined) throw new Error(`thread/resume: ${JSON.stringify(resumed.error)}`);
    // Los mismos parámetros que usa Mage (`codexRpc.ts`).
    const turnsParams = { threadId: THREAD_ID, itemsView: 'full', sortDirection: 'asc' };
    const listed = await rpc.call('thread/turns/list', turnsParams);
    const body = await runTurn(rpc, fake, THREAD_ID);
    const after = await rpc.call('thread/turns/list', turnsParams);
    return {
      read: { turns: read.result?.thread?.turns?.length ?? 0, ...markersIn(read.result) },
      turnsList: { turns: listed.result?.data?.length ?? 0, ...markersIn(listed.result) },
      turnsAfterTurn: after.result?.data?.length ?? 0,
      requests: fake.bodies.length,
      body,
      input: normalizedInput(body, home),
    };
  });
}

const version = spawnSync(CODEX, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout?.trim();
try {
  const reference = await referenceShape();
  const cases = { sin: await migratedCase(false), sin2: await migratedCase(false), con: await migratedCase(true) };
  const summary = (c) => ({
    read: c.read, turnsList: c.turnsList, turnsAfterTurn: c.turnsAfterTurn, requests: c.requests, inputItems: c.input.length, inputMarkers: markersIn(c.input),
    // Frente a «sin»: el `input` normalizado y los demás campos de la petición, salvo `input` y `client_metadata` (ids).
    mismoInputQueSin: isDeepStrictEqual(c.input, cases.sin.input),
    camposDistintosDeSin: Object.keys({ ...c.body, ...cases.sin.body }).filter((key) => !['input', 'client_metadata'].includes(key) && !isDeepStrictEqual(c.body[key], cases.sin.body[key])),
  });
  const result = { codex: version, referenceLines: reference, ...Object.fromEntries(Object.entries(cases).map(([name, c]) => [name, summary(c)])) };
  const all = MARKERS.map((m) => m.slice(-2)).join(',');
  const ok = [result.sin2, result.con].every((c) => c.mismoInputQueSin && c.camposDistintosDeSin.length === 0)
    && result.con.read.markers === all && result.con.turnsList.markers === all && result.sin.turnsList.turns === 0;
  console.log(JSON.stringify(result, null, 2));
  console.log(ok ? '✓ el modelo recibe lo mismo y la API de turnos lee la migrada entera' : '✗ no cuadra (ver arriba)');
  console.log('intentos de salida fuera de loopback:', guard.attempts.length);
  guard.assertClean();
  process.exitCode = ok ? 0 : 1;
} finally {
  guard.close();
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
