// Mage — Spike del protocolo ACP de agy (`agy acp`): re-mide en segundos el contrato sobre el que se apoya
// `src/main/engine/acpProtocol.ts`. Medido en agy 1.5.19 (protocolVersion 1); el binario manda, esto lo comprueba.
//
// Sin argumentos: SOLO mediciones sin turno (no gasta ni una peticion al modelo): `initialize`, `session/new`,
// `session/set_mode` con cada modo (y uno invalido), `session/set_model` con un id con sufijo de esfuerzo,
// `session/list` y `session/close`.
//   node spike/agy-acp-spike.mjs            # sin turnos
//   node spike/agy-acp-spike.mjs --turns    # ademas, 2 turnos reales (imagen + uso por turno; consume suscripcion, poco)
//
// Lanza `agy acp` UNA vez, con el entorno saneado por `scrubAgentEnv` de produccion y el USERPROFILE real (la cuenta
// de agy del usuario), en una carpeta de trabajo vacia bajo `os.tmpdir()`. Lo para por su PID (`killProcessTree`),
// nunca por nombre. Efecto lateral conocido: `session/new` deja una sesion en el almacen de conversaciones de agy;
// `session/close` no la borra.
//
// Salida: una linea por hallazgo (OK / INFO / WARN / FAIL), redactada (sin correos, tokens, ids de sesion ni el nombre
// de usuario). Codigo: 0 si respondieron `initialize` y `session/new`; 2 si no hay agy; 3 si agy pide autenticacion o
// no responde. NO es codigo de produccion. Identificadores en ingles, comentarios en castellano.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { linguiCatalogPlugin } from '../scripts/lib/linguiEsbuildPlugin.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repoRoot, 'package.json')).resolve('vite/package.json'))('esbuild');

const WITH_TURNS = process.argv.includes('--turns');
const MAX_TURNS = 2;
const RPC_TIMEOUT_MS = 60_000;
const TURN_TIMEOUT_MS = 240_000;
const PREVIEW_CHARS = 240;
const EXIT_WAIT_MS = 5_000;
const RM_RETRIES = 5;
const RM_RETRY_DELAY_MS = 200;
const PROTOCOL_VERSION = 1;
const MODES = ['plan', 'accept-edits', 'auto', 'bypassPermissions', 'default'];
const CLIENT_CAPABILITIES = { fs: { readTextFile: false, writeTextFile: false }, terminal: false };
const NAMES = [userInfo().username, (process.env.TEMP ?? '').split(/[\\/]/)[2] ?? ''].filter((name) => name.length > 2);

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const USER_RE = NAMES.length > 0 ? new RegExp(NAMES.map(escapeRe).join('|'), 'gi') : null;
const clip = (text) => (text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text);
const errText = (err) => (err instanceof Error ? err.message : String(err));

// Los patrones llevan una clase de una letra para que la busqueda de secretos no se detecte a si misma.
function redact(text, sessionIds) {
  const clean = text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<correo>')
    .replace(/e[y]J[A-Za-z0-9_-]{10,}[A-Za-z0-9._-]*/g, '<jwt>')
    .replace(/y[a]29\.[A-Za-z0-9._-]+/g, '<token>')
    .replace(/s[k]-[A-Za-z0-9_-]{8,}/g, '<clave>')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer <token>');
  const named = USER_RE === null ? clean : clean.replace(USER_RE, '<usuario>');
  return [...sessionIds].reduce((acc, id) => acc.split(id).join('<sesion>'), named);
}

const sessionIds = new Set();
const out = (tag, message) => console.log(`${tag} ${redact(message, sessionIds)}`);
const show = (value) => clip(JSON.stringify(value) ?? 'undefined');

// `scrubAgentEnv`, el resolutor de agy y `killProcessTree` de produccion, compilados como en codex-skills-spike.mjs.
async function loadRepo() {
  const buildDir = mkdtempSync(join(tmpdir(), 'mage-agy-acp-build-'));
  const outfile = join(buildDir, 'repo.mjs');
  const contents = [
    "export { scrubAgentEnv } from './src/main/os/agentEnv.ts';",
    "export { agyResolverDeps, findAgyBinary } from './src/main/os/agyBinaryResolver.ts';",
    "export { killProcessTree, defaultKillTreeDeps } from './src/main/os/processTree.ts';",
  ].join('\n');
  try {
    await esbuild.build({
      stdin: { contents, resolveDir: repoRoot, loader: 'ts' },
      bundle: true, format: 'esm', platform: 'node', outfile, alias: { '@shared': join(repoRoot, 'src', 'shared') },
      external: ['node:*'], plugins: [linguiCatalogPlugin(repoRoot)], logLevel: 'error',
    });
    return await import(pathToFileURL(outfile).href);
  } finally {
    rmSync(buildDir, { recursive: true, force: true });
  }
}

// Cliente JSON-RPC minimo sobre el stdio del hijo. Las peticiones del servidor (permisos) se DENIEGAN: ninguna
// herramienta deberia pedirse en estas mediciones.
function createClient(child) {
  const pending = new Map();
  const updates = [];
  let nextId = 1;
  let buffer = '';
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const onServerRequest = (message) => {
    const deny = (message.params?.options ?? []).find((option) => option.kind === 'reject_once');
    if (message.method === 'session/request_permission' && deny !== undefined) {
      send({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'selected', optionId: deny.optionId } } });
      out('WARN', `agy pidio un permiso (${message.params?.toolCall?.kind ?? '?'}): denegado`);
      return;
    }
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } });
  };
  const onLine = (line) => {
    let message;
    try { message = JSON.parse(line); } catch { out('WARN', `linea que no es JSON: ${clip(line)}`); return; }
    if (message.method === 'session/update') updates.push(message.params?.update ?? {});
    else if (message.method !== undefined && message.id !== undefined) onServerRequest(message);
    else if (message.id !== undefined) { pending.get(message.id)?.(message); pending.delete(message.id); }
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line.length > 0) onLine(line);
    }
  });
  const request = (method, params, timeoutMs = RPC_TIMEOUT_MS) => new Promise((resolveRequest) => {
    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); resolveRequest({ timeout: true }); }, timeoutMs);
    pending.set(id, (message) => { clearTimeout(timer); resolveRequest(message); });
    send({ jsonrpc: '2.0', id, method, params });
  });
  return { request, updates };
}

const verdict = (reply) => {
  if (reply.timeout === true) return 'TIMEOUT';
  return reply.error === undefined ? `ok ${show(reply.result)}` : `error ${show(reply.error)}`;
};
const idsOf = (list, key) => (Array.isArray(list) ? list.map((item) => item?.[key]) : []);

// PNG 8x8 rojo opaco, construido aqui para no depender de ningun fichero.
function redPng() {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(8, 0); header.writeUInt32BE(8, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(8).fill([255, 0, 0]).flat())]);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(8).fill(row)))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

async function measureInitialize(client) {
  const reply = await client.request('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: CLIENT_CAPABILITIES });
  if (reply.timeout === true || reply.error !== undefined) { out('FAIL', `initialize: ${verdict(reply)}`); return false; }
  const { protocolVersion, agentInfo, agentCapabilities } = reply.result ?? {};
  out('OK', `initialize: agentInfo=${show(agentInfo)} protocolVersion=${protocolVersion} promptCapabilities=${show(agentCapabilities?.promptCapabilities)}`);
  if (protocolVersion !== PROTOCOL_VERSION) out('WARN', `protocolVersion ${protocolVersion}: Mage solo conoce la ${PROTOCOL_VERSION}`);
  return true;
}

async function measureSession(client, cwd) {
  const reply = await client.request('session/new', { cwd, mcpServers: [] });
  if (reply.timeout === true || reply.error !== undefined) { out('FAIL', `session/new: ${verdict(reply)} (¿agy pide iniciar sesion?)`); return null; }
  const { sessionId, models, modes, configOptions } = reply.result;
  sessionIds.add(sessionId);
  const levels = (configOptions ?? []).find((option) => option.id === 'thought_level')?.options;
  out('OK', `session/new: modos=${show(idsOf(modes?.availableModes, 'id'))} actual=${modes?.currentModeId}`);
  out('OK', `session/new: modelos=${show(idsOf(models?.availableModels, 'modelId'))} actual=${models?.currentModelId}`);
  out('OK', `session/new: thought_level=${show(idsOf(levels, 'value'))}`);
  return { sessionId, modelIds: idsOf(models?.availableModels, 'modelId') };
}

async function measureSettings(client, session) {
  for (const modeId of MODES) out('INFO', `set_mode ${modeId}: ${verdict(await client.request('session/set_mode', { sessionId: session.sessionId, modeId }))}`);
  const modelId = session.modelIds.find((id) => id?.endsWith('-low')) ?? session.modelIds[0];
  if (modelId === undefined) { out('WARN', 'set_model: agy no ofrecio ningun modelo'); return; }
  out('INFO', `set_model ${modelId}: ${verdict(await client.request('session/set_model', { sessionId: session.sessionId, modelId }))}`);
}

async function measureLifecycle(client, session) {
  const count = (reply) => (Array.isArray(reply.result?.sessions) ? reply.result.sessions.length : 'sin lista');
  out('INFO', `session/list: ${count(await client.request('session/list', {}))} sesiones`);
  out('INFO', `session/close: ${verdict(await client.request('session/close', { sessionId: session.sessionId }))}`);
}

// Dos turnos REALES (solo con --turns): una imagen (¿la acepta como bloque?) y un segundo turno (el uso es POR TURNO).
async function measureTurns(client, session) {
  const prompts = [
    [{ type: 'image', mimeType: 'image/png', data: redPng() }, { type: 'text', text: '¿De qué color es la imagen? Una palabra.' }],
    [{ type: 'text', text: 'Responde solo con la palabra: ok' }],
  ];
  for (const [index, prompt] of prompts.slice(0, MAX_TURNS).entries()) {
    client.updates.length = 0;
    const reply = await client.request('session/prompt', { sessionId: session.sessionId, prompt }, TURN_TIMEOUT_MS);
    const text = client.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').map((u) => u.content?.text ?? '').join('');
    out('INFO', `turno ${index + 1}: ${verdict(reply)} texto=${show(text)}`);
  }
}

async function main() {
  const repo = await loadRepo();
  const bin = repo.findAgyBinary(repo.agyResolverDeps(false)); // un spike corre sin empaquetar: vale MAGE_AGY_BIN
  if (bin === null) { out('FAIL', 'agy no esta instalado'); return 2; }
  const cwd = mkdtempSync(join(tmpdir(), 'mage-agy-acp-spike-'));
  const child = spawn(bin, ['acp'], { cwd, env: repo.scrubAgentEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stderr.on('data', () => {});
  const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
  try {
    const version = spawn(bin, ['--version'], { env: repo.scrubAgentEnv(process.env), windowsHide: true });
    version.stdout.on('data', (data) => out('INFO', `agy --version: ${String(data).trim()}`));
    const client = createClient(child);
    if (!(await measureInitialize(client))) return 3;
    const session = await measureSession(client, cwd);
    if (session === null) return 3;
    await measureSettings(client, session);
    if (WITH_TURNS) await measureTurns(client, session);
    await measureLifecycle(client, session);
    return 0;
  } finally {
    repo.killProcessTree(child, repo.defaultKillTreeDeps());
    // En Windows la carpeta no se puede borrar mientras el hijo la tiene de cwd: se espera a que salga.
    await Promise.race([exited, new Promise((resolveWait) => setTimeout(resolveWait, EXIT_WAIT_MS))]);
    rmSync(cwd, { recursive: true, force: true, maxRetries: RM_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
  }
}

main().then((code) => { out('INFO', `fin (${code})`); process.exitCode = code; }, (err) => { out('FAIL', errText(err)); process.exitCode = 1; });
