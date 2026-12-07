// Mide cuánto manda al modelo el PRIMER turno tras migrar una conversación grande, y el segundo (caché de prompt), con
// los CLI reales y sin gastar nada: Claude Code contra un servidor Messages falso y `codex app-server` contra un servidor
// Responses falso, los dos en 127.0.0.1. Las conversaciones son sintéticas (tres tamaños, con herramientas, capturas de
// pantalla, imágenes y pensamiento), con la forma de una transcripción de Claude, y el destino Codex/agy se escribe con
// los escritores de producción de la migración (`nativeWriters.ts` sobre `neutralFromLines`).
// Guarda de salida, la de `codex-migrated-provider-spike.mjs`: `HTTP(S)_PROXY`/`ALL_PROXY` a un proxy local que anota y
// rechaza cada intento (`NO_PROXY` solo loopback) y un sondeo de `netstat` sobre el PID del CLI; cualquier conexión fuera
// de loopback corta la medida y sale con 2. agy no tiene un endpoint de modelo que se pueda desviar a loopback: su
// parte se estima con lo que escribe la migración, sin lanzar el CLI.
// Tokens: 4 caracteres por token (`CHARS_PER_TOKEN` del runtime propio) para el texto; las imágenes, por sus píxeles
// (ancho × alto / 750, la regla publicada por Anthropic), no por su base64.
// Uso: node spike/migration-cost-spike.mjs [--out=<fichero.json>] [--sizes=20k,100k,300k]
import { spawn, spawnSync, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repo, 'package.json')).resolve('vite/package.json'))('esbuild');
const workdir = mkdtempSync(join(tmpdir(), 'mage-migration-cost-'));
const bundle = join(workdir, 'writers.mjs');
esbuild.buildSync({
  stdin: { contents: `export * from './src/main/conversations/nativeWriters.ts'; export * from './src/main/conversations/neutralReader.ts';`, resolveDir: repo, loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*'], logLevel: 'error',
});
const writers = await import(pathToFileURL(bundle).href);

const CHARS_PER_TOKEN = 4;
const IMAGE_PIXELS_PER_TOKEN = 750;
const SIZES = { '20k': 20_000, '100k': 100_000, '300k': 300_000 };
const CLAUDE_MODEL = 'sonnet';
// El modelo al que el CLI 2.1.333 resuelve `sonnet` (medido): la conversación de origen se hizo con el mismo.
const SOURCE_MODEL = process.env.MAGE_SPIKE_SOURCE_MODEL ?? 'claude-sonnet-5-5';
const CODEX_MODEL = 'gpt-5.6-luna';
const LOCAL_APP_DATA = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
const CODEX = process.env.MAGE_SPIKE_CODEX ?? (process.platform === 'win32' ? join(LOCAL_APP_DATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe') : 'codex');
// El instalador nativo de Claude Code (la primera ruta que prueba `claudeBinaryResolver`).
const CLAUDE = process.env.MAGE_SPIKE_CLAUDE ?? join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const TURN_TIMEOUT_MS = 180_000;
const POLL_MS = 100;
const NETSTAT_EVERY_MS = 250;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', '0.0.0.0', '[::]', '*']);
// Tamaños de una vuelta sintética (caracteres): lo típico de una sesión de código, dominada por las salidas de herramientas.
const VUELTA = { user: 320, thinking: 1_400, assistantIntro: 200, readOutput: 6_400, bashOutput: 2_800, assistantFinal: 700 };
const USER_IMAGE_EVERY = 9;
const SCREENSHOT_EVERY = 4;
const USER_IMAGE = { width: 1092, height: 1092 };
const SCREENSHOT = { width: 1280, height: 800 };
// Recortar lo antiguo y el resumen: las últimas vueltas que se dejan enteras y el tamaño supuesto de un resumen.
const KEEP_RECENT_VUELTAS = 3;
const SUMMARY_TOKENS = 3_000;
// Variante que deja el principio de cada salida antigua: el mismo tope que ya aplica el escritor de agy.
const TRUNCATED_OUTPUT_CHARS = 600;
const HISTORY_BUDGETS = [16_000, 48_000, 96_000];

// --- Guarda de salida -------------------------------------------------------------------------------------------------

const egress = [];
let stage = 'arranque';
const egressAttempt = (what) => { egress.push(`${stage}: ${what}`); };
const hostOf = (url) => { try { return new URL(url).host; } catch { return '(sin host)'; } };

async function refusingProxy() {
  const server = createServer((req, res) => { egressAttempt(`HTTP ${req.method} ${hostOf(req.url)}`); res.writeHead(403); res.end(); });
  server.on('connect', (req, socket) => { egressAttempt(`CONNECT ${req.url}`); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  server.on('upgrade', (req, socket) => { egressAttempt(`UPGRADE ${hostOf(req.url)}`); socket.destroy(); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}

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

function guardedEnv(base, guard) {
  const proxy = `http://127.0.0.1:${guard.port}`;
  const loop = '127.0.0.1,localhost,::1';
  return { ...base, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, ALL_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, all_proxy: proxy, NO_PROXY: loop, no_proxy: loop };
}

// --- Conversación sintética (forma de transcripción de Claude) --------------------------------------------------------

// PNG gris de las dimensiones pedidas: pocos bytes, pero el modelo lo cuenta por sus píxeles.
function png({ width, height }) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const raw = Buffer.alloc((width + 1) * height);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

const WORDS = 'funcion modulo prueba valor fichero cambio error ruta tipo estado lista mapa indice clave cuenta proveedor sesion turno'.split(' ');
function prose(chars, seed) {
  const out = [];
  let size = 0;
  for (let i = 0; size < chars; i += 1) {
    const word = WORDS[(seed * 7 + i * 13) % WORDS.length];
    out.push(word);
    size += word.length + 1;
  }
  return out.join(' ').slice(0, chars);
}

const imageBlock = (dims) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png(dims) } });

function vueltaMessages(i) {
  const read = `toolu_r${i}`;
  const bash = `toolu_b${i}`;
  const userContent = i % USER_IMAGE_EVERY === 0 ? [{ type: 'text', text: `Paso ${i}: ${prose(VUELTA.user, i)}` }, imageBlock(USER_IMAGE)] : `Paso ${i}: ${prose(VUELTA.user, i)}`;
  const bashResult = i % SCREENSHOT_EVERY === 0 ? [{ type: 'text', text: prose(VUELTA.bashOutput, i + 3) }, imageBlock(SCREENSHOT)] : prose(VUELTA.bashOutput, i + 3);
  return [
    { type: 'user', content: userContent },
    { type: 'assistant', content: [{ type: 'thinking', thinking: prose(VUELTA.thinking, i + 1), signature: `sig${i}`.padEnd(344, 'A') }, { type: 'text', text: prose(VUELTA.assistantIntro, i + 2) },
      { type: 'tool_use', id: read, name: 'Read', input: { file_path: `src/modulo${i}.ts` } }] },
    { type: 'user', content: [{ type: 'tool_result', tool_use_id: read, content: prose(VUELTA.readOutput, i + 4) }] },
    { type: 'assistant', content: [{ type: 'tool_use', id: bash, name: 'Bash', input: { command: `pnpm test src/modulo${i}.test.ts`, description: 'ejecuta las pruebas' } }] },
    { type: 'user', content: [{ type: 'tool_result', tool_use_id: bash, content: bashResult }] },
    { type: 'assistant', content: [{ type: 'text', text: prose(VUELTA.assistantFinal, i + 5) }] },
  ];
}

// Líneas del .jsonl, con la cadena parentUuid y un `usage` creciente, como las deja el CLI.
function syntheticClaudeLines({ targetTokens, sessionId, cwd }) {
  const lines = [];
  let parent = null;
  let contextTokens = 0;
  const baseMs = Date.UTC(2026, 10, 1);
  for (let i = 1; contextTokens < targetTokens; i += 1) {
    for (const m of vueltaMessages(i)) {
      contextTokens += contentTokens(m.content);
      const uuid = randomUUID();
      const message = m.type === 'user' ? { role: 'user', content: m.content }
        : { id: `msg_${uuid.replaceAll('-', '').slice(0, 24)}`, type: 'message', role: 'assistant', model: SOURCE_MODEL, content: m.content, stop_reason: 'end_turn', stop_sequence: null,
          usage: { input_tokens: 3, cache_read_input_tokens: contextTokens, cache_creation_input_tokens: 0, output_tokens: 200 } };
      lines.push({ parentUuid: parent, isSidechain: false, userType: 'external', cwd, sessionId, version: '2.1.333', type: m.type, message, uuid, timestamp: new Date(baseMs + lines.length * 1000).toISOString() });
      parent = uuid;
    }
  }
  return lines;
}

// --- Contabilidad de tokens ---------------------------------------------------------------------------------------------

const textTokens = (text) => Math.ceil(String(text ?? '').length / CHARS_PER_TOKEN);

function imageTokens(block) {
  const bytes = Buffer.from(block.source?.data ?? '', 'base64');
  if (bytes.length < 24) return 0;
  return Math.ceil((bytes.readUInt32BE(16) * bytes.readUInt32BE(20)) / IMAGE_PIXELS_PER_TOKEN);
}

// Reparte un bloque de Messages en categorías: el `tool_result` con su texto y sus imágenes por separado.
function blockCategories(block, role) {
  if (typeof block === 'string') return { [role === 'user' ? 'userText' : 'assistantText']: textTokens(block) };
  switch (block.type) {
    // Los `<system-reminder>` que el CLI añade al mensaje del turno (CLAUDE.md, avisos) son parte fija, no historial.
    case 'text': return { [reminderOrRole(block.text, role)]: textTokens(block.text) };
    case 'thinking': return { thinking: textTokens(block.thinking) };
    case 'redacted_thinking': return { thinking: textTokens(block.data) };
    case 'image': return { images: imageTokens(block), imageCount: 1 };
    case 'tool_use': return { toolUse: textTokens(JSON.stringify(block.input)) + textTokens(block.name) };
    case 'tool_result': return toolResultCategories(block.content);
    default: return { other: textTokens(JSON.stringify(block)) };
  }
}

function reminderOrRole(text, role) {
  if (role !== 'user') return 'assistantText';
  return String(text).startsWith('<system-reminder>') ? 'systemMessages' : 'userText';
}

function toolResultCategories(content) {
  if (!Array.isArray(content)) return { toolResult: textTokens(content) };
  const out = { toolResult: 0 };
  for (const part of content) {
    if (part.type === 'image') add(out, { images: imageTokens(part), imageCount: 1 });
    else out.toolResult += textTokens(part.text ?? JSON.stringify(part));
  }
  return out;
}

function add(into, from) {
  for (const [key, value] of Object.entries(from)) into[key] = (into[key] ?? 0) + value;
  return into;
}

function contentTokens(content) {
  const blocks = typeof content === 'string' ? [content] : content;
  return blocks.reduce((sum, block) => sum + Object.entries(blockCategories(block, 'user')).filter(([k]) => k !== 'imageCount').reduce((s, [, v]) => s + v, 0), 0);
}

// Los mensajes `role: system` que el CLI intercala (entorno, memoria) son parte fija, no historial.
function messageBreakdown(messages) {
  const out = {};
  for (const m of messages) {
    const blocks = typeof m.content === 'string' ? [m.content] : m.content;
    if (m.role === 'system') add(out, { systemMessages: textTokens(JSON.stringify(m.content)) });
    else for (const block of blocks) add(out, blockCategories(block, m.role));
  }
  return out;
}

function claudeBreakdown(body) {
  const { systemMessages = 0, ...history } = messageBreakdown(body.messages ?? []);
  const fixed = { system: textTokens(JSON.stringify(body.system ?? '')), tools: textTokens(JSON.stringify(body.tools ?? [])), systemMessages };
  const historyTotal = Object.entries(history).filter(([k]) => k !== 'imageCount').reduce((s, [, v]) => s + v, 0);
  return { ...fixed, ...history, historyTotal, total: fixed.system + fixed.tools + systemMessages + historyTotal, toolCount: (body.tools ?? []).length, messageCount: (body.messages ?? []).length };
}

// --- Caché de prompt de Claude: dónde pone el CLI sus marcas y qué prefijo cubren --------------------------------------

function cacheMarks(body) {
  const marks = [];
  (Array.isArray(body.system) ? body.system : []).forEach((b, i) => { if (b.cache_control) marks.push({ at: `system[${i}]`, ttl: b.cache_control.ttl ?? '5m' }); });
  (body.messages ?? []).forEach((m, mi) => (typeof m.content === 'string' ? [] : m.content).forEach((b, bi) => { if (b.cache_control) marks.push({ at: `messages[${mi}][${bi}]`, ttl: b.cache_control.ttl ?? '5m', message: mi }); }));
  return marks;
}

// Sin las marcas de caché y con `content: "texto"` igual a un único bloque de texto: la API los trata igual.
const stripCacheControl = (value) => JSON.parse(JSON.stringify(value, (key, v) => {
  if (key === 'cache_control') return undefined;
  if (key === 'content' && typeof v === 'string') return [{ type: 'text', text: v }];
  return v;
}));

// ¿El turno siguiente empieza por TODO lo que mandó el anterior? Entonces lo lee de la caché (misma cuenta, dentro del TTL).
function prefixOf(previous, next) {
  const same = (a, b) => JSON.stringify(stripCacheControl(a)) === JSON.stringify(stripCacheControl(b));
  const sameFixed = same(previous.system, next.system) && same(previous.tools, next.tools);
  const n = previous.messages.length;
  let sharedMessages = 0;
  while (sharedMessages < n && same(previous.messages[sharedMessages], next.messages[sharedMessages])) sharedMessages += 1;
  return { sameSystemAndTools: sameFixed, sharedMessages, previousMessages: n, fullPrefix: sameFixed && sharedMessages === n };
}

// Lo que cambia entre dos cuentas para el mismo turno: las claves de primer nivel que difieren (sin `metadata`).
function differingKeys(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].filter((k) => k !== 'metadata' && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// --- Claude Code contra el servidor Messages falso ----------------------------------------------------------------------

async function fakeMessages() {
  const bodies = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url?.includes('/count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":9}'); return; }
      if (req.method !== 'POST' || !req.url?.includes('/v1/messages')) { res.writeHead(404); res.end(); return; }
      let body = null;
      try { body = JSON.parse(raw); } catch { body = { unparsed: raw.length }; }
      bodies.push({ stage, url: req.url, betas: req.headers['anthropic-beta'] ?? null, body });
      streamText(res, `ECO ${bodies.length}`);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { bodies, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

function streamText(res, text) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const usage = { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const events = [['message_start', { message: { id: `msg_${randomUUID().slice(0, 8)}`, type: 'message', role: 'assistant', content: [], model: 'claude-fake', stop_reason: null, stop_sequence: null, usage } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { index: 0 }], ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }], ['message_stop', {}]];
  for (const [type, data] of events) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  res.end();
}

function writeClaudeTranscript(cfg, cwd, sessionId, lines) {
  const file = join(cfg, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }));
}

// Reanuda con el CLI real y manda los mensajes en orden, uno por `result`. Devuelve las peticiones de cada mensaje.
async function runClaude({ cfg, cwd, sessionId, prompts, fake, guard }) {
  // HOME propio: sin él, el CLI añade el CLAUDE.md y la memoria del usuario, que no son parte de la conversación.
  const home = join(cfg, 'home');
  mkdirSync(home, { recursive: true });
  const base = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: 'sk-ant-api03-mage-spike-fake',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
  for (const name of ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX']) delete base[name];
  const child = spawn(CLAUDE, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--resume', sessionId, '--model', CLAUDE_MODEL],
    { cwd, env: guardedEnv(base, guard), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const stopWatching = watchConnections(child.pid);
  const results = [];
  child.stderr.resume();
  createInterface({ input: child.stdout }).on('line', (line) => { try { const m = JSON.parse(line); if (m.type === 'result') results.push(m); } catch { /* línea a medias */ } });
  const perPrompt = [];
  try {
    for (const prompt of prompts) {
      const before = fake.bodies.length;
      child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`);
      await waitFor(() => results.length > perPrompt.length, `result de «${prompt}»`);
      perPrompt.push({ prompt, requests: fake.bodies.slice(before), result: { subtype: results.at(-1).subtype, isError: results.at(-1).is_error } });
    }
  } finally {
    stopWatching();
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  return perPrompt;
}

async function waitFor(condition, what) {
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  while (!condition()) {
    if (egress.length > 0) throw new Error(`intento de salida fuera de loopback: ${egress.join('; ')}`);
    if (Date.now() > deadline) throw new Error(`sin respuesta: ${what}`);
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

// La petición principal de un mensaje: la que lleva herramientas y más mensajes (el CLI puede hacer otras pequeñas).
const mainRequest = (requests) => [...requests].filter((r) => Array.isArray(r.body.messages)).sort((a, b) => b.body.messages.length - a.body.messages.length)[0] ?? null;

// --- Codex contra el servidor Responses falso -------------------------------------------------------------------------

async function fakeResponses() {
  const bodies = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.method === 'GET' && req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[],"models":[]}'); return; }
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
      let body = null;
      try { body = JSON.parse(raw); } catch { body = { unparsed: raw.length }; }
      bodies.push({ stage, url: req.url, body });
      const id = `resp_${bodies.length}`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end([
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', output_index: 0, item: { type: 'message', role: 'assistant', id: `msg_${bodies.length}`, content: [{ type: 'output_text', text: `ECO ${bodies.length}` }] } },
        { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } },
      ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
    });
  });
  server.on('upgrade', (req, socket) => { socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { bodies, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

function codexConfig(fake) {
  const offline = ['plugins', 'remote_plugin', 'plugin_sharing', 'apps', 'in_app_updates', 'skill_mcp_dependency_install'].map((name) => `${name} = false`);
  return [`model = "${CODEX_MODEL}"`, 'model_provider = "mage-fake"', `openai_base_url = "${fake.url}/openai/v1"`, `chatgpt_base_url = "${fake.url}/chatgpt/"`, 'check_for_update_on_startup = false',
    '[analytics]', 'enabled = false', '[features]', ...offline,
    '[model_providers.mage-fake]', 'name = "Falso"', `base_url = "${fake.url}/v1"`, 'env_key = "MAGE_SPIKE_FAKE_KEY"', 'wire_api = "responses"', ''].join('\n');
}

class CodexRpc {
  constructor(home, cwd, guard) {
    const env = guardedEnv({ ...process.env, CODEX_HOME: home, MAGE_SPIKE_FAKE_KEY: 'mage-spike-fake' }, guard);
    for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[name];
    this.child = spawn(CODEX, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.stopWatching = watchConnections(this.child.pid);
    this.replies = new Map();
    this.notifications = [];
    this.id = 0;
    this.child.stderr.resume();
    this.child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
    createInterface({ input: this.child.stdout }).on('line', (line) => this.onLine(line));
  }

  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id !== undefined && m.method === undefined) this.replies.get(m.id)?.(m);
    else if (m.method !== undefined) this.notifications.push(m);
  }

  call(method, params) {
    const mine = (this.id += 1);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`sin respuesta a ${method}`)), TURN_TIMEOUT_MS);
      this.replies.set(mine, (m) => { clearTimeout(timer); done(m); });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
    });
  }

  notify(method) { this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`); }

  completedTurns() { return this.notifications.filter((n) => n.method === 'turn/completed').length; }

  close() { this.stopWatching(); spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { stdio: 'ignore' }); }
}

async function runCodex({ neutral, guard }) {
  const home = mkdtempSync(join(tmpdir(), 'mage-migration-cost-codex-'));
  const cwd = neutral.cwd;
  const fake = await fakeResponses();
  const threadId = randomUUID();
  const clock = { baseMs: Date.now() - 3_600_000 };
  const rel = writers.codexRolloutRelativePath(threadId, clock.baseMs);
  mkdirSync(dirname(join(home, ...rel)), { recursive: true });
  writeFileSync(join(home, ...rel), writers.codexRolloutText(neutral, { threadId, modelProvider: 'mage-fake', clock }));
  writeFileSync(join(home, 'config.toml'), codexConfig(fake));
  const rpc = new CodexRpc(home, cwd, guard);
  const turns = [];
  try {
    await rpc.call('initialize', { clientInfo: { name: 'mage', version: '0.1.9' }, capabilities: { experimentalApi: true } });
    rpc.notify('initialized');
    const resumed = await rpc.call('thread/resume', { threadId });
    if (resumed.error !== undefined) throw new Error(`thread/resume: ${JSON.stringify(resumed.error)}`);
    for (const text of ['ECO uno', 'ECO dos']) turns.push(await codexTurn(rpc, fake, threadId, text));
    turns.push(await codexCompact(rpc, fake, threadId));
    turns.push(await codexTurn(rpc, fake, threadId, 'ECO tras compactar'));
  } finally {
    rpc.close();
    fake.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  return turns;
}

async function codexTurn(rpc, fake, threadId, text) {
  const before = fake.bodies.length;
  const done = rpc.completedTurns();
  const started = await rpc.call('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }] });
  if (started.error !== undefined) return { prompt: text, error: started.error, requests: [] };
  await waitFor(() => rpc.completedTurns() > done, `turn/completed de «${text}»`);
  return { prompt: text, requests: fake.bodies.slice(before) };
}

async function codexCompact(rpc, fake, threadId) {
  const before = fake.bodies.length;
  const done = rpc.completedTurns();
  const reply = await rpc.call('thread/compact/start', { threadId });
  if (reply.error !== undefined) return { prompt: '(compactar)', error: reply.error, requests: [] };
  await waitFor(() => rpc.completedTurns() > done || fake.bodies.length > before, 'compactación de Codex');
  await new Promise((r) => setTimeout(r, 1500));
  return { prompt: '(compactar)', requests: fake.bodies.slice(before) };
}

// Codex 0.164.0 manda sus herramientas en un elemento `additional_tools` de rol developer: cuenta como `message:developer`.
const RESPONSES_ITEM_CATEGORY = { function_call: 'toolCall', function_call_output: 'toolOutput', reasoning: 'reasoning' };

function responsesBreakdown(body) {
  const out = { instructions: textTokens(body.instructions), tools: textTokens(JSON.stringify(body.tools ?? [])) };
  for (const item of body.input ?? []) {
    const key = RESPONSES_ITEM_CATEGORY[item.type] ?? `message:${item.role ?? '?'}`;
    out[key] = (out[key] ?? 0) + textTokens(JSON.stringify(item.type === 'message' ? item.content : item.output ?? item.arguments ?? item));
  }
  out.total = Object.values(out).reduce((s, v) => s + v, 0);
  out.inputItems = (body.input ?? []).length;
  out.cacheFields = { prompt_cache_key: body.prompt_cache_key !== undefined, store: body.store ?? null, previous_response_id: body.previous_response_id ?? null };
  return out;
}

function responsesPrefix(previous, next) {
  const a = previous.input ?? [];
  const b = next.input ?? [];
  let shared = 0;
  while (shared < a.length && JSON.stringify(a[shared]) === JSON.stringify(b[shared])) shared += 1;
  return { sameInstructions: previous.instructions === next.instructions, sameTools: JSON.stringify(previous.tools) === JSON.stringify(next.tools), sharedItems: shared, previousItems: a.length, fullPrefix: shared === a.length };
}

// --- agy: lo que la migración escribe (sin CLI) ------------------------------------------------------------------------

// Mismo texto que `toolAsText` de nativeWriters.ts (argumentos a 200 caracteres y salida a 600).
const AGY_TOOL_ARGS_MAX = 200;
const AGY_TOOL_OUTPUT_MAX = 600;
function agyHistoryTokens(neutral) {
  let tokens = 0;
  for (const item of neutral.items) {
    if (item.kind !== 'tool') { tokens += textTokens(item.text); continue; }
    tokens += textTokens(`[herramienta ${item.name}: ${JSON.stringify(item.input).slice(0, AGY_TOOL_ARGS_MAX)} → ${item.output.trim().slice(0, AGY_TOOL_OUTPUT_MAX)}]`);
  }
  return tokens;
}

function neutralTokens(neutral) {
  const out = { user: 0, assistant: 0, toolArgs: 0, toolOutput: 0 };
  for (const item of neutral.items) {
    if (item.kind === 'tool') { out.toolArgs += textTokens(JSON.stringify(item.input)); out.toolOutput += textTokens(item.output); } else out[item.kind] += textTokens(item.text);
  }
  out.total = out.user + out.assistant + out.toolArgs + out.toolOutput;
  return out;
}

// --- Alternativas sobre la petición de Claude ---------------------------------------------------------------------------

// Índices de los mensajes de usuario que abren una vuelta (texto del usuario, no un tool_result).
function vueltaStarts(messages) {
  return messages.flatMap((m, i) => {
    const blocks = typeof m.content === 'string' ? [{ type: 'text' }] : m.content;
    return m.role === 'user' && blocks.some((b) => b.type === 'text') && !blocks.some((b) => b.type === 'tool_result') ? [i] : [];
  });
}

// Con `keepChars` 0 la salida se sustituye por un aviso; si no, se dejan sus primeros `keepChars` caracteres.
function trimmedBlock(block, keepChars) {
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return null;
  if (block.type === 'image') return { type: 'text', text: '[imagen retirada]' };
  if (block.type !== 'tool_result') return block;
  const text = Array.isArray(block.content) ? block.content.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : String(block.content ?? '');
  const notice = `[salida recortada: ${text.length} caracteres]`;
  if (keepChars === 0) return { ...block, content: notice };
  if (text.length <= keepChars) return { ...block, content: text };
  return { ...block, content: `${text.slice(0, keepChars)} ${notice}` };
}

// (c) Diálogo entero; fuera el pensamiento, las imágenes y las salidas de herramientas salvo en las últimas vueltas.
function trimOld(body, keep, keepChars) {
  const starts = vueltaStarts(body.messages);
  const cut = starts.length > keep ? starts[starts.length - keep] : 0;
  const messages = body.messages.map((m, i) => (i >= cut || typeof m.content === 'string' ? m : { ...m, content: m.content.map((b) => trimmedBlock(b, keepChars)).filter((b) => b !== null) }));
  return { ...body, messages };
}

// (d) Resumen de lo antiguo + las últimas N vueltas enteras que caben en el presupuesto del historial.
function summaryPlusRecent(body, budget) {
  const starts = vueltaStarts(body.messages);
  const total = claudeBreakdown(body).historyTotal;
  let n = 0;
  let recent = 0;
  for (let k = starts.length - 1; k >= 0; k -= 1) {
    const end = k + 1 < starts.length ? starts[k + 1] : body.messages.length;
    const size = claudeBreakdown({ messages: body.messages.slice(starts[k], end) }).historyTotal;
    if (recent + size > budget - SUMMARY_TOKENS) break;
    recent += size;
    n += 1;
  }
  return { budget, recentVueltas: n, totalVueltas: starts.length, historyTokens: SUMMARY_TOKENS + recent, summaryInputTokens: total - recent };
}

// --- Medida por tamaño --------------------------------------------------------------------------------------------------

async function measureSize(label, targetTokens, guard) {
  const root = mkdtempSync(join(tmpdir(), `mage-migration-cost-${label}-`));
  const cwd = join(root, 'proyecto');
  mkdirSync(cwd, { recursive: true });
  const sessionId = randomUUID();
  const lines = syntheticClaudeLines({ targetTokens, sessionId, cwd });
  const fake = await fakeMessages();
  try {
    stage = `${label}/claude-destino`;
    const dest = join(root, 'cuenta-destino');
    writeClaudeTranscript(dest, cwd, sessionId, lines);
    const destTurns = await runClaude({ cfg: dest, cwd, sessionId, prompts: ['ECO uno', 'ECO dos', '/compact', 'ECO tras compactar'], fake, guard });
    stage = `${label}/claude-origen`;
    const origin = join(root, 'cuenta-origen');
    writeClaudeTranscript(origin, cwd, sessionId, lines);
    const originTurns = await runClaude({ cfg: origin, cwd, sessionId, prompts: ['ECO uno'], fake, guard });
    const neutral = writers.neutralFromLines(lines, { cwd, title: `coste ${label}` });
    stage = `${label}/codex`;
    const codexTurns = await runCodex({ neutral, guard });
    const dump = option('dump');
    if (dump !== undefined) writeFileSync(join(dump, `bodies-${label}.json`), JSON.stringify({ claude: destTurns, claudeOrigin: originTurns, codex: codexTurns }, null, 1));
    return summarize({ label, targetTokens, lines, destTurns, originTurns, neutral, codexTurns });
  } finally {
    fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

function summarizeClaude(destTurns, originTurns) {
  const [first, second, compact, afterCompact] = destTurns.map((t) => mainRequest(t.requests));
  const marks = cacheMarks(first.body);
  const lastMark = marks.filter((m) => m.message !== undefined).at(-1);
  const cachedPrefix = lastMark === undefined ? 0 : claudeBreakdown({ ...first.body, messages: first.body.messages.slice(0, lastMark.message + 1) }).total;
  const originFirst = mainRequest(originTurns[0].requests);
  return {
    model: first.body.model, betas: first.betas, requestsPerPrompt: destTurns.map((t) => ({ prompt: t.prompt, requests: t.requests.length, result: t.result })),
    firstTurn: claudeBreakdown(first.body), cacheMarks: marks, cachedPrefixTokens: cachedPrefix,
    secondTurn: { ...claudeBreakdown(second.body), prefix: prefixOf(first.body, second.body) },
    accountsDiffer: differingKeys(first.body, originFirst.body), originEqualsDestMessages: JSON.stringify(stripCacheControl(first.body.messages)) === JSON.stringify(stripCacheControl(originFirst.body.messages)),
    compaction: compact === null ? null : { input: claudeBreakdown(compact.body), lastUserText: lastUserText(compact.body).slice(0, 160) },
    afterCompaction: afterCompact === null ? null : claudeBreakdown(afterCompact.body),
    alternatives: { trimmed: claudeBreakdown(trimOld(first.body, KEEP_RECENT_VUELTAS, 0)), truncated: claudeBreakdown(trimOld(first.body, KEEP_RECENT_VUELTAS, TRUNCATED_OUTPUT_CHARS)), summaries: HISTORY_BUDGETS.map((b) => summaryPlusRecent(first.body, b)) },
  };
}

function lastUserText(body) {
  const last = [...body.messages].reverse().find((m) => m.role === 'user');
  if (last === undefined) return '';
  return typeof last.content === 'string' ? last.content : last.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
}

function summarizeCodex(codexTurns) {
  const main = codexTurns.map((t) => ({ prompt: t.prompt, error: t.error ?? null, requests: t.requests.length, body: [...t.requests].sort((a, b) => (b.body.input?.length ?? 0) - (a.body.input?.length ?? 0))[0]?.body ?? null }));
  const [first, second, compact, after] = main;
  return {
    model: first.body?.model ?? null, requestsPerPrompt: main.map((t) => ({ prompt: t.prompt, requests: t.requests, error: t.error })),
    firstTurn: first.body === null ? null : responsesBreakdown(first.body),
    secondTurn: second.body === null ? null : { ...responsesBreakdown(second.body), prefix: responsesPrefix(first.body, second.body) },
    compaction: compact.body === null ? null : responsesBreakdown(compact.body), afterCompaction: after.body === null ? null : responsesBreakdown(after.body),
  };
}

function summarize({ label, targetTokens, lines, destTurns, originTurns, neutral, codexTurns }) {
  const source = messageBreakdown(lines.map((l) => l.message));
  return {
    label, targetTokens, transcriptLines: lines.length, sourceHistory: source,
    claude: summarizeClaude(destTurns, originTurns),
    neutral: neutralTokens(neutral), neutralItems: neutral.items.length,
    codex: summarizeCodex(codexTurns),
    agy: { historyTokens: agyHistoryTokens(neutral) },
  };
}

// --- Principal ----------------------------------------------------------------------------------------------------------

const option = (name) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const wanted = (option('sizes') ?? Object.keys(SIZES).join(',')).split(',');
const guard = await refusingProxy();
const results = { versions: { claude: spawnSync(CLAUDE, ['--version'], { encoding: 'utf8' }).stdout.trim(), codex: spawnSync(CODEX, ['--version'], { encoding: 'utf8' }).stdout.trim() }, sizes: [], egress };
let exitCode = 0;
try {
  for (const label of wanted) {
    if (!(label in SIZES)) throw new Error(`Tamaño desconocido: ${label}`);
    results.sizes.push(await measureSize(label, SIZES[label], guard));
  }
} catch (error) {
  results.error = String(error?.stack ?? error);
  exitCode = egress.length > 0 ? 2 : 1;
} finally {
  guard.close();
  rmSync(workdir, { recursive: true, force: true });
}
const out = option('out');
if (out !== undefined) writeFileSync(out, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, (key, value) => (key === 'cacheMarks' && Array.isArray(value) ? value.map((m) => `${m.at}:${m.ttl}`) : value), 2));
process.exit(exitCode);
