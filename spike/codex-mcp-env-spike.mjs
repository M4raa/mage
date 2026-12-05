// ¿Ve el shell del agente de Codex las variables que Mage le pasa al proceso `codex` para sus servidores MCP
// (`mcp_servers.<n>.env_vars`)? Y si las ve, ¿las quita `shell_environment_policy.exclude` sin dejar al servidor MCP
// sin ellas? Sin gastar un token: `CODEX_HOME` temporal y el modelo es un servidor Responses FALSO en 127.0.0.1 que
// guioniza una llamada al shell (`set`/`env`) y luego mira su salida. Los valores son aleatorios por ejecución y
// nunca se imprimen: solo PRESENTE/AUSENTE. Uso: node spike/codex-mcp-env-spike.mjs
// NADA sale de la máquina (guarda de `scripts/lib/codexNetGuard.mjs`): cualquier intento de salida PARA la prueba con código 2.
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexBinary, codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const guard = await startEgressGuard();
const WIN = process.platform === 'win32';
const VARS = ['MAGE_SPIKE_VALUE', 'MAGE_SPIKE_TOKEN'];
// Testigo sin palabras que Codex excluya por defecto (KEY, SECRET, TOKEN): si falta, la salida no sirve (truncada).
const CONTROL = 'MAGE_SPIKE_CONTROL';
const SHELL_TOOLS = ['shell', 'shell_command', 'exec_command'];
const RUN_TIMEOUT_MS = 120_000;

// Servidor MCP stdio mínimo: al arrancar apunta si le llegó MAGE_SPIKE_VALUE con el valor esperado (por su huella).
const MCP_SERVER = `import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const [want, out] = process.argv.slice(2);
const got = process.env.MAGE_SPIKE_VALUE;
writeFileSync(out, got !== undefined && createHash('sha256').update(got).digest('hex') === want ? 'RECIBIDO' : 'AUSENTE');
const results = { initialize: (p) => ({ protocolVersion: p?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'spike', version: '0' } }), 'tools/list': () => ({ tools: [] }) };
createInterface({ input: process.stdin }).on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined) return;
  const result = (results[message.method] ?? (() => ({})))(message.params);
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
});
`;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

function shellCall(tools) {
  const tool = SHELL_TOOLS.find((name) => tools.includes(name));
  if (tool === undefined) return null;
  const line = WIN ? 'cmd /c set' : 'env';
  const args = { shell: { command: WIN ? ['cmd', '/c', 'set'] : ['env'] }, shell_command: { command: line }, exec_command: { cmd: line } };
  return { tool, item: { type: 'function_call', name: tool, call_id: 'call_spike', arguments: JSON.stringify(args[tool]) } };
}

function sse(res, items) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (data) => res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
  send({ type: 'response.created', response: { id: 'resp_spike' } });
  items.forEach((item, index) => send({ type: 'response.output_item.done', output_index: index, item }));
  const usage = { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 };
  send({ type: 'response.completed', response: { id: 'resp_spike', usage } });
  res.end();
}

const FINAL = { type: 'message', role: 'assistant', id: 'msg_spike', content: [{ type: 'output_text', text: 'listo' }] };

// Estado de una variante: qué herramienta se usó y qué vio el shell.
function handleResponses(state, body, res) {
  const outputs = (body.input ?? []).filter((item) => item.type === 'function_call_output');
  if (outputs.length > 0) {
    const text = JSON.stringify(outputs);
    state.seen = Object.fromEntries(Object.entries(state.values).map(([name, value]) => [name, text.includes(value)]));
    return sse(res, [FINAL]);
  }
  if (state.tool !== undefined) return sse(res, [FINAL]);
  state.toolNames = (body.tools ?? []).map((tool) => tool.name ?? tool.type);
  const call = shellCall(state.toolNames);
  state.tool = call?.tool ?? null;
  return sse(res, call === null ? [FINAL] : [call.item]);
}

function startFakeServer(state) {
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.endsWith('/responses')) return res.writeHead(404).end();
      try {
        handleResponses(state.current, JSON.parse(raw), res);
      } catch (error) {
        state.current.error = `petición no válida: ${error.message}`;
        res.writeHead(400).end();
      }
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

function codexArgs(ctx, exclude) {
  const provider = `model_providers.spike={name="Spike",base_url="http://127.0.0.1:${ctx.port}/v1",wire_api="responses"}`;
  const mcpArgs = JSON.stringify([ctx.mcpScript, sha256(ctx.values.MAGE_SPIKE_VALUE), ctx.mcpOut]);
  const args = ['exec', '--skip-git-repo-check', '-C', ctx.cwd, '-s', 'danger-full-access', '-m', 'gpt-5-codex',
    '-c', 'approval_policy="never"', '-c', provider, '-c', 'model_provider="spike"',
    '-c', `mcp_servers.spike.command=${JSON.stringify(process.execPath)}`, '-c', `mcp_servers.spike.args=${mcpArgs}`,
    '-c', `mcp_servers.spike.env_vars=${JSON.stringify(VARS)}`];
  if (exclude) args.push('-c', `shell_environment_policy.exclude=${JSON.stringify(VARS)}`);
  return [...args, ...codexOfflineArgs({ openaiBaseUrl: `http://127.0.0.1:${ctx.port}/v1` }), 'Ejecuta el comando que toque.'];
}

function killTree(child) {
  guard.unwatch(child);
  if (child.exitCode !== null) return;
  if (WIN) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

function runCodex(ctx, exclude) {
  const env = guard.env({ ...process.env, CODEX_HOME: ctx.home, ...ctx.values });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[name];
  const child = spawn(codexBinary(), codexArgs(ctx, exclude), { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  let stderr = '';
  child.stdout.resume();
  child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
  return new Promise((done) => {
    const timer = setTimeout(() => { killTree(child); done({ code: 'timeout', stderr }); }, RUN_TIMEOUT_MS);
    child.on('error', (error) => { clearTimeout(timer); done({ code: `no arranca: ${error.message}`, stderr }); });
    child.on('exit', (code) => { clearTimeout(timer); guard.unwatch(child); done({ code, stderr }); });
  });
}

const mark = (present, yes, no) => (present ? yes : no);

async function variant(ctx, state, exclude, label) {
  ctx.values = Object.fromEntries([...VARS, CONTROL].map((name) => [name, `v${randomBytes(12).toString('hex')}`]));
  rmSync(ctx.mcpOut, { force: true });
  state.current = { values: ctx.values };
  const run = await runCodex(ctx, exclude);
  const result = state.current;
  const mcp = existsSync(ctx.mcpOut) ? readFileSync(ctx.mcpOut, 'utf8') : 'AUSENTE';
  console.log(`${label}${exclude ? ' (shell_environment_policy.exclude)' : ''}:`);
  if (result.seen === undefined) {
    // Sin valores: el error de Codex no los lleva (no se le dieron por argumentos) y se recorta.
    console.log(`  shell: SIN MEDIR (herramienta ${result.tool ?? 'ninguna'}; salida ${run.code}; ${result.error ?? 'sin llamada al shell'})`);
    console.log(`  herramientas: ${(result.toolNames ?? []).join(', ')}`);
    // La transcripción de `codex exec` puede llevar la salida del comando: se tachan los valores antes de recortarla.
    const redacted = Object.values(ctx.values).reduce((text, value) => text.replaceAll(value, '***'), run.stderr);
    console.log(`  stderr (final): ${redacted.slice(-400).replace(/\s+/g, ' ')}`);
  } else {
    if (!result.seen[CONTROL]) console.log('  AVISO: el testigo no salió en la salida del shell (¿truncada?): la medida no vale');
    console.log(`  shell: ${VARS.map((name) => `${name} ${mark(result.seen[name], 'PRESENTE', 'AUSENTE')}`).join(', ')}`);
  }
  console.log(`  mcp: ${mcp}`);
  return result.tool;
}

const ctx = {
  home: mkdtempSync(join(tmpdir(), 'mage-codex-env-')),
  cwd: mkdtempSync(join(tmpdir(), 'mage-codex-env-cwd-')),
};
ctx.mcpScript = join(ctx.home, 'spike-mcp.mjs');
ctx.mcpOut = join(ctx.home, 'mcp-result.txt');
writeFileSync(ctx.mcpScript, MCP_SERVER);
const state = {};
const server = await startFakeServer(state);
ctx.port = server.address().port;
try {
  console.log(`codex: ${spawnSync(codexBinary(), ['--version'], { encoding: 'utf8' }).stdout.trim()}`);
  const tool = await variant(ctx, state, false, 'Variante 1');
  console.log(`herramienta: ${tool ?? 'ninguna'}`);
  await variant(ctx, state, true, 'Variante 2');
} finally {
  guard.close();
  server.closeAllConnections();
  server.close();
  // Codex suelta sus sqlite de CODEX_HOME un poco después de salir (medido en Windows: EPERM con 1,5 s de margen).
  await new Promise((done) => setTimeout(done, 2_000));
  rmSync(ctx.home, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  rmSync(ctx.cwd, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
}
console.log(`intentos de salida fuera de loopback: ${guard.attempts.length}`);
guard.assertClean();
