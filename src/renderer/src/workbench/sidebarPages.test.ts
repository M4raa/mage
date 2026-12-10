import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '@shared/conversations';
import type { ChatProject } from '@shared/settings';
import type { SidebarGroups, SidebarRow } from './sidebarModel';
import {
  buildSidebarBlocks,
  entriesInPages,
  loadedCountFor,
  locateEntry,
  mergeLoadedPages,
  pageOfLocation,
  pagesForEntries,
  paginateBlocks,
  type BlockInput,
  type SidebarBlock,
  type SidebarBlockKind,
  type SidebarPage,
} from './sidebarPages';

const single = { rows: 1, snippets: 0 };

const block = (key: string, kind: SidebarBlockKind, count: number, open = true): SidebarBlock => ({
  key,
  kind,
  open,
  entries: Array.from({ length: count }, () => single),
});

// Alto de un trozo de «Sin proyecto» con `n` filas sueltas: relleno de la lista + borde y cabecera de la tarjeta +
// cuerpo de la tarjeta + filas + separaciones de 1 px entre ellas.
const looseHeight = (n: number): number => 10 + 32 + 9 + n * 30 + (n - 1);

describe('paginateBlocks', () => {
  it('paginateBlocks_alturaParaCincoFilas_paginasDeCinco', () => {
    const pages = paginateBlocks([block('loose', 'loose', 10)], looseHeight(5));

    expect(pages).toEqual([
      [{ blockKey: 'loose', from: 0, to: 5, continued: false }],
      [{ blockKey: 'loose', from: 5, to: 10, continued: true }],
    ]);
  });

  it('paginateBlocks_unPixelMenos_cabeUnaFilaMenosYHayMasPaginas', () => {
    const pages = paginateBlocks([block('loose', 'loose', 10)], looseHeight(5) - 1);

    expect(pages.map((page) => page.map((s) => s.to - s.from))).toEqual([[4], [4], [2]]);
  });

  it('paginateBlocks_dosBloquesQueCabenJustos_unaSolaPagina', () => {
    // fijadas: etiqueta 30 + (1 + 3 filas) + 2 separaciones; proyecto: 32 + 9 + 4 filas + 3; entre bloques, 6.
    const exact = 10 + (30 + 1 + 3 * 30 + 2) + 6 + (32 + 9 + 4 * 30 + 3);
    const blocks = [block('pinned', 'pinned', 3), block('p:a', 'project', 4)];

    expect(paginateBlocks(blocks, exact)).toEqual([
      [
        { blockKey: 'pinned', from: 0, to: 3, continued: false },
        { blockKey: 'p:a', from: 0, to: 4, continued: false },
      ],
    ]);
  });

  it('paginateBlocks_bloquePartido_sigueEnLaSiguienteConSuCabecera', () => {
    const exact = 10 + (30 + 1 + 3 * 30 + 2) + 6 + (32 + 9 + 4 * 30 + 3);
    const blocks = [block('pinned', 'pinned', 3), block('p:a', 'project', 4)];

    expect(paginateBlocks(blocks, exact - 1)).toEqual([
      [
        { blockKey: 'pinned', from: 0, to: 3, continued: false },
        { blockKey: 'p:a', from: 0, to: 3, continued: false },
      ],
      [{ blockKey: 'p:a', from: 3, to: 4, continued: true }],
    ]);
  });

  it('paginateBlocks_proyectoPlegado_soloOcupaSuCabecera', () => {
    const blocks = [block('p:a', 'project', 50, false), block('p:b', 'project', 50, false)];

    expect(paginateBlocks(blocks, 10 + 32 + 6 + 32)).toEqual([
      [
        { blockKey: 'p:a', from: 0, to: 0, continued: false },
        { blockKey: 'p:b', from: 0, to: 0, continued: false },
      ],
    ]);
  });

  it('paginateBlocks_entradaMasAltaQueLaPagina_vaSolaEnSuPagina', () => {
    const tall: SidebarBlock = { key: 'loose', kind: 'loose', open: true, entries: [single, { rows: 10, snippets: 0 }, single] };

    expect(paginateBlocks([tall], looseHeight(2))).toEqual([
      [{ blockKey: 'loose', from: 0, to: 1, continued: false }],
      [{ blockKey: 'loose', from: 1, to: 2, continued: true }],
      [{ blockKey: 'loose', from: 2, to: 3, continued: true }],
    ]);
  });

  it('paginateBlocks_filaConTrozoDeContenido_cuentaSuSegundaLinea', () => {
    const withSnippet: SidebarBlock = { key: 'loose', kind: 'loose', open: true, entries: [single, { rows: 1, snippets: 1 }] };

    expect(paginateBlocks([withSnippet], looseHeight(2))).toHaveLength(2);
    expect(paginateBlocks([withSnippet], looseHeight(2) + 17)).toHaveLength(1);
  });

  it('paginateBlocks_sinBloques_unaPaginaVacia', () => {
    expect(paginateBlocks([], 300)).toEqual([[]]);
  });

  it('paginateBlocks_altoNoPositivo_lanzaConElValor', () => {
    expect(() => paginateBlocks([], 0)).toThrow(/0/);
    expect(() => paginateBlocks([], -5)).toThrow(/-5/);
    expect(() => paginateBlocks([], Number.NaN)).toThrow(/NaN/);
  });
});

describe('locateEntry y pageOfLocation', () => {
  const blocks = [block('tray', 'tray', 1), block('loose', 'loose', 10), block('p:a', 'project', 3, false)];

  it('locateEntry_filaEnLaBandejaYEnSuTarjeta_devuelveLaDeLaTarjeta', () => {
    const location = locateEntry(blocks, (key, index) => (key === 'tray' && index === 0) || (key === 'loose' && index === 7));

    expect(location).toEqual({ blockKey: 'loose', index: 7 });
  });

  it('locateEntry_dentroDeUnProyectoPlegado_devuelveSuCabecera', () => {
    expect(locateEntry(blocks, (key, index) => key === 'p:a' && index === null)).toEqual({ blockKey: 'p:a', index: null });
  });

  it('locateEntry_sinCoincidencia_null', () => {
    expect(locateEntry(blocks, () => false)).toBeNull();
  });

  it('pageOfLocation_filaDeLaSegundaPagina_uno', () => {
    const pages = paginateBlocks([block('loose', 'loose', 10)], looseHeight(5));

    expect(pageOfLocation(pages, { blockKey: 'loose', index: 7 })).toBe(1);
    expect(pageOfLocation(pages, { blockKey: 'loose', index: 4 })).toBe(0);
  });

  it('pageOfLocation_cabeceraDeUnProyectoPlegado_suPagina', () => {
    const pages = paginateBlocks([block('loose', 'loose', 5), block('p:a', 'project', 3, false)], looseHeight(5));

    expect(pageOfLocation(pages, { blockKey: 'p:a', index: null })).toBe(1);
  });

  it('pageOfLocation_sinUbicacionOFuera_menosUno', () => {
    const pages = paginateBlocks([block('loose', 'loose', 2)], 500);

    expect(pageOfLocation(pages, null)).toBe(-1);
    expect(pageOfLocation(pages, { blockKey: 'otro', index: 0 })).toBe(-1);
  });
});

describe('mergeLoadedPages y loadedCountFor', () => {
  const tenLoose = (): SidebarPage[] => paginateBlocks([block('loose', 'loose', 10)], looseHeight(3));

  it('mergeLoadedPages_bloquePartidoEntreTramos_unSoloSegmentoSinCabeceraRepetida', () => {
    const merged = mergeLoadedPages(tenLoose(), 3);

    expect(merged).toEqual([{ blockKey: 'loose', from: 0, to: 9, continued: false }]);
  });

  it('mergeLoadedPages_countUno_soloElPrimerTramo', () => {
    expect(mergeLoadedPages(tenLoose(), 1)).toEqual([{ blockKey: 'loose', from: 0, to: 3, continued: false }]);
  });

  it('mergeLoadedPages_countMayorQueLosTramos_todosLosTramos', () => {
    expect(mergeLoadedPages(tenLoose(), 99)).toEqual([{ blockKey: 'loose', from: 0, to: 10, continued: false }]);
  });

  it('mergeLoadedPages_countCeroONoEntero_lanzaConElValor', () => {
    expect(() => mergeLoadedPages(tenLoose(), 0)).toThrow(/0/);
    expect(() => mergeLoadedPages(tenLoose(), 1.5)).toThrow(/1\.5/);
    expect(() => mergeLoadedPages(tenLoose(), -2)).toThrow(/-2/);
  });

  it('mergeLoadedPages_bloquesDistintosContiguos_noSeUnen', () => {
    const pages = paginateBlocks([block('p:a', 'project', 2), block('p:b', 'project', 2)], 1000);

    expect(mergeLoadedPages(pages, 1).map((s) => s.blockKey)).toEqual(['p:a', 'p:b']);
  });

  it('loadedCountFor_objetivoEnElTramoTres_cargaTres', () => {
    expect(loadedCountFor(tenLoose(), { blockKey: 'loose', index: 7 }, 1)).toBe(3);
  });

  it('loadedCountFor_objetivoNull_loPedido', () => {
    expect(loadedCountFor(tenLoose(), null, 2)).toBe(2);
    expect(loadedCountFor(tenLoose(), null, 0)).toBe(1);
  });

  it('entriesInPages_dosTramosYUnBloqueSinCuerpo_cuentaEntradasYCabecera', () => {
    const pages = paginateBlocks([block('loose', 'loose', 5), block('p:a', 'project', 3, false)], looseHeight(5));

    expect(entriesInPages(pages, 1)).toBe(5);
    expect(entriesInPages(pages, 2)).toBe(6);
  });

  it('pagesForEntries_otroAlto_cubreLasMismasEntradas', () => {
    // Arrange: diez entradas cargadas con un alto de cinco filas por tramo.
    const loaded = entriesInPages(paginateBlocks([block('loose', 'loose', 20)], looseHeight(5)), 2);

    // Act: el panel encoge a tramos de tres filas.
    const narrow = paginateBlocks([block('loose', 'loose', 20)], looseHeight(3));
    const count = pagesForEntries(narrow, loaded);

    // Assert
    expect(loaded).toBe(10);
    expect(count).toBe(4);
    expect(mergeLoadedPages(narrow, count)).toEqual([{ blockKey: 'loose', from: 0, to: 12, continued: false }]);
  });

  it('pagesForEntries_ceroOMasQueLasQueHay_unoOTodos', () => {
    expect(pagesForEntries(tenLoose(), 0)).toBe(1);
    expect(pagesForEntries(tenLoose(), 99)).toBe(4);
  });

  it('loadedCountFor_pedidoMayorQueElObjetivo_noReduce', () => {
    expect(loadedCountFor(tenLoose(), { blockKey: 'loose', index: 0 }, 3)).toBe(3);
    expect(loadedCountFor(tenLoose(), { blockKey: 'loose', index: 0 }, 99)).toBe(4);
  });
});

const summary = (sessionId: string): ConversationSummary => ({
  sessionId,
  configDir: 'acc-a',
  cwd: 'C:\\vg\\proyecto-a',
  title: sessionId,
  updatedAtMs: 1000,
  sizeBytes: 1,
  isScheduled: false,
});
const row = (sessionId: string): SidebarRow => ({ kind: 'history', item: summary(sessionId), accountId: 'acc-a' });
const chatProject = (id: string): ChatProject => ({ id, name: id, instructions: '', cwd: null, sessionIds: [] });

const groups = (): SidebarGroups => ({
  pinned: [row('fijada')],
  projects: [
    { key: 'p:uno', project: chatProject('uno'), rows: [row('madre'), row('otra')] },
    { key: 'p:dos', project: chatProject('dos'), rows: [] },
  ],
  unassigned: [row('suelta')],
  childrenOf: new Map([['madre', [row('hija1'), row('hija2')]]]),
});

const input = (over: Partial<BlockInput> = {}): BlockInput => ({
  groups: groups(),
  tray: [row('otra')],
  archived: [row('vieja')],
  filterActive: false,
  collapsedProjectKeys: new Set(),
  collapsedBranchIds: new Set(),
  archivedOpen: false,
  focusedProjectKey: null,
  sessionIdByChat: {},
  hasSnippet: () => false,
  ...over,
});

describe('buildSidebarBlocks', () => {
  it('buildSidebarBlocks_sinFiltro_bandejaFijadasProyectosSueltasYArchivadasPlegadas', () => {
    const sources = buildSidebarBlocks(input());

    expect(sources.map((s) => [s.block.key, s.block.kind, s.block.open])).toEqual([
      ['tray', 'tray', true],
      ['pinned', 'pinned', true],
      ['p:uno', 'project', true],
      ['p:dos', 'project', true],
      ['unassigned', 'loose', true],
      ['archived', 'archived', false],
    ]);
  });

  it('buildSidebarBlocks_ramaAbierta_cuentaSusHijas', () => {
    const project = buildSidebarBlocks(input()).find((s) => s.block.key === 'p:uno');

    expect(project?.block.entries).toEqual([{ rows: 3, snippets: 0 }, { rows: 1, snippets: 0 }]);
  });

  it('buildSidebarBlocks_ramaPlegada_soloCuentaLaMadre', () => {
    const project = buildSidebarBlocks(input({ collapsedBranchIds: new Set(['madre']) })).find((s) => s.block.key === 'p:uno');

    expect(project?.block.entries[0]).toEqual({ rows: 1, snippets: 0 });
  });

  it('buildSidebarBlocks_conBusqueda_sinBandejaTodoAbiertoYTrozosContados', () => {
    const sources = buildSidebarBlocks(input({
      filterActive: true,
      collapsedProjectKeys: new Set(['p:uno']),
      collapsedBranchIds: new Set(['madre']),
      hasSnippet: (r) => r.kind === 'history' && r.item.sessionId === 'hija2',
    }));

    expect(sources.map((s) => s.block.key)).not.toContain('tray');
    expect(sources.find((s) => s.block.key === 'p:uno')?.block).toMatchObject({ open: true, entries: [{ rows: 3, snippets: 1 }, { rows: 1, snippets: 0 }] });
    expect(sources.find((s) => s.block.key === 'archived')?.block.open).toBe(true);
  });

  it('buildSidebarBlocks_conBusqueda_quitaLosProyectosSinCoincidencias', () => {
    const keys = buildSidebarBlocks(input({ filterActive: true })).map((s) => s.block.key);

    expect(keys).toContain('p:uno');
    expect(keys).not.toContain('p:dos');
  });

  it('buildSidebarBlocks_proyectoVacioEnfocadoConBusqueda_seEnseña', () => {
    const sources = buildSidebarBlocks(input({ filterActive: true, focusedProjectKey: 'p:dos' }));

    expect(sources.map((s) => s.block.key)).toEqual(['p:dos']);
  });

  it('buildSidebarBlocks_proyectoPlegado_sinCuerpo', () => {
    const project = buildSidebarBlocks(input({ collapsedProjectKeys: new Set(['p:uno']) })).find((s) => s.block.key === 'p:uno');

    expect(project?.block.open).toBe(false);
  });

  it('buildSidebarBlocks_proyectoEnfocado_soloEseProyectoAbierto', () => {
    const sources = buildSidebarBlocks(input({ focusedProjectKey: 'p:uno', collapsedProjectKeys: new Set(['p:uno']) }));

    expect(sources.map((s) => [s.block.key, s.block.open])).toEqual([['p:uno', true]]);
    expect(sources[0]?.rows).toHaveLength(2);
  });

  it('buildSidebarBlocks_proyectoEnfocadoQueYaNoExiste_enseñaTodo', () => {
    expect(buildSidebarBlocks(input({ focusedProjectKey: 'p:borrado' })).length).toBe(6);
  });
});
