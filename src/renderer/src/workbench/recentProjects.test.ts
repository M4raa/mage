import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '@shared/conversations';
import type { ChatProject } from '@shared/settings';
import { keepExistingFolders, recentPlaces, recentProjects, splitNewChatPlaces, type RecentPlace, type RecentProjectsInput } from './recentProjects';

describe('keepExistingFolders', () => {
  const folders = [{ cwd: 'C:\\a' }, { cwd: 'C:\\borrada' }, { cwd: 'C:\\b' }, { cwd: 'C:\\c' }];
  const cwdOf = (folder: { readonly cwd: string }): string => folder.cwd;
  const exists = new Map([['C:\\a', true], ['C:\\borrada', false], ['C:\\b', true], ['C:\\c', true]]);

  it('keepExistingFolders_carpetasBorradas_lasQuita', () => {
    expect(keepExistingFolders(folders, cwdOf, exists, 10).map(cwdOf)).toEqual(['C:\\a', 'C:\\b', 'C:\\c']);
  });

  it('keepExistingFolders_masDeLasPedidas_cortaEnElLimite', () => {
    expect(keepExistingFolders(folders, cwdOf, exists, 2).map(cwdOf)).toEqual(['C:\\a', 'C:\\b']);
  });

  it('keepExistingFolders_sinRespuestaParaUnaRuta_laQuita', () => {
    expect(keepExistingFolders(folders, cwdOf, new Map([['C:\\b', true]]), 10).map(cwdOf)).toEqual(['C:\\b']);
  });

  it('keepExistingFolders_listaVacia_vacia', () => {
    expect(keepExistingFolders([], cwdOf, exists, 10)).toEqual([]);
  });

  it('keepExistingFolders_limiteNegativoONoEntero_lanzaConElValor', () => {
    expect(() => keepExistingFolders(folders, cwdOf, exists, -1)).toThrow(/-1/);
    expect(() => keepExistingFolders(folders, cwdOf, exists, 1.5)).toThrow(/1\.5/);
  });
});

function item(cwd: string, updatedAtMs: number, overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    sessionId: `s-${cwd}-${updatedAtMs}`,
    configDir: 'C:\\Users\\u\\.claude',
    cwd,
    title: 't',
    updatedAtMs,
    sizeBytes: 1,
    isScheduled: false,
    ...overrides,
  };
}

function input(history: readonly ConversationSummary[], overrides: Partial<RecentProjectsInput> = {}): RecentProjectsInput {
  return { history, scratchRoot: 'C:\\Temp\\mage-scratch', limit: 6, caseInsensitive: true, ...overrides };
}

describe('recentProjects', () => {
  it('recentProjects_historialVacio_devuelveVacio', () => {
    expect(recentProjects(input([]))).toEqual([]);
  });

  it('recentProjects_ordenaPorLaConversacionMasReciente', () => {
    const result = recentProjects(input([item('C:\\src\\a', 10), item('C:\\src\\b', 30), item('C:\\src\\c', 20)]));

    expect(result.map((p) => p.name)).toEqual(['b', 'c', 'a']);
  });

  it('recentProjects_mismaCarpetaVariasVeces_unaEntradaConLaFechaMasNueva', () => {
    const result = recentProjects(input([item('C:\\src\\a', 10), item('C:\\src\\a', 50), item('C:\\src\\b', 20)]));

    expect(result).toEqual([
      { cwd: 'C:\\src\\a', name: 'a', updatedAtMs: 50 },
      { cwd: 'C:\\src\\b', name: 'b', updatedAtMs: 20 },
    ]);
  });

  it('recentProjects_windowsMayusculasYSeparadores_seAgrupan', () => {
    const result = recentProjects(input([item('C:\\Src\\Mage', 10), item('c:/src/mage/', 20)]));

    expect(result).toHaveLength(1);
    expect(result[0]?.updatedAtMs).toBe(20);
  });

  it('recentProjects_posixDistingueMayusculas', () => {
    const result = recentProjects(input([item('/src/Mage', 10), item('/src/mage', 20)], { caseInsensitive: false, scratchRoot: null }));

    expect(result).toHaveLength(2);
  });

  it('recentProjects_cwdVacio_seDescarta', () => {
    expect(recentProjects(input([item('', 10), item('   ', 11)]))).toEqual([]);
  });

  it('recentProjects_carpetasDelScratch_seDescartan', () => {
    const result = recentProjects(input([item('C:\\Temp\\mage-scratch\\uuid-1', 99), item('C:\\src\\a', 1)]));

    expect(result.map((p) => p.cwd)).toEqual(['C:\\src\\a']);
  });

  it('recentProjects_masQueElLimite_recorta', () => {
    const history = Array.from({ length: 10 }, (_, i) => item(`C:\\src\\p${i}`, i));

    const result = recentProjects(input(history, { limit: 6 }));

    expect(result).toHaveLength(6);
    expect(result[0]?.name).toBe('p9');
  });

  it('recentProjects_limiteCeroONegativo_devuelveVacio', () => {
    expect(recentProjects(input([item('C:\\src\\a', 1)], { limit: 0 }))).toEqual([]);
    expect(recentProjects(input([item('C:\\src\\a', 1)], { limit: -1 }))).toEqual([]);
  });

  it('recentProjects_raizDeUnidad_usaLaRutaComoNombre', () => {
    const result = recentProjects(input([item('/', 1)], { scratchRoot: null, caseInsensitive: false }));

    expect(result[0]?.name).toBe('/');
  });
});

function project(id: string, sessionIds: readonly string[], cwd: string | null = null): ChatProject {
  return { id, name: id, instructions: '', cwd, sessionIds };
}

function placeIds(places: readonly RecentPlace[]): readonly string[] {
  return places.map((place) => (place.kind === 'project' ? `p:${place.project.id}` : `d:${place.folder.cwd}`));
}

describe('recentPlaces', () => {
  it('recentPlaces_emptyHistory_returnsEmpty', () => {
    expect(recentPlaces({ ...input([]), projects: [project('web', ['s1'])] })).toEqual([]);
  });

  it('recentPlaces_conversationInAProject_countsForTheProjectNotItsFolder', () => {
    // Arrange
    const history = [item('C:\\src\\web', 30, { sessionId: 'in-project' }), item('C:\\src\\api', 20)];

    // Act
    const places = recentPlaces({ ...input(history), projects: [project('web', ['in-project'], 'C:\\src\\web')] });

    // Assert
    expect(placeIds(places)).toEqual(['p:web', 'd:C:\\src\\api']);
  });

  it('recentPlaces_mixesProjectsAndFoldersByTheirMostRecentConversation', () => {
    const history = [
      item('C:\\src\\a', 10, { sessionId: 'old-in-web' }),
      item('C:\\src\\b', 40),
      item('C:\\src\\a', 50, { sessionId: 'new-in-web' }),
      item('C:\\src\\c', 30),
    ];

    const places = recentPlaces({ ...input(history), projects: [project('web', ['old-in-web', 'new-in-web']), project('unused', [])] });

    expect(placeIds(places)).toEqual(['p:web', 'd:C:\\src\\b', 'd:C:\\src\\c']);
    expect(places[0]?.updatedAtMs).toBe(50);
  });

  it('recentPlaces_limitZero_returnsEmpty', () => {
    expect(recentPlaces({ ...input([item('C:\\src\\a', 1)], { limit: 0 }), projects: [] })).toEqual([]);
  });
});

describe('splitNewChatPlaces', () => {
  const web = project('web', ['s-web']);
  const api = project('api', ['s-api']);
  const docs = project('docs', []);
  const folder = (cwd: string, updatedAtMs: number): RecentPlace => ({ kind: 'folder', folder: { cwd, name: cwd, updatedAtMs }, updatedAtMs });
  const inProject = (target: ChatProject, updatedAtMs: number): RecentPlace => ({ kind: 'project', project: target, updatedAtMs });

  it('splitNewChatPlaces_moreThanTheLimit_columnsDoNotRepeatTheCards', () => {
    // Arrange
    const places = [inProject(web, 50), folder('C:\\a', 40), folder('C:\\b', 30), inProject(api, 20), folder('C:\\c', 10)];

    // Act
    const split = splitNewChatPlaces(places, [web, api, docs], 3);

    // Assert
    expect(placeIds(split.cards)).toEqual(['p:web', 'd:C:\\a', 'd:C:\\b']);
    expect(split.projects.map((p) => p.id)).toEqual(['api', 'docs']);
    expect(split.folders.map((f) => f.cwd)).toEqual(['C:\\c']);
  });

  it('splitNewChatPlaces_fewerThanTheLimit_allGoToTheCardsAndColumnsKeepTheRest', () => {
    const split = splitNewChatPlaces([folder('C:\\a', 40), inProject(api, 20)], [web, api], 3);

    expect(placeIds(split.cards)).toEqual(['d:C:\\a', 'p:api']);
    expect(split.projects.map((p) => p.id)).toEqual(['web']);
    expect(split.folders).toEqual([]);
  });

  it('splitNewChatPlaces_noPlaces_noCardsAndEveryProjectInItsColumn', () => {
    const split = splitNewChatPlaces([], [web, docs], 3);

    expect(split).toEqual({ cards: [], projects: [web, docs], folders: [] });
  });

  it('splitNewChatPlaces_invalidLimit_throwsWithTheValue', () => {
    expect(() => splitNewChatPlaces([], [], -1)).toThrow('-1');
    expect(() => splitNewChatPlaces([], [], 1.5)).toThrow('1.5');
  });
});
