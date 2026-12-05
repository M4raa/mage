import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { forgetDeletedConversation, forgetMigratedSource, removeLightCopyTranscript, type LightCopyTranscriptDeps } from './deletedConversation';
import { RewindStateStore, type RewindStateStoreDeps } from './rewindStateStore';

const PATH = '/data/rewind-state.json';
const SESSION = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

// FS en memoria: `files` es el disco; el rename publica el temporal.
function memoryDeps(files: Map<string, string> = new Map()) {
  const log = vi.fn();
  const writeFile = vi.fn((path: string, data: string) => void files.set(path, data));
  const deps: RewindStateStoreDeps = {
    filePath: PATH,
    exists: (path) => files.has(path),
    readFile: (path) => files.get(path) ?? '',
    writeFile,
    rename: (from, to) => {
      files.set(to, files.get(from) ?? '');
      files.delete(from);
    },
    removeFile: (path) => void files.delete(path),
    tempSuffix: () => 'suf',
    log,
  };
  return { deps, files, log, writeFile };
}

describe('forgetDeletedConversation', () => {
  it('forgetDeletedConversation_llamaALosCuatroAlmacenes_conElMismoId', () => {
    const index = { forgetConversation: vi.fn() };
    const prCatalog = { forgetConversation: vi.fn() };
    const thinking = { forget: vi.fn() };
    const rewindState = { forgetThread: vi.fn() };

    forgetDeletedConversation({ index, prCatalog, thinking, rewindState }, SESSION);

    expect(index.forgetConversation).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(prCatalog.forgetConversation).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(thinking.forget).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(rewindState.forgetThread).toHaveBeenCalledExactlyOnceWith(SESSION);
  });

  it('forgetDeletedConversation_conversacionDeClaudeConEntradas_desaparecenDelRewindState', () => {
    const { deps, files } = memoryDeps();
    const store = new RewindStateStore(deps);
    store.setPendingCut(SESSION, TARGET);
    store.recordFork(SESSION, 'parent-1', 'claude', 1);
    store.recordKeepAlive(SESSION, { cacheReadTokens: 1, cacheCreationTokens: 0, costMicroUsd: 2 });
    store.setPendingCut(OTHER, TARGET);

    forgetDeletedConversation({ index: { forgetConversation: vi.fn() }, prCatalog: { forgetConversation: vi.fn() }, thinking: { forget: vi.fn() }, rewindState: store }, SESSION);

    const reloaded = new RewindStateStore(memoryDeps(files).deps);
    for (const s of [store, reloaded]) {
      expect(s.pendingCut(SESSION)).toBeNull();
      expect(s.forkOf(SESSION)).toBeNull();
      expect(s.keepAliveTotals().count).toBe(0);
      expect(s.pendingCut(OTHER)).toBe(TARGET);
    }
  });

  it('forgetDeletedConversation_sinRastroEnRewindState_noEscribe', () => {
    const { deps, writeFile } = memoryDeps();

    forgetDeletedConversation({ index: { forgetConversation: vi.fn() }, prCatalog: { forgetConversation: vi.fn() }, thinking: { forget: vi.fn() }, rewindState: new RewindStateStore(deps) }, SESSION);

    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe('forgetMigratedSource', () => {
  function doubles() {
    return {
      index: { forgetConversation: vi.fn() },
      prCatalog: { forgetConversation: vi.fn() },
      thinking: { forget: vi.fn() },
      rewindState: { forgetThread: vi.fn() },
    };
  }

  it('forgetMigratedSource_idDistinto_olvidaElOrigen', () => {
    const d = doubles();

    forgetMigratedSource(d, SESSION, TARGET);

    expect(d.index.forgetConversation).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(d.prCatalog.forgetConversation).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(d.thinking.forget).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(d.rewindState.forgetThread).toHaveBeenCalledExactlyOnceWith(SESSION);
  });

  it('forgetMigratedSource_mismoId_noOlvidaNada', () => {
    const d = doubles();

    forgetMigratedSource(d, SESSION, SESSION);

    expect(d.index.forgetConversation).not.toHaveBeenCalled();
    expect(d.prCatalog.forgetConversation).not.toHaveBeenCalled();
    expect(d.thinking.forget).not.toHaveBeenCalled();
    expect(d.rewindState.forgetThread).not.toHaveBeenCalled();
  });
});

describe('removeLightCopyTranscript', () => {
  const DIR = join('C:', 'datos', 'light-copies');
  const OWN = join(DIR, 's1-1000.md');

  function doubles(origin: { transcriptPath: string } | undefined, removeFile: (path: string) => void = vi.fn()) {
    const log = vi.fn();
    const deps: LightCopyTranscriptDeps = { lightCopyOf: () => origin, lightCopiesDir: DIR, removeFile, log };
    return { deps, removeFile, log };
  }

  it('removeLightCopyTranscript_copiaLigera_borraSuTranscripcion', () => {
    const { deps, removeFile } = doubles({ transcriptPath: OWN });

    removeLightCopyTranscript(deps, SESSION);

    expect(removeFile).toHaveBeenCalledExactlyOnceWith(OWN);
  });

  it('removeLightCopyTranscript_conversacionNormal_noBorraNada', () => {
    const { deps, removeFile } = doubles(undefined);

    removeLightCopyTranscript(deps, SESSION);

    expect(removeFile).not.toHaveBeenCalled();
  });

  it.each([
    ['otra carpeta', join('C:', 'otra', 's1-1000.md')],
    ['un padre', join(DIR, '..', 'app-settings.json')],
    ['una subcarpeta', join(DIR, 'sub', 's1-1000.md')],
    ['la propia carpeta', DIR],
  ])('removeLightCopyTranscript_rutaFueraDeLaCarpeta_%s_noBorraYAvisa', (_name, path) => {
    const { deps, removeFile, log } = doubles({ transcriptPath: path });

    removeLightCopyTranscript(deps, SESSION);

    expect(removeFile).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith('warn', expect.stringContaining(path));
  });

  it('removeLightCopyTranscript_fallaElBorrado_avisaConElErrorYNoLanza', () => {
    const { deps, log } = doubles({ transcriptPath: OWN }, () => {
      throw new Error('EBUSY');
    });

    expect(() => removeLightCopyTranscript(deps, SESSION)).not.toThrow();

    expect(log).toHaveBeenCalledExactlyOnceWith('warn', expect.stringContaining('EBUSY'));
  });
});
