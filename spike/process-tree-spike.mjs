// Spike: ¿quedan huérfanos los procesos de un CLI de Claude (y los de sus MCP) al cerrar su sesión o al salir Mage?
// Un «Mage falso» (este fichero con `--role fake-mage`, lanzado con el Electron del repo como Node para tener la misma
// libuv que Mage) lanza el `claude` REAL con los argumentos de Mage, config dir temporal, clave falsa y el servidor
// Messages FALSO (scripts/fake-anthropic-messages.mjs), más un MCP stdio FALSO (`--role fake-mcp`) que no sale al
// cerrarse su stdin y lanza a su vez un nieto que nunca termina (lo que hace un MCP que abre un navegador).
//   node spike/process-tree-spike.mjs [--out <fichero>] [--only A,B0,C]
// Casos (cada uno con un árbol nuevo):
//   A    cierre de sesión: stdin.end + `taskkill /PID <claude> /T /F` asíncrono, y el Mage falso sigue vivo.
//   B0/B100/B300  salida de Mage: lo mismo y `process.exit(0)` a los 0, 100 y 300 ms.
//   C    Mage muere de golpe: se mata solo al Mage falso (`/F`, sin `/T`).
//   D    el CLI muere de golpe: se mata solo a `claude` (`/F`, sin `/T`).
//   E    control: el Mage falso solo cierra el stdin del CLI y espera.
// Superviviente: proceso del árbol apuntado (CLI, MCP, nieto y lo que cuelgue del CLI) que sigue vivo, con la misma
// hora de creación, SURVIVOR_WAIT_MS después de la acción. Al acabar cada caso se matan por PID los supervivientes.
// Medido con Claude Code 2.1.337 en Windows 11. Turnos REALES: 0 (clave falsa, servidor local; si el CLI no arranca
// el MCP sin mensaje se le manda uno al servidor falso). Solo Windows: en macOS/Linux sale con 2 sin medir.
// Sale con 0 si cada caso da lo esperado (EXPECTED_SURVIVORS) y con 1 si no; el JSON va a --out (por defecto, al temporal).
// Resultado (2026-12-09): 0 supervivientes en todos los casos, también C y D: no hay huérfanos.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), '..');
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};

const TREE_TIMEOUT_MS = 20_000;
const MESSAGE_AFTER_MS = 8_000;
const SURVIVOR_WAIT_MS = 3_000;
const POLL_MS = 250;
const FAKE_KEY = 'sk-ant-spike-fake-key';
const CLI_ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--permission-prompt-tool', 'stdio', '--include-partial-messages'];
// Lo esperado por caso: cuántos supervivientes de cada papel (lo que no figura, 0).
const EXPECTED_SURVIVORS = { A: {}, B0: {}, B100: {}, B300: {}, C: {}, D: {}, E: {} };
const CASES = Object.keys(EXPECTED_SURVIVORS);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Papel: MCP falso ----------
function runFakeMcp() {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(()=>{},1e9)'], { stdio: 'ignore', windowsHide: true });
  fs.writeFileSync(option('pidfile'), JSON.stringify({ mcp: process.pid, nieto: grandchild.pid }));
  // No sale al cerrarse stdin: es el MCP que el CLI no consigue terminar por las buenas.
  setInterval(() => {}, 1e9);
  const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id === undefined) return;
    if (msg.method === 'initialize') {
      reply(msg.id, { protocolVersion: msg.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'spike-tree', version: '0' } });
    } else if (msg.method === 'tools/list') {
      reply(msg.id, { tools: [] });
    } else {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no' } })}\n`);
    }
  });
}

// ---------- Papel: Mage falso ----------
function runFakeMage() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const key of Object.keys(env)) if (/^(ANTHROPIC_|CLAUDE_CODE_OAUTH)/.test(key)) delete env[key];
  Object.assign(env, {
    CLAUDE_CONFIG_DIR: option('cfg'), ANTHROPIC_API_KEY: FAKE_KEY, ANTHROPIC_BASE_URL: option('base'),
    DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  });
  const cli = spawn(option('claude'), [...CLI_ARGS, '--mcp-config', option('mcp'), '--strict-mcp-config'],
    { cwd: option('cwd'), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  cli.stdout.on('data', () => {});
  cli.stderr.on('data', () => {});
  cli.on('error', (err) => say({ error: err.message }));
  say({ claude: cli.pid });
  const killTreeAsync = () => {
    try { cli.stdin.end(); } catch { /* ya cerrado */ }
    spawn('taskkill', ['/PID', String(cli.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  };
  const commands = {
    send: () => cli.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'ECO hola' }] } })}\n`),
    stop: () => killTreeAsync(),
    quit: (ms) => { killTreeAsync(); exitAfter(ms); },
    'close-stdin': () => cli.stdin.end(),
  };
  readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const [name, arg] = line.trim().split(' ');
    commands[name]?.(Number(arg ?? 0));
    say({ done: name });
  });
}

function exitAfter(ms) {
  if (ms === 0) process.exit(0);
  setTimeout(() => process.exit(0), ms);
}

function say(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

// ---------- Orquestador ----------
// Foto de todos los procesos: pid → { ppid, name, created }.
function snapshot() {
  const cmd = "Get-CimInstance Win32_Process | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.ProcessId,$_.ParentProcessId,$_.CreationDate.ToFileTimeUtc(),$_.Name }";
  const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true });
  if (out.status !== 0) throw new Error(`No se pudo listar los procesos: ${out.stderr}`);
  const map = new Map();
  for (const line of out.stdout.split(/\r?\n/)) {
    const [pid, ppid, created, name] = line.split('|');
    if (name !== undefined) map.set(Number(pid), { ppid: Number(ppid), created, name });
  }
  return map;
}

// El árbol del CLI: él y todo lo que cuelga de él (con el padre creado antes que el hijo, contra un pid reutilizado).
function treeOf(rootPid, procs) {
  const found = new Map();
  const root = procs.get(rootPid);
  if (root === undefined) return found;
  found.set(rootPid, root);
  for (let grew = true; grew;) {
    grew = false;
    for (const [pid, p] of procs) {
      const parent = found.get(p.ppid);
      if (found.has(pid) || parent === undefined || p.created < parent.created) continue;
      found.set(pid, p);
      grew = true;
    }
  }
  return found;
}

function roleOf(pid, ids) {
  if (pid === ids.claude) return 'CLI';
  if (pid === ids.mcp) return 'MCP';
  if (pid === ids.nieto) return 'nieto';
  return 'otro';
}

function startFakeMage(ctx) {
  const electron = createRequire(path.join(repo, 'package.json'))('electron');
  const child = spawn(electron, [self, '--role', 'fake-mage', '--claude', ctx.claude, '--cfg', ctx.cfg, '--cwd', ctx.cwd,
    '--base', ctx.base, '--mcp', ctx.mcpConfig],
  { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const lines = [];
  readline.createInterface({ input: child.stdout }).on('line', (l) => { try { lines.push(JSON.parse(l)); } catch { /* ruido */ } });
  return { child, lines, send: (cmd) => child.stdin.write(`${cmd}\n`) };
}

async function waitFor(predicate, timeoutMs) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = predicate();
    if (value) return value;
    await sleep(POLL_MS);
  }
  return undefined;
}

async function waitForTree(mage, pidfile) {
  const claudeLine = await waitFor(() => mage.lines.find((l) => l.claude !== undefined || l.error !== undefined), TREE_TIMEOUT_MS);
  if (claudeLine?.claude === undefined) throw new Error(`El Mage falso no lanzó el CLI: ${JSON.stringify(claudeLine)}`);
  const readPids = () => (fs.existsSync(pidfile) ? JSON.parse(fs.readFileSync(pidfile, 'utf8')) : undefined);
  let pids = await waitFor(readPids, MESSAGE_AFTER_MS);
  let messageSent = false;
  if (pids === undefined) {
    mage.send('send');
    messageSent = true;
    pids = await waitFor(readPids, TREE_TIMEOUT_MS - MESSAGE_AFTER_MS);
  }
  if (pids === undefined) throw new Error('El CLI no arrancó el MCP falso');
  // El nieto tarda un poco en aparecer en la tabla de procesos tras lanzarse.
  const ids = { claude: claudeLine.claude, ...pids };
  const procs = await waitFor(() => { const p = snapshot(); return p.has(ids.nieto) ? p : undefined; }, TREE_TIMEOUT_MS);
  if (procs === undefined) throw new Error(`El nieto ${ids.nieto} no aparece`);
  const tree = treeOf(ids.claude, procs);
  for (const pid of [ids.mcp, ids.nieto]) if (!tree.has(pid) && procs.has(pid)) tree.set(pid, procs.get(pid));
  return { ids, tree, messageSent };
}

const ACTIONS = {
  A: (m) => m.send('stop'),
  B0: (m) => m.send('quit 0'),
  B100: (m) => m.send('quit 100'),
  B300: (m) => m.send('quit 300'),
  C: (m) => spawnSync('taskkill', ['/PID', String(m.child.pid), '/F'], { windowsHide: true, stdio: 'ignore' }),
  D: (m, ids) => spawnSync('taskkill', ['/PID', String(ids.claude), '/F'], { windowsHide: true, stdio: 'ignore' }),
  E: (m) => m.send('close-stdin'),
};

function killByPid(pid) {
  spawnSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true, stdio: 'ignore' });
}

async function runCase(name, base) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mage-pt-${name}-`));
  const pidfile = path.join(dir, 'mcp-pids.json');
  const mcpConfig = path.join(dir, 'mcp.json');
  fs.writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { spikeTree: { type: 'stdio', command: process.execPath, args: [self, '--role', 'fake-mcp', '--pidfile', pidfile] } } }));
  fs.mkdirSync(path.join(dir, 'cfg'));
  fs.mkdirSync(path.join(dir, 'cwd'));
  const mage = startFakeMage({ ...base, cfg: path.join(dir, 'cfg'), cwd: path.join(dir, 'cwd'), mcpConfig });
  let result;
  try {
    const { ids, tree, messageSent } = await waitForTree(mage, pidfile);
    ACTIONS[name](mage, ids);
    await sleep(SURVIVOR_WAIT_MS);
    const now = snapshot();
    const survivors = [...tree].filter(([pid, p]) => now.get(pid)?.created === p.created)
      .map(([pid, p]) => ({ pid, name: p.name, role: roleOf(pid, ids) }));
    for (const s of survivors) killByPid(s.pid);
    result = { tree: [...tree].map(([pid, p]) => ({ pid, name: p.name, role: roleOf(pid, ids) })), survivors, messageSent };
  } catch (err) {
    result = { error: err instanceof Error ? err.message : String(err) };
  } finally {
    if (mage.child.exitCode === null) killByPid(mage.child.pid);
    await sleep(500);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  return result;
}

function countByRole(survivors) {
  const counts = {};
  for (const s of survivors) counts[s.role] = (counts[s.role] ?? 0) + 1;
  return counts;
}

function matchesExpected(name, result) {
  if (result.error !== undefined) return false;
  const expected = EXPECTED_SURVIVORS[name];
  const actual = countByRole(result.survivors);
  const roles = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  return [...roles].every((role) => (expected[role] ?? 0) === (actual[role] ?? 0));
}

function resolveClaude() {
  const fromEnv = process.env.MAGE_SPIKE_CLAUDE;
  if (fromEnv !== undefined) return fromEnv;
  return path.join(os.homedir(), '.local', 'bin', 'claude.exe');
}

async function main() {
  if (process.platform !== 'win32') {
    console.error('process-tree-spike: solo mide Windows (Job Object de libuv); en este SO no hay medida.');
    process.exit(2);
  }
  const only = option('only')?.split(',') ?? CASES;
  const unknown = only.filter((c) => !CASES.includes(c));
  if (unknown.length > 0) throw new Error(`Casos desconocidos: ${unknown.join(', ')}`);
  const claude = resolveClaude();
  if (!fs.existsSync(claude)) throw new Error(`No está el CLI de Claude en ${claude} (MAGE_SPIKE_CLAUDE para otra ruta)`);
  const version = spawnSync(claude, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-pt-'));
  const { startFakeAnthropic } = await import('../scripts/fake-anthropic-messages.mjs');
  const fake = await startFakeAnthropic({ cwd: work });
  const out = { claudeVersion: version, survivorWaitMs: SURVIVOR_WAIT_MS, cases: {} };
  try {
    for (const name of only) {
      const result = await runCase(name, { claude, base: fake.url });
      out.cases[name] = { ...result, survivorsByRole: countByRole(result.survivors ?? []), expected: matchesExpected(name, result) };
      console.log(`${name}: ${result.error ?? JSON.stringify(out.cases[name].survivorsByRole)}${out.cases[name].expected ? '' : '  <- inesperado'}`);
    }
    out.fakeRequests = fake.requests.length;
  } finally {
    await fake.close();
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const file = option('out') ?? path.join(os.tmpdir(), 'mage-process-tree-spike.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`JSON: ${file}`);
  process.exit(Object.values(out.cases).every((c) => c.expected) ? 0 : 1);
}

const role = option('role');
if (role === 'fake-mcp') runFakeMcp();
else if (role === 'fake-mage') runFakeMage();
else await main();
