// Spike: ¿qué ventana de contexto da el CLI de Claude en `get_context_usage` y de dónde sale?
//
// Contra: el `claude` REAL en stream-json (como lo lanza Mage), SIN turnos: solo `initialize`, `get_context_usage` y,
// opcionalmente, `set_model` seguido de otro `get_context_usage`. Medido con Claude Code 2.1.337. Turnos reales: 0.
// Imprime, por modelo, `{ maxTokens, rawMaxTokens, autocompactSource, autoCompactThreshold, isAutoCompactEnabled, model }`:
// `maxTokens` es la ventana de COMPACTADO (con `CLAUDE_CODE_AUTO_COMPACT_WINDOW` baja a ese valor), no la del modelo.
//
// El entorno del hijo es el del proceso sin ninguna variable `ANTHROPIC_*`, `*_API_KEY` ni `*_AUTH_TOKEN`, y sin
// `CLAUDE_CODE_AUTO_COMPACT_WINDOW`: un CLI que lanza este spike desde su `Bash` la exporta a sus hijos y la medida saldría
// con `autocompactSource: "env"`. Se vuelve a poner con `--env`. Sin `--config-dir` usa un config dir y un HOME
// temporales (que se borran al acabar).
//
// Uso:  node spike/context-window-spike.mjs [--config-dir <dir>] [--models opus,fable,sonnet,haiku] [--switch-to haiku]
//                                           [--env NOMBRE=valor ...] [--out <fichero>]
// Sale con 0 si todos los modelos contestaron y con 1 si alguno no.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLAUDE = process.platform === 'win32' ? 'claude.exe' : 'claude';
const STEP_TIMEOUT_MS = 60_000;
const DEFAULT_MODELS = ['opus', 'fable', 'sonnet', 'haiku'];
const SCRUBBED_VAR = /^ANTHROPIC_|_API_KEY$|_AUTH_TOKEN$|^CLAUDE_CODE_AUTO_COMPACT_WINDOW$/;
const REPORTED_FIELDS = ['maxTokens', 'rawMaxTokens', 'autocompactSource', 'autoCompactThreshold', 'isAutoCompactEnabled', 'model'];

function parseArgs(argv) {
  const value = (flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? null : (argv[at + 1] ?? null);
  };
  const extraEnv = {};
  argv.forEach((arg, at) => {
    if (arg !== '--env') return;
    const pair = argv[at + 1] ?? '';
    const eq = pair.indexOf('=');
    if (eq <= 0) throw new Error(`--env necesita NOMBRE=valor: ${JSON.stringify(pair)}`);
    extraEnv[pair.slice(0, eq)] = pair.slice(eq + 1);
  });
  return {
    configDir: value('--config-dir'),
    models: (value('--models') ?? DEFAULT_MODELS.join(',')).split(',').filter((m) => m.length > 0),
    switchTo: value('--switch-to'),
    extraEnv,
    outFile: path.resolve(value('--out') ?? path.join(repo, '.verify-out', 'context-window-spike.json')),
  };
}

function scrubbedEnv(extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SCRUBBED_VAR.test(name)));
  return { ...env, ...extra };
}

function claudeVersion(env) {
  const result = spawnSync(CLAUDE, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true, env });
  return `${result.stdout ?? ''}`.trim() || `desconocida (${result.error?.message ?? result.stderr})`;
}

// Un `claude` vivo que solo contesta control_requests; se espera cada respuesta por su id.
function startClaude({ model, cwd, env }) {
  const cliArgs = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', model];
  const child = spawn(CLAUDE, cliArgs, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiters = new Map();
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line.length === 0) continue;
      const event = JSON.parse(line);
      const id = event.type === 'control_response' ? event.response?.request_id : undefined;
      if (id !== undefined && waiters.has(id)) waiters.get(id)(event.response);
    }
  });
  child.stderr.resume();
  let seq = 0;
  const control = (request) => {
    const id = `cw-${++seq}`;
    const reply = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), STEP_TIMEOUT_MS);
      waiters.set(id, (response) => { clearTimeout(timer); waiters.delete(id); resolve(response); });
    });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: id, request })}\n`);
    return reply;
  };
  return { control, pid: child.pid, kill: () => child.kill() };
}

function pickFields(response) {
  if (response === null) return null;
  if (response.subtype !== 'success') return { error: response.error ?? response.subtype };
  const usage = response.response ?? {};
  return Object.fromEntries(REPORTED_FIELDS.map((field) => [field, usage[field] ?? null]));
}

async function measureModel(model, { cwd, env, switchTo }) {
  const claude = startClaude({ model, cwd, env });
  try {
    const init = await claude.control({ subtype: 'initialize', hooks: {} });
    if (init === null) return { pid: claude.pid, initialize: null };
    const usage = pickFields(await claude.control({ subtype: 'get_context_usage' }));
    if (switchTo === null) return { pid: claude.pid, usage };
    const setModel = await claude.control({ subtype: 'set_model', model: switchTo });
    const afterSwitch = pickFields(await claude.control({ subtype: 'get_context_usage' }));
    return { pid: claude.pid, usage, setModel: setModel?.subtype ?? null, afterSwitch };
  } finally {
    claude.kill();
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-context-window-'));
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const temporary = options.configDir === null;
  const configDir = temporary ? path.join(root, 'config') : options.configDir;
  const home = path.join(root, 'home');
  if (temporary) for (const dir of [configDir, home]) fs.mkdirSync(dir);
  const isolation = temporary ? { HOME: home, USERPROFILE: home } : {};
  const env = scrubbedEnv({ ...options.extraEnv, ...isolation, CLAUDE_CONFIG_DIR: configDir });
  const report = { cli: claudeVersion(env), configDir: temporary ? 'temporal' : configDir, extraEnv: options.extraEnv, turnosReales: 0, byModel: {} };
  try {
    for (const model of options.models) report.byModel[model] = await measureModel(model, { cwd: work, env, switchTo: options.switchTo });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
  fs.mkdirSync(path.dirname(options.outFile), { recursive: true });
  fs.writeFileSync(options.outFile, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  const allAnswered = Object.values(report.byModel).every((entry) => entry.usage !== undefined && entry.usage !== null);
  process.exit(allAnswered ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
