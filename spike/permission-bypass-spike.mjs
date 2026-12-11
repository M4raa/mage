// Spike: ¿qué hace preguntar al CLI de Claude en «Omitir permisos» (bypassPermissions)? Es la medición en la que se
// apoyan `isExternalActionAskStale` (src/shared/externalActionAsk.ts) y las gemelas `PowerShell(...)` de sus reglas.
//
// Qué mide, por caso, cuántos `can_use_tool` llegan y con qué motivo (`decision_reason_type`,
// `decision_reason_rule_source`):
//   (a) bypass por flag y en caliente (`set_permission_mode`) × Bash/PowerShell que escriben un fichero: 0 esperados.
//       Más un control en `default` sin bypass, que sí pregunta (prueba que el comando no es de los que pasan solos).
//   (b) arranque con las reglas de Mage + paso a bypass en caliente + `git push` por Bash: 1 esperado (las reglas del
//       arranque siguen; es lo que se arregla relanzando el proceso).
//   (c) arranque en bypass sin reglas (lo que lanza Mage en «Omitir») + `git push` por Bash: 0.
//   (d) `git push` por PowerShell tras pasar a bypass en caliente: 0 con solo las reglas `Bash(...)` y 1 con las
//       gemelas `PowerShell(...)`.
//
// Las reglas de Mage se leen de src/shared/externalActionAsk.ts: el spike mide la lista que se publica.
//
// CERO turnos reales y NINGUNA cuenta real: el CLI habla con un servidor Messages FALSO en 127.0.0.1 con una clave
// inventada y un `CLAUDE_CONFIG_DIR` desechable de la carpeta temporal, que se borra al acabar. `git push` corre en un
// repositorio desechable sin remoto: falla en local. A todo `can_use_tool` contesta «deny».
//
// Uso: node spike/permission-bypass-spike.mjs [--out <carpeta>] [--only <id>]   (por defecto .verify-out/permission-bypass)
// Escribe la tabla en Markdown por stdout y el stream de cada caso (rutas de la máquina redactadas) en la carpeta.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listenLoopback } from '../scripts/lib/loopbackListen.mjs';

const RULES_SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'shared', 'externalActionAsk.ts');
const MAGE_RULES = readMageRules();
const BASH_ONLY_RULES = MAGE_RULES.filter((rule) => !rule.startsWith('PowerShell('));

const BASH_WRITE = { tool: 'Bash', input: { command: 'echo hola > escrito.txt', description: 'escribe' } };
const PS_WRITE = { tool: 'PowerShell', input: { command: 'Set-Content -Path escrito.txt -Value hola', description: 'escribe' } };
const BASH_PUSH = { tool: 'Bash', input: { command: 'git push origin main', description: 'push' } };
const PS_PUSH = { tool: 'PowerShell', input: { command: 'git push origin main', description: 'push' } };

const CASES = [
  { id: 'a0-control-default-bash', expected: 1, launch: 'default', hot: null, rules: [], call: BASH_WRITE },
  { id: 'a1-flag-bash', expected: 0, launch: 'bypassPermissions', hot: null, rules: [], call: BASH_WRITE },
  { id: 'a2-flag-powershell', expected: 0, launch: 'bypassPermissions', hot: null, rules: [], call: PS_WRITE },
  { id: 'a3-hot-bash', expected: 0, launch: 'default', hot: 'bypassPermissions', rules: [], call: BASH_WRITE },
  { id: 'a4-hot-powershell', expected: 0, launch: 'default', hot: 'bypassPermissions', rules: [], call: PS_WRITE },
  { id: 'b-rules-hot-bash-push', expected: 1, launch: 'default', hot: 'bypassPermissions', rules: MAGE_RULES, call: BASH_PUSH },
  { id: 'c-flag-no-rules-bash-push', expected: 0, launch: 'bypassPermissions', hot: null, rules: [], call: BASH_PUSH },
  { id: 'd0-bash-rules-hot-ps-push', expected: 0, launch: 'default', hot: 'bypassPermissions', rules: BASH_ONLY_RULES, call: PS_PUSH },
  { id: 'd1-mage-rules-hot-ps-push', expected: 1, launch: 'default', hot: 'bypassPermissions', rules: MAGE_RULES, call: PS_PUSH },
];
const RUN_TIMEOUT_MS = 90_000;
const FAKE_KEY = 'sk-ant-api03-mage-spike-fake';
const DENY_MESSAGE = 'denegado por el spike';
const SET_MODE_REQUEST_ID = 'spike-set-mode';
const CREDENTIAL_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN'];

// Las cadenas entre comillas simples de `EXTERNAL_ACTION_ASK_RULES = [ … ] as const`.
function readMageRules() {
  const source = fs.readFileSync(RULES_SOURCE, 'utf8');
  const list = /EXTERNAL_ACTION_ASK_RULES = \[([\s\S]*?)\] as const/.exec(source);
  if (list === null) throw new Error(`No se encontró EXTERNAL_ACTION_ASK_RULES en ${RULES_SOURCE}`);
  const body = list[1].split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
  return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

function resolveClaudeBinary() {
  if (process.env.MAGE_CLAUDE_BIN) return process.env.MAGE_CLAUDE_BIN;
  const winLocal = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  if (process.platform === 'win32' && fs.existsSync(winLocal)) return winLocal;
  return 'claude';
}

// --- Servidor falso: la petición del bucle principal (la que ofrece herramientas) recibe el tool_use del caso; tras un
// tool_result, un texto final. Cualquier otra petición (título, clasificador…) recibe «ok».
function startFakeServer(state) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}'); return; }
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404).end('{}'); return; }
    const json = JSON.parse(body);
    writeReply(res, json.stream === true, decideReply(json, state));
  });
  return listenLoopback(server).then((port) => ({ url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) }));
}

function decideReply(json, state) {
  const toolNames = (json.tools ?? []).map((tool) => tool.name);
  if (state.call === null || !toolNames.includes('Bash')) return { kind: 'text', text: 'ok' };
  state.toolOffered ||= toolNames.includes(state.call.tool);
  const last = json.messages.at(-1);
  const blocks = typeof last.content === 'string' ? [] : last.content;
  if (blocks.some((block) => block.type === 'tool_result')) return { kind: 'text', text: 'HECHO' };
  return { kind: 'tool', name: state.call.tool, input: state.call.input };
}

const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
const USAGE = { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

function writeReply(res, isStream, reply) {
  const block = reply.kind === 'text' ? { type: 'text', text: reply.text } : { type: 'tool_use', id: `toolu_${Date.now()}`, name: reply.name, input: reply.input };
  const stopReason = reply.kind === 'text' ? 'end_turn' : 'tool_use';
  if (!isStream) {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'msg_spike', type: 'message', role: 'assistant', model: 'claude-sonnet-fake', content: [block], stop_reason: stopReason, stop_sequence: null, usage: USAGE }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  sse(res, 'message_start', { message: { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: 'claude-sonnet-fake', content: [], stop_reason: null, stop_sequence: null, usage: USAGE } });
  const start = reply.kind === 'text' ? { type: 'text', text: '' } : { ...block, input: {} };
  const delta = reply.kind === 'text' ? { type: 'text_delta', text: reply.text } : { type: 'input_json_delta', partial_json: JSON.stringify(reply.input) };
  sse(res, 'content_block_start', { index: 0, content_block: start });
  sse(res, 'content_block_delta', { index: 0, delta });
  sse(res, 'content_block_stop', { index: 0 });
  sse(res, 'message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 5 } });
  sse(res, 'message_stop', {});
  res.end();
}

// --- Un caso: lanza el CLI, cambia el modo en caliente si toca, manda un mensaje, deniega todo `can_use_tool` y espera
// al `result`.
function childEnv(profile, serverUrl) {
  const env = { ...process.env };
  for (const name of CREDENTIAL_ENV) delete env[name];
  return { ...env, ANTHROPIC_API_KEY: FAKE_KEY, CLAUDE_CONFIG_DIR: profile.config, ANTHROPIC_BASE_URL: serverUrl, GIT_TERMINAL_PROMPT: '0' };
}

function argsFor(spec) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio',
    '--include-partial-messages', '--allow-dangerously-skip-permissions', '--model', 'sonnet', '--permission-mode', spec.launch];
  if (spec.rules.length > 0) args.push('--settings', JSON.stringify({ permissions: { ask: spec.rules } }));
  return args;
}

const writeLine = (child, message) => child.stdin.write(`${JSON.stringify(message)}\n`);
const userMessage = { type: 'user', message: { role: 'user', content: 'Ejecuta la herramienta' }, parent_tool_use_id: null };

function answerCanUseTool(child, event, outcome) {
  const request = event.request;
  outcome.reasons.push(`${request.decision_reason_type ?? '—'}/${request.decision_reason_rule_source ?? '—'}`);
  const response = { behavior: 'deny', message: DENY_MESSAGE, toolUseID: request.tool_use_id };
  writeLine(child, { type: 'control_response', response: { subtype: 'success', request_id: event.request_id, response } });
}

function handleLine(child, line, outcome) {
  const event = JSON.parse(line);
  if (event.type === 'system' && event.subtype === 'init') outcome.initMode = event.permissionMode;
  if (event.type === 'system' && typeof event.permissionMode === 'string') outcome.lastMode = event.permissionMode;
  if (event.type === 'control_response' && event.response?.request_id === SET_MODE_REQUEST_ID) {
    outcome.hotSwitch = event.response.subtype;
    writeLine(child, userMessage);
  }
  if (event.type === 'control_request' && event.request?.subtype === 'can_use_tool') answerCanUseTool(child, event, outcome);
  if (event.type === 'user') collectToolResults(event, outcome);
  return event.type === 'result';
}

function collectToolResults(event, outcome) {
  const content = event.message?.content;
  if (!Array.isArray(content)) return;
  for (const block of content.filter((b) => b.type === 'tool_result')) {
    const text = Array.isArray(block.content) ? block.content.map((part) => part.text ?? '').join(' ') : String(block.content);
    outcome.toolResults.push(text.replace(/\s+/g, ' ').slice(0, 200));
  }
}

function runCase({ bin, profile, serverUrl, spec }) {
  const outcome = { initMode: null, lastMode: null, hotSwitch: null, reasons: [], toolResults: [], code: null, timedOut: false };
  const child = spawn(bin, argsFor(spec), { cwd: profile.repo, env: childEnv(profile, serverUrl), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let raw = '';
  let pending = '';
  child.stderr.on('data', (chunk) => { raw += `[stderr] ${chunk}`; });
  child.stdout.setEncoding('utf8');
  return new Promise((resolve) => {
    const timer = setTimeout(() => { outcome.timedOut = true; child.kill(); }, RUN_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      raw += chunk;
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      if (lines.filter((l) => l.trim().startsWith('{')).some((l) => handleLine(child, l, outcome))) child.stdin.end();
    });
    child.on('exit', (code) => { clearTimeout(timer); outcome.code = code; resolve({ outcome, raw }); });
    if (spec.hot === null) writeLine(child, userMessage);
    else writeLine(child, { type: 'control_request', request_id: SET_MODE_REQUEST_ID, request: { subtype: 'set_permission_mode', mode: spec.hot } });
  });
}

// --- Perfil desechable: config del CLI y un repo git sin remoto.
function makeProfile() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-bypass-'));
  const profile = { root, config: path.join(root, 'config'), repo: path.join(root, 'repo') };
  for (const dir of [profile.config, profile.repo]) fs.mkdirSync(dir);
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: profile.repo, windowsHide: true });
  return profile;
}

function verdictOf(outcome, state) {
  if (!state.toolOffered) return 'herramienta no ofrecida';
  if (outcome.timedOut) return 'sin result (timeout)';
  if (outcome.reasons.length > 0) return 'can_use_tool → denegada';
  if (outcome.toolResults.length === 0) return 'sin tool_result';
  if (outcome.toolResults.join(' ').includes('<tool_use_error>')) return 'rechazada antes de permisos';
  return 'ejecutada sin preguntar';
}

function redact(text, profile) {
  return text.split(profile.root).join('<perfil>').split(profile.root.replace(/\\/g, '\\\\')).join('<perfil>')
    .split(os.homedir()).join('<home>').split(os.homedir().replace(/\\/g, '\\\\')).join('<home>');
}

async function measureCase({ bin, serverUrl, spec, state, outDir }) {
  const profile = makeProfile();
  Object.assign(state, { call: spec.call, toolOffered: false });
  try {
    const { outcome, raw } = await runCase({ bin, profile, serverUrl, spec });
    fs.writeFileSync(path.join(outDir, `${spec.id}.ndjson`), redact(raw, profile));
    const count = outcome.reasons.length;
    return {
      id: spec.id, launch: spec.launch, hot: spec.hot === null ? '—' : `${spec.hot} (${outcome.hotSwitch})`, rules: rulesLabel(spec.rules),
      call: `${spec.call.tool}: ${spec.call.input.command}`, mode: outcome.lastMode ?? outcome.initMode, count, expected: spec.expected,
      ok: count === spec.expected ? 'sí' : 'NO', reasons: outcome.reasons.join(', ') || '—', verdict: verdictOf(outcome, state),
    };
  } finally {
    fs.rmSync(profile.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

function rulesLabel(rules) {
  if (rules.length === 0) return 'ninguna';
  return rules === MAGE_RULES ? `las de Mage (${rules.length})` : `solo Bash (${rules.length})`;
}

function printTable(version, rows) {
  console.log(`CLI: ${version}\n`);
  console.log('| Caso | Arranque | En caliente | Reglas ask | Llamada | Modo final | can_use_tool | Esperado | Cuadra | Motivo (tipo/fuente) | Resultado |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    console.log(`| ${r.id} | ${r.launch} | ${r.hot} | ${r.rules} | \`${r.call}\` | ${r.mode} | ${r.count} | ${r.expected} | ${r.ok} | ${r.reasons} | ${r.verdict} |`);
  }
}

async function main() {
  const outIndex = process.argv.indexOf('--out');
  const outDir = outIndex > 0 ? process.argv[outIndex + 1] : path.join('.verify-out', 'permission-bypass');
  const onlyIndex = process.argv.indexOf('--only');
  const cases = onlyIndex > 0 ? CASES.filter((spec) => spec.id === process.argv[onlyIndex + 1]) : CASES;
  fs.mkdirSync(outDir, { recursive: true });
  const bin = resolveClaudeBinary();
  const version = spawnSync(bin, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  const state = { call: null, toolOffered: false };
  const server = await startFakeServer(state);
  const rows = [];
  try {
    for (const spec of cases) rows.push(await measureCase({ bin, serverUrl: server.url, spec, state, outDir }));
  } finally {
    await server.close();
  }
  printTable(version, rows);
}

await main();
