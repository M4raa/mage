import { describe, expect, it } from 'vitest';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { createTranslator, type Translate } from '@shared/i18n/translator';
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

describe('searchSettings por descripción y opciones', () => {
  const retention: SearchEntry = {
    section: 'conversations',
    labelKey: 'settings.storage.retention.label',
    detailKeys: ['settings.storage.retention.cliHint', 'settings.storage.retention.weekHint'],
  };

  it('searchSettings_queryOnlyInDescription_returnsTheSetting', () => {
    const hits = searchSettings([retention], 'cleanupPeriodDays', es);

    expect(hits).toEqual([{ section: 'conversations', labelKey: 'settings.storage.retention.label' }]);
  });

  it('searchSettings_queryInOptionHint_returnsTheSetting', () => {
    const closeBehavior: SearchEntry = {
      section: 'window',
      labelKey: 'settings.storage.closeBehavior.label',
      detailKeys: ['settings.storage.closeBehavior.quit', 'settings.storage.closeBehavior.quitHint'],
    };

    expect(searchSettings([closeBehavior], 'para los agentes', es)).toEqual([{ section: 'window', labelKey: 'settings.storage.closeBehavior.label' }]);
  });

  it('searchSettings_descriptionWithAccentAndUpperCase_matchesPlainQuery', () => {
    expect(searchSettings([retention], 'TRANSCRIPCION', es)).toHaveLength(1);
    expect(searchSettings([retention], 'transcripción', es)).toHaveLength(1);
  });

  it('searchSettings_englishCatalog_matchesTranslatedDescription', () => {
    expect(searchSettings([retention], 'transcript', en)).toHaveLength(1);
  });

  it('searchSettings_labelAndDescriptionBothMatch_countsOnce', () => {
    const entry: SearchEntry = { ...retention, detailKeys: ['settings.storage.retention.label'] };

    expect(searchSettings([entry], 'temporales', es)).toHaveLength(1);
  });

  it('searchSettings_labelMatchesBeforeDescriptionOnlyMatches', () => {
    const byDescription: SearchEntry = { section: 'conversations', labelKey: 'settings.storage.retention.label', detailKeys: ['settings.keepAlive.subscriptionHint'] };
    const byLabel: SearchEntry = { section: 'window', labelKey: 'settings.keepAlive.label' };

    const hits = searchSettings([byDescription, byLabel], 'caché', es);

    expect(hits.map((hit) => hit.labelKey)).toEqual(['settings.keepAlive.label', 'settings.storage.retention.label']);
  });

  it('searchSettings_literalDetailText_matchesWithoutCatalog', () => {
    const shell: SearchEntry = { section: 'providers', labelKey: 'settings.providers.shell.field', detailTexts: ['Bash', 'PowerShell'] };

    expect(searchSettings([shell], 'powershell', es)).toEqual([{ section: 'providers', labelKey: 'settings.providers.shell.field' }]);
  });

  it('searchSettings_noDetailKeys_behavesAsBefore', () => {
    expect(searchSettings([{ section: 'window', labelKey: 'settings.widget.toggle' }], 'cleanupPeriodDays', es)).toEqual([]);
  });

  it('searchSettings_realIndex_findsDescriptionOptionAndValue', () => {
    const labels = (query: string): (string | null)[] => searchSettings(SEARCH_ENTRIES, query, es).map((hit) => hit.labelKey);

    expect(labels('cleanupPeriodDays')).toContain('settings.storage.retention.label');
    expect(labels('caduque')).toContain('settings.keepAlive.subscription');
    expect(labels('powershell')).toContain('settings.providers.shell.field');
    expect(labels('espanol')).toContain('settings.language.label');
  });

  it('searchSettings_descriptionOnlyHitsFillTheCap_afterLabelHits', () => {
    const many: SearchEntry[] = Array.from({ length: 20 }, () => ({ ...retention }));

    expect(searchSettings(many, 'cleanupPeriodDays', es)).toHaveLength(MAX_SEARCH_RESULTS);
  });
});

describe('SEARCH_ENTRIES', () => {
  it('searchEntries_everyDetailKeyResolvesToText_inBothLanguages', () => {
    const bare = (translate: Translate, key: MessageKey): string => (translate as unknown as (key: MessageKey) => string)(key);

    for (const entry of SEARCH_ENTRIES) {
      for (const key of entry.detailKeys ?? []) {
        expect(bare(es, key), key).not.toBe('');
        expect(bare(en, key), key).not.toBe('');
      }
    }
  });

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
