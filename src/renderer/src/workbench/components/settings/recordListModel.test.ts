import { describe, expect, it } from 'vitest';
import {
  countByFilter,
  filterRecords,
  groupRecords,
  isDraftChanged,
  nextAfterRemoval,
  resolveSelection,
  selectionAfterSave,
  type RecordFilter,
} from './recordListModel';

interface Item {
  readonly id: string;
  readonly title: string;
  readonly sub?: string;
  readonly on: boolean;
}

const ITEMS: readonly Item[] = [
  { id: 'a', title: 'Error de despliegue', sub: '/error|falló/', on: true },
  { id: 'b', title: 'Tarea larga', sub: '/terminado/', on: false },
  { id: 'c', title: 'Decisión', sub: '/¿Quieres/', on: true },
];

const ONLY_ACTIVE: RecordFilter<Item> = { id: 'active', label: 'Activos', test: (item) => item.on };
const SPEC = { row: (item: Item) => ({ title: item.title, sub: item.sub }), filters: [ONLY_ACTIVE] } as const;
const ids = (items: readonly Item[]): string[] => items.map((item) => item.id);

describe('filterRecords', () => {
  it('filterRecords_queryMatchesTitleOrSub_caseInsensitive', () => {
    expect(ids(filterRecords(ITEMS, { filterId: 'all', query: 'TAREA' }, SPEC))).toEqual(['b']);
    expect(ids(filterRecords(ITEMS, { filterId: 'all', query: 'FALLÓ' }, SPEC))).toEqual(['a']);
    expect(ids(filterRecords(ITEMS, { filterId: 'all', query: '  quieres ' }, SPEC))).toEqual(['c']);
  });

  it('filterRecords_filterAndQuery_bothApply', () => {
    expect(ids(filterRecords(ITEMS, { filterId: 'active', query: '' }, SPEC))).toEqual(['a', 'c']);
    expect(ids(filterRecords(ITEMS, { filterId: 'active', query: 'tarea' }, SPEC))).toEqual([]);
    expect(ids(filterRecords(ITEMS, { filterId: 'active', query: 'decisión' }, SPEC))).toEqual(['c']);
  });

  it('filterRecords_unknownFilterId_throwsWithTheValue', () => {
    expect(() => filterRecords(ITEMS, { filterId: 'ghost', query: '' }, SPEC)).toThrow('ghost');
  });

  it('filterRecords_emptyItems_returnsEmpty', () => {
    expect(filterRecords([], { filterId: 'all', query: 'x' }, SPEC)).toEqual([]);
  });

  it('filterRecords_searchText_findsTextTheRowDoesNotShow', () => {
    const withAuthor = { ...SPEC, searchText: (item: Item) => (item.id === 'b' ? 'Anthropic · claude-plugins-official' : '') };

    expect(ids(filterRecords(ITEMS, { filterId: 'all', query: 'anthropic' }, withAuthor))).toEqual(['b']);
    expect(ids(filterRecords(ITEMS, { filterId: 'all', query: 'anthropic' }, SPEC))).toEqual([]);
  });
});

describe('groupRecords', () => {
  const groupOf = (item: Item): string => (item.on ? 'Activos' : 'Apagados');

  it('groupRecords_withOrder_followsOrderAndKeepsUnknownLast', () => {
    const withUnknown = [...ITEMS, { id: 'd', title: 'Otro', on: true }];
    const groups = groupRecords(withUnknown, (item) => (item.id === 'd' ? 'Zeta' : groupOf(item)), ['Apagados', 'Activos']);
    expect(groups.map((g) => g.name)).toEqual(['Apagados', 'Activos', 'Zeta']);
    expect(groups.map((g) => ids(g.items))).toEqual([['b'], ['a', 'c'], ['d']]);
  });

  it('groupRecords_noOrder_keepsFirstSeenOrder', () => {
    expect(groupRecords(ITEMS, groupOf).map((g) => g.name)).toEqual(['Activos', 'Apagados']);
  });

  it('groupRecords_orderNamesGroupWithNoItems_omitsIt', () => {
    expect(groupRecords(ITEMS, groupOf, ['Vacío', 'Activos', 'Apagados']).map((g) => g.name)).toEqual(['Activos', 'Apagados']);
  });
});

describe('countByFilter', () => {
  it('countByFilter_emptyItems_allZero', () => {
    expect(countByFilter<Item>([], [ONLY_ACTIVE])).toEqual({ active: 0 });
  });

  it('countByFilter_someMatch_countsEach', () => {
    expect(countByFilter(ITEMS, [ONLY_ACTIVE, { id: 'off', label: 'Apagados', test: (item) => !item.on }])).toEqual({ active: 2, off: 1 });
  });
});

describe('resolveSelection', () => {
  it('resolveSelection_selectedMissing_fallsBackToFirst', () => {
    expect(resolveSelection(['a', 'b'], 'zzz', false)).toBe('a');
    expect(resolveSelection(['a', 'b'], null, false)).toBe('a');
  });

  it('resolveSelection_selectedPresent_keepsIt', () => {
    expect(resolveSelection(['a', 'b'], 'b', false)).toBe('b');
  });

  it('resolveSelection_adding_returnsNull', () => {
    expect(resolveSelection(['a', 'b'], 'a', true)).toBeNull();
  });

  it('resolveSelection_emptyList_returnsNull', () => {
    expect(resolveSelection([], 'a', false)).toBeNull();
  });
});

describe('nextAfterRemoval', () => {
  it('nextAfterRemoval_lastItem_selectsPrevious', () => {
    expect(nextAfterRemoval(['a', 'b', 'c'], 'c')).toBe('b');
  });

  it('nextAfterRemoval_middleItem_selectsTheFollowingOne', () => {
    expect(nextAfterRemoval(['a', 'b', 'c'], 'b')).toBe('c');
  });

  it('nextAfterRemoval_onlyItem_returnsNull', () => {
    expect(nextAfterRemoval(['a'], 'a')).toBeNull();
  });

  it('nextAfterRemoval_unknownId_returnsNull', () => {
    expect(nextAfterRemoval(['a', 'b'], 'zzz')).toBeNull();
  });
});

describe('isDraftChanged', () => {
  it('isDraftChanged_sameValuesInNewObject_returnsFalse', () => {
    const original = { name: 'ollama', models: 'llama3', tools: 'auto' };

    expect(isDraftChanged(original, { ...original })).toBe(false);
  });

  it('isDraftChanged_oneFieldEdited_returnsTrue', () => {
    expect(isDraftChanged({ name: 'a', pattern: 'x' }, { name: 'a', pattern: 'y' })).toBe(true);
  });

  it('isDraftChanged_editedAndBackToOriginal_returnsFalse', () => {
    const original = { name: 'a', args: ['--x'] };
    const edited = { ...original, args: ['--x', '--y'] };

    expect(isDraftChanged(original, { ...edited, args: ['--x'] })).toBe(false);
  });

  it('isDraftChanged_nullDrafts_returnsFalse', () => {
    expect(isDraftChanged(null, null)).toBe(false);
  });
});

describe('selectionAfterSave', () => {
  it('selectionAfterSave_renamedRecord_followsTheNewId', () => {
    expect(selectionAfterSave('old-name', 'new-name')).toBe('new-name');
  });

  it('selectionAfterSave_saveWithoutId_keepsTheCurrentOne', () => {
    expect(selectionAfterSave('same', undefined)).toBe('same');
  });

  it('selectionAfterSave_emptyId_keepsTheCurrentOne', () => {
    expect(selectionAfterSave('same', '')).toBe('same');
  });
});
