import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodexHistoryService, ROLLOUT_NAME, SESSION_INDEX_MAX_BYTES, codexThreadNames } from './codexHistory';
import type { ConversationsDeps } from './conversationsService';
import { MAX_DECOMPRESSED_BYTES, readHeadText, readTailText } from './rolloutFile';

const HOME = join('C:', 'home', '.codex-x');
const ROLLOUT = readFileSync(join(__dirname, '..', '..', 'shared', 'fixtures', 'codex-rollout.jsonl'), 'utf8');
const FILE = 'rollout-2026-10-05T10-00-00-11111111-2222-3333-4444-555555555555.jsonl';
const DAY = join(HOME, 'sessions', '2026', '10', '05');
const THREAD = '11111111-2222-3333-4444-555555555555';
const segmentFile = (n: 1 | 2): string => `rollout-2026-10-05T10-00-00-${THREAD}_aaaaaaaa-0000-0000-0000-00000000000${n}.jsonl`;
const segmentMeta = (timestamp: string): string => JSON.stringify({ timestamp, type: 'session_meta', payload: { id: THREAD, cwd: 'C:\\proyecto' } }) + '\n';

// Sistema de ficheros en memoria: ruta -> contenido (los directorios salen de las rutas).
function fakeDeps(files: Record<string, string>): ConversationsDeps {
  const paths = Object.keys(files);
  const children = (dir: string): string[] => [...new Set(paths.filter((p) => p.startsWith(`${dir}${sep}`)).map((p) => p.slice(dir.length + 1).split(sep)[0]!))];
  return {
    exists: (path) => paths.some((p) => p === path || p.startsWith(`${path}${sep}`)),
    listDir: children,
    isDirectory: (path) => paths.some((p) => p.startsWith(`${path}${sep}`)),
    statFile: (path) => ({ mtimeMs: 1000, sizeBytes: files[path]!.length }),
    readPrefix: (path, max) => files[path]!.slice(0, max),
    readSuffix: (path, max) => files[path]!.slice(-max),
  };
}

describe('CodexHistoryService.list', () => {
  it('list_conUnRollout_devuelveSuResumenConProveedorCodex', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), vi.fn());

    const [first, ...rest] = service.list(HOME);

    expect(rest).toEqual([]);
    expect(first).toMatchObject({ sessionId: '11111111-2222-3333-4444-555555555555', cwd: 'C:\\proyecto', title: 'Lista los ficheros', configDir: HOME, providerId: 'codex' });
  });

  it('list_rolloutSinMensajeDeUsuario_noSale', () => {
    const onlyMeta = ROLLOUT.split('\n').slice(0, 2).join('\n');

    expect(new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: onlyMeta }), vi.fn()).list(HOME)).toEqual([]);
  });

  it('list_sinCarpetaDeSesiones_devuelveVacio', () => {
    expect(new CodexHistoryService(fakeDeps({}), vi.fn()).list(HOME)).toEqual([]);
  });

  it('list_homeVacio_lanza', () => {
    expect(() => new CodexHistoryService(fakeDeps({}), vi.fn()).list('  ')).toThrow('CODEX_HOME vacio');
  });

  it('list_ficheroIlegible_seIgnoraSinAbortarLaLista', () => {
    const deps = { ...fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), readPrefix: () => { throw new Error('EACCES'); } };

    expect(new CodexHistoryService(deps, vi.fn()).list(HOME)).toEqual([]);
  });
});

const nameLine = (id: string, name: unknown, updatedAt = '2026-10-05T10:00:00Z'): string => `${JSON.stringify({ id, thread_name: name, updated_at: updatedAt })}\n`;

describe('codexThreadNames', () => {
  it('codexThreadNames_ultimaLineaGana', () => {
    const text = nameLine('a', 'Primero') + nameLine('b', 'Otro') + nameLine('a', 'Renombrado');

    const { names, badLines } = codexThreadNames(text);

    expect(names.get('a')).toBe('Renombrado');
    expect(names.get('b')).toBe('Otro');
    expect(badLines).toBe(0);
  });

  it('codexThreadNames_nombreVacio_noCuenta', () => {
    const text = nameLine('a', 'Bueno') + nameLine('a', '   ') + nameLine('b', '') + '\n   \n';

    const { names, badLines } = codexThreadNames(text);

    expect([...names.entries()]).toEqual([['a', 'Bueno']]);
    expect(badLines).toBe(0);
  });

  it('codexThreadNames_lineaRota_cuentaYSigue', () => {
    const text = nameLine('a', 'Uno') + 'no es json\n' + '{"id":"x"}\n' + '[1]\n' + JSON.stringify({ id: 7, thread_name: 'n' }) + '\n' + nameLine('c', 'Tres');

    const { names, badLines } = codexThreadNames(text);

    expect([...names.keys()]).toEqual(['a', 'c']);
    expect(badLines).toBe(4);
  });

  it('codexThreadNames_nombreLargo_seRecortaA80', () => {
    const { names } = codexThreadNames(nameLine('a', `  ${'x'.repeat(200)}  `));

    expect(names.get('a')).toBe('x'.repeat(80));
  });
});

describe('CodexHistoryService.list — nombre que guarda el CLI', () => {
  const INDEX = join(HOME, 'session_index.jsonl');
  const rollout = { [join(DAY, FILE)]: ROLLOUT };

  it('list_conSessionIndex_usaElNombreDelCli', () => {
    const service = new CodexHistoryService(fakeDeps({ ...rollout, [INDEX]: nameLine(THREAD, 'Nombre del CLI') }), vi.fn());

    expect(service.list(HOME)[0]?.title).toBe('Nombre del CLI');
  });

  it('list_sinNombreEnElIndice_usaElPrimerMensaje', () => {
    const service = new CodexHistoryService(fakeDeps({ ...rollout, [INDEX]: nameLine('otro-hilo', 'Ajeno') }), vi.fn());

    expect(service.list(HOME)[0]?.title).toBe('Lista los ficheros');
  });

  it('list_sinSessionIndex_comoHoy', () => {
    const log = vi.fn();

    expect(new CodexHistoryService(fakeDeps(rollout), log).list(HOME)[0]?.title).toBe('Lista los ficheros');
    expect(log).not.toHaveBeenCalled();
  });

  it('list_hiloSinMensajeDeUsuario_noSaleAunqueTengaNombre', () => {
    const onlyMeta = ROLLOUT.split('\n').slice(0, 2).join('\n');
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: onlyMeta, [INDEX]: nameLine(THREAD, 'Con nombre') }), vi.fn());

    expect(service.list(HOME)).toEqual([]);
  });

  it('list_conNombreDelCli_decorateTitleSeAplicaDespues', () => {
    const decorate = (_id: string, title: string): string => `Copia de ${title}`;
    const service = new CodexHistoryService(fakeDeps({ ...rollout, [INDEX]: nameLine(THREAD, 'Nombre del CLI') }), vi.fn(), decorate);

    expect(service.list(HOME)[0]?.title).toBe('Copia de Nombre del CLI');
  });

  it('list_indiceConLineasRotas_avisaUnaVezPorVersion', () => {
    const files: Record<string, string> = { ...rollout, [INDEX]: `${nameLine(THREAD, 'Uno')}basura\n` };
    const log = vi.fn();
    const service = new CodexHistoryService(fakeDeps(files), log);

    service.list(HOME);
    service.list(HOME);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('1 líneas ilegibles'), expect.anything());

    files[INDEX] = `${nameLine(THREAD, 'Dos')}basura\nmás basura\n`;
    service.list(HOME);
    service.list(HOME);
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('basura');
  });

  it('list_indiceSinLineasRotas_noAvisa', () => {
    const log = vi.fn();

    new CodexHistoryService(fakeDeps({ ...rollout, [INDEX]: nameLine(THREAD, 'Uno') }), log).list(HOME);

    expect(log).not.toHaveBeenCalled();
  });

  it('list_indiceMasGrandeQueElTope_descartaLaPrimeraLineaCortada', () => {
    const readSuffix = vi.fn((_path: string, max: number) => `${'x'.repeat(10)}"}\n${nameLine(THREAD, 'Reciente')}`.slice(-max));
    const log = vi.fn();
    const deps = { ...fakeDeps({ ...rollout, [INDEX]: 'y' }), statFile: (path: string) => ({ mtimeMs: 1000, sizeBytes: path === INDEX ? SESSION_INDEX_MAX_BYTES + 1 : ROLLOUT.length }), readSuffix: (path: string, max: number) => (path === INDEX ? readSuffix(path, max) : ROLLOUT.slice(-max)) };

    const title = new CodexHistoryService(deps, log).list(HOME)[0]?.title;

    expect(readSuffix).toHaveBeenCalledWith(INDEX, SESSION_INDEX_MAX_BYTES);
    expect(title).toBe('Reciente');
    expect(log).not.toHaveBeenCalled();
  });

  it('list_indiceIlegible_avisaYSigueConElPrimerMensaje', () => {
    const base = fakeDeps({ ...rollout, [INDEX]: 'x' });
    const deps = { ...base, readSuffix: (path: string, max: number) => { if (path === INDEX) throw new Error('EBUSY'); return base.readSuffix(path, max); } };
    const log = vi.fn();

    expect(new CodexHistoryService(deps, log).list(HOME)[0]?.title).toBe('Lista los ficheros');
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ error: 'EBUSY' }));
  });
});

describe('CodexHistoryService.findRollout', () => {
  const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), vi.fn());

  it('findRollout_idExistente_devuelveLaRuta', () => {
    expect(service.findRollout(HOME, '11111111-2222-3333-4444-555555555555')).toBe(join(DAY, FILE));
  });

  it('findRollout_idInexistente_null', () => {
    expect(service.findRollout(HOME, 'nope')).toBeNull();
  });

  it('findRollout_idConSeparadores_lanza', () => {
    expect(() => service.findRollout(HOME, '..\\..\\x')).toThrow('no valido');
  });
});

// H4 (devolución 18): Codex no actualiza el mtime de sus rollouts (medido en los de la cuenta real: mtime =
// creación y la última línea, horas después). El instante de la conversación es el mayor de los dos.
describe('CodexHistoryService.list — fecha de la conversación', () => {
  const MTIME_VIEJO = Date.parse('2026-10-05T07:00:00.000Z');
  const MTIME_NUEVO = Date.parse('2026-10-05T09:00:00.000Z');
  const ULTIMA = '2026-10-05T08:00:10.000Z'; // timestamp de la última línea de la fixture
  const withMtime = (contents: string, mtimeMs: number, over: Partial<ConversationsDeps> = {}): ConversationsDeps =>
    ({ ...fakeDeps({ [join(DAY, FILE)]: contents }), statFile: (path: string) => ({ mtimeMs, sizeBytes: contents.length }), ...over });
  const updatedAt = (deps: ConversationsDeps): number | undefined => new CodexHistoryService(deps, vi.fn()).list(HOME)[0]?.updatedAtMs;
  const lineAt = (timestamp: string, extra = ''): string => JSON.stringify({ timestamp, ordinal: 99, type: 'event_msg', payload: { type: 'token_count', extra } }) + '\n';

  it('list_mtimeViejoYUltimaLineaNueva_mandaLaLinea', () => {
    expect(updatedAt(withMtime(ROLLOUT, MTIME_VIEJO))).toBe(Date.parse(ULTIMA));
  });

  it('list_mtimePosteriorALaUltimaLinea_mandaElMtime', () => {
    expect(updatedAt(withMtime(ROLLOUT, MTIME_NUEVO))).toBe(MTIME_NUEVO);
  });

  it('list_ultimaLineaTruncada_usaLaAnteriorValida', () => {
    const truncated = ROLLOUT + '{"timestamp":"2026-10-05T10:00:00.000Z","ordinal":11,"type":"resp';

    expect(updatedAt(withMtime(truncated, MTIME_VIEJO))).toBe(Date.parse(ULTIMA));
  });

  it.each([
    ['truncada', '{"timestamp":"2026-10-05T10:0'],
    ['sin JSON', 'no es JSON\n'],
    ['timestamp no ISO', lineAt('ayer')],
    ['timestamp imposible', lineAt('2026-13-45T99:00:00.000Z')],
    ['timestamp numerico', JSON.stringify({ timestamp: 1_800_000_000_000 }) + '\n'],
  ])('list_unicaLineaFinal%s_yCabeceraVieja_usaElMtime', (_name, tail) => {
    // Cabecera con instantes ANTERIORES al mtime: si la última línea no vale, gana el mtime.
    const head = ROLLOUT.split('\n').slice(0, 4).map((l) => l.replace(/"timestamp":"[^"]+"/, '"timestamp":"2026-10-05T06:00:00.000Z"')).join('\n') + '\n';

    expect(updatedAt(withMtime(head + tail, MTIME_VIEJO))).toBe(MTIME_VIEJO);
  });

  it('list_ultimaLineaMasLargaQueLaVentana_amplíaLaLecturaHastaEncontrarla', () => {
    const big = lineAt('2026-10-05T11:00:00.000Z', 'x'.repeat(200 * 1024));
    const readSuffix = vi.fn((_path: string, max: number) => (ROLLOUT + big).slice(-max));

    expect(updatedAt(withMtime(ROLLOUT + big, MTIME_VIEJO, { readSuffix }))).toBe(Date.parse('2026-10-05T11:00:00.000Z'));
    expect(readSuffix.mock.calls.length).toBeGreaterThan(1);
    expect(readSuffix.mock.calls[0]?.[1]).toBeLessThan(big.length);
  });

  it('list_mismoMtimeYTamaño_noReleeLaCola', () => {
    const readSuffix = vi.fn((_path: string, max: number) => ROLLOUT.slice(-max));
    const service = new CodexHistoryService(withMtime(ROLLOUT, MTIME_VIEJO, { readSuffix }), vi.fn());

    service.list(HOME);
    service.list(HOME);

    expect(readSuffix).toHaveBeenCalledTimes(1);
  });
});

describe('CodexHistoryService — regla A4 (original y segmentos)', () => {
  const META_1 = segmentMeta('2026-10-06T00:00:00.000Z');
  const META_2 = segmentMeta('2026-10-07T00:00:00.000Z');

  it('list_originalAndTwoSegments_oneConversationWithMaxDate', () => {
    const files = { [join(DAY, FILE)]: ROLLOUT, [join(DAY, segmentFile(1))]: META_1, [join(DAY, segmentFile(2))]: META_2 };

    const list = new CodexHistoryService(fakeDeps(files), vi.fn()).list(HOME);

    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ title: 'Lista los ficheros', updatedAtMs: Date.parse('2026-10-07T00:00:00.000Z'), sizeBytes: ROLLOUT.length + META_1.length + META_2.length });
  });

  it('list_nameNotMatchingRule_ignoredWithOneWarning', () => {
    const log = vi.fn();
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT, [join(DAY, 'rollout-mal-nombre.jsonl')]: ROLLOUT }), log);

    const first = service.list(HOME);
    const second = service.list(HOME);

    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('no casa'), { file: 'rollout-mal-nombre.jsonl' });
  });

  it('list_segmentWithoutOriginal_usesSegmentHead', () => {
    const list = new CodexHistoryService(fakeDeps({ [join(DAY, segmentFile(1))]: ROLLOUT }), vi.fn()).list(HOME);

    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe('Lista los ficheros');
  });

  it('findRollout_withSegments_returnsOriginal', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT, [join(DAY, segmentFile(1))]: META_1 }), vi.fn());

    expect(service.findRollout(HOME, THREAD)).toBe(join(DAY, FILE));
  });

  it('hasThread_onlySegment_true', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, segmentFile(1))]: ROLLOUT }), vi.fn());

    expect(service.hasThread(HOME, THREAD)).toBe(true);
    expect(service.hasThread(HOME, 'ffffffff-0000-0000-0000-000000000000')).toBe(false);
  });

  it('hasThread_idWithSeparators_throws', () => {
    const service = new CodexHistoryService(fakeDeps({}), vi.fn());

    expect(() => service.hasThread(HOME, '..\\x')).toThrow('no valido');
  });

  it('hasSegments_originalYSegmento_true', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT, [join(DAY, segmentFile(1))]: segmentMeta('2026-10-06T00:00:00.000Z') }), vi.fn());

    expect(service.hasSegments(HOME, THREAD)).toBe(true);
  });

  it('hasSegments_soloOriginal_false', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), vi.fn());

    expect(service.hasSegments(HOME, THREAD)).toBe(false);
  });

  it('hasSegments_hiloInexistente_false', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), vi.fn());

    expect(service.hasSegments(HOME, 'ffffffff-0000-0000-0000-000000000000')).toBe(false);
  });

  it('hasSegments_idConSeparadores_lanza', () => {
    const service = new CodexHistoryService(fakeDeps({}), vi.fn());

    expect(() => service.hasSegments(HOME, '..\\x')).toThrow('no valido');
  });

  it('rolloutName_originalAndSegment_groups', () => {
    expect(ROLLOUT_NAME.exec(FILE)?.[2]).toBe(THREAD);
    expect(ROLLOUT_NAME.exec(FILE)?.[3]).toBeUndefined();
    expect(ROLLOUT_NAME.exec(segmentFile(1))?.[3]).toBe('aaaaaaaa-0000-0000-0000-000000000001');
  });
});

// El rollout de la fixture con campos añadidos al `session_meta` (y, si se pide, otro id de hilo).
function rolloutWithMeta(extra: Record<string, unknown>, id = THREAD): string {
  const [first, ...rest] = ROLLOUT.split('\n');
  const meta = JSON.parse(first!) as { payload: Record<string, unknown> };
  return [JSON.stringify({ ...meta, payload: { ...meta.payload, id, ...extra } }), ...rest].join('\n');
}

describe('CodexHistoryService (K06: modo, hijos y ficheros)', () => {
  const CHILD = '99999999-2222-3333-4444-555555555555';
  const childFile = `rollout-2026-10-05T11-00-00-${CHILD}.jsonl`;

  it('historyModeOf_legacyOriginal', () => {
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: rolloutWithMeta({ history_mode: 'legacy' }) }), vi.fn());

    expect(service.historyModeOf(HOME, THREAD)).toBe('legacy');
    expect(service.historyModeOf(HOME, CHILD)).toBeNull();
  });

  it('childThreadsOf_reviewChild_found', () => {
    const service = new CodexHistoryService(fakeDeps({
      [join(DAY, FILE)]: ROLLOUT,
      [join(DAY, childFile)]: rolloutWithMeta({ parent_thread_id: THREAD }, CHILD),
    }), vi.fn());

    expect(service.childThreadsOf(HOME, THREAD)).toEqual([CHILD]);
    expect(service.childThreadsOf(HOME, CHILD)).toEqual([]);
  });

  it('threadFiles_originalAndSegments', () => {
    const service = new CodexHistoryService(fakeDeps({
      [join(DAY, FILE)]: ROLLOUT,
      [join(DAY, segmentFile(1))]: segmentMeta('2026-10-05T10:00:00.000Z'),
    }), vi.fn());

    expect(service.threadFiles(HOME, THREAD)).toEqual([join(DAY, FILE), join(DAY, segmentFile(1))]);
    expect(service.threadFiles(HOME, CHILD)).toEqual([]);
  });

  it('list_decorateTitle_applied', () => {
    const decorate = (id: string, title: string): string => `Copia de ${title} (${id.slice(0, 2)})`;
    const service = new CodexHistoryService(fakeDeps({ [join(DAY, FILE)]: ROLLOUT }), vi.fn(), decorate);

    expect(service.list(HOME)[0]?.title).toBe('Copia de Lista los ficheros (11)');
  });
});

// Rollouts que Codex Desktop comprime a `.jsonl.zst` tras unos días sin escribirse. Los fixtures se generan aquí con
// `zstdCompressSync` en una carpeta temporal (nunca los rollouts reales del usuario).
describe('CodexHistoryService — rollouts comprimidos (.jsonl.zst)', () => {
  const ZST_FILE = `${FILE}.zst`;
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDay(): string {
    const home = mkdtempSync(join(tmpdir(), 'mage-codex-zst-'));
    dirs.push(home);
    const day = join(home, 'sessions', '2026', '10', '05');
    mkdirSync(day, { recursive: true });
    return day;
  }
  const realDeps: ConversationsDeps = {
    exists: existsSync,
    listDir: (path) => readdirSync(path),
    isDirectory: (path) => statSync(path).isDirectory(),
    statFile: (path) => ({ mtimeMs: statSync(path).mtimeMs, sizeBytes: statSync(path).size }),
    readPrefix: readHeadText,
    readSuffix: readTailText,
  };
  const homeOf = (day: string): string => join(day, '..', '..', '..', '..');
  const writeZst = (path: string, text: string): void => writeFileSync(path, zstdCompressSync(Buffer.from(text)));
  const touch = (path: string, iso: string): void => utimesSync(path, new Date(iso), new Date(iso));

  it('list_rolloutZst_seListaConSuTitulo', () => {
    const day = tempDay();
    writeZst(join(day, ZST_FILE), ROLLOUT);

    const [first, ...rest] = new CodexHistoryService(realDeps, vi.fn()).list(homeOf(day));

    expect(rest).toEqual([]);
    expect(first).toMatchObject({ sessionId: THREAD, cwd: 'C:\\proyecto', title: 'Lista los ficheros', providerId: 'codex' });
  });

  it('list_rolloutZst_laFechaSaleDeLaUltimaLineaDelContenido', () => {
    const day = tempDay();
    writeZst(join(day, ZST_FILE), ROLLOUT);
    touch(join(day, ZST_FILE), '2026-10-05T07:00:00.000Z');

    expect(new CodexHistoryService(realDeps, vi.fn()).list(homeOf(day))[0]?.updatedAtMs).toBe(Date.parse('2026-10-05T08:00:10.000Z'));
  });

  it('list_jsonlYZstDelMismoHilo_unaFilaConElMasReciente', () => {
    const day = tempDay();
    const viejo = ROLLOUT.replace('Lista los ficheros', 'Titulo del zst');
    writeZst(join(day, ZST_FILE), viejo);
    writeFileSync(join(day, FILE), ROLLOUT);
    touch(join(day, ZST_FILE), '2026-10-10T00:00:00.000Z');
    touch(join(day, FILE), '2026-10-20T00:00:00.000Z');
    const service = new CodexHistoryService(realDeps, vi.fn());

    const rows = service.list(homeOf(day));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('Lista los ficheros');
    expect(service.findRollout(homeOf(day), THREAD)).toBe(join(day, FILE));
    // Y al revés: si el comprimido es el más reciente, manda él.
    touch(join(day, ZST_FILE), '2026-10-30T00:00:00.000Z');
    const flipped = new CodexHistoryService(realDeps, vi.fn());
    expect(flipped.list(homeOf(day))[0]?.title).toBe('Titulo del zst');
    expect(flipped.findRollout(homeOf(day), THREAD)).toBe(join(day, ZST_FILE));
  });

  it('list_zstCorrupto_seIgnoraYAvisaUnaVez', () => {
    const day = tempDay();
    writeFileSync(join(day, ZST_FILE), 'esto no es zstd');
    const log = vi.fn();
    const service = new CodexHistoryService(realDeps, log);

    expect(service.list(homeOf(day))).toEqual([]);
    expect(service.list(homeOf(day))).toEqual([]);

    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ file: join(day, ZST_FILE) }));
  });

  it('list_zstPorEncimaDelTope_noLanzaNiSaleYAvisaUnaVez', () => {
    const day = tempDay();
    writeZst(join(day, ZST_FILE), 'x'.repeat(MAX_DECOMPRESSED_BYTES + 1));
    const log = vi.fn();
    const service = new CodexHistoryService(realDeps, log);

    expect(service.list(homeOf(day))).toEqual([]);
    expect(service.list(homeOf(day))).toEqual([]);

    expect(log).toHaveBeenCalledTimes(1);
  });

  it('list_zstDeUnSegmentoYSuJsonl_unSoloSegmentoElMasReciente', () => {
    const day = tempDay();
    writeFileSync(join(day, FILE), ROLLOUT);
    writeZst(join(day, `${segmentFile(1)}.zst`), segmentMeta('2026-10-05T10:00:00.000Z'));
    writeFileSync(join(day, segmentFile(1)), segmentMeta('2026-10-05T10:00:00.000Z'));
    touch(join(day, `${segmentFile(1)}.zst`), '2026-10-01T00:00:00.000Z');
    touch(join(day, segmentFile(1)), '2026-10-02T00:00:00.000Z');

    const files = new CodexHistoryService(realDeps, vi.fn()).threadFiles(homeOf(day), THREAD);

    expect(files).toEqual([join(day, FILE), join(day, segmentFile(1))]);
  });
});
