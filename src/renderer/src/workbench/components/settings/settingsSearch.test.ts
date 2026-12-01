import { describe, expect, it } from 'vitest';
import { createTranslator } from '@shared/i18n/translator';
import { SETTINGS_SECTIONS } from './settingsSections';
import { MAX_SEARCH_RESULTS, SEARCH_ENTRIES, isFindShortcut, searchSettings, settingSelector, type SearchEntry } from './settingsSearch';

const es = createTranslator('es');
const en = createTranslator('en');

describe('searchSettings', () => {
  it('searchSettings_accentInsensitive_matchesCache', () => {
    const hits = searchSettings(SEARCH_ENTRIES, 'cache', es);

    expect(hits).toContainEqual({ section: 'conversations', labelKey: 'settings.keepAlive.label' });
  });

  it('searchSettings_upperCaseWithAccent_matchesSameAsPlain', () => {
    expect(searchSettings(SEARCH_ENTRIES, 'CACHÉ', es)).toEqual(searchSettings(SEARCH_ENTRIES, 'cache', es));
  });

  it('searchSettings_englishCatalog_matchesTranslatedLabel', () => {
    const hits = searchSettings(SEARCH_ENTRIES, 'cache', en);

    expect(hits).toContainEqual({ section: 'conversations', labelKey: 'settings.keepAlive.label' });
  });

  it('searchSettings_matchesSectionTitle_returnsSectionEntry', () => {
    const hits = searchSettings(SEARCH_ENTRIES, 'ventana y widget', es);

    expect(hits[0]).toEqual({ section: 'window', labelKey: null });
  });

  it('searchSettings_emptyQuery_returnsEmpty', () => {
    expect(searchSettings(SEARCH_ENTRIES, '', es)).toEqual([]);
    expect(searchSettings(SEARCH_ENTRIES, '   ', es)).toEqual([]);
  });

  it('searchSettings_noMatch_returnsEmpty', () => {
    expect(searchSettings(SEARCH_ENTRIES, 'zzzqqq', es)).toEqual([]);
  });

  it('searchSettings_moreThanLimit_capsAt14', () => {
    const many: SearchEntry[] = Array.from({ length: 20 }, () => ({ section: 'conversations', labelKey: 'settings.keepAlive.label' }));

    expect(MAX_SEARCH_RESULTS).toBe(14);
    expect(searchSettings(many, 'caché', es)).toHaveLength(14);
  });

  it('searchSettings_resultsFromSeveralSections_followNavigationOrder', () => {
    const entries: SearchEntry[] = [
      { section: 'about', labelKey: 'settings.about.version' },
      { section: 'conversations', labelKey: 'settings.storage.retention.label' },
      { section: 'window', labelKey: 'settings.window.group.window' },
    ];
    const hits = searchSettings(entries, 'e', es);
    const order = SETTINGS_SECTIONS.map((section) => section.key);
    const positions = hits.map((hit) => order.indexOf(hit.section));

    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

describe('SEARCH_ENTRIES', () => {
  it('searchEntries_everySectionHasAtLeastOne', () => {
    const covered = new Set(SEARCH_ENTRIES.map((entry) => entry.section));

    for (const section of SETTINGS_SECTIONS) expect(covered, section.key).toContain(section.key);
  });

  it('searchEntries_noDuplicatePairs', () => {
    const pairs = SEARCH_ENTRIES.map((entry) => `${entry.section}|${entry.labelKey}`);

    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('searchEntries_everyLabelResolvesToText_inBothLanguages', () => {
    for (const entry of SEARCH_ENTRIES) {
      expect(es(entry.labelKey), entry.labelKey).not.toBe('');
      expect(en(entry.labelKey), entry.labelKey).not.toBe('');
    }
  });
});

describe('isFindShortcut', () => {
  const press = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
    isFindShortcut({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

  it('isFindShortcut_ctrlOrMetaF_true', () => {
    expect(press('f', { ctrlKey: true })).toBe(true);
    expect(press('F', { metaKey: true })).toBe(true);
  });

  it('isFindShortcut_plainFOrExtraModifier_false', () => {
    expect(press('f')).toBe(false);
    expect(press('f', { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(press('f', { ctrlKey: true, altKey: true })).toBe(false);
    expect(press('g', { ctrlKey: true })).toBe(false);
  });
});

describe('settingSelector', () => {
  it('settingSelector_labelKey_targetsItsDataAttribute', () => {
    expect(settingSelector('settings.keepAlive.label')).toBe('[data-setting-label="settings.keepAlive.label"]');
  });
});
