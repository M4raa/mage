// Mide qué escribe `codex app-server` en el `session_meta` de un hilo que arranca Mage (con el `clientInfo` que Mage manda
// al iniciar) y compara con lo que escribe la migración (`codexRolloutText`): ¿hay un campo que distinga de forma fiable
// «lo escribió la migración de Mage» de «lo escribió Codex»? De eso depende reparar al arrancar el `model_provider` de lo
// migrado antes de que la migración declarase el de la cuenta destino.
// NADA sale de la máquina (guarda de `scripts/lib/codexNetGuard.mjs`): servidor Responses falso en loopback, plugins
// apagados, proxy que rechaza; cualquier intento de salida PARA la prueba con código 2. La salida solo lleva nombres de
// campo y valores de metadatos del CLI (originador, origen, versión, proveedor), nunca texto de conversación.
// Uso: node spike/codex-session-meta-spike.mjs
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codexBinary, codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repo, 'package.json')).resolve('vite/package.json'))('esbuild');
const RPC_TIMEOUT_MS = 60_000;
const TURN_WAIT_MS = 30_000;
const FAKE_PROVIDER = 'mage-meta';
const CLIENT_INFO = { name: 'mage', version: '0.1.2' };

const workdir = mkdtempSync(join(tmpdir(), 'mage-codex-meta-'));
const home = mkdtempSync(join(tmpdir(), 'mage-codex-meta-home-'));
const cwd = mkdtempSync(join(tmpdir(), 'mage-codex-meta-cwd-'));
const guard = await startEgressGuard();
guard.cleanOnTrip(workdir, home, cwd);

const bundle = join(workdir, 'writers.mjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/main/conversations/nativeWriters.ts'; export * from './src/main/conversations/codexRolloutRepair.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*'], logLevel: 'error',
});
const writers = await import(pathToFileURL(bundle).href);

let requests = 0;
const server = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
    requests += 1;
    const id = `resp_${requests}`;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end([
      { type: 'response.created', response: { id } },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${requests}`, content: [{ type: 'output_text', text: 'ok' }] } },
      { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  });
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}/v1`;

function rolloutFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? rolloutFiles(join(dir, e.name)) : [join(dir, e.name)]));
}

const firstLineOf = (file) => JSON.parse(readFileSync(file, 'utf8').split('\n')[0]);

// Lo que dice el `session_meta` (primera línea) del rollout: campos y los valores de metadatos del CLI.
function metaOf(first) {
  const { id, session_id, timestamp, cwd: where, ...rest } = first.payload;
  return { fields: Object.keys(first.payload).sort(), ...Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v === 'string' || typeof v === 'boolean' || v === null)) };
}

async function startedByCodex() {
  const env = guard.env({ ...process.env, CODEX_HOME: home, MAGE_META_KEY: 'k' });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[name];
  const provider = `model_providers.${FAKE_PROVIDER}={name="Fake",base_url="${base}",env_key="MAGE_META_KEY",wire_api="responses"}`;
  const child = spawn(codexBinary(), ['app-server', '-c', provider, '-c', `model_provider="${FAKE_PROVIDER}"`, ...codexOfflineArgs({ openaiBaseUrl: base })], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
    await call('initialize', { clientInfo: CLIENT_INFO, capabilities: { experimentalApi: true } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`);
    const thread = await call('thread/start', { cwd, model: 'gpt-5.6-luna' });
    const threadId = thread.result?.thread?.id;
    await call('turn/start', { threadId, input: [{ type: 'text', text: 'hola', text_elements: [] }] });
    const deadline = Date.now() + TURN_WAIT_MS;
    while (!notifications.some((n) => n.method === 'turn/completed') && Date.now() < deadline) await new Promise((done) => setTimeout(done, 100));
    return threadId;
  } finally {
    guard.unwatch(child);
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}

try {
  const version = spawnSync(codexBinary(), ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout?.trim();
  const threadId = await startedByCodex();
  const nativeLine = firstLineOf(rolloutFiles(join(home, 'sessions')).find((file) => file.endsWith(`${threadId}.jsonl`)));
  const migratedText = writers.codexRolloutText({ cwd, title: 'meta', items: [{ kind: 'user', text: 'x', atMs: null }] }, { threadId: 'migrated', modelProvider: 'openai', clock: { baseMs: Date.UTC(2026, 11, 4) } });
  const migratedLine = JSON.parse(migratedText.split('\n')[0]);
  const native = metaOf(nativeLine);
  const migrated = metaOf(migratedLine);
  const originatorAlone = native.originator !== migrated.originator;
  const signature = { nativeIsMigrated: writers.isMageMigratedMeta(nativeLine), migratedIsMigrated: writers.isMageMigratedMeta(migratedLine) };
  const ok = !originatorAlone && !signature.nativeIsMigrated && signature.migratedIsMigrated;
  console.log(JSON.stringify({ codex: version, clientInfo: CLIENT_INFO.name, empezadoPorCodex: native, escritoPorLaMigracion: migrated, originatorSoloDistingue: originatorAlone, firmaDeLaMigracion: signature }, null, 2));
  console.log(originatorAlone ? '· `originator` por sí solo distingue (no es lo esperado en 0.164.0)' : '· `originator` por sí solo NO distingue: el app-server de Mage escribe el mismo');
  console.log(ok ? '✓ la firma completa (`isMageMigratedMeta`) separa lo que escribe la migración de lo que escribe Codex' : '✗ la firma NO separa lo que escribe la migración de lo que escribe Codex (ver arriba)');
  console.log('intentos de salida fuera de loopback:', guard.attempts.length);
  guard.assertClean();
  process.exitCode = ok ? 0 : 1;
} finally {
  guard.close();
  server.closeAllConnections();
  server.close();
  await new Promise((done) => setTimeout(done, 1000));
  for (const dir of [workdir, home, cwd]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
