import { describe, expect, it } from 'vitest';
import type { ConversationSummary } from '@shared/conversations';
import { glyphContextOfState, sidebarRowsOfState, type SidebarSnapshotState } from './sidebarSnapshot';
import { buildSidebarRows, makeGlyphOf, sidebarRowId, type AccountConversation } from './sidebarModel';
import { leaf } from './splitLayout';
import type { Tab } from './types';

const tab = (id: string): Tab => ({ id, accountId: 'acc-a', accountAlias: 'a', cwd: 'C:\\vg\\proyecto-a', model: 'sonnet', provider: 'claude', title: id });

const summary = (sessionId: string): ConversationSummary => ({
  sessionId,
  configDir: 'acc-a',
  cwd: 'C:\\vg\\proyecto-a',
  title: sessionId,
  updatedAtMs: 1000,
  sizeBytes: 1,
  isScheduled: false,
});

const entry = (sessionId: string): AccountConversation => ({ item: summary(sessionId), accountId: 'acc-a' });

// Estado mínimo: dos pestañas, la primera a la vista; el resto, vacío.
const stateOf = (over: Partial<SidebarSnapshotState> = {}): SidebarSnapshotState => ({
  tabs: [tab('t1'), tab('t2')],
  activeTabId: 't1',
  splitLayout: leaf(['t1', 't2'], 't1'),
  sessionIdByChat: {},
  allConversationHistory: [],
  backgroundSessions: {},
  statusByChat: {},
  lockByChat: {},
  unseenTurnByChat: {},
  settings: { archivedConversations: [] },
  ...over,
});

describe('sidebarRowsOfState', () => {
  it('sidebarRowsOfState_archived_excluded', () => {
    // Arrange
    const state = stateOf({ allConversationHistory: [entry('h1'), entry('arch')], settings: { archivedConversations: ['arch'] } });

    // Act
    const ids = sidebarRowsOfState(state).map((row) => sidebarRowId(row, state.sessionIdByChat) ?? (row.kind === 'tab' ? row.tab.id : undefined));

    // Assert
    expect(ids).toContain('h1');
    expect(ids).not.toContain('arch');
    expect(ids).toEqual(expect.arrayContaining(['t1', 't2']));
  });

  it('sidebarRowsOfState_noArchived_sameRowsAsBuild', () => {
    const state = stateOf({ allConversationHistory: [entry('h1')] });

    expect(sidebarRowsOfState(state)).toEqual(buildSidebarRows(state.tabs, state.allConversationHistory, state.sessionIdByChat));
  });
});

describe('glyphContextOfState', () => {
  it('glyphContextOfState_unseenAndVisible_areRead', () => {
    // Arrange: t2 oculta con «tu turno» pendiente; t1 a la vista.
    const state = stateOf({ unseenTurnByChat: { t2: true } });
    const glyphOf = makeGlyphOf(glyphContextOfState(state));
    const [t1, t2] = state.tabs.map((candidate) => sidebarRowsOfState(state).find((row) => row.kind === 'tab' && row.tab.id === candidate.id));

    // Act + Assert
    expect(t1 !== undefined && glyphOf(t1)).toBe('visible');
    expect(t2 !== undefined && glyphOf(t2)).toBe('turn');
  });

  it('glyphContextOfState_permissionAndReadOnly_areRead', () => {
    const state = stateOf({
      statusByChat: { t2: 'needs_permission' },
      lockByChat: { t1: { owner: false } as SidebarSnapshotState['lockByChat'][string] },
    });
    const glyphOf = makeGlyphOf(glyphContextOfState(state));
    const rows = sidebarRowsOfState(state);
    const byTab = (id: string) => rows.find((row) => row.kind === 'tab' && row.tab.id === id);

    expect(glyphOf(byTab('t1') ?? rows[0]!)).toBe('readOnly');
    expect(glyphOf(byTab('t2') ?? rows[0]!)).toBe('attention');
  });

  it('glyphContextOfState_backgroundDoneHistoryRow_isTurn', () => {
    const state = stateOf({
      tabs: [],
      activeTabId: '',
      allConversationHistory: [entry('h1')],
      backgroundSessions: { b1: { conversationId: 'h1', state: 'done' } as SidebarSnapshotState['backgroundSessions'][string] },
    });
    const rows = sidebarRowsOfState(state);

    expect(makeGlyphOf(glyphContextOfState(state))(rows[0]!)).toBe('turn');
  });
});
