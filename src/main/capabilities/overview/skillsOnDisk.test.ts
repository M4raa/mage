import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InstalledPluginView } from '@shared/capabilities';
import type { SlashCommandInfo } from '@shared/events';
import { reconcileUserSkills, skillsOnDisk, userSkillCommand, type SkillDiskFs } from './skillsOnDisk';

// FS en memoria: `listDirs` devuelve las carpetas DIRECTAS que contienen algún fichero.
function memoryFs(files: ReadonlyMap<string, string>): SkillDiskFs {
  return {
    exists: (path) => files.has(path),
    readFile: (path) => Buffer.from(files.get(path) ?? ''),
    listFiles: (dir) => [...files.keys()].filter((key) => key.startsWith(dir + sep)),
    listDirs: (dir) => {
      const children = [...files.keys()].filter((key) => key.startsWith(dir + sep)).map((key) => key.slice(dir.length + 1).split(sep));
      return [...new Set(children.filter((parts) => parts.length > 1).map((parts) => parts[0] as string))];
    },
  };
}

const ACCOUNT = resolve('home', '.claude');
const PROJECT = resolve('work', 'repo');
const skillMd = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\nCuerpo.\n`;
const plugin = (enabled: boolean): InstalledPluginView => ({ id: 'p@m', name: 'p', marketplace: 'm', scopes: ['user'], version: null, enabled });

describe('skillsOnDisk', () => {
  it('skillsOnDisk_cuatroUbicaciones_lasLista', () => {
    const pluginRoot = join(ACCOUNT, 'plugins', 'cache', 'p');
    const files = new Map([
      [join(ACCOUNT, 'skills', 'mia', 'SKILL.md'), skillMd('mia', 'Propia')],
      [join(PROJECT, '.claude', 'skills', 'del-repo', 'SKILL.md'), skillMd('del-repo', 'Del proyecto')],
      [join(ACCOUNT, 'skills', 'synced', 'org_user', 'de-org', 'SKILL.md'), skillMd('de-org', 'De la organización')],
      [join(pluginRoot, 'skills', 's', 'SKILL.md'), skillMd('s', 'Del plugin')],
    ]);

    const result = skillsOnDisk({ fs: memoryFs(files), projectDir: PROJECT }, ACCOUNT, [{ plugin: plugin(true), root: pluginRoot }]);

    expect(result.map((skill) => [skill.name, skill.origin, skill.description, skill.plugin, skill.marketplace])).toEqual([
      ['mia', 'user', 'Propia', null, null],
      ['del-repo', 'project', 'Del proyecto', null, null],
      ['de-org', 'organization', 'De la organización', null, null],
      ['p:s', 'plugin', 'Del plugin', 'p', 'm'],
    ]);
  });

  it('skillsOnDisk_sinFrontmatter_usaLaCarpeta', () => {
    const files = new Map([[join(ACCOUNT, 'skills', 'suelta', 'SKILL.md'), '# Sin cabecera\n']]);

    const result = skillsOnDisk({ fs: memoryFs(files), projectDir: null }, ACCOUNT, []);

    expect(result).toEqual([{ name: 'suelta', folder: 'suelta', description: '', origin: 'user', plugin: null, marketplace: null }]);
  });

  it('skillsOnDisk_nombreDelFrontmatterDistinto_loUsaYGuardaLaCarpeta', () => {
    const files = new Map([[join(ACCOUNT, 'skills', 'carpeta', 'SKILL.md'), skillMd('otro-nombre', 'd')]]);

    const [skill] = skillsOnDisk({ fs: memoryFs(files), projectDir: null }, ACCOUNT, []);

    expect([skill?.name, skill?.folder]).toEqual(['otro-nombre', 'carpeta']);
  });

  it('skillsOnDisk_carpetaSinSkillMd_noCuenta', () => {
    const files = new Map([
      [join(ACCOUNT, 'skills', 'a-medias', 'README.md'), 'nada'],
      [join(ACCOUNT, 'skills', 'buena', 'SKILL.md'), skillMd('buena', 'd')],
    ]);

    const result = skillsOnDisk({ fs: memoryFs(files), projectDir: null }, ACCOUNT, []);

    expect(result.map((skill) => skill.name)).toEqual(['buena']);
  });

  it('skillsOnDisk_cuentaSinSkills_vacio', () => {
    expect(skillsOnDisk({ fs: memoryFs(new Map()), projectDir: PROJECT }, ACCOUNT, [])).toEqual([]);
  });

  it('skillsOnDisk_pluginDesactivadoOFueraDeSuCarpeta_noCuenta', () => {
    const inside = join(ACCOUNT, 'plugins', 'cache', 'p');
    const outside = resolve('otro', 'p');
    const files = new Map([
      [join(inside, 'skills', 's', 'SKILL.md'), skillMd('s', 'd')],
      [join(outside, 'skills', 't', 'SKILL.md'), skillMd('t', 'd')],
    ]);

    const result = skillsOnDisk({ fs: memoryFs(files), projectDir: null }, ACCOUNT, [{ plugin: plugin(false), root: inside }, { plugin: plugin(true), root: outside }]);

    expect(result).toEqual([]);
  });

  it('skillsOnDisk_mismoNombreEnDosSitios_ganaLaPropia', () => {
    const files = new Map([
      [join(ACCOUNT, 'skills', 'x', 'SKILL.md'), skillMd('x', 'propia')],
      [join(PROJECT, '.claude', 'skills', 'x', 'SKILL.md'), skillMd('x', 'del proyecto')],
    ]);

    const result = skillsOnDisk({ fs: memoryFs(files), projectDir: PROJECT }, ACCOUNT, []);

    expect(result.map((skill) => skill.description)).toEqual(['propia']);
  });
});

describe('userSkillCommand', () => {
  it('userSkillCommand_nombreDistintoDeLaCarpeta_carpetaDeAliasYSufijo', () => {
    const command = userSkillCommand({ name: 'n', folder: 'f', description: 'd', origin: 'user', plugin: null, marketplace: null });

    expect(command).toEqual({ name: 'n', description: 'd (user)', argumentHint: null, aliases: ['f'] });
  });
});

describe('reconcileUserSkills', () => {
  const command = (name: string, description: string): SlashCommandInfo => ({ name, description, argumentHint: null, aliases: [] });
  const skill = (name: string, origin: 'user' | 'project' = 'user') => ({ name, folder: name, description: 'd', origin, plugin: null, marketplace: null });
  const builtIn = command('compact', 'Compacta la conversación');

  it('reconcileUserSkills_skillNuevaEnDisco_laAnade', () => {
    const result = reconcileUserSkills([builtIn], [skill('nueva')]);

    expect(result).toEqual({ add: [command('nueva', 'd (user)')], remove: [] });
  });

  it('reconcileUserSkills_skillPropiaBorrada_laQuita', () => {
    const result = reconcileUserSkills([builtIn, command('vieja', 'd (user)')], []);

    expect(result).toEqual({ add: [], remove: ['vieja'] });
  });

  it('reconcileUserSkills_comandoNoPropio_noLoToca', () => {
    // Ni un comando del CLI ni una skill de proyecto: aunque no estén en la carpeta de la cuenta, no se quitan ni se añaden.
    const result = reconcileUserSkills([builtIn, command('del-repo', 'd (project)')], [skill('otra-de-repo', 'project')]);

    expect(result).toEqual({ add: [], remove: [] });
  });

  it('reconcileUserSkills_sinCambios_listasVacias', () => {
    const result = reconcileUserSkills([builtIn, command('mia', 'd (user)')], [skill('mia')]);

    expect(result).toEqual({ add: [], remove: [] });
  });

  it('reconcileUserSkills_cuentaSinCache_noAnadeNada', () => {
    expect(reconcileUserSkills([], [skill('nueva')])).toEqual({ add: [], remove: [] });
  });
});
