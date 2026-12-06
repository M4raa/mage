import { describe, expect, it } from 'vitest';
import { RELEASE_NOTES_TAB_ID } from './releaseNotes';
import { leaf, singleLeaf } from './splitLayout';
import { ACCOUNTS_USAGE_TAB_ID, VIEW_TAB_IDS, isViewTab, remainingViewTab } from './viewTabs';

describe('isViewTab', () => {
  it('isViewTab_releaseNotes_true', () => {
    expect(isViewTab(RELEASE_NOTES_TAB_ID)).toBe(true);
  });

  it('isViewTab_accountsUsage_true', () => {
    expect(isViewTab(ACCOUNTS_USAGE_TAB_ID)).toBe(true);
    expect(ACCOUNTS_USAGE_TAB_ID).toBe('mage:consumo');
  });

  it('isViewTab_scheduledTasksOrArtifacts_false', () => {
    expect(isViewTab('mage:tareas')).toBe(false);
    expect(isViewTab('mage:artifacts')).toBe(false);
  });

  it('isViewTab_chatId_false', () => {
    expect(isViewTab('tab-1')).toBe(false);
  });

  it('isViewTab_emptyId_false', () => {
    expect(isViewTab('')).toBe(false);
  });

  it('viewTabIds_listsEveryViewInOrder', () => {
    expect(VIEW_TAB_IDS).toEqual([RELEASE_NOTES_TAB_ID, ACCOUNTS_USAGE_TAB_ID]);
  });

  it('viewTabIds_noDuplicates', () => {
    expect(new Set(VIEW_TAB_IDS).size).toBe(VIEW_TAB_IDS.length);
  });
});

describe('remainingViewTab', () => {
  it('remainingViewTab_closingChatWithAccountsOpen_returnsIt', () => {
    const layout = leaf(['a', ACCOUNTS_USAGE_TAB_ID], 'a');

    expect(remainingViewTab(layout, 'a')).toBe(ACCOUNTS_USAGE_TAB_ID);
  });

  it('remainingViewTab_closingTheOnlyView_returnsNull', () => {
    const layout = leaf(['a', ACCOUNTS_USAGE_TAB_ID], ACCOUNTS_USAGE_TAB_ID);

    expect(remainingViewTab(layout, ACCOUNTS_USAGE_TAB_ID)).toBeNull();
  });

  it('remainingViewTab_closingOneOfTwoViews_returnsTheOther', () => {
    const layout = leaf([RELEASE_NOTES_TAB_ID, ACCOUNTS_USAGE_TAB_ID], RELEASE_NOTES_TAB_ID);

    expect(remainingViewTab(layout, RELEASE_NOTES_TAB_ID)).toBe(ACCOUNTS_USAGE_TAB_ID);
  });

  it('remainingViewTab_noViewInTree_returnsNull', () => {
    expect(remainingViewTab(singleLeaf('a'), 'a')).toBeNull();
  });

  it('remainingViewTab_viewInAnotherPane_returnsIt', () => {
    const layout = { kind: 'split', direction: 'row', ratio: 0.5, a: singleLeaf('a'), b: leaf(['b', RELEASE_NOTES_TAB_ID], 'b') } as const;

    expect(remainingViewTab(layout, 'a')).toBe(RELEASE_NOTES_TAB_ID);
  });
});
