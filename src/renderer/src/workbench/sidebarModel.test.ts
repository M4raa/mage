import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '@shared/conversations';
import type { ChatProject } from '@shared/settings';
import type { AdoptableSession } from '@shared/ipc';
import type { BackgroundSession } from './backgroundWork';
import type { Tab } from './types';
import {
  accountToOpenWith,
  descendantRows,
  planLocate,
  rowHoldsTab,
  foldedGlyph,
  makeGlyphOf,
  needsTray,
  needsYou,
  nextNeeding,
  projectCounts,
  projectNameOfRow,
  rowGlyph,
  type RowGlyph,
  withPendingDelegates,
  applySidebarFilter,
  buildSidebarRows,
  conversationSizeById,
  EMPTY_SIDEBAR_FILTER,
  folderProjectName,
  groupSidebarRows,
  mergeAccountHistories,
  moveProjectKey,
  nestDelegatedRows,
  normalizeFolderKey,
  orderProjectGroups,
  pinProjectsFirst,
  quickProjectGroups,
  withNewProjectKeys,
  type ProjectGroup,
  type SidebarGroups,
  projectSummary,
  providerMonogram,
  type AccountConversation,
  type FilterContext,
  type GroupContext,
  sidebarRowId,
  type SidebarRow,
  recentFolderProjects,
} from './sidebarModel';

const tab = (over: Partial<Tab> = {}): Tab => ({
  id: 'tab1',
  accountId: 'acc-a',
  accountAlias: 'a',
  cwd: 'C:\\vg\\proyecto-a',
  model: 'sonnet',
  provider: 'claude',
  title: 'abierta',
  ...over,
});

const summary = (over: Partial<ConversationSummary> = {}): ConversationSummary => ({
  sessionId: 's1',
  configDir: 'acc-a',
  cwd: 'C:\\vg\\proyecto-a',
  title: 'historica',
  updatedAtMs: 1000,
  sizeBytes: 2048,
  isScheduled: false,
  ...over,
});

const historyRow = (over: Partial<ConversationSummary> = {}, accountId = 'acc-a'): SidebarRow => ({
  kind: 'history',
  item: summary(over),
  accountId,
});

const groupCtx = (over: Partial<GroupContext> = {}): GroupContext => ({
  projects: [],
  pinnedIds: new Set(),
  sessionIdByChat: {},
  projectOrder: [],
  ...over,
});

const project = (over: Partial<ChatProject> = {}): ChatProject => ({
  id: 'p1',
  name: 'Mi proyecto',
  instructions: '',
  cwd: null,
  sessionIds: [],
  ...over,
});

describe('mergeAccountHistories', () => {
  it('mergeAccountHistories_sameClaudeSessionInTwoAccounts_keepsLastAccount', () => {
    const item = summary({ lastAccountId: 'acc-b' });

    const merged = mergeAccountHistories([
      { accountId: 'acc-a', items: [item] },
      { accountId: 'acc-b', items: [item] },
    ]);

    expect(merged).toEqual([{ item, accountId: 'acc-b' }]);
  });

  it('mergeAccountHistories_unknownLastAccount_keepsFirstList', () => {
    const item = summary();

    const merged = mergeAccountHistories([
      { accountId: 'acc-a', items: [item] },
      { accountId: 'acc-b', items: [item] },
    ]);

    // Sale en las dos y nadie apuntó con cuál se usó: queda una vez, con la primera que la listó.
    expect(merged).toEqual([{ item, accountId: 'acc-a' }]);
  });

  it('mergeAccountHistories_soloLaListaUnaCuenta_esDeEsaCuenta', () => {
    const item = summary();

    const merged = mergeAccountHistories([{ accountId: 'acc-a', items: [item] }, { accountId: 'acc-b', items: [] }]);

    expect(merged).toEqual([{ item, accountId: 'acc-a' }]);
  });

  it('mergeAccountHistories_ultimaCuentaEsLaPrimeraQueLaLista_laConserva', () => {
    const item = summary({ lastAccountId: 'acc-a' });

    const merged = mergeAccountHistories([{ accountId: 'acc-a', items: [item] }, { accountId: 'acc-b', items: [item] }]);

    expect(merged).toEqual([{ item, accountId: 'acc-a' }]);
  });

  it('mergeAccountHistories_codexSameIdOtherProvider_keepsBoth', () => {
    const claude = summary({ updatedAtMs: 2 });
    const codex = summary({ providerId: 'codex', updatedAtMs: 1 });

    const merged = mergeAccountHistories([
      { accountId: 'acc-a', items: [claude] },
      { accountId: 'cx', items: [codex] },
    ]);

    expect(merged.map((entry) => entry.accountId)).toEqual(['acc-a', 'cx']);
  });

  it('mergeAccountHistories_empty_returnsEmpty', () => {
    expect(mergeAccountHistories([])).toEqual([]);
    expect(mergeAccountHistories([{ accountId: 'acc-a', items: [] }])).toEqual([]);
  });
});

describe('buildSidebarRows', () => {
  it('buildSidebarRows_openTabHidesHistoryRow', () => {
    const history: AccountConversation[] = [{ item: summary({ sessionId: 's1' }), accountId: 'acc-a' }];
    const open = tab({ resumeSessionId: 's1' });

    const rows = buildSidebarRows([open], history, {});

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'tab', accountId: 'acc-a', history: history[0]?.item });
  });

  it('buildSidebarRows_sortsByRecency', () => {
    const history: AccountConversation[] = [
      { item: summary({ sessionId: 'old', updatedAtMs: 10 }), accountId: 'acc-a' },
      { item: summary({ sessionId: 'new', updatedAtMs: 30 }), accountId: 'acc-b' },
    ];
    const open = tab({ lastMessageAtMs: 20 });

    const rows = buildSidebarRows([open], history, {});

    expect(rows.map((row) => (row.kind === 'tab' ? 'tab' : row.item.sessionId))).toEqual(['new', 'tab', 'old']);
  });

  it('buildSidebarRows_conversacionDeTarea_noSale', () => {
    const history: AccountConversation[] = [
      { item: summary({ sessionId: 'normal' }), accountId: 'acc-a' },
      { item: summary({ sessionId: 'de-tarea', isScheduled: true, createdByTaskId: 'task-1' }), accountId: 'acc-a' },
    ];

    const rows = buildSidebarRows([], history, {});

    expect(rows.map((row) => (row.kind === 'history' ? row.item.sessionId : 'tab'))).toEqual(['normal']);
  });

  it('buildSidebarRows_pestanaAbiertaDeUnaTarea_noSaleEnLaLista', () => {
    const history: AccountConversation[] = [{ item: summary({ sessionId: 's1', createdByTaskId: 'task-1' }), accountId: 'acc-a' }];
    const open = tab({ resumeSessionId: 's1' });

    const rows = buildSidebarRows([open], history, {});

    expect(rows).toEqual([]);
  });

  it('buildSidebarRows_programadaPorTranscripcionSinTareaDeMage_sigueSaliendo', () => {
    const history: AccountConversation[] = [{ item: summary({ sessionId: 'desktop', isScheduled: true }), accountId: 'acc-a' }];

    const rows = buildSidebarRows([], history, {});

    expect(rows).toHaveLength(1);
  });

  it('buildSidebarRows_buscarPorElTituloDeUnaTarea_noLaEncuentra', () => {
    const history: AccountConversation[] = [{ item: summary({ sessionId: 'de-tarea', title: 'informe diario', createdByTaskId: 'task-1' }), accountId: 'acc-a' }];
    const rows = buildSidebarRows([], history, {});

    const filtered = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: 'informe' }, { isOpen: () => false, needsYou: () => false, archivedIds: new Set(), sessionIdByChat: {} });

    expect(filtered.rows).toEqual([]);
  });
});

describe('proveedores y carpetas', () => {
  it('providerMonogram_knownAndCustom_mapsLetters', () => {
    expect(['claude', 'codex', 'agy', 'custom:ollama'].map(providerMonogram)).toEqual(['C', 'X', 'A', 'R']);
  });

  it('folderProjectName_windowsAndPosix_lastSegment', () => {
    expect(folderProjectName('C:\\vg\\proyecto-a\\')).toBe('proyecto-a');
    expect(folderProjectName('/home/u/app')).toBe('app');
  });

  it('folderProjectName_empty_throwsWithValue', () => {
    expect(() => folderProjectName('')).toThrow(/""/);
  });

  it('normalizeFolderKey_driveLetter_lowercases', () => {
    expect(normalizeFolderKey('C:\\Vg\\Proyecto-A\\')).toBe('c:/vg/proyecto-a');
  });

  it('normalizeFolderKey_posix_keepsCase', () => {
    expect(normalizeFolderKey('/Home/U/App/')).toBe('/Home/U/App');
  });
});

describe('nestDelegatedRows', () => {
  const NO_LIVE: Readonly<Record<string, string>> = {};
  const child = (sessionId: string, createdByConversationId: string): SidebarRow => historyRow({ sessionId, createdByConversationId });
  const ids = (rows: readonly SidebarRow[] | undefined): readonly (string | undefined)[] => (rows ?? []).map((row) => sidebarRowId(row, NO_LIVE));

  it('nestDelegatedRows_hijaConCreadoraPresente_seAnida', () => {
    const rows = [historyRow({ sessionId: 'madre' }), child('hija', 'madre')];

    const { top, childrenOf } = nestDelegatedRows(rows, NO_LIVE);

    expect(ids(top)).toEqual(['madre']);
    expect(ids(childrenOf.get('madre'))).toEqual(['hija']);
  });

  it('nestDelegatedRows_creadoraAusente_quedaArriba', () => {
    const rows = [child('hija', 'madre-archivada')];

    const { top, childrenOf } = nestDelegatedRows(rows, NO_LIVE);

    expect(ids(top)).toEqual(['hija']);
    expect(childrenOf.size).toBe(0);
  });

  it('nestDelegatedRows_nietas_bajoSuCreadora', () => {
    const rows = [historyRow({ sessionId: 'abuela' }), child('madre', 'abuela'), child('nieta', 'madre')];

    const { top, childrenOf } = nestDelegatedRows(rows, NO_LIVE);

    expect(ids(top)).toEqual(['abuela']);
    expect(ids(childrenOf.get('abuela'))).toEqual(['madre']);
    expect(ids(childrenOf.get('madre'))).toEqual(['nieta']);
  });

  it('nestDelegatedRows_historialYPestanas_mezclados', () => {
    const madre: SidebarRow = { kind: 'tab', tab: tab({ id: 't1', resumeSessionId: 'madre' }), accountId: 'acc-a' };
    const hijaTab: SidebarRow = { kind: 'tab', tab: tab({ id: 't2', resumeSessionId: 'hija-1', createdBy: { conversationId: 'madre', sessionId: 'vivo' } }), accountId: 'acc-a' };
    const reabierta: SidebarRow = { kind: 'tab', tab: tab({ id: 't3', resumeSessionId: 'hija-2' }), history: summary({ sessionId: 'hija-2', createdByConversationId: 'madre' }), accountId: 'acc-a' };
    const rows = [madre, hijaTab, child('hija-3', 'madre'), reabierta];

    const { top, childrenOf } = nestDelegatedRows(rows, NO_LIVE);

    expect(top).toEqual([madre]);
    expect(ids(childrenOf.get('madre'))).toEqual(['hija-1', 'hija-3', 'hija-2']);
  });

  it('nestDelegatedRows_sinDelegadas_igual', () => {
    const rows = [historyRow({ sessionId: 'a' }), historyRow({ sessionId: 'b' })];

    const { top, childrenOf } = nestDelegatedRows(rows, NO_LIVE);

    expect(top).toEqual(rows);
    expect(childrenOf.size).toBe(0);
  });

  it('groupSidebarRows_hijaDeOtraCarpeta_noSeReparteYViajaEnChildrenOf', () => {
    const rows = [historyRow({ sessionId: 'madre' }), historyRow({ sessionId: 'hija', cwd: 'C:\\vg\\otra', createdByConversationId: 'madre' })];

    const groups = groupSidebarRows(rows, groupCtx({ projects: [project({ sessionIds: ['madre'] })] }));

    expect(groups.projects.flatMap((group) => group.rows)).toHaveLength(1);
    expect(groups.unassigned).toEqual([]);
    expect(groups.childrenOf.get('madre')).toHaveLength(1);
  });
});

describe('groupSidebarRows', () => {
  it('groupSidebarRows_pinnedTab_goesPinned', () => {
    const row: SidebarRow = { kind: 'tab', tab: tab({ pinned: true }), accountId: 'acc-a' };

    const groups = groupSidebarRows([row], groupCtx());

    expect(groups.pinned).toEqual([row]);
    expect(groups.projects).toEqual([]);
  });

  it('groupSidebarRows_pinnedProject_goesFirstAmongProjectsKeepingTheManualOrderInside', () => {
    const projects = [project({ id: 'p1', name: 'Uno' }), project({ id: 'p2', name: 'Dos' }), project({ id: 'p3', name: 'Tres' })];
    const order = ['p:p1', 'p:p2', 'p:p3'];

    const groups = groupSidebarRows([], groupCtx({ projects, projectOrder: order, pinnedProjectIds: new Set(['p3', 'p2']) }));

    expect(groups.projects.map((group) => group.key)).toEqual(['p:p2', 'p:p3', 'p:p1']);
  });

  it('groupSidebarRows_noPinnedProjects_keepsTheManualOrder', () => {
    const projects = [project({ id: 'p1' }), project({ id: 'p2' })];

    const groups = groupSidebarRows([], groupCtx({ projects, projectOrder: ['p:p2', 'p:p1'] }));

    expect(groups.projects.map((group) => group.key)).toEqual(['p:p2', 'p:p1']);
  });

  it('groupSidebarRows_pinnedProjectWithoutRows_staysFirstAndCountsZero', () => {
    const projects = [project({ id: 'p1' }), project({ id: 'p2' })];

    const groups = groupSidebarRows([], groupCtx({ projects, projectOrder: ['p:p1', 'p:p2'], pinnedProjectIds: new Set(['p2']) }));

    expect(groups.projects.map((group) => group.key)).toEqual(['p:p2', 'p:p1']);
    expect(projectCounts(groups, {}).get('p:p2')).toBe(0);
  });

  it('pinProjectsFirst_noneOrEmptySet_returnsSameOrder', () => {
    const groups = [{ key: 'p:a', project: project({ id: 'a' }), rows: [] }, { key: 'p:b', project: project({ id: 'b' }), rows: [] }];

    expect(pinProjectsFirst(groups, undefined).map((group) => group.key)).toEqual(['p:a', 'p:b']);
    expect(pinProjectsFirst(groups, new Set()).map((group) => group.key)).toEqual(['p:a', 'p:b']);
  });

  it('groupSidebarRows_conversacionEnLaCarpetaDelProyectoCreadaFuera_vaSuelta', () => {
    const user = project({ cwd: 'C:\\vg\\proyecto-a' });
    const row = historyRow();

    const groups = groupSidebarRows([row], groupCtx({ projects: [user] }));

    expect(groups.projects).toHaveLength(1);
    expect(groups.projects[0]?.rows).toEqual([]);
    expect(groups.unassigned).toEqual([row]);
  });

  it('groupSidebarRows_conversacionCreadaEnElProyecto_vaAlProyectoAunqueSuCarpetaSeaOtra', () => {
    const user = project({ cwd: 'C:\\vg\\nexus', sessionIds: ['s1'] });
    const row = historyRow({ sessionId: 's1', cwd: 'C:\\vg\\otra' });

    const groups = groupSidebarRows([row], groupCtx({ projects: [user] }));

    expect(groups.projects).toHaveLength(1);
    expect(groups.projects[0]?.key).toBe('p:p1');
    expect(groups.projects[0]?.project).toBe(user);
    expect(groups.projects[0]?.rows).toEqual([row]);
    expect(groups.unassigned).toEqual([]);
  });

  it('groupSidebarRows_scratchpadCreadaEnElProyecto_vaAlProyecto', () => {
    const user = project({ cwd: 'C:\\vg\\nexus', sessionIds: ['s1'] });
    const row = historyRow({ sessionId: 's1', cwd: 'C:\\tmp\\scratch\\abc' });

    const groups = groupSidebarRows([row], groupCtx({ projects: [user] }));

    expect(groups.projects[0]?.rows).toEqual([row]);
    expect(groups.unassigned).toEqual([]);
  });

  it('groupSidebarRows_conversacionesSinProyecto_vanSueltasSeaCualSeaSuCarpeta', () => {
    const rows = [historyRow({ sessionId: 'a', cwd: 'C:\\x\\app' }), historyRow({ sessionId: 'b', cwd: 'D:\\y\\app' })];

    const groups = groupSidebarRows(rows, groupCtx());

    expect(groups.projects).toEqual([]);
    expect(groups.unassigned).toEqual(rows);
  });

  it('groupSidebarRows_clavesDeCarpetaHeredadas_seIgnoran', () => {
    const projects = [project({ id: 'p1', name: 'Uno' }), project({ id: 'p2', name: 'Vacio' })];
    const rows = [historyRow({ cwd: 'C:\\x\\app' })];

    const groups = groupSidebarRows(rows, groupCtx({ projects, projectOrder: ['d:c:/x/app', 'p:p2', 'p:p1'] }));

    expect(groups.projects.map((group) => group.key)).toEqual(['p:p2', 'p:p1']);
    expect(groups.unassigned).toEqual(rows);
  });
});

// Un grupo con una sola fila de la recencia dada (0 = grupo vacío).
const groupAt = (key: string, recency: number): ProjectGroup => ({
  key,
  project: project({ id: key, name: key }),
  rows: recency === 0 ? [] : [historyRow({ sessionId: key, updatedAtMs: recency })],
});
const keysOf = (groups: readonly ProjectGroup[]): string[] => groups.map((group) => group.key);

describe('orderProjectGroups', () => {
  it('orderProjectGroups_ordenGuardado_lomantiene', () => {
    const groups = [groupAt('d:a', 300), groupAt('d:b', 200), groupAt('d:c', 100)];

    const result = orderProjectGroups(groups, ['d:c', 'd:b', 'd:a']);

    expect(keysOf(result)).toEqual(['d:c', 'd:b', 'd:a']);
  });

  it('orderProjectGroups_claveNueva_vaPrimero', () => {
    const groups = [groupAt('d:a', 900), groupAt('d:nueva', 1)];

    const result = orderProjectGroups(groups, ['d:a']);

    expect(keysOf(result)).toEqual(['d:nueva', 'd:a']);
  });

  it('orderProjectGroups_variasNuevas_porRecencia', () => {
    const groups = [groupAt('d:vieja', 1), groupAt('d:a', 900), groupAt('d:reciente', 50)];

    const result = orderProjectGroups(groups, ['d:a']);

    expect(keysOf(result)).toEqual(['d:reciente', 'd:vieja', 'd:a']);
  });

  it('orderProjectGroups_ordenVacio_porRecencia', () => {
    const groups = [groupAt('d:a', 100), groupAt('d:b', 300), groupAt('d:vacio', 0)];

    const result = orderProjectGroups(groups, []);

    expect(keysOf(result)).toEqual(['d:b', 'd:a', 'd:vacio']);
  });
});

describe('quickProjectGroups', () => {
  const all = [groupAt('a', 100), groupAt('b', 300), groupAt('c', 200), groupAt('d', 0), groupAt('e', 50), groupAt('f', 400)];

  it('quickProjectGroups_conUnFijado_primeroElFijadoYDespuesLosMasRecientesHastaCinco', () => {
    expect(keysOf(quickProjectGroups(all, new Set(['e']), 5))).toEqual(['e', 'f', 'b', 'c', 'a']);
  });

  it('quickProjectGroups_masFijadosQueElTope_soloFijadosEnSuOrden', () => {
    expect(keysOf(quickProjectGroups(all, new Set(['a', 'b', 'c', 'd', 'e', 'f']), 5))).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('quickProjectGroups_mismaRecencia_conservaElOrdenManual', () => {
    const tied = [groupAt('x', 0), groupAt('y', 0), groupAt('z', 0)];

    expect(keysOf(quickProjectGroups(tied, new Set(), 5))).toEqual(['x', 'y', 'z']);
  });

  it('quickProjectGroups_sinProyectos_vacio', () => {
    expect(quickProjectGroups([], new Set(), 5)).toEqual([]);
  });

  it('quickProjectGroups_topeNoPositivo_lanzaConElValor', () => {
    expect(() => quickProjectGroups(all, new Set(), 0)).toThrow(/0/);
  });
});

describe('withNewProjectKeys', () => {
  it('withNewProjectKeys_sinNuevas_mismaReferencia', () => {
    const order = ['a', 'b'];

    expect(withNewProjectKeys(order, ['b', 'a'])).toBe(order);
  });

  it('withNewProjectKeys_nuevas_alPrincipio', () => {
    expect(withNewProjectKeys(['a'], ['x', 'a', 'y'])).toEqual(['x', 'y', 'a']);
  });

  it('withNewProjectKeys_clavesDeCarpetaHeredadas_seQuitan', () => {
    expect(withNewProjectKeys(['d:c:/x/app', 'p:a'], ['p:a'])).toEqual(['p:a']);
    expect(withNewProjectKeys(['p:a', 'd:c:/x/app'], ['p:b'])).toEqual(['p:b', 'p:a']);
  });
});

describe('moveProjectKey', () => {
  it('moveProjectKey_antesDeOtra', () => {
    expect(moveProjectKey(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
  });

  it('moveProjectKey_alFinal', () => {
    expect(moveProjectKey(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a']);
  });

  it('moveProjectKey_mismaClave_sinCambios', () => {
    const order = ['a', 'b'];

    expect(moveProjectKey(order, 'a', 'a')).toBe(order);
  });

  it('moveProjectKey_claveAusente_sinCambios', () => {
    const order = ['a', 'b'];

    expect(moveProjectKey(order, 'z', 'a')).toBe(order);
  });

  it('moveProjectKey_clavesDeCarpetaHeredadas_seQuitan', () => {
    expect(moveProjectKey(['p:a', 'd:c:/x/app', 'p:b'], 'p:b', 'p:a')).toEqual(['p:b', 'p:a']);
  });
});

describe('applySidebarFilter', () => {
  const fctx = (over: Partial<FilterContext> = {}): FilterContext => ({
    isOpen: (row) => row.kind === 'tab',
    needsYou: () => false,
    archivedIds: new Set(),
    sessionIdByChat: {},
    ...over,
  });
  const tabRow = (id: string, title = 'abierta'): SidebarRow => ({ kind: 'tab', tab: tab({ id, title }), accountId: 'acc-a' });
  const idsOf = (rows: readonly SidebarRow[]): (string | undefined)[] => rows.map((row) => sidebarRowId(row, {}) ?? (row.kind === 'tab' ? row.tab.id : undefined));
  const scope = (value: 'all' | 'open' | 'need') => ({ ...EMPTY_SIDEBAR_FILTER, scope: value });

  it('applySidebarFilter_scopeOpen_keepsTabsAndBackgroundRows', () => {
    const rows = [tabRow('t1'), historyRow({ sessionId: 'cerrada' }), historyRow({ sessionId: 'fondo' })];
    const isOpen = (row: SidebarRow): boolean => row.kind === 'tab' || (row.kind === 'history' && row.item.sessionId === 'fondo');

    const result = applySidebarFilter(rows, scope('open'), fctx({ isOpen }));

    expect(idsOf(result.rows)).toEqual(['t1', 'fondo']);
  });

  it('applySidebarFilter_scopeNeed_keepsOnlyRowsThatNeedYou', () => {
    const rows = [tabRow('t1'), tabRow('t2'), historyRow({ sessionId: 'h1' })];
    const needsYou = (row: SidebarRow): boolean => row.kind === 'tab' && row.tab.id === 't2';

    const result = applySidebarFilter(rows, scope('need'), fctx({ needsYou }));

    expect(idsOf(result.rows)).toEqual(['t2']);
  });

  it('applySidebarFilter_archivedRow_goesToArchivedNotRows', () => {
    const rows = [historyRow({ sessionId: 'a' }), historyRow({ sessionId: 'b' })];

    const result = applySidebarFilter(rows, EMPTY_SIDEBAR_FILTER, fctx({ archivedIds: new Set(['b']) }));

    expect(idsOf(result.rows)).toEqual(['a']);
    expect(idsOf(result.archived)).toEqual(['b']);
  });

  it('applySidebarFilter_scopeNotAll_returnsNoArchived', () => {
    const rows = [historyRow({ sessionId: 'a' }), historyRow({ sessionId: 'b' })];

    const open = applySidebarFilter(rows, scope('open'), fctx({ archivedIds: new Set(['b']), isOpen: () => true }));
    const need = applySidebarFilter(rows, scope('need'), fctx({ archivedIds: new Set(['b']), needsYou: () => true }));

    expect(open.archived).toEqual([]);
    expect(need.archived).toEqual([]);
  });

  it('applySidebarFilter_query_filtersArchivedToo', () => {
    const rows = [
      historyRow({ sessionId: 'a', title: 'Arreglar login' }),
      historyRow({ sessionId: 'b', title: 'Arreglar login' }),
      historyRow({ sessionId: 'c', title: 'Otra cosa' }),
    ];

    const result = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: ' LOGIN ' }, fctx({ archivedIds: new Set(['b', 'c']) }));

    expect(idsOf(result.rows)).toEqual(['a']);
    expect(idsOf(result.archived)).toEqual(['b']);
  });

  it('applySidebarFilter_contentMatch_keepsRowWhoseTitleDoesNotMatch', () => {
    const rows = [
      historyRow({ sessionId: 'a', title: 'Arreglar login' }),
      historyRow({ sessionId: 'b', title: 'Otra cosa' }),
      historyRow({ sessionId: 'c', title: 'Una más' }),
    ];

    const result = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: 'login' }, fctx({ contentMatchIds: new Set(['c']) }));

    expect(idsOf(result.rows)).toEqual(['a', 'c']);
  });

  it('applySidebarFilter_contentMatchOnTab_usesTheConversationIdOfTheTab', () => {
    const rows = [tabRow('t1', 'Sin relación'), tabRow('t2', 'Tampoco')];

    const result = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: 'login' }, fctx({ contentMatchIds: new Set(['sess-1']), sessionIdByChat: { t1: 'sess-1' } }));

    expect(idsOf(result.rows)).toEqual(['t1']);
  });

  it('applySidebarFilter_contentMatchOnArchived_goesToArchived', () => {
    const rows = [historyRow({ sessionId: 'a', title: 'Otra cosa' })];

    const result = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: 'login' }, fctx({ archivedIds: new Set(['a']), contentMatchIds: new Set(['a']) }));

    expect(idsOf(result.rows)).toEqual([]);
    expect(idsOf(result.archived)).toEqual(['a']);
  });

  it('applySidebarFilter_contentMatchesWithEmptyQuery_areIgnored', () => {
    const rows = [historyRow({ sessionId: 'a', title: 'Una' }), historyRow({ sessionId: 'b', title: 'Otra' })];

    const result = applySidebarFilter(rows, EMPTY_SIDEBAR_FILTER, fctx({ contentMatchIds: new Set(['a']) }));

    expect(idsOf(result.rows)).toEqual(['a', 'b']);
  });

  it('applySidebarFilter_titleWithAccentAndQueryWithout_matches', () => {
    const rows = [historyRow({ sessionId: 'a', title: 'Configuración del módulo' }), historyRow({ sessionId: 'b', title: 'Otra' })];

    const result = applySidebarFilter(rows, { ...EMPTY_SIDEBAR_FILTER, query: 'CONFIGURACION' }, fctx());

    expect(idsOf(result.rows)).toEqual(['a']);
  });

  it('applySidebarFilter_hiddenCount_countsScopeAndQueryButNotArchived', () => {
    const rows = [
      tabRow('t1', 'Arreglar login'),
      tabRow('t2', 'Otra cosa'),
      historyRow({ sessionId: 'h1', title: 'Arreglar login' }),
      historyRow({ sessionId: 'arch', title: 'Arreglar login' }),
    ];

    const result = applySidebarFilter(rows, { scope: 'open', query: 'login' }, fctx({ archivedIds: new Set(['arch']) }));

    expect(idsOf(result.rows)).toEqual(['t1']);
    // Fuera quedan t2 (la búsqueda) y h1 (el selector); la archivada no cuenta como oculta.
    expect(result.hiddenCount).toBe(2);
  });

  it('applySidebarFilter_emptyRows_returnsEmpty', () => {
    const result = applySidebarFilter([], scope('need'), fctx());

    expect(result).toEqual({ rows: [], archived: [], hiddenCount: 0 });
  });
});

describe('rowGlyph y projectSummary', () => {
  // Una pestaña abierta, quieta, oculta y sin nada pendiente; cada caso cambia solo lo que prueba.
  const baseGlyph: Parameters<typeof rowGlyph>[0] = {
    status: 'idle',
    background: undefined,
    readOnly: false,
    unseenTurn: false,
    visible: false,
    isTab: true,
  };

  it('rowGlyph_permissionAndUnseen_attentionWins', () => {
    expect(rowGlyph({ ...baseGlyph, status: 'needs_permission', unseenTurn: true })).toBe('attention');
    expect(rowGlyph({ ...baseGlyph, isTab: false, background: 'needs_action' })).toBe('attention');
  });

  it('rowGlyph_errorBeatsTurn', () => {
    expect(rowGlyph({ ...baseGlyph, status: 'error', unseenTurn: true })).toBe('error');
  });

  it('rowGlyph_backgroundDone_isTurn', () => {
    expect(rowGlyph({ ...baseGlyph, isTab: false, background: 'done' })).toBe('turn');
  });

  it('rowGlyph_unseenOverWorking_isTurn', () => {
    expect(rowGlyph({ ...baseGlyph, status: 'streaming', unseenTurn: true })).toBe('turn');
    expect(rowGlyph({ ...baseGlyph, status: 'streaming' })).toBe('working');
    expect(rowGlyph({ ...baseGlyph, isTab: false, background: 'working' })).toBe('working');
  });

  it('rowGlyph_readOnlyVisibleTab_isReadOnly', () => {
    expect(rowGlyph({ ...baseGlyph, readOnly: true, visible: true })).toBe('readOnly');
  });

  it('rowGlyph_visibleIdleTab_isVisible', () => {
    expect(rowGlyph({ ...baseGlyph, visible: true })).toBe('visible');
  });

  it('rowGlyph_hiddenIdleTab_isOpen', () => {
    expect(rowGlyph(baseGlyph)).toBe('open');
  });

  it('rowGlyph_idleHistory_isClosed', () => {
    expect(rowGlyph({ ...baseGlyph, isTab: false, status: undefined })).toBe('closed');
  });

  it('projectSummary_mixed_countsAttentionTurnAndWorking', () => {
    expect(projectSummary(['attention', 'closed', 'attention', 'working', 'turn'])).toEqual({ attention: 2, turn: 1, working: true });
    expect(projectSummary([])).toEqual({ attention: 0, turn: 0, working: false });
  });

  it('needsYou_attentionAndTurnOnly', () => {
    expect(needsYou('attention')).toBe(true);
    expect(needsYou('turn')).toBe(true);
    expect(needsYou('error')).toBe(false);
    expect(needsYou('working')).toBe(false);
  });
});

describe('makeGlyphOf', () => {
  const emptyCtx = { statuses: new Map(), readOnlyIds: new Set<string>(), unseenIds: new Set<string>(), visibleIds: new Set<string>(), backgroundOf: () => undefined };

  it('makeGlyphOf_tabRow_readsEveryContextSet', () => {
    // Arrange
    const row: SidebarRow = { kind: 'tab', tab: tab({ id: 'b' }), accountId: 'acc-a' };
    const glyphOf = (ctx: Partial<typeof emptyCtx>) => makeGlyphOf({ ...emptyCtx, ...ctx })(row);

    // Act + Assert
    expect(glyphOf({})).toBe('open');
    expect(glyphOf({ visibleIds: new Set(['b']) })).toBe('visible');
    expect(glyphOf({ unseenIds: new Set(['b']) })).toBe('turn');
    expect(glyphOf({ readOnlyIds: new Set(['b']) })).toBe('readOnly');
    expect(glyphOf({ statuses: new Map([['b', 'needs_permission' as const]]) })).toBe('attention');
  });

  it('makeGlyphOf_historyRowInBackground_usesItsState', () => {
    const glyphOf = makeGlyphOf({ ...emptyCtx, backgroundOf: () => ({ state: 'done' }) as BackgroundSession });

    expect(glyphOf(historyRow())).toBe('turn');
    expect(makeGlyphOf(emptyCtx)(historyRow())).toBe('closed');
  });
});

describe('accountToOpenWith', () => {
  const active = { id: 'acc-active', providerId: 'claude' };

  it('accountToOpenWith_claudeSharedActiveClaude_usesActive', () => {
    expect(accountToOpenWith(historyRow({}, 'acc-b'), active)).toBe('acc-active');
  });

  it('accountToOpenWith_activeCodex_usesRowAccount', () => {
    expect(accountToOpenWith(historyRow({}, 'acc-b'), { id: 'cx', providerId: 'codex' })).toBe('acc-b');
    expect(accountToOpenWith(historyRow({ providerId: 'codex' }, 'cx-b'), active)).toBe('cx-b');
    expect(accountToOpenWith(historyRow({}, 'acc-b'), undefined)).toBe('acc-b');
  });
});

describe('conversationSizeById', () => {
  it('conversationSizeById_sameHistory_returnsSameMapWithSizes', () => {
    const history: AccountConversation[] = [{ item: summary({ sessionId: 'a', sizeBytes: 5 }), accountId: 'acc-a' }];

    const first = conversationSizeById(history);

    expect(first.get('a')).toBe(5);
    expect(conversationSizeById(history)).toBe(first);
  });

  it('conversationSizeById_empty_returnsEmptyMap', () => {
    expect(conversationSizeById([]).size).toBe(0);
  });
});

describe('recentFolderProjects', () => {
  const entry = (sessionId: string, cwd: string, updatedAtMs: number): AccountConversation => ({ item: summary({ sessionId, cwd, updatedAtMs }), accountId: 'acc-a' });

  it('recentFolderProjects_groupsCountsAndSorts', () => {
    const history = [entry('1', 'C:\\vg\\a', 10), entry('2', 'C:/vg/b', 50), entry('3', 'c:/vg/a/', 30)];

    const result = recentFolderProjects(history, [], new Set(), 10);

    expect(result.map((p) => [p.name, p.count])).toEqual([['b', 1], ['a', 2]]);
  });

  it('recentFolderProjects_skipsScratchEmptyAndExcluded', () => {
    const history = [entry('1', '', 10), entry('2', 'C:\\tmp\\scratch\\uuid', 20), entry('3', 'C:\\vg\\x', 30), entry('4', 'C:/vg/y', 40)];

    const result = recentFolderProjects(history, ['C:/tmp/scratch'], new Set(['c:/vg/x']), 10);

    expect(result.map((p) => p.name)).toEqual(['y']);
  });

  it('recentFolderProjects_respectsLimit', () => {
    const history = [entry('1', 'C:/vg/a', 10), entry('2', 'C:\\vg\\b', 20), entry('3', 'C:/vg/c', 30)];

    expect(recentFolderProjects(history, [], new Set(), 2).map((p) => p.name)).toEqual(['c', 'b']);
  });
});

// Decisión 13-11: subsesiones del MCP sin pestaña.
describe('withPendingDelegates', () => {
  const host = (over: Partial<AdoptableSession> = {}): AdoptableSession => ({
    sessionId: 'viva', conversationId: 'hija', nativeId: null, provider: 'claude', accountId: 'acc-a', configDir: 'acc-a', cwd: 'C:\vg\proyecto-a',
    model: 'haiku', origin: 'mcp', createdBy: { conversationId: 'madre', sessionId: 'madre-viva' }, ...over,
  });
  const entry = (over: Partial<BackgroundSession> = {}): BackgroundSession => ({
    sessionId: 'viva', conversationId: 'hija', title: 'VG hija', accountId: 'acc-a', state: 'working', sinceMs: 5, hostSession: host(), ...over,
  });

  it('withPendingDelegates_subsesionSinFila_anadeProvisionalConSuCreadora', () => {
    const merged = withPendingDelegates([], { viva: entry() });

    expect(merged).toHaveLength(1);
    expect(merged[0]?.item).toMatchObject({ sessionId: 'hija', title: 'VG hija', cwd: 'C:\vg\proyecto-a', createdByConversationId: 'madre' });
    expect(merged[0]?.accountId).toBe('acc-a');
  });

  it('withPendingDelegates_yaEnElHistorial_mismaLista', () => {
    const history: AccountConversation[] = [{ accountId: 'acc-a', item: summary({ sessionId: 'hija' }) }];

    expect(withPendingDelegates(history, { viva: entry() })).toBe(history);
  });

  it('withPendingDelegates_cerradaTrabajando_noAnade', () => {
    const history: AccountConversation[] = [];

    expect(withPendingDelegates(history, { viva: entry({ hostSession: undefined }) })).toBe(history);
  });

  it('withPendingDelegates_codexSinHilo_noAnade', () => {
    const history: AccountConversation[] = [];

    expect(withPendingDelegates(history, { viva: entry({ conversationId: undefined }) })).toBe(history);
  });
});

describe('descendantRows', () => {
  const NO_LIVE: Readonly<Record<string, string>> = {};
  const row = (sessionId: string): SidebarRow => historyRow({ sessionId });
  const idsOf = (rows: readonly SidebarRow[]): readonly (string | undefined)[] => rows.map((r) => sidebarRowId(r, NO_LIVE));

  it('descendantRows_nietas_todasLasDeAbajo', () => {
    const childrenOf = new Map<string, readonly SidebarRow[]>([['abuela', [row('madre')]], ['madre', [row('nieta')]]]);

    expect(idsOf(descendantRows(row('abuela'), childrenOf, NO_LIVE))).toEqual(['madre', 'nieta']);
  });

  it('descendantRows_sinHijas_vacio', () => {
    expect(descendantRows(row('sola'), new Map(), NO_LIVE)).toEqual([]);
  });
});

describe('foldedGlyph', () => {
  it('foldedGlyph_childAttention_propagates', () => {
    expect(foldedGlyph('open', ['closed', 'attention'])).toBe('attention');
  });

  it('foldedGlyph_ownWorkingChildError_error', () => {
    expect(foldedGlyph('working', ['error'])).toBe('error');
  });

  it('foldedGlyph_childTurn_propagates', () => {
    expect(foldedGlyph('visible', ['turn'])).toBe('turn');
    expect(foldedGlyph('working', ['turn'])).toBe('turn');
    expect(foldedGlyph('turn', ['working'])).toBe('turn');
  });

  it('foldedGlyph_childReadOnly_doesNotPropagate', () => {
    expect(foldedGlyph('open', ['readOnly', 'visible'])).toBe('open');
  });

  it('foldedGlyph_noDescendants_keepsOwn', () => {
    expect(foldedGlyph('closed', [])).toBe('closed');
  });
});

describe('needsTray y nextNeeding', () => {
  const rowOf = (sessionId: string, updatedAtMs: number, over: Partial<ConversationSummary> = {}): SidebarRow => historyRow({ sessionId, updatedAtMs, ...over });
  const glyphsBy = (glyphs: Readonly<Record<string, RowGlyph>>) => (row: SidebarRow): RowGlyph => glyphs[sidebarRowId(row, {}) ?? ''] ?? 'closed';
  const idsOf = (rows: readonly SidebarRow[]): (string | undefined)[] => rows.map((row) => sidebarRowId(row, {}));

  it('needsTray_attentionBeforeTurn_thenRecency', () => {
    // Arrange
    const rows = [rowOf('turn-viejo', 10), rowOf('turn-nuevo', 50), rowOf('permiso-viejo', 5), rowOf('permiso-nuevo', 20)];
    const glyphOf = glyphsBy({ 'turn-viejo': 'turn', 'turn-nuevo': 'turn', 'permiso-viejo': 'attention', 'permiso-nuevo': 'attention' });

    // Act
    const tray = needsTray(rows, glyphOf);

    // Assert
    expect(idsOf(tray)).toEqual(['permiso-nuevo', 'permiso-viejo', 'turn-nuevo', 'turn-viejo']);
  });

  it('needsTray_noneNeedsYou_returnsEmpty', () => {
    const rows = [rowOf('a', 1), rowOf('b', 2), rowOf('c', 3)];

    expect(needsTray(rows, glyphsBy({ a: 'working', b: 'error', c: 'visible' }))).toEqual([]);
    expect(needsTray([], glyphsBy({}))).toEqual([]);
  });

  it('needsTray_includesSubsessionsAndPinned', () => {
    // Arrange: una hija de otra fila y una fijada, las dos esperando.
    const rows = [rowOf('madre', 1), rowOf('hija', 2, { createdByConversationId: 'madre' }), rowOf('fijada', 3)];
    const glyphOf = glyphsBy({ hija: 'turn', fijada: 'attention' });

    // Act: la bandeja recibe las filas planas, sin agrupar ni anidar.
    const tray = needsTray(rows, glyphOf);

    // Assert
    expect(idsOf(tray)).toEqual(['fijada', 'hija']);
  });

  it('needsTray_equalRecency_keepsInputOrder', () => {
    const rows = [rowOf('a', 7), rowOf('b', 7), rowOf('c', 7)];

    expect(idsOf(needsTray(rows, glyphsBy({ a: 'turn', b: 'turn', c: 'turn' })))).toEqual(['a', 'b', 'c']);
  });

  const idOf = (id: string): string => id;

  it('nextNeeding_noCurrent_returnsFirst', () => {
    expect(nextNeeding(['a', 'b', 'c'], undefined, idOf)).toBe('a');
    expect(nextNeeding(['a', 'b', 'c'], 'fuera', idOf)).toBe('a');
  });

  it('nextNeeding_currentInMiddle_returnsNext', () => {
    expect(nextNeeding(['a', 'b', 'c'], 'a', idOf)).toBe('b');
  });

  it('nextNeeding_currentLast_wrapsToFirst', () => {
    expect(nextNeeding(['a', 'b', 'c'], 'c', idOf)).toBe('a');
  });

  it('nextNeeding_empty_returnsUndefined', () => {
    expect(nextNeeding([], 'a', idOf)).toBeUndefined();
    expect(nextNeeding([], undefined, idOf)).toBeUndefined();
  });
});

describe('projectNameOfRow', () => {
  it('projectNameOfRow_scratchRow_returnsNull', () => {
    expect(projectNameOfRow(historyRow({ cwd: 'C:\\tmp\\mage\\abc' }), groupCtx())).toBeNull();
    expect(projectNameOfRow(historyRow({ cwd: '' }), groupCtx())).toBeNull();
  });

  it('projectNameOfRow_userProject_returnsItsName', () => {
    const ctx = groupCtx({ projects: [project({ id: 'p1', name: 'Mi proyecto', sessionIds: ['s1'] })] });

    expect(projectNameOfRow(historyRow({ sessionId: 's1' }), ctx)).toBe('Mi proyecto');
  });

  it('projectNameOfRow_conversacionSinProyecto_returnsNull', () => {
    expect(projectNameOfRow(historyRow({ cwd: 'C:\\vg\\proyecto-a' }), groupCtx())).toBeNull();
  });
});

describe('projectCounts', () => {
  const PROJECT_KEY = 'p:p1';

  it('projectCounts_pinnedRow_notCounted', () => {
    const rows = [historyRow({ sessionId: 'a' }), historyRow({ sessionId: 'b' }), historyRow({ sessionId: 'fijada' })];
    const projects = [project({ sessionIds: ['a', 'b', 'fijada'] })];
    const groups = groupSidebarRows(rows, groupCtx({ projects, pinnedIds: new Set(['fijada']) }));

    const counts = projectCounts(groups, {});

    expect(counts.get(PROJECT_KEY)).toBe(2);
  });

  it('projectCounts_subsessions_counted', () => {
    const rows = [
      historyRow({ sessionId: 'madre' }),
      historyRow({ sessionId: 'hija', createdByConversationId: 'madre' }),
      historyRow({ sessionId: 'nieta', createdByConversationId: 'hija' }),
    ];
    const groups = groupSidebarRows(rows, groupCtx({ projects: [project({ sessionIds: ['madre'] })] }));

    const counts = projectCounts(groups, {});

    expect(counts.get(PROJECT_KEY)).toBe(3);
  });

  it('projectCounts_emptyProject_isZero', () => {
    const groups = groupSidebarRows([], groupCtx({ projects: [project({ id: 'p1' })] }));

    const counts = projectCounts(groups, {});

    expect(counts.get('p:p1')).toBe(0);
  });
});

describe('planLocate', () => {
  const LIVE: Readonly<Record<string, string>> = { 't-madre': 'madre', 't-hija': 'hija', 't-nieta': 'nieta', 't-sola': 'sola' };
  const tabRow = (id: string, over: Partial<Tab> = {}): SidebarRow => ({ kind: 'tab', tab: tab({ id, ...over }), accountId: 'acc-a' });
  const nested = (): SidebarRow[] => [
    tabRow('t-madre'),
    tabRow('t-hija', { createdBy: { conversationId: 'madre' } as Tab['createdBy'] }),
    tabRow('t-nieta', { createdBy: { conversationId: 'hija' } as Tab['createdBy'] }),
  ];

  it('planLocate_conversacionEnUnProyecto_devuelveLaClaveDeSuTarjeta', () => {
    const groups = groupSidebarRows([tabRow('t-sola')], groupCtx({ sessionIdByChat: LIVE, projects: [project({ sessionIds: ['sola'] })] }));

    const plan = planLocate(groups, [], 't-sola', LIVE);

    expect(plan).toEqual({ area: 'project', projectKey: groups.projects[0]?.key, coveringIds: [] });
  });

  it('planLocate_conversacionFijada_areaPinned', () => {
    const groups = groupSidebarRows([tabRow('t-sola')], groupCtx({ sessionIdByChat: LIVE, pinnedIds: new Set(['sola']) }));

    expect(planLocate(groups, [], 't-sola', LIVE)).toEqual({ area: 'pinned', projectKey: null, coveringIds: [] });
  });

  it('planLocate_sinProyecto_areaUnassigned', () => {
    const groups: SidebarGroups = { pinned: [], projects: [], unassigned: [tabRow('t-sola')], childrenOf: new Map() };

    expect(planLocate(groups, [], 't-sola', LIVE)).toEqual({ area: 'unassigned', projectKey: null, coveringIds: [] });
  });

  it('planLocate_subsesionAnidada_listaLasFilasQueHayQueDesplegar', () => {
    const groups = groupSidebarRows(nested(), groupCtx({ sessionIdByChat: LIVE, projects: [project({ sessionIds: ['madre'] })] }));

    const plan = planLocate(groups, [], 't-nieta', LIVE);

    expect(plan.area).toBe('project');
    expect(plan.projectKey).toBe(groups.projects[0]?.key);
    expect(plan.coveringIds).toEqual(['madre', 'hija']);
  });

  it('planLocate_conversacionArchivada_areaArchived', () => {
    const groups: SidebarGroups = { pinned: [], projects: [], unassigned: [], childrenOf: new Map() };

    expect(planLocate(groups, [tabRow('t-sola')], 't-sola', LIVE)).toEqual({ area: 'archived', projectKey: null, coveringIds: [] });
  });

  it('planLocate_pestanaSinFila_missing', () => {
    const groups = groupSidebarRows([tabRow('t-sola')], groupCtx({ sessionIdByChat: LIVE }));

    expect(planLocate(groups, [], 't-otra', LIVE).area).toBe('missing');
  });
});

describe('rowHoldsTab', () => {
  const LIVE: Readonly<Record<string, string>> = { 't-madre': 'madre', 't-hija': 'hija' };
  const madre: SidebarRow = { kind: 'tab', tab: tab({ id: 't-madre' }), accountId: 'acc-a' };
  const hija: SidebarRow = { kind: 'tab', tab: tab({ id: 't-hija' }), accountId: 'acc-a' };
  const childrenOf = new Map<string, readonly SidebarRow[]>([['madre', [hija]]]);

  it('rowHoldsTab_laPropiaFila_true', () => {
    expect(rowHoldsTab(madre, 't-madre', childrenOf, LIVE)).toBe(true);
  });

  it('rowHoldsTab_unaDescendiente_true', () => {
    expect(rowHoldsTab(madre, 't-hija', childrenOf, LIVE)).toBe(true);
  });

  it('rowHoldsTab_otraPestana_false', () => {
    expect(rowHoldsTab(madre, 't-otra', childrenOf, LIVE)).toBe(false);
    expect(rowHoldsTab(hija, 't-madre', childrenOf, LIVE)).toBe(false);
  });
});
