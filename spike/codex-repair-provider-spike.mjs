// Mide, con `codex app-server` REAL (el código de producción de la reparación empaquetado con esbuild), si reescribir al
// arrancar el `model_provider` del `session_meta` de lo que la migración escribió con el `openai` fijo hace que Codex lo
// reanude con el proveedor de su cuenta. Una cuenta con el proveedor «mage-repair» (como una cuenta por clave de Mage con
// `mage-openai`) y un rollout migrado con `openai`:
//   1. antes: `thread/read` y `thread/resume` con el CODEX_HOME de la cuenta (esto ya indexa el hilo en la base interna de
//      Codex con `openai`); se anota qué proveedor dice y a cuál llegan las peticiones (el WebSocket que Codex abre al reanudar);
//   2. se repara (`repairMigratedCodexRollouts`) con el CLI parado;
//   3. después: un app-server nuevo, `thread/read` y `thread/resume`, y un turno; se anota lo mismo.
// NADA sale de la máquina (guarda de `scripts/lib/codexNetGuard.mjs`): los dos proveedores (`openai` integrado y
// «mage-repair») son un servidor Responses FALSO en loopback con un prefijo de ruta cada uno, los plugins van apagados y el
// proxy rechaza cualquier otra salida, que PARA la prueba con código 2. La salida solo lleva proveedores, rutas del servidor
// falso y recuentos. Sale con 0 si tras la reparación todo va al proveedor de la cuenta y antes iba al `openai`.
// Uso: node spike/codex-repair-provider-spike.mjs
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codexBinary, codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repo, 'package.json')).resolve('vite/package.json'))('esbuild');
const RPC_TIMEOUT_MS = 60_000;
const TURN_WAIT_MS = 30_000;
const ACCOUNT_PROVIDER = 'mage-repair';
const THREAD_ID = '0195e000-0000-7000-8000-0000000000a1';
const BASE_MS = Date.UTC(2026, 11, 4, 10, 0, 0);

const workdir = mkdtempSync(join(tmpdir(), 'mage-codex-repair-'));
const home = mkdtempSync(join(tmpdir(), 'mage-codex-repair-home-'));
const cwd = mkdtempSync(join(tmpdir(), 'mage-codex-repair-cwd-'));
const guard = await startEgressGuard();
guard.cleanOnTrip(workdir, home, cwd);

const bundle = join(workdir, 'repair.mjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/main/conversations/nativeWriters.ts'; export * from './src/main/conversations/codexRolloutRepair.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*'], logLevel: 'error',
});
const mage = await import(pathToFileURL(bundle).href);

// Servidor Responses falso: el primer segmento de la ruta dice qué proveedor llamó.
const requests = [];
const server = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const provider = req.url.split('/')[1];
    requests.push(`${provider} ${req.method} ${req.url.slice(provider.length + 1)}`);
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
    const id = `resp_${requests.length}`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end([
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${requests.length}`, content: [{ type: 'output_text', text: 'ok' }] } },
      { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  });
});
server.on('upgrade', (req, socket) => { requests.push(`${req.url.split('/')[1]} UPGRADE ${req.url}`); socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); });
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const url = (provider) => `http://127.0.0.1:${server.address().port}/${provider}/v1`;

// Un app-server de la cuenta (proveedor «mage-repair»); `fn` recibe `call`. Siempre un proceso nuevo.
async function withAppServer(fn) {
  const env = guard.env({ ...process.env, CODEX_HOME: home, MAGE_REPAIR_KEY: 'k' });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[name];
  const provider = `model_providers.${ACCOUNT_PROVIDER}={name="Repair",base_url="${url(ACCOUNT_PROVIDER)}",env_key="MAGE_REPAIR_KEY",wire_api="responses"}`;
  const args = ['app-server', '-c', provider, '-c', `model_provider="${ACCOUNT_PROVIDER}"`, ...codexOfflineArgs({ openaiBaseUrl: url('openai') })];
  const child = spawn(codexBinary(), args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  child.stderr.resume();
  const waiting = new Map();
  const notifications = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const raw of lines) {
      if (raw.trim().length === 0) continue;
      const message = JSON.parse(raw);
      if (message.id !== undefined && message.method === undefined) waiting.get(message.id)?.(message);
      else notifications.push(message);
    }
  });
  let nextId = 0;
  const call = (method, params) => new Promise((done, fail) => {
    nextId += 1;
    const timer = setTimeout(() => fail(new Error(`sin respuesta a ${method}`)), RPC_TIMEOUT_MS);
    waiting.set(nextId, (message) => { clearTimeout(timer); done(message); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`);
  });
  try {
    await call('initialize', { clientInfo: { name: 'mage', version: '0.1.2' }, capabilities: { experimentalApi: true } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`);
    return await fn(call, notifications);
  } finally {
    guard.unwatch(child);
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

// Lo que dicen `thread/read` y `thread/resume` del proveedor y a qué proveedores llegó algo mientras tanto.
async function measure(label, { withTurn, model }) {
  guard.stage = label;
  const before = requests.length;
  return withAppServer(async (call, notifications) => {
    const read = await call('thread/read', { threadId: THREAD_ID, includeTurns: false });
    // Como el adapter de Mage al reanudar sin modelo elegido: solo `cwd`; con `model` Codex sí toma el proveedor de la cuenta.
    const resume = await call('thread/resume', { threadId: THREAD_ID, cwd, ...(model === undefined ? {} : { model }) });
    if (withTurn && resume.error === undefined) {
      await call('turn/start', { threadId: THREAD_ID, input: [{ type: 'text', text: 'hola', text_elements: [] }] });
      const deadline = Date.now() + TURN_WAIT_MS;
      while (!notifications.some((n) => n.method === 'turn/completed') && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
    }
    await new Promise((done) => setTimeout(done, 1500));
    const hits = requests.slice(before);
    return {
      readSays: read.result?.thread?.modelProvider ?? (read.error === undefined ? 'sin campo' : `error ${read.error.code}`),
      resumeSays: resume.result?.modelProvider ?? (resume.error === undefined ? 'sin campo' : `error ${resume.error.code}`),
      providersReached: [...new Set(hits.map((hit) => hit.split(' ')[0]))].sort(),
      requests: hits,
    };
  });
}

try {
  const version = spawnSync(codexBinary(), ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout?.trim();
  const rolloutPath = join(home, ...mage.codexRolloutRelativePath(THREAD_ID, BASE_MS));
  mkdirSync(dirname(rolloutPath), { recursive: true });
  const conversation = { cwd, title: 'reparar', items: [{ kind: 'user', text: 'MGRP01 antes', atMs: null }, { kind: 'assistant', text: 'MGRP02 respuesta', atMs: null }] };
  writeFileSync(rolloutPath, mage.codexRolloutText(conversation, { threadId: THREAD_ID, modelProvider: 'openai', clock: { baseMs: BASE_MS } }));

  const antes = await measure('antes', { withTurn: false });
  const antesConModelo = await measure('antes-con-modelo', { withTurn: false, model: 'gpt-5.6-luna' });
  const logged = [];
  const result = await mage.repairMigratedCodexRollouts([{ sessionsDir: join(home, 'sessions'), provider: ACCOUNT_PROVIDER }], (message, data) => logged.push({ message, data }));
  const despues = await measure('despues', { withTurn: true });
  const otraVez = await mage.repairMigratedCodexRollouts([{ sessionsDir: join(home, 'sessions'), provider: ACCOUNT_PROVIDER }], (message, data) => logged.push({ message, data }));

  const goesWrong = antes.resumeSays === 'openai' && antes.providersReached.includes('openai');
  const goesRight = despues.resumeSays === ACCOUNT_PROVIDER && despues.readSays === ACCOUNT_PROVIDER && despues.providersReached.join() === ACCOUNT_PROVIDER;
  console.log(JSON.stringify({ codex: version, antes, antesConModelo, reparacion: result, despues, segundaPasada: otraVez, avisos: logged.length }, null, 2));
  console.log(goesWrong ? '✓ antes de reparar: reanuda con `openai` (el defecto)' : '✗ antes de reparar no se vio el defecto (ver arriba)');
  console.log(goesRight ? '✓ tras reparar: todo va al proveedor de la cuenta' : '✗ tras reparar algo no va al proveedor de la cuenta (ver arriba)');
  console.log('intentos de salida fuera de loopback:', guard.attempts.length);
  guard.assertClean();
  process.exitCode = goesWrong && goesRight && result.repaired === 1 && otraVez.repaired === 0 && logged.length === 0 ? 0 : 1;
} finally {
  guard.close();
  server.closeAllConnections();
  server.close();
  await new Promise((done) => setTimeout(done, 1000));
  for (const dir of [workdir, home, cwd]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
