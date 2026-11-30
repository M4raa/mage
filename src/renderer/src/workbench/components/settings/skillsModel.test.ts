import { describe, expect, it } from 'vitest';
import { canUninstall, SKILL_GROUP_ORDER, sortByName, type SkillEntry } from './skillsModel';

const entry = (name: string, origin: SkillEntry['origin'], description = ''): SkillEntry => ({ name, folder: name, description, origin, plugin: null, marketplace: null });

describe('canUninstall', () => {
  it('canUninstall_userOrProject_true_othersFalse', () => {
    expect(canUninstall('user')).toBe(true);
    expect(canUninstall('project')).toBe(true);
    expect(canUninstall('organization')).toBe(false);
    expect(canUninstall('plugin')).toBe(false);
  });
});

describe('sortByName', () => {
  it('sortByName_mixedOrigins_orderedByNameWithoutMutating', () => {
    const entries = [entry('z', 'organization'), entry('b', 'user'), entry('a', 'user')];

    expect(sortByName(entries).map((e) => e.name)).toEqual(['a', 'b', 'z']);
    expect(entries.map((e) => e.name)).toEqual(['z', 'b', 'a']);
  });

  it('sortByName_empty_returnsEmpty', () => {
    expect(sortByName([])).toEqual([]);
  });
});

describe('SKILL_GROUP_ORDER', () => {
  it('SKILL_GROUP_ORDER_coversEveryOriginOnce', () => {
    expect([...SKILL_GROUP_ORDER].sort()).toEqual(['organization', 'plugin', 'project', 'user']);
    expect(SKILL_GROUP_ORDER[0]).toBe('user');
  });
});
