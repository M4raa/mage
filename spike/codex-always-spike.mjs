// Mide «Siempre» en Codex aplicado por Mage, con `codex app-server` REAL conducido por el `CodexAdapter` de producción
// (empaquetado con esbuild) y las reglas de cuenta en memoria (el mismo modelo que guarda main, alwaysRules.ts). El modo de
// permisos es el predeterminado de Mage (sin `permissions`: el hilo arranca en `:read-only` con `on-request`).
//   1. «Siempre» en un comando -> la segunda vez no pregunta, en el mismo proceso y tras relanzar (resume del hilo);
//      borrar la regla -> vuelve a preguntar en esa misma pestaña.
//   2. Lo mismo con una edición dentro de la carpeta de trabajo; una edición fuera de ella pregunta (sin «Siempre»).
// NADA sale de la máquina (guarda de `scripts/lib/codexNetGuard.mjs`): el modelo es un servidor Responses FALSO en
// 127.0.0.1 que guioniza las llamadas a herramientas según el prompt; cualquier intento de salida PARA la prueba con
// código 2. Sin cuenta: CODEX_HOME y carpetas temporales, borrados al terminar. La salida solo lleva recuentos, nombres
// de herramientas y rutas temporales. Sale con 0 si todo lo esperado se cumple.
// Uso: node spike/codex-always-spike.mjs [--tools]   (--tools: solo lista las herramientas que Codex da al modelo)
import { createRequire } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codexBinary, codexOfflineArgs, startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';
import { linguiCatalogPlugin } from '../scripts/lib/linguiEsbuildPlugin.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const esbuild = createRequire(createRequire(join(repo, 'package.json')).resolve('vite/package.json'))('esbuild');
const TURN_TIMEOUT_MS = 90_000;
const WIN = process.platform === 'win32';
const onlyTools = process.argv.includes('--tools');

// El empaquetado va antes de crear las demás carpetas: si falla, solo hay que borrar la suya.
const workdir = mkdtempSync(join(tmpdir(), 'mage-codex-always-'));
const bundle = join(workdir, 'mage.mjs');
try {
  await esbuild.build({
    stdin: {
      contents: `export { CodexAdapter } from './src/main/engine/codexAdapter.ts'; export * from './src/shared/alwaysRules.ts'; export { realPathOfMaybeMissing } from './src/main/os/pathUtils.ts';`,
      resolveDir: repo,
      loader: 'ts',
    },
    bundle: true, format: 'esm', platform: 'node', outfile: bundle, alias: { '@shared': join(repo, 'src', 'shared') }, external: ['node:*', 'electron'], logLevel: 'error',
    plugins: [linguiCatalogPlugin(repo)],
  });
} catch (error) {
  rmSync(workdir, { recursive: true, force: true });
  throw error;
}
const mage = await import(pathToFileURL(bundle).href);
const home = mkdtempSync(join(tmpdir(), 'mage-codex-always-home-'));
const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-codex-always-cwd-')));
const outside = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-codex-always-fuera-')));
const guard = await startEgressGuard();
guard.cleanOnTrip(workdir, home, cwd, outside);

// --- Modelo falso -------------------------------------------------------------------------------------------------

const seen = { tools: null, requests: 0 };
let script = null; // lo que hace el modelo en el turno en curso

function sse(res, items) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const id = `resp_${seen.requests}`;
  const lines = [{ type: 'response.created', response: { id } }, ...items.map((item, index) => ({ type: 'response.output_item.done', output_index: index, item })),
    { type: 'response.completed', response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }];
  res.end(lines.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
}

const FINAL = (text) => ({ type: 'message', role: 'assistant', id: `msg_${seen.requests}`, content: [{ type: 'output_text', text }] });

function respond(body, res) {
  seen.requests += 1;
  seen.tools ??= (body.tools ?? []).map((tool) => ({ name: tool.name ?? tool.type, type: tool.type, params: Object.keys(tool.parameters?.properties ?? {}) }));
  seen.bodyKeys ??= Object.keys(body);
  const answered = (body.input ?? []).some((item) => item.call_id === `call_${seen.requests - 1}` || (typeof item.type === 'string' && item.type.endsWith('_output') && item.call_id === script?.callId));
  if (script === null || answered || script.done) return sse(res, [FINAL('listo')]);
  script.done = true;
  script.callId = `call_${seen.requests}`;
  return sse(res, [{ ...script.item, call_id: script.callId }]);
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) { res.writeHead(404); res.end(); return; }
    try { respond(JSON.parse(raw), res); } catch (error) { res.writeHead(400); res.end(String(error)); }
  });
});
server.on('upgrade', (_req, socket) => socket.end('HTTP/1.1 404 Not Found\r\n\r\n'));
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const fakeUrl = `http://127.0.0.1:${server.address().port}/v1`;

// --- Reglas de la cuenta (como las guarda main en los ajustes de Mage) ----------------------------------------------

let byAccount = {};
const ACCOUNT = home;
const realPathOf = (path) => mage.realPathOfMaybeMissing(path, (target) => realpathSync.native(target));
const adapter = new mage.CodexAdapter({
  resolveBinary: () => codexBinary(),
  resolveAccount: () => ({ home, apiKey: null }),
  alwaysRules: (account) => mage.rulesOfAccount(byAccount, account),
  rememberAlways: (account, rule) => { byAccount = mage.setAccountRuleVerdict(byAccount, account, rule, 'allow'); return true; },
  realPathOf,
});

// --- Proceso de Codex conducido por el adapter -----------------------------------------------------------------------

let child = null;
let events = [];
let threadId = null;

function launch(conversationId) {
  // Codex solo le da `apply_patch` al modelo con algunos ids de su catálogo (medido en 0.164.0: `gpt-5.5` sí; un id
  // desconocido, `gpt-5.4` o `gpt-5.2`, no).
  const plan = adapter.buildSpawnPlan({ sessionId: 's-always', accountDir: ACCOUNT, model: process.env.MAGE_SPIKE_MODEL ?? 'gpt-5.5', cwd, ...(conversationId === null ? {} : { conversationId }) });
  const provider = `model_providers.spike={name="Spike",base_url="${fakeUrl}",wire_api="responses"}`;
  const args = [...plan.args, '-c', provider, '-c', 'model_provider="spike"', ...codexOfflineArgs({ openaiBaseUrl: fakeUrl })];
  const env = guard.env({ ...plan.env, CODEX_HOME: home });
  for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[name];
  child = spawn(plan.command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  guard.watch(child);
  child.stderr.resume();
  createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    for (const event of adapter.normalize(message)) onEvent(event);
    flush();
  });
  flush();
}

function flush() {
  for (const message of adapter.takeOutgoing()) child.stdin.write(`${JSON.stringify(message)}\n`);
}

let answerCard = null;
function onEvent(event) {
  events.push(event);
  if (event.kind === 'session_init') threadId = event.sessionId;
  if (event.kind === 'permission_request' && answerCard !== null) {
    const decision = answerCard(event.request);
    child.stdin.write(`${JSON.stringify(adapter.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, decision))}\n`);
  }
}

function stop() {
  if (child === null) return;
  guard.unwatch(child);
  if (WIN) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
  child = null;
}

async function waitFor(predicate, what) {
  const deadline = Date.now() + TURN_TIMEOUT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`sin ${what} en ${TURN_TIMEOUT_MS} ms; eventos: ${events.map((e) => e.kind).join(',')}`);
    await new Promise((done) => setTimeout(done, 100));
  }
}

// Un turno: el modelo falso hace `item` y Mage contesta las tarjetas con `answer`. Devuelve las tarjetas que vio el usuario.
async function turn(label, item, answer) {
  guard.stage = label;
  script = item === null ? null : { item, done: false };
  answerCard = answer;
  events = [];
  adapter.encodeUserMessage(`turno ${label}`);
  flush();
  await waitFor(() => events.some((event) => event.kind === 'result'), `fin del turno ${label}`);
  const cards = events.filter((event) => event.kind === 'permission_request').map((event) => event.request);
  const errors = events.filter((event) => event.kind === 'error').length;
  return { label, cards, errors };
}

// --- Herramientas del modelo ----------------------------------------------------------------------------------------

const COMMAND_LINE = WIN ? 'cmd /c echo mage-siempre > siempre.txt' : 'echo mage-siempre > siempre.txt';

function commandCall(tools) {
  const names = tools.map((tool) => tool.name);
  const name = ['shell_command', 'shell', 'exec_command'].find((candidate) => names.includes(candidate));
  if (name === undefined) throw new Error(`Codex no ofrece shell: ${names.join(', ')}`);
  const escalate = { sandbox_permissions: 'require_escalated', justification: 'Medida de Siempre' };
  const args = { shell_command: { command: COMMAND_LINE, ...escalate }, shell: { command: WIN ? ['cmd', '/c', 'echo mage-siempre > siempre.txt'] : ['sh', '-c', COMMAND_LINE], ...escalate }, exec_command: { cmd: COMMAND_LINE, ...escalate } };
  return { type: 'function_call', name, arguments: JSON.stringify(args[name]) };
}

function patchCall(tools, file) {
  const patch = `*** Begin Patch\n*** Add File: ${file}\n+mage\n*** End Patch\n`;
  const tool = tools.find((candidate) => candidate.name === 'apply_patch');
  if (tool === undefined) throw new Error(`Codex no ofrece apply_patch: ${tools.map((t) => t.name).join(', ')}`);
  return tool.type === 'custom' ? { type: 'custom_tool_call', name: 'apply_patch', input: patch } : { type: 'function_call', name: 'apply_patch', arguments: JSON.stringify({ input: patch }) };
}

const always = () => ({ behavior: 'allow', scope: 'always' });
const once = () => ({ behavior: 'allow' });
const deny = () => ({ behavior: 'deny', message: 'no' });

// --- Medida ---------------------------------------------------------------------------------------------------------

const results = [];
const expect = (row, cards, { offersAlways, rule } = {}) => {
  const ok = row.cards.length === cards && row.errors === 0
    && (offersAlways === undefined || row.cards.every((card) => card.allowScopes.includes('always') === offersAlways))
    && (rule === undefined || row.cards.every((card) => card.rule === rule));
  results.push({ ...row, cards: row.cards.map((card) => ({ tool: card.toolName, scopes: card.allowScopes, rule: card.rule ?? null })), ok, expected: cards });
};

let exitCode = 1;
try {
  const version = spawnSync(codexBinary(), ['--version'], { encoding: 'utf8', env: guard.env({ ...process.env, CODEX_HOME: home }), windowsHide: true }).stdout.trim();
  console.log(`${version}; cwd=${cwd}; fuera=${outside}`);
  launch(null);
  await waitFor(() => threadId !== null, 'hilo');
  if (onlyTools) {
    await turn('herramientas', null, once);
    console.log(`campos de la petición: ${(seen.bodyKeys ?? []).join(', ')}`);
    console.log(JSON.stringify(seen.tools, null, 1));
    exitCode = 0;
  } else {
    await turn('descubrir', null, once);
    const tools = seen.tools ?? [];
    const folderRule = mage.editFolderRuleOf(cwd);

    // La regla es la línea EXACTA que da Codex en la aprobación: la orden ya envuelta en su shell (en Windows,
    // `"…\pwsh.exe" -Command '<orden>'`), no la que escribió el modelo.
    const first = await turn('c1-siempre', commandCall(tools), always);
    const commandRule = first.cards[0]?.rule ?? '';
    expect(first, 1, { offersAlways: true, rule: commandRule.includes(COMMAND_LINE) ? commandRule : '(sin la orden)' });
    expect(await turn('c2-mismo-proceso', commandCall(tools), once), 0);
    stop();
    launch(threadId);
    await waitFor(() => events.some((event) => event.kind === 'session_init'), 'resume');
    expect(await turn('c3-tras-relanzar', commandCall(tools), once), 0);
    console.log(`regla guardada por «Siempre»: ${JSON.stringify(mage.rulesOfAccount(byAccount, ACCOUNT))}`);
    byAccount = mage.setAccountRuleVerdict(byAccount, ACCOUNT, commandRule, null);
    expect(await turn('c4-regla-borrada', commandCall(tools), once), 1, { offersAlways: true });

    expect(await turn('e1-dentro-siempre', patchCall(tools, join(cwd, 'uno.txt')), always), 1, { offersAlways: true, rule: folderRule });
    expect(await turn('e2-dentro-otra', patchCall(tools, join(cwd, 'sub', 'dos.txt')), once), 0);
    expect(await turn('e3-fuera', patchCall(tools, join(outside, 'tres.txt')), deny), 1, { offersAlways: false });
    stop();
    launch(threadId);
    await waitFor(() => events.some((event) => event.kind === 'session_init'), 'resume');
    expect(await turn('e4-dentro-tras-relanzar', patchCall(tools, join(cwd, 'cuatro.txt')), once), 0);
    byAccount = mage.setAccountRuleVerdict(byAccount, ACCOUNT, folderRule, null);
    expect(await turn('e5-regla-borrada', patchCall(tools, join(cwd, 'cinco.txt')), once), 1, { offersAlways: true });

    for (const row of results) console.log(`${row.ok ? 'OK ' : 'MAL'} ${row.label}: ${row.cards.length} tarjeta(s) (esperadas ${row.expected}) ${JSON.stringify(row.cards)}`);
    const files = ['siempre.txt', 'uno.txt', join('sub', 'dos.txt'), 'cuatro.txt', 'cinco.txt'].map((file) => `${file}=${existsSync(join(cwd, file))}`);
    console.log(`ficheros en la carpeta: ${files.join(' ')}; fuera: tres.txt=${existsSync(join(outside, 'tres.txt'))}`);
    console.log(`reglas al final: ${JSON.stringify(byAccount)}`);
    exitCode = results.every((row) => row.ok) ? 0 : 1;
  }
} catch (error) {
  console.error(`FALLO: ${error.message}`);
} finally {
  stop();
  guard.close();
  server.closeAllConnections();
  server.close();
  await new Promise((done) => setTimeout(done, 2_000));
  for (const dir of [workdir, home, cwd, outside]) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  console.log(`peticiones al modelo falso: ${seen.requests}; intentos de salida fuera de loopback: ${guard.attempts.length}`);
  guard.assertClean();
}
process.exit(exitCode);
