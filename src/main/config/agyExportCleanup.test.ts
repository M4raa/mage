import { join, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { localized } from '@shared/i18n/localizedText';
import { thrownText } from '@testing/localizedText';
import { AgyExportCleanup, type AgyExportCleanupDeps } from './agyExportCleanup';

// Lo que exportó «Sincronizar con agy» se queda en el mcp_config.json REAL de agy. Se ofrece UNA vez quitarlo, y solo
// se toca el fichero si el usuario lo confirma; lo que no exportó Mage nunca se ofrece ni se toca.

const root = join(sep, 'fake');
const USER_ENTRY = { command: 'suyo', args: [], env: { K: 'v' }, disabled: false };
const MAGE_ENTRY = { command: 'node', args: ['db.js'], env: { TOKEN: 'valor-en-claro' }, disabled: false };

function setup(files: Record<string, string> = {}) {
  const store = new Map(Object.entries(files));
  const warn = vi.fn();
  const deps: AgyExportCleanupDeps = {
    configPath: join(root, '.gemini', 'config', 'mcp_config.json'),
    statePath: join(root, 'ud', 'shared-config', 'agy-sync.json'),
    backupDir: join(root, 'ud', 'agy-backups'),
    fs: {
      exists: (p) => store.has(p),
      readFile: (p) => {
        const text = store.get(p);
        if (text === undefined) throw new Error(`ENOENT ${p}`);
        return text;
      },
      writeFile: (p, d) => void store.set(p, d),
      rename: (a, b) => {
        store.set(b, store.get(a)!);
        store.delete(a);
      },
      tempSuffix: () => 'tmp',
      removeFile: (p) => void store.delete(p),
      mkdir: () => undefined,
    },
    now: () => new Date('2026-12-05T10:00:00.000Z'),
    warn,
  };
  return { store, deps, warn, cleanup: new AgyExportCleanup(deps) };
}

const agyFile = (servers: Record<string, unknown>, extra: Record<string, unknown> = {}): string => JSON.stringify({ ...extra, mcpServers: servers }, null, 2);
const state = (exported: readonly string[]): string => JSON.stringify({ auto: true, exported, secretsConfirmed: ['db'], lastSyncAt: '2026-11-01T00:00:00.000Z', lastError: null });

function withExported(exported: readonly string[], servers: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const ctx = setup();
  ctx.store.set(ctx.deps.statePath, state(exported));
  ctx.store.set(ctx.deps.configPath, agyFile(servers, extra));
  return ctx;
}

describe('AgyExportCleanup.pending', () => {
  it('pending_sinEstado_nada', () => {
    expect(setup().cleanup.pending()).toBeNull();
  });

  it('pending_exportadosQueSiguenEnElFichero_losOfreceYNoLosAjenos', () => {
    const { cleanup, deps, store } = withExported(['db', 'ya-quitado'], { suyo: USER_ENTRY, db: MAGE_ENTRY });

    const pending = cleanup.pending();

    expect(pending).toEqual({ path: deps.configPath, names: ['db'], expected: expect.any(String) });
    expect(pending?.expected).not.toBe('');
    expect(store.get(deps.configPath)).toBe(agyFile({ suyo: USER_ENTRY, db: MAGE_ENTRY }));
  });

  it('pending_listaVacia_nada', () => {
    expect(withExported([], { db: MAGE_ENTRY }).cleanup.pending()).toBeNull();
  });

  it('pending_ningunExportadoSigueEnElFichero_nada', () => {
    expect(withExported(['db'], { suyo: USER_ENTRY }).cleanup.pending()).toBeNull();
  });

  it.each(['', '  \n'])('pending_ficheroDeAgyVacio_nada_%j', (text) => {
    const ctx = withExported(['db'], {});
    ctx.store.set(ctx.deps.configPath, text);

    expect(ctx.cleanup.pending()).toBeNull();
  });

  it('pending_sinFicheroDeAgy_nada', () => {
    const ctx = withExported(['db'], {});
    ctx.store.delete(ctx.deps.configPath);

    expect(ctx.cleanup.pending()).toBeNull();
  });

  it('pending_estadoIlegible_nadaYAvisaSinBorrarNada', () => {
    const ctx = withExported(['db'], { db: MAGE_ENTRY });
    ctx.store.set(ctx.deps.statePath, '{roto');

    expect(ctx.cleanup.pending()).toBeNull();
    expect(ctx.warn).toHaveBeenCalledTimes(1);
  });

  it('pending_ficheroDeAgyNoJson_lanzaSinCitarSuContenido', () => {
    const ctx = withExported(['db'], {});
    ctx.store.set(ctx.deps.configPath, '{"mcpServers": {"db": {"env": {"TOKEN": "valor-en-claro"');

    const message = thrownText(() => ctx.cleanup.pending());

    expect(message).not.toContain('valor-en-claro');
  });
});

describe('AgyExportCleanup.answer', () => {
  it('answer_quitar_borraSoloLasDeMageConCopiaYNoVuelveAOfrecer', () => {
    const { cleanup, deps, store } = withExported(['db'], { suyo: USER_ENTRY, db: MAGE_ENTRY }, { otraClave: 1 });
    const before = store.get(deps.configPath)!;
    const { expected } = cleanup.pending()!;

    const result = cleanup.answer({ remove: true, expected });

    const backupPath = join(deps.backupDir, 'mcp_config-2026-12-05T10-00-00-000Z.json');
    expect(result).toEqual({ status: 'done', backupPath });
    expect(store.get(backupPath)).toBe(before);
    expect(JSON.parse(store.get(deps.configPath)!)).toEqual({ otraClave: 1, mcpServers: { suyo: USER_ENTRY } });
    expect(cleanup.pending()).toBeNull();
  });

  it('answer_quitarConElFicheroCambiadoDesdeLaOferta_staleSinTocarNada', () => {
    const { cleanup, deps, store } = withExported(['db'], { suyo: USER_ENTRY, db: MAGE_ENTRY });
    const { expected } = cleanup.pending()!;
    const changed = agyFile({ suyo: USER_ENTRY, db: MAGE_ENTRY, nuevo: USER_ENTRY });
    store.set(deps.configPath, changed);

    const result = cleanup.answer({ remove: true, expected });

    expect(result).toEqual({ status: 'stale', message: localized('mcp.main.agyConfigChangedSincePreview') });
    expect(store.get(deps.configPath)).toBe(changed);
    expect(cleanup.pending()?.names).toEqual(['db']);
  });

  it('answer_dejar_noTocaElFicheroYNoVuelveAOfrecer', () => {
    const { cleanup, deps, store } = withExported(['db'], { db: MAGE_ENTRY });
    const before = store.get(deps.configPath);

    const result = cleanup.answer({ remove: false, expected: null });

    expect(result).toEqual({ status: 'done', backupPath: null });
    expect(store.get(deps.configPath)).toBe(before);
    expect(cleanup.pending()).toBeNull();
  });

  it('answer_quitarSinFicheroDeAgy_staleSinCrearlo', () => {
    const { cleanup, deps, store } = withExported(['db'], { db: MAGE_ENTRY });
    const { expected } = cleanup.pending()!;
    store.delete(deps.configPath);

    expect(cleanup.answer({ remove: true, expected }).status).toBe('stale');
    expect(store.has(deps.configPath)).toBe(false);
  });
});
