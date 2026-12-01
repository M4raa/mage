import { describe, expect, it } from 'vitest';
import type { SlashCommandInfo } from '@shared/events';
import { applySkillChange, mergeStaleSkills } from './skillCatalogChanges';

const command = (name: string, aliases: readonly string[] = []): SlashCommandInfo => ({ name, description: `${name} (user)`, argumentHint: null, aliases });
const SESSION = [command('compact'), command('vieja')];

describe('applySkillChange', () => {
  it('applySkillChange_anadirTrasQuitar_dejaSoloLaAnadida', () => {
    const removed = applySkillChange(undefined, { configDir: 'c', skill: 's', change: 'removed' });

    const added = applySkillChange(removed, { configDir: 'c', skill: 's', change: 'added' });

    expect(added).toEqual({ added: ['s'], removed: [] });
  });
});

describe('mergeStaleSkills', () => {
  it('mergeStaleSkills_skillAnadidaQueLaSesionNoTrae_saleConNota', () => {
    const cached = [...SESSION, command('nueva')];

    const result = mergeStaleSkills(SESSION, cached, { added: ['nueva'], removed: [] });

    expect(result.map((c) => [c.name, c.pendingRestart === true])).toEqual([['compact', false], ['vieja', false], ['nueva', true]]);
  });

  it('mergeStaleSkills_skillAnadidaQueLaSesionYaTrae_sinNota', () => {
    const session = [...SESSION, command('nueva')];

    const result = mergeStaleSkills(session, session, { added: ['nueva'], removed: [] });

    expect(result.some((c) => c.pendingRestart === true)).toBe(false);
    expect(result).toHaveLength(3);
  });

  it('mergeStaleSkills_skillQuitada_noSale', () => {
    const session = [...SESSION, command('renombrada', ['carpeta'])];

    const result = mergeStaleSkills(session, SESSION, { added: [], removed: ['vieja', 'carpeta'] });

    expect(result.map((c) => c.name)).toEqual(['compact']);
  });

  it('mergeStaleSkills_sinCambiosOSinCatalogoDeSesion_devuelveLaDeLaSesion', () => {
    expect(mergeStaleSkills(SESSION, [command('nueva')], undefined)).toBe(SESSION);
    expect(mergeStaleSkills([], [command('nueva')], { added: ['nueva'], removed: [] })).toEqual([]);
  });
});
