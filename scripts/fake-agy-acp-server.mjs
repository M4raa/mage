// Servidor ACP FALSO de agy para los tests y verify:gui. Lo lanza Mage SIN empaquetar cuando MAGE_AGY_BIN apunta aquí
// (`agySpawnCommand`: el Node de Electron con ELECTRON_RUN_AS_NODE); ignora el argumento `acp` y los campos de `session/new` que no conoce (`additionalDirectories`, `_meta`).
// JSON-RPC 2.0 por stdio, una línea por mensaje, con las formas medidas en `agy acp` 1.5.19 (las fixtures de
// src/main/engine/__fixtures__/acp). Sin red, sin modelo, sin ejecutar nada y sin escribir nada salvo lo que pidan estas
// dos variables de entorno, ambas opcionales y con la ruta de un fichero que da quien lo lanza:
//   MAGE_FAKE_AGY_STATE  fichero JSON donde persisten las sesiones, para que sobrevivan a un relanzado (`session/load`).
//   MAGE_FAKE_AGY_LOG    fichero donde se anota cada mensaje recibido (una línea por mensaje), para que un test afirme qué
//                        mandó Mage (`set_model` con sufijo, bloque `image`, `cancelled`).
//
// El ESCENARIO de cada `session/prompt` lo elige el texto, así un mismo proceso sirve varios turnos:
//   (sin marca)  un `agent_message_chunk` «ok» (o «rojo» si trae un bloque `image`), `usage_update` y `end_turn` con uso
//                determinista POR TURNO (no acumulado);
//   [perm]       `tool_call` execute + `session/request_permission` con `id` CADENA; con allow, `completed`; con deny, `failed`;
//   [edit]       lo mismo con `kind: "edit"`, diff `{path, newText}` en la petición y `oldText` al completar;
//   [slow]       un trozo cada 50 ms hasta `session/cancel`, y entonces `{stopReason: "cancelled"}`;
//   [fail]       error JSON-RPC.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

// La detección de IAs de Mage pregunta `--version` antes de usarlo: contesta como el binario real y sale.
if (process.argv.includes('--version')) process.stdout.write('9.9.9 (fake)\n', () => process.exit(0));

const PROTOCOL_VERSION = 1;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const SESSION_NOT_FOUND = -32002;
const CONTEXT_SIZE = 1048576;
const SLOW_CHUNK_MS = 50;
const DENIED_TEXT = 'user denied permission';
const DEFAULT_MODEL_ID = 'gemini-4-hydrogen-high';
const DEFAULT_THOUGHT = 'high';
const DEFAULT_MODE = 'default';
const MODEL_IDS = ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low', 'claude-sonnet-4-6'];
const THOUGHT_LEVELS = ['low', 'medium', 'high', 'xhigh'];
const MODES = ['default', 'accept-edits', 'auto', 'plan'];
const PERMISSION_OPTIONS = [
  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
];
const EFFORT_SUFFIX = /^(.+)-(low|medium|high|xhigh)$/;
const STATE_FILE = process.env.MAGE_FAKE_AGY_STATE ?? '';
const LOG_FILE = process.env.MAGE_FAKE_AGY_LOG ?? '';

// --- Salida ---
const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const reply = (id, result) => write({ id, result });
const fail = (id, code, message) => write({ id, error: { code, message } });
const update = (sessionId, body) => write({ method: 'session/update', params: { sessionId, update: body } });
const chunk = (sessionId, kind, text) => update(sessionId, { sessionUpdate: kind, content: { type: 'text', text } });

// --- Sesiones (persistidas solo si hay MAGE_FAKE_AGY_STATE) ---
const sessions = loadSessions();

function loadSessions() {
  if (STATE_FILE === '' || !existsSync(STATE_FILE)) return new Map();
  return new Map(Object.entries(JSON.parse(readFileSync(STATE_FILE, 'utf8'))));
}

function saveSessions() {
  if (STATE_FILE !== '') writeFileSync(STATE_FILE, JSON.stringify(Object.fromEntries(sessions)));
}

function newSession(cwd) {
  return { cwd, modelId: DEFAULT_MODEL_ID, thought: DEFAULT_THOUGHT, mode: DEFAULT_MODE, turns: 0, history: [] };
}

const selectOption = (id, name, currentValue, values) => ({
  id, name, category: id, type: 'select', currentValue, options: values.map((value) => ({ value, name: value })),
});

function configOptions(session) {
  const baseModels = [...new Set(MODEL_IDS.map((modelId) => modelId.replace(EFFORT_SUFFIX, '$1')))];
  return [
    selectOption('model', 'Model', session.modelId.replace(EFFORT_SUFFIX, '$1'), baseModels),
    selectOption('thought_level', 'Thinking Level', session.thought, THOUGHT_LEVELS),
    selectOption('mode', 'Mode', session.mode, MODES),
  ];
}

// Lo que responden `session/new` y `session/load` (el real devuelve a `load` el modelo por defecto).
function sessionSetup(session) {
  return {
    models: { availableModels: MODEL_IDS.map((modelId) => ({ modelId, name: modelId })), currentModelId: session.modelId },
    modes: { currentModeId: session.mode, availableModes: MODES.map((id) => ({ id, name: id, description: id })) },
    configOptions: configOptions(session),
  };
}

// --- Métodos que no son un turno ---
function initialize(id) {
  reply(id, {
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: false, embeddedContext: true }, sessionCapabilities: { close: {}, load: {}, list: {} } },
    agentInfo: { name: 'Antigravity ACP Server', version: 'fake' },
    authMethods: [],
  });
}

function sessionNew(id, params) {
  const sessionId = `fake-acp-${randomUUID()}`;
  const session = newSession(String(params.cwd ?? process.cwd()));
  sessions.set(sessionId, session);
  saveSessions();
  reply(id, { sessionId, ...sessionSetup(session) });
}

// `load` reemite el historial como `session/update` ANTES de responder, como el real.
function sessionLoad(id, params) {
  const session = sessions.get(String(params.sessionId));
  if (session === undefined) return fail(id, SESSION_NOT_FOUND, 'Session not found');
  Object.assign(session, { modelId: DEFAULT_MODEL_ID, thought: DEFAULT_THOUGHT, mode: DEFAULT_MODE });
  for (const turn of session.history) {
    chunk(params.sessionId, 'user_message_chunk', turn.user);
    chunk(params.sessionId, 'agent_message_chunk', turn.agent);
  }
  reply(id, sessionSetup(session));
}

function setModel(id, params) {
  const session = sessions.get(String(params.sessionId));
  if (session === undefined) return fail(id, SESSION_NOT_FOUND, 'Session not found');
  if (!MODEL_IDS.includes(params.modelId)) return fail(id, INVALID_PARAMS, `Unknown model: ${params.modelId}`);
  session.modelId = params.modelId;
  session.thought = EFFORT_SUFFIX.exec(params.modelId)?.[2] ?? session.thought;
  reply(id, {});
  update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(session) });
}

function setMode(id, params) {
  const session = sessions.get(String(params.sessionId));
  if (session === undefined) return fail(id, SESSION_NOT_FOUND, 'Session not found');
  if (!MODES.includes(params.modeId)) return fail(id, INVALID_PARAMS, `Unknown mode: ${params.modeId}`);
  session.mode = params.modeId;
  reply(id, {});
  update(params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: params.modeId });
  update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(session) });
}

function setConfigOption(id, params) {
  const session = sessions.get(String(params.sessionId));
  if (session === undefined) return fail(id, SESSION_NOT_FOUND, 'Session not found');
  if (params.configId !== 'thought_level' || !THOUGHT_LEVELS.includes(params.value)) {
    return fail(id, INVALID_PARAMS, `Unknown config option: ${params.configId}=${params.value}`);
  }
  session.thought = params.value;
  reply(id, {});
  update(params.sessionId, { sessionUpdate: 'config_option_update', configOptions: configOptions(session) });
}

// --- Turnos ---
let activeTurn = null; // { cancelled, wake }: el turno en vuelo (uno a la vez, como espera Mage)
let nextRequestId = 1;
const pendingPermissions = new Map(); // id cadena de la petición -> resolve(outcome)

// Pide un permiso con `id` CADENA y espera la respuesta del cliente: 'allow' | 'deny' | 'cancelled'.
function askPermission(sessionId, toolCall) {
  const id = String(nextRequestId);
  nextRequestId += 1;
  return new Promise((resolve) => {
    pendingPermissions.set(id, resolve);
    write({ id, method: 'session/request_permission', params: { sessionId, toolCall, options: PERMISSION_OPTIONS } });
  });
}

function answerFromClient(message) {
  const resolve = pendingPermissions.get(String(message.id));
  if (resolve === undefined) return;
  pendingPermissions.delete(String(message.id));
  const outcome = message.result?.outcome ?? {};
  if (outcome.outcome === 'cancelled') return resolve('cancelled');
  resolve(outcome.optionId === 'allow' ? 'allow' : 'deny');
}

function cancelTurn() {
  if (activeTurn === null) return;
  activeTurn.cancelled = true;
  activeTurn.wake?.();
}

const toAcpPath = (path) => {
  const forward = path.replaceAll('\\', '/');
  return /^[A-Za-z]:/.test(forward) ? `/${forward}` : forward;
};

function executeCall(turnNumber) {
  const args = { CommandLine: 'echo mage-acp-ok', WaitMsBeforeAsync: 5000, toolSummary: 'Echo mage-acp-ok' };
  const toolCall = { toolCallId: `call_${turnNumber}`, name: 'run_command', args, status: 'pending', kind: 'execute', title: args.CommandLine, rawInput: args };
  return { toolCall, done: { rawOutput: { output: 'mage-acp-ok\n' } } };
}

function editCall(turnNumber, cwd) {
  const path = join(cwd, 'nota.txt');
  const args = { Content: 'dos', Overwrite: true, Path: path };
  const content = [{ type: 'diff', path, newText: 'dos' }];
  const toolCall = {
    toolCallId: `call_${turnNumber}`, name: 'write_file', args, status: 'pending', kind: 'edit', title: 'File nota.txt',
    locations: [{ path: path.replaceAll('\\', '/') }], rawInput: args, content,
  };
  const doneContent = [{ type: 'diff', path: toAcpPath(path), newText: 'dos', oldText: 'uno' }];
  return { toolCall, done: { locations: [{ path: toAcpPath(path) }], rawOutput: {}, content: doneContent } };
}

// Escenario con herramienta: devuelve el stopReason con el que acaba el turno.
async function toolScenario(sessionId, call) {
  update(sessionId, { sessionUpdate: 'tool_call', ...call.toolCall });
  const decision = await askPermission(sessionId, call.toolCall);
  if (decision === 'cancelled' || activeTurn.cancelled) return 'cancelled';
  const { toolCallId, name, args, kind } = call.toolCall;
  const outcome = decision === 'allow' ? { status: 'completed', ...call.done } : { status: 'failed', rawOutput: { output: DENIED_TEXT } };
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, name, args, kind, ...outcome });
  chunk(sessionId, 'agent_message_chunk', 'ok');
  return 'end_turn';
}

// Escenario lento: un trozo cada 50 ms hasta que llega `session/cancel`.
function slowScenario(sessionId) {
  return new Promise((resolve) => {
    if (activeTurn.cancelled) return resolve('cancelled');
    const timer = setInterval(() => chunk(sessionId, 'agent_message_chunk', 'trozo '), SLOW_CHUNK_MS);
    activeTurn.wake = () => {
      clearInterval(timer);
      resolve('cancelled');
    };
  });
}

function plainScenario(sessionId, hasImage) {
  chunk(sessionId, 'agent_message_chunk', hasImage ? 'rojo' : 'ok');
  return 'end_turn';
}

// Uso determinista POR TURNO: crece con el número de turno de la sesión, nunca se acumula.
function usageOf(turnNumber) {
  const inputTokens = 1000 + turnNumber;
  return { inputTokens, outputTokens: 1, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 0, totalTokens: inputTokens + 1 };
}

function promptParts(params) {
  const blocks = Array.isArray(params.prompt) ? params.prompt : [];
  const text = blocks.filter((block) => block?.type === 'text').map((block) => String(block.text ?? '')).join('\n');
  return { text, hasImage: blocks.some((block) => block?.type === 'image') };
}

async function runScenario(session, params, parts) {
  const sessionId = params.sessionId;
  if (parts.text.includes('[perm]')) return toolScenario(sessionId, executeCall(session.turns));
  if (parts.text.includes('[edit]')) return toolScenario(sessionId, editCall(session.turns, session.cwd));
  if (parts.text.includes('[slow]')) return slowScenario(sessionId);
  return plainScenario(sessionId, parts.hasImage);
}

async function prompt(id, params) {
  const session = sessions.get(String(params.sessionId));
  if (session === undefined) return fail(id, SESSION_NOT_FOUND, 'Session not found');
  const parts = promptParts(params);
  if (parts.text.includes('[fail]')) return fail(id, INTERNAL_ERROR, 'fake failure');
  session.turns += 1;
  activeTurn = { cancelled: false, wake: null };
  const stopReason = await runScenario(session, params, parts);
  activeTurn = null;
  if (stopReason !== 'end_turn') return reply(id, { stopReason });
  const usage = usageOf(session.turns);
  session.history.push({ user: parts.hasImage ? '[imagen]' : parts.text, agent: parts.hasImage ? 'rojo' : 'ok' });
  saveSessions();
  update(params.sessionId, { sessionUpdate: 'usage_update', used: usage.totalTokens, size: CONTEXT_SIZE });
  reply(id, { stopReason, usage });
}

const REQUESTS = {
  initialize,
  'session/new': sessionNew,
  'session/load': sessionLoad,
  'session/set_model': setModel,
  'session/set_mode': setMode,
  'session/set_config_option': setConfigOption,
  'session/prompt': prompt,
  'session/close': (id) => reply(id, {}),
};

// Un mensaje del cliente: una respuesta a nuestra petición de permiso, una notificación o una petición.
function handle(message) {
  if (message.method === undefined) return answerFromClient(message);
  if (message.method === 'session/cancel') return cancelTurn();
  if (message.id === undefined) return undefined;
  const handler = REQUESTS[message.method];
  if (handler === undefined) return fail(message.id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
  return handler(message.id, message.params ?? {});
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim().length === 0) return;
  if (LOG_FILE !== '') appendFileSync(LOG_FILE, `${line}\n`);
  const message = JSON.parse(line);
  Promise.resolve(handle(message)).catch((error) => {
    if (message.method !== undefined && message.id !== undefined) fail(message.id, INTERNAL_ERROR, error instanceof Error ? error.message : String(error));
  });
});
