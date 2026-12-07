// Guarda común de red para los spikes que lanzan `codex app-server` (o cualquier CLI que pueda salir a Internet por su
// cuenta). Tres piezas que se usan juntas:
//   1. `codexOfflineArgs`: apaga lo que el CLI busca fuera al arrancar (la sincronización de plugins va a github.com,
//      medido en 0.164.0) y desvía el proveedor `openai` integrado a un servidor de loopback (`OPENAI_BASE_URL` no basta:
//      lo desvía la clave `openai_base_url`). Rechaza cualquier URL que no sea de loopback.
//   2. `guardedEnv` + `startEgressGuard`: el entorno del hijo manda todo su tráfico a un proxy local que NUNCA reenvía
//      (anota solo el host y contesta 403), y `watch` sondea las conexiones TCP del árbol del hijo con una dirección que
//      no sea de loopback (solo Windows: `netstat`; en otros sistemas solo actúa el proxy).
//   3. Cualquier intento de salida PARA la prueba: por defecto mata a los hijos vigilados, borra lo registrado con
//      `cleanOnTrip` y sale con código 2. Un spike que quiera cortar de otra forma pasa su `onAttempt`.
// Los spikes que SALEN a propósito (turnos reales, login, `--key`) no usan esta guarda y lo dicen en su cabecera.
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { listenLoopback } from './loopbackListen.mjs';

// Lo que 0.164.0 sincroniza o consulta fuera al arrancar; ninguna de estas banderas toca el proveedor ni el resume.
export const OFFLINE_FEATURES = ['plugins', 'remote_plugin', 'plugin_sharing', 'apps', 'in_app_updates', 'skill_mcp_dependency_install'];

const NETSTAT_EVERY_MS = 250;
const TREE_EVERY_MS = 1000;
const EXEC_BUFFER_BYTES = 16 * 1024 * 1024;
const FORBIDDEN_STATUS = 403;
const REFUSED_STATUS = 400;
const TRIP_EXIT_CODE = 2;
const LOCAL_HOSTS = new Set(['localhost', '::1', '[::1]', '0.0.0.0', '[::]', '*']);
const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const NO_PROXY = '127.0.0.1,localhost,::1';
const PROXY_VARIABLES = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'];

// Una dirección de loopback (o la comodín de un socket que escucha): nada de esto sale de la máquina.
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  return LOCAL_HOSTS.has(host) || LOOPBACK_V4.test(host);
}

// Conexiones TCP de los PID dados con una dirección remota que no es de loopback, de la salida de `netstat -ano -p TCP`.
export function remoteConnections(netstatText, pids) {
  const remote = [];
  for (const line of netstatText.split('\n')) {
    const cols = line.trim().split(/\s+/);
    if (cols.length < 5 || cols[0] !== 'TCP' || !pids.has(Number(cols[4]))) continue;
    const host = cols[2].slice(0, cols[2].lastIndexOf(':'));
    if (!isLoopbackHost(host)) remote.push(`${cols[2]} ${cols[3]}`);
  }
  return remote;
}

// El PID raíz y todos sus descendientes, de filas `{ pid, parent }` (que pueden traer ciclos o procesos ajenos).
export function descendantPids(rows, rootPid) {
  const found = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (found.has(row.parent) && !found.has(row.pid)) { found.add(row.pid); grew = true; }
    }
  }
  return found;
}

function assertLoopbackUrl(url, name) {
  let host;
  try { host = new URL(url).hostname; } catch { throw new Error(`${name} no es una URL: ${JSON.stringify(url)}`); }
  if (!isLoopbackHost(host)) throw new Error(`${name} fuera de loopback: ${JSON.stringify(url)}`);
}

// Banderas `-c` para `codex app-server`. `chatgptBaseUrl` solo hace falta si el caso usa el login de suscripción.
export function codexOfflineArgs({ openaiBaseUrl, chatgptBaseUrl }) {
  assertLoopbackUrl(openaiBaseUrl, 'openaiBaseUrl');
  const overrides = [`openai_base_url="${openaiBaseUrl}"`, 'check_for_update_on_startup=false', 'analytics.enabled=false',
    ...OFFLINE_FEATURES.map((name) => `features.${name}=false`)];
  if (chatgptBaseUrl !== undefined) {
    assertLoopbackUrl(chatgptBaseUrl, 'chatgptBaseUrl');
    overrides.push(`chatgpt_base_url="${chatgptBaseUrl}"`);
  }
  return overrides.flatMap((override) => ['-c', override]);
}

// El entorno del hijo con todo su tráfico saliente por el proxy de la guarda (y solo loopback sin proxy). El CLI de Claude
// abre por su cuenta una conexión a api.anthropic.com al arrancar aunque `ANTHROPIC_BASE_URL` sea de loopback (medido en
// 2.1.333, cortado por la guarda): `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` la quita.
export function guardedEnv(env, proxyPort) {
  const proxy = `http://127.0.0.1:${proxyPort}`;
  return { ...env, ...Object.fromEntries(PROXY_VARIABLES.map((name) => [name, proxy])), NO_PROXY, no_proxy: NO_PROXY, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
}

// El binario de Codex: `MAGE_SPIKE_CODEX`, la instalación de Windows o el `codex` del PATH.
export function codexBinary(env = process.env, platform = process.platform) {
  if (env.MAGE_SPIKE_CODEX !== undefined) return env.MAGE_SPIKE_CODEX;
  if (platform !== 'win32') return 'codex';
  return win32.join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return '(sin host)'; }
}

function killTree(child) {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

// Proxy que nunca reenvía: anota el destino (solo host y puerto, nunca la ruta ni el cuerpo) y rechaza con 403.
async function listenRefusingProxy(record) {
  const server = createServer((req, res) => { record(`HTTP ${req.method} ${hostOf(req.url)}`); res.writeHead(FORBIDDEN_STATUS); res.end(); });
  server.on('connect', (req, socket) => { record(`CONNECT ${req.url}`); socket.end(`HTTP/1.1 ${FORBIDDEN_STATUS} Forbidden\r\n\r\n`); });
  server.on('upgrade', (req, socket) => { record(`UPGRADE ${hostOf(req.url)}`); socket.destroy(); });
  const port = await listenLoopback(server);
  return { port, close: () => { server.closeAllConnections(); server.close(); } };
}

function run(file, args) {
  return new Promise((done) => {
    execFile(file, args, { windowsHide: true, maxBuffer: EXEC_BUFFER_BYTES }, (error, stdout) => done(error === null ? stdout : null));
  });
}

async function processRows() {
  const script = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId)" }';
  const text = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script]);
  if (text === null) return null;
  return text.split('\n').map((line) => line.trim().split(' ').map(Number)).filter((cols) => cols.length === 2 && cols.every(Number.isInteger)).map(([pid, parent]) => ({ pid, parent }));
}

// Sondea las conexiones del árbol de procesos del hijo hasta que se pare el sondeo que devuelve.
function pollTree(rootPid, onRemote) {
  let stopped = false;
  let pids = new Set([rootPid]);
  const refreshTree = async () => {
    const rows = await processRows();
    if (rows !== null) pids = descendantPids(rows, rootPid);
    if (!stopped) setTimeout(refreshTree, TREE_EVERY_MS);
  };
  const tick = async () => {
    const text = await run('netstat', ['-ano', '-p', 'TCP']);
    if (stopped) return;
    if (text !== null) for (const remote of remoteConnections(text, pids)) onRemote(`TCP ${remote}`);
    setTimeout(tick, NETSTAT_EVERY_MS);
  };
  refreshTree();
  tick();
  return () => { stopped = true; };
}

function exitOnAttempt(what, guard) {
  guard.killWatched();
  guard.cleanTrip();
  console.error(`✗ PARADO: intento de salida fuera de loopback (${what})`);
  process.exit(TRIP_EXIT_CODE);
}

// `guard.stage` etiqueta los intentos con el caso en curso; `guard.attempts` los acumula.
export async function startEgressGuard({ onAttempt = exitOnAttempt } = {}) {
  const attempts = [];
  const watched = new Map();
  const doomed = [];
  const guard = { stage: 'arranque', attempts, port: 0 };
  const record = (what) => {
    attempts.push(`${guard.stage}: ${what}`);
    onAttempt(attempts[attempts.length - 1], guard);
  };
  const proxy = await listenRefusingProxy(record);
  guard.port = proxy.port;
  guard.env = (env) => guardedEnv(env, proxy.port);
  guard.watch = (child) => {
    const canPoll = process.platform === 'win32' && child.pid !== undefined;
    watched.set(child, canPoll ? pollTree(child.pid, record) : () => {});
  };
  guard.unwatch = (child) => {
    watched.get(child)?.();
    watched.delete(child);
  };
  guard.cleanOnTrip = (...dirs) => { doomed.push(...dirs); };
  guard.killWatched = () => { for (const child of watched.keys()) killTree(child); };
  guard.cleanTrip = () => { for (const dir of doomed) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); };
  guard.assertClean = () => {
    if (attempts.length > 0) throw new Error(`intento de salida fuera de loopback: ${attempts.join('; ')}`);
  };
  guard.close = () => { for (const stop of watched.values()) stop(); proxy.close(); };
  return guard;
}

// Servidor de loopback que anota método y ruta de cada petición y contesta 400: el destino de `openai_base_url` en los
// spikes que no necesitan un modelo falso (reanudar, listar, leer). Un WebSocket que se le pida se rechaza con 404.
export async function startRefusingServer() {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, path: req.url });
    req.resume();
    req.on('end', () => {
      res.writeHead(REFUSED_STATUS, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Mage: medición local, sin modelo', type: 'invalid_request_error' } }));
    });
  });
  server.on('upgrade', (req, socket) => { requests.push({ method: 'UPGRADE', path: req.url }); socket.end('HTTP/1.1 404 Not Found\r\n\r\n'); });
  const port = await listenLoopback(server);
  const base = `http://127.0.0.1:${port}`;
  return { base, url: `${base}/v1`, requests, close: () => { server.closeAllConnections(); server.close(); } };
}
