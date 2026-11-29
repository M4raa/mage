import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, initialSection, sectionByKey } from './settingsSections';

describe('initialSection', () => {
  it('initialSection_requestedExists_returnsIt', () => {
    expect(initialSection('keybindings')).toBe('keybindings');
    expect(initialSection('window')).toBe('window');
  });

  it('initialSection_unknownOrNull_returnsConversations', () => {
    // `storage` y `widget` son ids que ya no existen: caen en la primera sección, no rompen.
    expect(initialSection('storage')).toBe('conversations');
    expect(initialSection('widget')).toBe('conversations');
    expect(initialSection('no-existe')).toBe('conversations');
    expect(initialSection('')).toBe('conversations');
    expect(initialSection(null)).toBe('conversations');
    expect(initialSection(undefined)).toBe('conversations');
  });
});

describe('SETTINGS_SECTIONS', () => {
  it('settingsGroups_everySectionHasKnownGroup_inNavOrder', () => {
    const groupIndexes = SETTINGS_SECTIONS.map((section) => SETTINGS_GROUPS.indexOf(section.group));

    expect(groupIndexes).not.toContain(-1);
    // Los grupos van seguidos y en el orden de SETTINGS_GROUPS: las flechas recorren la lista plana.
    expect(groupIndexes).toEqual([...groupIndexes].sort((a, b) => a - b));
    expect(new Set(groupIndexes).size).toBe(SETTINGS_GROUPS.length);
  });

  it('sectionKeys_areUnique_noDuplicates', () => {
    const keys = SETTINGS_SECTIONS.map((section) => section.key);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('sectionByKey_everyKey_returnsItsSection', () => {
    for (const section of SETTINGS_SECTIONS) expect(sectionByKey(section.key)).toBe(section);
  });

  it('settingsSections_storageAndWidget_areGone', () => {
    const keys: readonly string[] = SETTINGS_SECTIONS.map((section) => section.key);

    expect(keys).toContain('conversations');
    expect(keys).toContain('window');
    expect(keys).not.toContain('storage');
    expect(keys).not.toContain('widget');
  });
});
