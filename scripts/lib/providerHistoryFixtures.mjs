// Fixtures del historial de Codex y de agy para verify:gui: un CODEX_HOME y un perfil de agy en la carpeta de
// datos aislada del harness, con una conversación sintética cada uno (la misma forma medida que leen los
// lectores de main). Sin nada real del usuario y sin lanzar ningún CLI.
import { DatabaseSync } from 'node:sqlite';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CODEX_FIXTURE_ID = '11111111-2222-3333-4444-555555555555';
export const CODEX_FIXTURE_TITLE = 'Lista los ficheros';
export const AGY_FIXTURE_ID = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
export const AGY_FIXTURE_TITLE = 'Cuenta los ficheros del proyecto';
// Conversación de agy con las herramientas nativas de 1.5.29 (paso 132): la lee la comprobación de Ficheros y la de
// Contexto (con el uso guardado que siembra `seedAgyNativeUsageIndex` antes de arrancar).
export const AGY_NATIVE_FIXTURE_ID = 'aaaaaaaa-1111-2222-3333-cccccccccccc';
export const AGY_NATIVE_FIXTURE_TITLE = 'Lee c, edita a y crea b';
export const AGY_NATIVE_FIXTURE_FILES = { read: 'c.txt', edited: 'a.txt', created: 'b.txt' };
// Uso que Mage habría guardado de esa conversación (los números del turno medido con agy 1.5.29).
export const AGY_NATIVE_FIXTURE_USAGE = {
  context: { totalTokens: 13023, maxTokens: 1048576, percentage: 1.24, categories: [] },
  totals: { turns: 1, inputTokens: 12942, cachedTokens: 0, outputTokens: 81, thinkingTokens: 0, lastInputTokens: 12942 },
  lastTurn: { inputTokens: 12942, outputTokens: 81, totalTokens: 13023, thinkingTokens: 0, cacheReadTokens: 0 },
};
// Versión del índice de conversaciones (CONVERSATION_INDEX_VERSION de src/shared/conversationIndex.ts).
const CONVERSATION_INDEX_VERSION = 2;
const AGY_NATIVE_TOOL_STEP = 132;
// Hilo de Codex con un `thread/revert` (forma medida con codex-cli 0.164.0): el rollout original conserva el turno
// descartado y el segmento solo trae su `session_meta`. Los turnos VIGENTES los sirve el app-server falso
// (scripts/fake-codex-app-server.mjs) desde `<CODEX_HOME>/fake-app-server-turns.json`.
export const CODEX_REVERT_FIXTURE_ID = '22222222-3333-4444-5555-666666666666';
export const CODEX_REVERT_FIXTURE_TITLE = 'Revisa el proyecto';
export const CODEX_REVERT_KEPT = 'Hay un fichero.';
export const CODEX_REVERT_DROPPED = 'descartado-por-el-revert';
const FAKE_TURNS_FILE = 'fake-app-server-turns.json';

const varint = (value) => {
  const out = [];
  let rest = value;
  while (rest >= 0x80) { out.push((rest % 0x80) | 0x80); rest = Math.floor(rest / 0x80); }
  return [...out, rest];
};
const text = (field, value) => { const data = [...Buffer.from(value, 'utf8')]; return [...varint(field * 8 + 2), ...varint(data.length), ...data]; };
const message = (field, ...inner) => { const data = inner.flat(); return [...varint(field * 8 + 2), ...varint(data.length), ...data]; };
const number = (field, value) => [...varint(field * 8), ...varint(value)];
const step = (stepType, ...fields) => Buffer.from([...number(1, stepType), ...fields.flat()]);
const meta = (...extra) => message(5, message(1, number(1, 1790853405)), ...extra);

// Pasos con la forma medida en agy 1.2.14 / 1.3.1: 14 usuario, 15 modelo, y uno de herramienta (metadatos 5.4).
function agySteps(cwd) {
  const uri = `file:///${cwd.replaceAll('\\', '/')}`;
  return [
    step(14, meta(), message(19, text(2, AGY_FIXTURE_TITLE), message(12, message(1), text(12, uri)))),
    step(9, meta(message(4, text(1, 'call1'), text(2, 'list_dir'), text(3, '{"DirectoryPath":"x","toolAction":"a","toolSummary":"b"}'))), message(14, text(3, 'a.txt\nb.txt'))),
    step(15, meta(), message(20, text(1, 'Hay dos ficheros.'))),
  ];
}

// Pasos con la forma medida en agy 1.5.29: el usuario (con su carpeta) y tres herramientas nativas de tipo 132.
function agyNativeSteps(cwd) {
  const uri = `file:///${cwd.replaceAll('\\', '/')}`;
  const file = (name) => join(cwd, name);
  const tool = (id, name, args) => step(AGY_NATIVE_TOOL_STEP, meta(message(4, text(1, id), text(2, name), text(3, JSON.stringify(args)))), message(14, text(3, 'ok')));
  return [
    step(14, meta(), message(19, text(2, AGY_NATIVE_FIXTURE_TITLE), message(12, message(1), text(12, uri)))),
    tool('call1', 'read_file', { Path: file(AGY_NATIVE_FIXTURE_FILES.read), toolSummary: 'Leer' }),
    tool('call2', 'edit_file', { Path: file(AGY_NATIVE_FIXTURE_FILES.edited), Target: 'uno', Replacement: 'dos' }),
    tool('call3', 'write_file', { Content: 'nuevo', Overwrite: true, Path: file(AGY_NATIVE_FIXTURE_FILES.created) }),
  ];
}

// La base de esa conversación en el perfil de la cuenta de agy, con la carpeta de trabajo `cwd`.
export function seedAgyNativeConversation(agyHome, cwd) {
  const dbPath = join(agyHome, '.gemini', 'antigravity-cli', 'conversations', `${AGY_NATIVE_FIXTURE_ID}.db`);
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE steps (idx integer, step_type integer NOT NULL DEFAULT 0, step_payload blob, PRIMARY KEY (idx))');
  const insert = db.prepare('INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)');
  agyNativeSteps(cwd).forEach((payload, index) => insert.run(index, index === 0 ? 14 : AGY_NATIVE_TOOL_STEP, payload));
  db.close();
  return dbPath;
}

// Antes de arrancar (main lee el índice una vez): el uso guardado de esa conversación, sin pisar lo que ya hubiera.
export function seedAgyNativeUsageIndex(indexFile) {
  const current = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf-8')) : { version: CONVERSATION_INDEX_VERSION, conversations: {}, artifacts: {} };
  const conversations = { ...current.conversations, [AGY_NATIVE_FIXTURE_ID]: { provider: 'agy', providerUsage: AGY_NATIVE_FIXTURE_USAGE } };
  mkdirSync(dirname(indexFile), { recursive: true });
  writeFileSync(indexFile, JSON.stringify({ ...current, conversations }), 'utf-8');
}

function seedCodexRevertThread(codexHome) {
  const day = join(codexHome, 'sessions', '2026', '10', '06');
  mkdirSync(day, { recursive: true });
  const name = `rollout-2026-10-06T10-00-00-${CODEX_REVERT_FIXTURE_ID}`;
  const line = (ordinal, type, payload) => JSON.stringify({ timestamp: `2026-10-06T10:00:0${ordinal}.000Z`, ordinal, type, payload });
  const message = (role, body) => ({ type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text: body }] });
  const original = [
    line(0, 'session_meta', { id: CODEX_REVERT_FIXTURE_ID, timestamp: '2026-10-06T10:00:00.000Z', cwd: 'C:\\proyecto', cli_version: '0.164.0' }),
    line(1, 'response_item', message('user', CODEX_REVERT_FIXTURE_TITLE)),
    line(2, 'response_item', { type: 'function_call', call_id: 'call_1', name: 'shell', arguments: JSON.stringify({ command: ['dir'] }) }),
    line(3, 'response_item', { type: 'function_call_output', call_id: 'call_1', output: 'a.txt' }),
    line(4, 'response_item', message('assistant', CODEX_REVERT_KEPT)),
    line(5, 'response_item', message('user', `Pregunta ${CODEX_REVERT_DROPPED}`)),
    line(6, 'response_item', message('assistant', `Respuesta ${CODEX_REVERT_DROPPED}`)),
  ];
  writeFileSync(join(day, `${name}.jsonl`), `${original.join('\n')}\n`);
  const segmentMeta = { timestamp: '2026-10-06T10:01:00.000Z', type: 'session_meta', payload: { id: CODEX_REVERT_FIXTURE_ID, cwd: 'C:\\proyecto' } };
  writeFileSync(join(day, `${name}_bbbbbbbb-0000-0000-0000-000000000001.jsonl`), `${JSON.stringify(segmentMeta)}\n`);
  const turns = [{ id: 'turn-1', items: [
    { type: 'userMessage', id: 'item-u1', content: [{ type: 'text', text: CODEX_REVERT_FIXTURE_TITLE, text_elements: [] }] },
    { type: 'commandExecution', id: 'item-c1', command: 'dir', cwd: 'C:\\proyecto', status: 'completed', aggregatedOutput: 'a.txt', exitCode: 0 },
    { type: 'agentMessage', id: 'item-a1', text: CODEX_REVERT_KEPT },
  ] }];
  writeFileSync(join(codexHome, FAKE_TURNS_FILE), JSON.stringify({ [CODEX_REVERT_FIXTURE_ID]: turns }));
}

export function seedProviderHistory({ userDataDir, repoRoot }) {
  const root = join(userDataDir, 'provider-history-fixtures');
  const codexHome = join(root, '.codex-vgfixture');
  const agyHome = join(root, 'agy-vgfixture');
  // Segunda cuenta de Codex, vacía: destino de las migraciones (nunca se lanza ningún CLI contra ella).
  const codexHome2 = join(root, '.codex-vgfixture2');
  mkdirSync(codexHome2, { recursive: true });
  const rollout = join(codexHome, 'sessions', '2026', '10', '05', `rollout-2026-10-05T10-00-00-${CODEX_FIXTURE_ID}.jsonl`);
  mkdirSync(dirname(rollout), { recursive: true });
  copyFileSync(join(repoRoot, 'src', 'shared', 'fixtures', 'codex-rollout.jsonl'), rollout);
  // `copyFileSync` conserva en Windows el mtime del fichero del repositorio (la hora del checkout), y el historial de Codex
  // fecha la conversación por él: se pone a «ahora» para que la fila diga siempre lo mismo.
  const now = new Date();
  utimesSync(rollout, now, now);
  seedCodexRevertThread(codexHome);
  const dbPath = join(agyHome, '.gemini', 'antigravity-cli', 'conversations', `${AGY_FIXTURE_ID}.db`);
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE steps (idx integer, step_type integer NOT NULL DEFAULT 0, step_payload blob, PRIMARY KEY (idx))');
  const insert = db.prepare('INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)');
  agySteps('C:\\proyecto').forEach((payload, index) => insert.run(index, [14, 9, 15][index], payload));
  db.close();
  // Registro de cuentas: Codex de suscripción SIN auth.json (no se sondea con el CLI) y agy por clave.
  const registry = { version: 1, accounts: [
    { providerId: 'codex', authKind: 'subscription', name: 'vgfixture', home: codexHome },
    { providerId: 'agy', authKind: 'api-key', name: 'vgfixture', home: agyHome },
    { providerId: 'codex', authKind: 'subscription', name: 'vgfixture2', home: codexHome2 },
  ] };
  const registryPath = join(userDataDir, 'provider-accounts.json');
  writeFileSync(registryPath, JSON.stringify(registry));
  return { codexHome, codexHome2, agyHome, cleanup: () => { rmSync(registryPath, { force: true }); rmSync(root, { recursive: true, force: true }); } };
}
