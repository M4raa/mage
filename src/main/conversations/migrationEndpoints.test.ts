import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountProviderId } from '@shared/accounts';
import type { CodexTurn } from '@shared/codexTranscript';
import type { NeutralConversation } from '@shared/neutralConversation';
import { readActiveBranchEntries } from '../transcripts/activeBranchReader';
import { TranscriptService } from '../transcripts/transcriptService';
import { AgyHistoryService } from './agyHistory';
import { createAgySqliteStore, writeAgyConversationDb } from './agySqliteStore';
import { CodexHistoryService } from './codexHistory';
import { UserFacingError } from '@shared/i18n/localizedText';
import { ConversationMigrationService } from './conversationMigration';
import { createMigrationEndpoints } from './migrationEndpoints';
import { readHeadText, readRolloutText, readTailText } from './rolloutFile';
import { agyDbContent, claudeTranscriptText } from './nativeWriters';
import { resolveTranscriptPath } from '../transcripts/transcriptPath';

// Migración de punta a punta sobre ficheros y bases SQLite REALES en una carpeta temporal: solo el CLI de Codex
// (`thread/delete`) es falso. Los CLI de verdad se comprueban con los spikes (`spike/*-spike.mjs`).

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ROLLOUT = join(__dirname, '..', '..', 'shared', 'fixtures', 'codex-rollout.jsonl');
const THREAD = '11111111-2222-3333-4444-555555555555';
const CWD = 'C:\\proyecto';

// `codexProviders`: el proveedor con el que Mage lanza cada cuenta de Codex (por defecto, `openai`).
function world(listTurns: (home: string, threadId: string) => Promise<readonly CodexTurn[]> = async () => [], codexProviders: { readonly codexA?: string; readonly codexB?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mage-migrate-'));
  roots.push(root);
  const dirs = { claudeA: join(root, '.claude-a'), claudeB: join(root, '.claude-b'), codexA: join(root, '.codex-a'), codexB: join(root, '.codex-b'), agyA: join(root, 'agy-a'), agyB: join(root, 'agy-b'), agyReal: join(root, 'agy-real') };
  const codexProviderByDir = new Map([[dirs.codexA, codexProviders.codexA], [dirs.codexB, codexProviders.codexB]]);
  let counter = 0;
  const fsDeps = {
    exists: existsSync,
    listDir: (path: string) => readdirSync(path),
    isDirectory: (path: string) => statSync(path).isDirectory(),
    statFile: (path: string) => ({ mtimeMs: statSync(path).mtimeMs, sizeBytes: statSync(path).size }),
    readPrefix: readHeadText,
    readSuffix: readTailText,
  };
  const codexHistory = new CodexHistoryService(fsDeps, vi.fn());
  const agyHistory = new AgyHistoryService(createAgySqliteStore(), vi.fn());
  const deleted: string[] = [];
  const pendingCuts = new Map<string, string>();
  const transcripts = new TranscriptService({ exists: existsSync, sizeOf: (path) => (existsSync(path) ? statSync(path).size : -1), createReadStream: (path, start) => createReadStream(path, { encoding: 'utf8', ...(start === undefined ? {} : { start }) }) });
  const endpoints = createMigrationEndpoints({
    exists: existsSync,
    readText: readRolloutText,
    writeText: (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    copyFile: (from, to) => { mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); },
    removeFile: (path) => rmSync(path, { force: true }),
    nowMs: () => Date.parse('2026-10-07T10:00:00Z'),
    newId: () => `00000000-0000-4000-8000-${String((counter += 1)).padStart(12, '0')}`,
    claude: {
      readActiveBranch: (path, pendingCutUuid) => readActiveBranchEntries(transcripts, path, { ...(pendingCutUuid === null ? {} : { pendingCutUuid }), onMissingParent: vi.fn() }),
      pendingCutOf: (sessionId) => pendingCuts.get(sessionId) ?? null,
      deleteConversation: (ref) => { deleted.push(ref.sessionId); rmSync(resolveTranscriptPath(ref.accountDir, ref.cwd, ref.sessionId), { force: true }); } },
    codex: { homeOf: (dir) => dir, providerOf: (dir) => codexProviderByDir.get(dir) ?? 'openai', history: codexHistory, listTurns, deleteThread: async (home, id) => { deleted.push(id); const path = codexHistory.findRollout(home, id); if (path !== null) rmSync(path); } },
    agy: { profileOf: (dir) => dir, externalOf: (dir) => (dir === dirs.agyA ? [dirs.agyReal] : []), history: agyHistory, writeDb: writeAgyConversationDb },
  });
  const light = {
    transcriptPathFor: (sessionId: string, atMs: number) => join(root, 'light-copies', `${sessionId}-${atMs}.md`),
    writeText: (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); },
    removeFile: (path: string) => rmSync(path, { force: true }),
    nowMs: () => Date.parse('2026-12-05T10:00:00Z'),
    isInside: () => false,
  };
  return { dirs, service: new ConversationMigrationService(endpoints, light), codexHistory, agyHistory, deleted, endpoints, listTurns, pendingCuts };
}

// El rollout de ejemplo con el proveedor que Codex escribe en el `session_meta` de sus hilos.
function rolloutWithProvider(provider: string): string {
  const [meta, ...rest] = readFileSync(ROLLOUT, 'utf8').split('\n');
  const parsed = JSON.parse(meta!) as { payload: Record<string, unknown> };
  return [JSON.stringify({ ...parsed, payload: { ...parsed.payload, model_provider: provider } }), ...rest].join('\n');
}

function seedCodex(home: string, provider = 'openai'): string {
  const day = join(home, 'sessions', '2026', '10', '05');
  mkdirSync(day, { recursive: true });
  const text = rolloutWithProvider(provider);
  writeFileSync(join(day, `rollout-2026-10-05T08-00-00-${THREAD}.jsonl`), text);
  return text;
}

function sessionMetaProvider(path: string): unknown {
  return (JSON.parse(readFileSync(path, 'utf8').split('\n')[0]!) as { payload: { model_provider?: unknown } }).payload.model_provider;
}

// Un segmento junto al rollout original: lo que deja un `thread/revert` en la cuenta.
function seedSegment(home: string): void {
  const day = join(home, 'sessions', '2026', '10', '05');
  const meta = JSON.stringify({ timestamp: '2026-10-06T00:00:00.000Z', type: 'session_meta', payload: { id: THREAD, cwd: CWD } }) + '\n';
  writeFileSync(join(day, `rollout-2026-10-05T08-00-00-${THREAD}_aaaaaaaa-0000-0000-0000-000000000001.jsonl`), meta);
}

const VIGENTES: CodexTurn[] = [{
  id: 't1',
  items: [
    { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'Turno vigente' }] },
    { type: 'agentMessage', id: 'a1', text: 'Respuesta vigente' },
  ],
}];

describe('migración de punta a punta', () => {
  it('codexAClaude_escribeLaTranscripcionNativaYRetiraElHilo', async () => {
    const w = world();
    seedCodex(w.dirs.codexA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' });

    const file = resolveTranscriptPath(w.dirs.claudeB, CWD, result.sessionId);
    expect(existsSync(file)).toBe(true);
    const back = await w.endpoints.claude.source.read({ accountDir: w.dirs.claudeB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'tool', 'tool', 'assistant']);
    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).toBeNull();
    expect(w.deleted).toContain(THREAD);
  });

  it('claudeAAgy_escribeLaBaseYQuitaLaTranscripcionDeOrigen', async () => {
    const w = world();
    const sessionId = 'claude-origen-1';
    const source = resolveTranscriptPath(w.dirs.claudeA, CWD, sessionId);
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, claudeTranscriptText({ cwd: CWD, title: 't', items: [{ kind: 'user', text: 'hola agy', atMs: null }, { kind: 'assistant', text: 'hola', atMs: null }] }, { sessionId, newId: () => `u-${Math.random()}`, clock: { baseMs: 0 } }));

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.claudeA, sourceProvider: 'claude', sessionId, cwd: CWD, destAccountDir: w.dirs.agyB, destProvider: 'agy' });

    expect(w.agyHistory.findDb(w.dirs.agyB, result.sessionId)).not.toBeNull();
    expect(w.agyHistory.list(w.dirs.agyB, w.dirs.agyB)[0]).toMatchObject({ title: 'hola agy', providerId: 'agy' });
    expect(existsSync(source)).toBe(false);
  });

  it('agyACodex_laConversacionDeAgySeEscribeComoRolloutYSeRetiraDeAgy', async () => {
    const w = world();
    const sessionId = 'aaaaaaaa-0000-4000-8000-000000000001';
    w.endpoints.agy.sink.write({ cwd: CWD, title: 't', items: [{ kind: 'user', text: 'pregunta', atMs: null }, { kind: 'assistant', text: 'respuesta', atMs: null }] }, { accountDir: w.dirs.agyA });
    const [created] = w.agyHistory.list(w.dirs.agyA, w.dirs.agyA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.agyA, sourceProvider: 'agy', sessionId: created!.sessionId, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(sessionId).toBeTruthy();
    expect(w.codexHistory.list(w.dirs.codexB)[0]).toMatchObject({ sessionId: result.sessionId, title: 'pregunta' });
    expect(w.agyHistory.findDb(w.dirs.agyA, created!.sessionId)).toBeNull();
  });

  it('codexACodex_copiaElRolloutSinPerdidaConElMismoIdYRetiraElOrigen', async () => {
    const w = world();
    const seeded = seedCodex(w.dirs.codexA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(result.sessionId).toBe(THREAD);
    const copied = w.codexHistory.findRollout(w.dirs.codexB, THREAD);
    expect(copied).not.toBeNull();
    expect(readFileSync(copied!, 'utf8')).toBe(seeded);
    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).toBeNull();
  });

  it.each([
    ['suscripcion', 'openai'],
    ['cuenta por clave de OpenAI', 'mage-openai'],
    ['cuenta con otro proveedor', 'mage-otro'],
  ])('agyACodex_%s_elRolloutDeclaraElProveedorDeLaCuentaDestino', async (_kind, provider) => {
    const w = world(async () => [], { codexB: provider });
    w.endpoints.agy.sink.write({ cwd: CWD, title: 't', items: [{ kind: 'user', text: 'pregunta', atMs: null }, { kind: 'assistant', text: 'respuesta', atMs: null }] }, { accountDir: w.dirs.agyA });
    const [created] = w.agyHistory.list(w.dirs.agyA, w.dirs.agyA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.agyA, sourceProvider: 'agy', sessionId: created!.sessionId, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(sessionMetaProvider(w.codexHistory.findRollout(w.dirs.codexB, result.sessionId)!)).toBe(provider);
  });

  it.each([
    ['cuenta por clave de OpenAI', 'mage-openai'],
    ['cuenta con otro proveedor', 'mage-otro'],
  ])('codexACodex_%s_noCopiaElRolloutYLoEscribeConElProveedorDelDestino', async (_kind, provider) => {
    const w = world(async () => [], { codexB: provider });
    seedCodex(w.dirs.codexA, 'openai');

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(result.sessionId).not.toBe(THREAD);
    expect(sessionMetaProvider(w.codexHistory.findRollout(w.dirs.codexB, result.sessionId)!)).toBe(provider);
    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).toBeNull();
  });

  // Un rollout comprimido (.zst) no se copia tal cual: se lee descomprimido y se escribe como un `.jsonl` nuevo.
  it('codexACodex_rolloutZst_seMigraLeyendoloYRetiraElOrigen', async () => {
    const w = world();
    const day = join(w.dirs.codexA, 'sessions', '2026', '10', '05');
    mkdirSync(day, { recursive: true });
    const zst = join(day, `rollout-2026-10-05T08-00-00-${THREAD}.jsonl.zst`);
    writeFileSync(zst, zstdCompressSync(readFileSync(ROLLOUT)));

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    const written = w.codexHistory.findRollout(w.dirs.codexB, result.sessionId);
    expect(written?.endsWith('.jsonl')).toBe(true);
    expect(w.codexHistory.list(w.dirs.codexB)[0]).toMatchObject({ sessionId: result.sessionId, title: 'Lista los ficheros' });
    expect(existsSync(zst)).toBe(false);
  });

  it('codexACodex_elDestinoYaTieneLaConversacion_lanzaYNoTocaElOrigen', async () => {
    const w = world();
    seedCodex(w.dirs.codexA);
    seedCodex(w.dirs.codexB);

    await expect(w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' }))
      .rejects.toThrow('ya tiene la conversación');

    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).not.toBeNull();
  });

  it('agyDelPerfilRealDelUsuario_seMigraPeroSuBaseNoSeBorra', async () => {
    const w = world();
    const id = 'bbbbbbbb-0000-4000-8000-000000000002';
    const content = agyDbContent({ cwd: CWD, title: 't', items: [{ kind: 'user', text: 'del cli real', atMs: null }, { kind: 'assistant', text: 'ok', atMs: null }] },
      { conversationId: id, trajectoryId: 'traj', newId: () => 'step-id', clock: { baseMs: 0 } });
    writeAgyConversationDb(join(w.dirs.agyReal, '.gemini', 'antigravity-cli', 'conversations', `${id}.db`), content);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.agyA, sourceProvider: 'agy', sessionId: id, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(w.codexHistory.list(w.dirs.codexB)[0]).toMatchObject({ sessionId: result.sessionId, title: 'del cli real' });
    expect(w.agyHistory.findDb(w.dirs.agyReal, id)).not.toBeNull();
  });

  it('codexSinRevertAClaude_leeElRolloutSinLlamarAlCli', async () => {
    const listTurns = vi.fn(async () => VIGENTES);
    const w = world(listTurns);
    seedCodex(w.dirs.codexA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' });

    const back = await w.endpoints.claude.source.read({ accountDir: w.dirs.claudeB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'tool', 'tool', 'assistant']);
    expect(listTurns).not.toHaveBeenCalled();
  });

  it('codexConRevertAClaude_migraSoloLosTurnosVigentes', async () => {
    const listTurns = vi.fn(async () => VIGENTES);
    const w = world(listTurns);
    seedCodex(w.dirs.codexA);
    seedSegment(w.dirs.codexA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' });

    const back = await w.endpoints.claude.source.read({ accountDir: w.dirs.claudeB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(back.items[0]).toMatchObject({ text: 'Turno vigente' });
    expect(listTurns).toHaveBeenCalledWith(w.dirs.codexA, THREAD);
    expect(w.deleted).toContain(THREAD);
  });

  it('codexConRevertACodex_noCopiaElRolloutYEscribeLosTurnosVigentes', async () => {
    const w = world(async () => VIGENTES);
    seedCodex(w.dirs.codexA);
    seedSegment(w.dirs.codexA);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    expect(result.sessionId).not.toBe(THREAD);
    expect(w.codexHistory.findRollout(w.dirs.codexB, THREAD)).toBeNull();
    const back = await w.endpoints.codex.source.read({ accountDir: w.dirs.codexB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'assistant']);
    expect(back.items[0]).toMatchObject({ text: 'Turno vigente' });
  });

  it('codexConRevert_laRpcFalla_noEscribeNadaYNoTocaElOrigen', async () => {
    const w = world(async () => { throw new Error('Codex rechazó thread/turns/list: x'); });
    seedCodex(w.dirs.codexA);
    seedSegment(w.dirs.codexA);

    await expect(w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' }))
      .rejects.toThrow('Codex rechazó thread/turns/list');

    expect(existsSync(join(w.dirs.claudeB, 'projects'))).toBe(false);
    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).not.toBeNull();
    expect(w.deleted).toEqual([]);
  });
});

// Una transcripción de Claude escrita a mano en la cuenta A: cada línea con su LF, como el CLI, y `tail` sin él.
function seedClaudeLines(w: ReturnType<typeof world>, sessionId: string, lines: readonly string[], tail = ''): string {
  const file = resolveTranscriptPath(w.dirs.claudeA, CWD, sessionId);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.map((line) => `${line}\n`).join('') + tail);
  return file;
}

const claudeLine = (uuid: string, parentUuid: string | null, role: 'user' | 'assistant', text: string): string => JSON.stringify({
  type: role, uuid, parentUuid, isSidechain: false, sessionId: 'claude-rama', timestamp: '2026-10-07T09:00:00.000Z',
  message: role === 'user' ? { role, content: text } : { id: `msg-${uuid}`, role, content: [{ type: 'text', text }] },
});

describe('migración — transcripciones de Claude como las deja el CLI', () => {
  it('claudeACodex_conRebobinado_migraSoloLaRamaActiva', async () => {
    const w = world();
    seedClaudeLines(w, 'claude-rama', [
      claudeLine('u1', null, 'user', 'pregunta'), claudeLine('a1', 'u1', 'assistant', 'respuesta'),
      claudeLine('u2', 'a1', 'user', 'turno descartado'), claudeLine('a2', 'u2', 'assistant', 'respuesta descartada'),
      claudeLine('u3', 'a1', 'user', 'turno vigente'), claudeLine('a3', 'u3', 'assistant', 'respuesta vigente'),
    ]);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.claudeA, sourceProvider: 'claude', sessionId: 'claude-rama', cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    const back = await w.endpoints.codex.source.read({ accountDir: w.dirs.codexB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => (i.kind === 'tool' ? i.name : i.text))).toEqual(['pregunta', 'respuesta', 'turno vigente', 'respuesta vigente']);
  });

  it('claudeACodex_rebobinadoSinMensajeNuevo_respetaElCortePendiente', async () => {
    const w = world();
    w.pendingCuts.set('claude-rama', 'u2');
    seedClaudeLines(w, 'claude-rama', [
      claudeLine('u1', null, 'user', 'pregunta'), claudeLine('a1', 'u1', 'assistant', 'respuesta'),
      claudeLine('u2', 'a1', 'user', 'turno rebobinado'), claudeLine('a2', 'u2', 'assistant', 'respuesta rebobinada'),
    ]);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.claudeA, sourceProvider: 'claude', sessionId: 'claude-rama', cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    const back = await w.endpoints.codex.source.read({ accountDir: w.dirs.codexB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => (i.kind === 'tool' ? i.name : i.text))).toEqual(['pregunta', 'respuesta']);
  });

  it('claudeACodex_ultimaLineaAMedioEscribir_migraLoQueYaEstaEscrito', async () => {
    const w = world();
    seedClaudeLines(w, 'claude-rama', [claudeLine('u1', null, 'user', 'pregunta'), claudeLine('a1', 'u1', 'assistant', 'respuesta')], '{"type":"assistant","uuid":"a2","mess');

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.claudeA, sourceProvider: 'claude', sessionId: 'claude-rama', cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' });

    const back = await w.endpoints.codex.source.read({ accountDir: w.dirs.codexB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => (i.kind === 'tool' ? i.name : i.text))).toEqual(['pregunta', 'respuesta']);
  });

  it('claudeACodex_transcripcionInexistente_lanzaLaClaveConElProveedorYElId', async () => {
    const w = world();

    const err: unknown = await w.service
      .migrate({ sourceAccountDir: w.dirs.claudeA, sourceProvider: 'claude', sessionId: 'claude-nada', cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' })
      .catch((e: unknown) => e);

    expect((err as UserFacingError).localized).toEqual({ key: 'errors.conversations.sourceMissing', values: { provider: 'Claude', id: 'claude-nada' } });
  });

  it('codexAClaude_ultimaLineaDelRolloutAMedioEscribir_migraLoQueYaEstaEscrito', async () => {
    const w = world();
    seedCodex(w.dirs.codexA);
    const rollout = w.codexHistory.findRollout(w.dirs.codexA, THREAD)!;
    writeFileSync(rollout, `${readFileSync(rollout, 'utf8')}{"timestamp":"2026-10-05T08:00:09.000Z","type":"response_item","payl`);

    const result = await w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' });

    const back = await w.endpoints.claude.source.read({ accountDir: w.dirs.claudeB, sessionId: result.sessionId, cwd: CWD });
    expect(back.items.map((i) => i.kind)).toEqual(['user', 'tool', 'tool', 'assistant']);
  });

  it('codexAClaude_lineaCorruptaEnMedio_lanzaConSuNumeroYNoTocaNada', async () => {
    const w = world();
    seedCodex(w.dirs.codexA);
    const rollout = w.codexHistory.findRollout(w.dirs.codexA, THREAD)!;
    const lines = readFileSync(rollout, 'utf8').split('\n');
    writeFileSync(rollout, [lines[0], '{roto', ...lines.slice(1)].join('\n'));

    await expect(w.service.migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.claudeB, destProvider: 'claude' }))
      .rejects.toThrow(/línea 2/);

    expect(existsSync(join(w.dirs.claudeB, 'projects'))).toBe(false);
    expect(w.codexHistory.findRollout(w.dirs.codexA, THREAD)).not.toBeNull();
  });
});

// Conversaciones sintéticas variadas por todos los pares de proveedores: lo que se lee en el destino es lo del origen.
const RARE_TEXT = `Ünïcödé 🧪 «comillas» "dobles" \\barras\\ ${String.fromCharCode(0x2028)}sep\ttab\nvarias\r\nlíneas <tag> & {"json": 1} \u0000fin \u001b[32mcolor\u001b[0m`;
const VARIED: NeutralConversation = { cwd: CWD, title: 'Variada', items: [
  { kind: 'user', text: `primera ${RARE_TEXT}`, atMs: null },
  { kind: 'assistant', text: 'miro', atMs: null },
  { kind: 'tool', id: 'call_a', name: 'Bash', input: { command: 'ls' }, output: 'a.txt', isError: false, atMs: null },
  { kind: 'tool', id: 'call_b', name: 'Read', input: { file_path: 'x' }, output: 'no existe', isError: true, atMs: null },
  { kind: 'tool', id: 'call_c', name: 'Glob', input: {}, output: '', isError: false, atMs: null },
  { kind: 'assistant', text: 'uno', atMs: null },
  { kind: 'assistant', text: 'dos seguidas', atMs: null },
  { kind: 'user', text: 'segunda', atMs: null },
  { kind: 'assistant', text: RARE_TEXT, atMs: null },
] };
const LONG: NeutralConversation = { cwd: CWD, title: 'Larga', items: Array.from({ length: 400 }, (_, i) => ({ kind: i % 2 === 0 ? 'user' : 'assistant', text: `mensaje ${i}`, atMs: null }) as const) };
const PAIRS = [['claude', 'codex'], ['claude', 'agy'], ['codex', 'claude'], ['codex', 'agy'], ['agy', 'claude'], ['agy', 'codex']] as const;
const accountOf = (w: ReturnType<typeof world>, provider: AccountProviderId, side: 'A' | 'B'): string => w.dirs[`${provider}${side}`];
const textsOf = (conversation: NeutralConversation, kind: 'user' | 'assistant'): string[] =>
  conversation.items.flatMap((i) => (i.kind === kind ? [i.text] : []));

describe('migración — conversaciones variadas por todos los pares', () => {
  it.each(PAIRS)('%s → %s: la variada llega con sus mensajes y sus herramientas', async (from, to) => {
    const w = world();
    const seeded = w.endpoints[from].sink.write(VARIED, { accountDir: accountOf(w, from, 'A') });

    const result = await w.service.migrate({ sourceAccountDir: accountOf(w, from, 'A'), sourceProvider: from, sessionId: seeded.sessionId, cwd: CWD, destAccountDir: accountOf(w, to, 'B'), destProvider: to });

    const origin = await w.endpoints[from].source.read({ accountDir: accountOf(w, from, 'A'), sessionId: seeded.sessionId, cwd: CWD }).catch(() => null);
    const back = await w.endpoints[to].source.read({ accountDir: accountOf(w, to, 'B'), sessionId: result.sessionId, cwd: CWD });
    expect(origin).toBeNull();
    expect(textsOf(back, 'user')).toEqual(textsOf(VARIED, 'user'));
    expect(textsOf(back, 'assistant').filter((t) => !t.startsWith('[herramienta '))).toEqual(expect.arrayContaining(['miro', 'uno', 'dos seguidas', RARE_TEXT]));
  });

  it.each(PAIRS)('%s → %s: una larga llega entera', async (from, to) => {
    const w = world();
    const seeded = w.endpoints[from].sink.write(LONG, { accountDir: accountOf(w, from, 'A') });

    const result = await w.service.migrate({ sourceAccountDir: accountOf(w, from, 'A'), sourceProvider: from, sessionId: seeded.sessionId, cwd: CWD, destAccountDir: accountOf(w, to, 'B'), destProvider: to });

    const back = await w.endpoints[to].source.read({ accountDir: accountOf(w, to, 'B'), sessionId: result.sessionId, cwd: CWD });
    expect(back.items).toHaveLength(LONG.items.length);
  });
});

// La copia ligera, con los escritores y lectores reales: también entre cuentas del MISMO proveedor (Claude incluido).
const LIGHT_PAIRS = [...PAIRS, ['claude', 'claude'], ['codex', 'codex'], ['agy', 'agy']] as const;

describe('migración — copia ligera por todos los pares', () => {
  it.each(LIGHT_PAIRS)('%s → %s: la copia se lee con el resumen y la original sigue', async (from, to) => {
    const w = world();
    const seeded = w.endpoints[from].sink.write(VARIED, { accountDir: accountOf(w, from, 'A') });
    const ref = { accountDir: accountOf(w, from, 'A'), sessionId: seeded.sessionId, cwd: CWD };

    const result = await w.service.migrate({ sourceAccountDir: ref.accountDir, sourceProvider: from, sessionId: ref.sessionId, cwd: CWD, destAccountDir: accountOf(w, to, 'B'), destProvider: to, mode: 'light', title: 'Variada' });

    const copy = await w.endpoints[to].source.read({ accountDir: accountOf(w, to, 'B'), sessionId: result.sessionId, cwd: CWD });
    const origin = await w.endpoints[from].source.read(ref);
    const transcriptPath = result.lightCopyOf!.transcriptPath;
    expect(copy.items.map((item) => item.kind)).toEqual(['user', 'assistant']);
    expect(textsOf(copy, 'user')[0]).toContain(transcriptPath);
    expect(origin.items).toHaveLength(VARIED.items.length);
    expect(readFileSync(transcriptPath, 'utf8')).toContain('no existe');
  });
});

describe('migrationEndpoints — errores de cara al usuario', () => {
  it('migrate_codexDestinoYaTieneLaConversacion_lanzaLaClaveConElId', async () => {
    const w = world();
    seedCodex(w.dirs.codexA);
    seedCodex(w.dirs.codexB);

    const err: unknown = await w.service
      .migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as UserFacingError).localized).toEqual({ key: 'errors.conversations.destinationHasConversation', values: { sessionId: THREAD } });
  });

  it('migrate_codexOrigenInexistente_lanzaLaClaveConElProveedorYElId', async () => {
    const w = world();

    const err: unknown = await w.service
      .migrate({ sourceAccountDir: w.dirs.codexA, sourceProvider: 'codex', sessionId: THREAD, cwd: CWD, destAccountDir: w.dirs.codexB, destProvider: 'codex' })
      .catch((e: unknown) => e);

    expect((err as UserFacingError).localized).toEqual({ key: 'errors.conversations.sourceMissing', values: { provider: 'Codex', id: THREAD } });
  });
});
