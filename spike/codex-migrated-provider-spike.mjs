// Mide con qué proveedor reanuda Codex una conversación migrada, con el wiring REAL de Mage: el escritor de la migración
// (`createMigrationEndpoints`, sink de Codex) y la sesión de la cuenta destino (`CodexAdapter`: su plan de arranque, su
// `thread/resume` y su cola de mensajes). `codex app-server` real; NADA sale de la máquina:
//   - cada proveedor apunta a un servidor Responses FALSO en 127.0.0.1, cada uno con su prefijo de ruta (así se ve cuál
//     recibió el turno): el `openai` integrado por `OPENAI_BASE_URL`, el `mage-openai` de una cuenta por clave
//     cambiando SOLO su `base_url` en los argumentos del plan, y el «otro» por el config.toml de su CODEX_HOME;
//   - guarda de salida: `HTTP(S)_PROXY`/`ALL_PROXY` a un proxy local que registra cada intento y lo rechaza sin
//     reenviar nada (`NO_PROXY` solo para loopback), y un sondeo de `netstat` sobre el PID del CLI que corta la prueba
//     al ver una conexión TCP con una dirección que no sea de loopback. Cualquier intento → se para y sale con 2.
// Cuentas: (a) suscripción (sin proveedor de Mage: el `openai` integrado), (b) clave de API de OpenAI (`mage-openai`,
// como la lanza Mage), (c) una cuenta cuyo config.toml declara otro proveedor (Mage no crea cuentas de Codex por clave
// de otro proveedor: es la única forma de que una cuenta de Codex hable con otro). Hilos: «nativo» (lo empieza y lo
// reanuda la propia cuenta), «migrado» (lo que escribe el sink de la migración) y «openai» (el `session_meta` que
// escribía la migración antes: `model_provider: "openai"`).
// La salida solo lleva versiones, proveedores, rutas del servidor falso, recuentos y códigos de error. Sin credenciales:
// las claves son de mentira y el entorno se sanea como en Mage.
// Uso: node spike/codex-migrated-provider-spike.mjs
import { spawn, spawnSync, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { linguiCatalogPlugin } from '../scripts/lib/linguiEsbuildPlugin.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repo, 'package.json')).resolve('vite/package.json'))('esbuild');
const workdir = mkdtempSync(join(tmpdir(), 'mage-codex-provider-'));
const cleanups = [workdir];
const bundle = join(workdir, 'wiring.mjs');
await esbuild.build({
  stdin: { contents: `export * from './src/main/engine/codexAdapter.ts'; export * from './src/main/conversations/migrationEndpoints.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*', 'electron'],
  plugins: [linguiCatalogPlugin(repo)], logLevel: 'error', banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const mage = await import(pathToFileURL(bundle).href);

const LOCAL_APP_DATA = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
const CODEX = process.env.MAGE_SPIKE_CODEX ?? (process.platform === 'win32' ? join(LOCAL_APP_DATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe') : 'codex');
const MAGE_OPENAI_INTERNET_URL = 'https://api.openai.com/v1';
const TURN_TIMEOUT_MS = 60_000;
const POLL_MS = 100;
const REFUSED_GRACE_MS = 3000;
const NETSTAT_EVERY_MS = 250;
const OTHER_PROVIDER = 'mage-other';
const OTHER_KEY_ENV = 'MAGE_SPIKE_OTHER_KEY';
const QUESTION = 'MGPRQ pregunta tras migrar';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '0.0.0.0', '[::]', '*']);

// --- Guarda de salida -------------------------------------------------------------------------------------------------

const egress = [];
let abortTurn = null;
let stage = 'arranque';
function egressAttempt(what) {
  egress.push(`${stage}: ${what}`);
  abortTurn?.(new Error(`intento de salida fuera de loopback: ${what}`));
}

// Proxy que nunca reenvía: registra el destino (solo host y puerto) y contesta 403.
async function refusingProxy() {
  const server = createServer((req, res) => { egressAttempt(`HTTP ${req.method} ${hostOf(req.url)}`); res.writeHead(403); res.end(); });
  server.on('connect', (req, socket) => { egressAttempt(`CONNECT ${req.url}`); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  server.on('upgrade', (req, socket) => { egressAttempt(`UPGRADE ${hostOf(req.url)}`); socket.destroy(); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return '(sin host)'; }
}

// Conexiones TCP del PID con una dirección remota que no es de loopback (Windows: `netstat -ano -p TCP`).
function watchConnections(pid) {
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    execFile('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      if (!stopped && error === null) for (const line of stdout.split('\n')) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5 || cols[0] !== 'TCP' || cols[4] !== String(pid)) continue;
        const host = cols[2].slice(0, cols[2].lastIndexOf(':'));
        if (!LOOPBACK_HOSTS.has(host) && !host.startsWith('127.')) egressAttempt(`TCP ${cols[2]} ${cols[3]}`);
      }
      if (!stopped) setTimeout(tick, NETSTAT_EVERY_MS);
    });
  };
  tick();
  return () => { stopped = true; };
}

// --- Servidor Responses falso: el prefijo de la ruta dice qué proveedor llamó ---------------------------------------

async function fakeProviders() {
  const requests = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const provider = req.url.split('/')[1];
      // Solo marcas sintéticas: si la petición lleva el historial migrado y/o la pregunta del turno.
      requests.push({ provider, method: req.method, path: req.url.slice(provider.length + 1), history: raw.includes('MGPR01'), question: raw.includes('MGPRQ') });
      if (req.method === 'GET' && req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[],"models":[]}'); return; }
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      const id = `resp_${requests.length}`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end([
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${requests.length}`, content: [{ type: 'output_text', text: 'MGPRA' }] } },
        { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
      ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
    });
  });
  server.on('upgrade', (req, socket) => { requests.push({ provider: req.url.split('/')[1], method: 'UPGRADE', path: req.url }); socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { requests, url: (provider) => `${base}/${provider}/v1`, base, close: () => { server.closeAllConnections(); server.close(); } };
}

// --- Cuentas ----------------------------------------------------------------------------------------------------------

function accountConfig(kind, fake) {
  // Medido en 0.164.0: con los plugins activos el arranque sincroniza su catálogo desde github.com (la guarda lo cortó).
  // En el CODEX_HOME de prueba se apaga todo lo que puede buscar fuera; nada de esto toca el proveedor ni el resume.
  const offline = ['plugins', 'remote_plugin', 'plugin_sharing', 'apps', 'in_app_updates', 'skill_mcp_dependency_install'].map((name) => `${name} = false`);
  // `OPENAI_BASE_URL` no basta en 0.164.0 (medido: la guarda cortó el `openai` integrado camino de api.openai.com);
  // la clave `openai_base_url` del config.toml es la que lo desvía.
  const common = [`openai_base_url = "${fake.url('openai')}"`, `chatgpt_base_url = "${fake.base}/chatgpt/"`, 'check_for_update_on_startup = false', '[analytics]', 'enabled = false', '[features]', ...offline, ''];
  if (kind !== 'otro') return common.join('\n');
  return [`model_provider = "${OTHER_PROVIDER}"`, ...common,
    `[model_providers.${OTHER_PROVIDER}]`, 'name = "Otro"', `base_url = "${fake.url(OTHER_PROVIDER)}"`, `env_key = "${OTHER_KEY_ENV}"`, 'wire_api = "responses"', ''].join('\n');
}

const ACCOUNTS = [
  { kind: 'suscripcion', apiKey: null, expected: 'openai' },
  { kind: 'api-openai', apiKey: 'sk-mage-spike-fake-key', expected: 'mage-openai' },
  { kind: 'otro', apiKey: null, expected: OTHER_PROVIDER },
];

// --- Sesión de Mage sobre el CLI real ---------------------------------------------------------------------------------

// El app-server como lo lanza Mage (plan del adapter), con el entorno de la guarda y los proveedores en loopback.
function launch(account, home, cwd, guard, fake, conversationId) {
  const adapter = new mage.CodexAdapter({ resolveBinary: () => CODEX, resolveAccount: () => ({ home, apiKey: account.apiKey }) });
  const plan = adapter.buildSpawnPlan({ sessionId: `provider-spike-${account.kind}`, accountDir: home, model: '', cwd, ...(conversationId === undefined ? {} : { conversationId }) });
  if (plan.args.some((arg) => arg.includes('api.openai.com') && !arg.includes(MAGE_OPENAI_INTERNET_URL))) throw new Error('el plan apunta a api.openai.com de una forma que el spike no sabe redirigir');
  const args = plan.args.map((arg) => arg.replace(MAGE_OPENAI_INTERNET_URL, fake.url('mage-openai')));
  if (args.some((arg) => /https?:\/\/(?!127\.0\.0\.1)/.test(arg))) throw new Error('queda un argumento con una URL fuera de loopback');
  const proxy = `http://127.0.0.1:${guard.port}`;
  const env = { ...plan.env, OPENAI_BASE_URL: fake.url('openai'), [OTHER_KEY_ENV]: 'mage-spike-other-fake',
    HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1' };
  const child = spawn(plan.command, args, { cwd, env, stdio: 'pipe', windowsHide: true });
  const stopWatching = watchConnections(child.pid);
  const raws = [];
  const events = [];
  const write = (message) => { if (message !== null && message !== undefined) child.stdin.write(`${JSON.stringify(message)}\n`); };
  const flush = () => { for (const message of adapter.takeOutgoing()) write(message); };
  child.stderr.resume();
  // Tras cortarlo (la guarda o el final del caso) aún pueden quedar líneas por drenar: escribir en su stdin da EPIPE.
  child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
  createInterface({ input: child.stdout }).on('line', (line) => {
    let raw;
    try { raw = JSON.parse(line); } catch { return; }
    raws.push(raw);
    events.push(...adapter.normalize(raw));
    flush();
  });
  flush();
  const close = () => { stopWatching(); spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); };
  return { adapter, raws, events, write, flush, close };
}

// Un mensaje del usuario como lo manda Mage nada más abrir (se encola hasta que el hilo contesta); espera a que el
// servidor falso reciba el turno, a un error de la sesión o a un intento de salida.
async function sendTurn(session, fake) {
  // Solo un POST es un turno: al reanudar, Codex abre por su cuenta un WebSocket (UPGRADE) a la misma ruta.
  const isTurn = (r) => r.method === 'POST' && r.path.endsWith('/responses');
  const before = fake.requests.filter(isTurn).length;
  session.write(session.adapter.encodeUserMessage(QUESTION));
  session.flush();
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  const aborted = new Promise((_, fail) => { abortTurn = fail; });
  aborted.catch(() => {});
  for (;;) {
    if (egress.length > 0) await aborted;
    const posts = fake.requests.filter(isTurn);
    if (posts.length > before) return { provider: posts[before].provider, error: null };
    const error = session.events.find((e) => e.kind === 'error');
    if (error !== undefined) {
      // Un margen por si el CLI mandara algo por su cuenta tras el resume (p. ej. precalentar la conexión).
      await new Promise((done) => setTimeout(done, REFUSED_GRACE_MS));
      return { provider: null, error: error.localized?.key ?? 'error' };
    }
    if (Date.now() > deadline) return { provider: null, error: 'timeout' };
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

// Lo que dice `config/read` del proveedor (null: la cuenta no declara ninguno).
function configProvider(session) {
  const config = session.raws.find((raw) => raw.result?.config !== undefined)?.result.config;
  if (config === undefined) return 'sin respuesta';
  return 'model_provider' in config ? config.model_provider : 'sin el campo';
}

function resumedProvider(session) {
  return session.raws.find((raw) => raw.result?.thread !== undefined && typeof raw.result?.modelProvider === 'string')?.result.modelProvider ?? null;
}

function threadMetaProvider(home, threadId) {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const file = walk(join(home, 'sessions')).find((path) => path.endsWith(`${threadId}.jsonl`));
  return file === undefined ? null : JSON.parse(readFileSync(file, 'utf8').split('\n')[0]).payload.model_provider ?? null;
}

// --- Hilos ------------------------------------------------------------------------------------------------------------

// Lo que escribe la migración hacia esta cuenta: el sink real de Codex.
function migratedThread(account, home, cwd) {
  const endpoints = mage.createMigrationEndpoints({
    exists: existsSync, readText: (p) => readFileSync(p, 'utf8'), copyFile: () => { throw new Error('sin copia'); }, removeFile: () => {},
    writeText: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    nowMs: Date.now, newId: randomUUID,
    claude: { readActiveBranch: async () => [], pendingCutOf: () => null, deleteConversation: () => {} },
    codex: { homeOf: () => home, providerOf: () => mage.codexModelProviderFor({ home, apiKey: account.apiKey }), history: { findRollout: () => null, hasSegments: () => false }, listTurns: async () => [], deleteThread: async () => {} },
    agy: { profileOf: () => home, history: { findDb: () => null, readLines: () => [] }, writeDb: () => {} },
  });
  const conversation = { cwd, title: 'proveedor', items: [{ kind: 'user', text: 'MGPR01 antes de migrar', atMs: null }, { kind: 'assistant', text: 'MGPR02 respuesta', atMs: null }] };
  return endpoints.codex.sink.write(conversation, { accountDir: home }).sessionId;
}

// El `session_meta` que escribía la migración antes del arreglo.
function legacyOpenaiThread(account, home, cwd) {
  const threadId = migratedThread(account, home, cwd);
  const file = join(home, 'sessions', ...readdirSync(join(home, 'sessions'), { recursive: true }).find((p) => String(p).endsWith(`${threadId}.jsonl`)).split(/[\\/]/));
  const [first, ...rest] = readFileSync(file, 'utf8').split('\n');
  const meta = JSON.parse(first);
  meta.payload.model_provider = 'openai';
  writeFileSync(file, [JSON.stringify(meta), ...rest].join('\n'));
  return threadId;
}

async function nativeThread(account, home, cwd, guard, fake) {
  const session = launch(account, home, cwd, guard, fake);
  try {
    const turn = await sendTurn(session, fake);
    const threadId = session.events.find((e) => e.kind === 'session_init')?.sessionId ?? null;
    return { threadId, started: turn };
  } finally {
    session.close();
  }
}

async function resumeCase(account, home, cwd, guard, fake, threadId) {
  const before = fake.requests.length;
  const session = launch(account, home, cwd, guard, fake, threadId);
  try {
    const turn = await sendTurn(session, fake);
    // Cualquier petición (también `/models` o un WebSocket) a un proveedor que no es el de la cuenta.
    const marks = (r) => [r.history ? 'historial' : '', r.question ? 'pregunta' : ''].filter(Boolean).join('+');
    const toOtherProvider = fake.requests.slice(before).filter((r) => r.provider !== account.expected).map((r) => `${r.provider} ${r.method} ${r.path} ${marks(r)}`.trim());
    const eventKinds = [...new Set(session.events.map((e) => (e.kind === 'error' ? `error:${e.localized?.key}` : e.kind)))];
    return { eventKinds, metaProvider: threadMetaProvider(home, threadId), configSays: configProvider(session), resumeSays: resumedProvider(session), turnWentTo: turn.provider, error: turn.error, toOtherProvider };
  } finally {
    session.close();
  }
}

async function measureAccount(account, guard, fake) {
  const home = mkdtempSync(join(tmpdir(), `mage-codex-provider-${account.kind}-`));
  const cwd = mkdtempSync(join(tmpdir(), 'mage-codex-provider-cwd-'));
  cleanups.push(home, cwd);
  writeFileSync(join(home, 'config.toml'), accountConfig(account.kind, fake));
  stage = `${account.kind}/inicio-nativo`;
  const native = await nativeThread(account, home, cwd, guard, fake);
  stage = `${account.kind}/nativo`;
  const nativo = native.threadId === null ? { error: native.started.error } : await resumeCase(account, home, cwd, guard, fake, native.threadId);
  stage = `${account.kind}/migrado`;
  const migrado = await resumeCase(account, home, cwd, guard, fake, migratedThread(account, home, cwd));
  stage = `${account.kind}/openai`;
  const openai = await resumeCase(account, home, cwd, guard, fake, legacyOpenaiThread(account, home, cwd));
  return { expected: account.expected, nativeStartWentTo: native.started.provider, nativo, migrado, openai };
}

const MISMATCH = 'events.codex.resumeProviderMismatch';

// Sin desvío: nada llega a otro proveedor, y el turno va al de la cuenta o Mage no reanuda (con su aviso).
function caseOk(result, expected) {
  if (result.toOtherProvider.length > 0) return false;
  return result.turnWentTo === expected || (result.turnWentTo === null && result.error === MISMATCH);
}

const version = spawnSync(CODEX, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true }).stdout?.trim();
const guard = await refusingProxy();
const fake = await fakeProviders();
const results = {};
try {
  for (const account of ACCOUNTS) results[account.kind] = await measureAccount(account, guard, fake);
} catch (error) {
  results.parado = String(error.message);
} finally {
  guard.close();
  fake.close();
  for (const dir of cleanups) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
const outside = fake.requests.filter((r) => !['openai', 'mage-openai', OTHER_PROVIDER].includes(r.provider)).map((r) => `${r.provider} ${r.method} ${r.path}`);
console.log(JSON.stringify({ codex: version, intentosDeSalida: egress, rutasLocalesAjenasAProveedores: outside, ...results }, null, 2));
if (egress.length > 0) {
  console.log('✗ PARADO: el CLI intentó salir de loopback');
  process.exitCode = 2;
} else {
  const ok = results.parado === undefined && ACCOUNTS.every(({ kind, expected }) => {
    const r = results[kind];
    // El nativo y lo migrado a una cuenta sin config.toml propio siguen; a la de otro proveedor, Mage no la reanuda.
    const migratedResumes = kind !== 'otro';
    return r.nativeStartWentTo === expected && r.nativo.turnWentTo === expected && caseOk(r.nativo, expected)
      && caseOk(r.migrado, expected) && (r.migrado.turnWentTo === expected) === migratedResumes && caseOk(r.openai, expected);
  });
  console.log(ok ? '✓ ningún turno va a un proveedor que no es el de su cuenta' : '✗ algún turno va a otro proveedor o no llega (ver arriba)');
  process.exitCode = ok ? 0 : 1;
}
