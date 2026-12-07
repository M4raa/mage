import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCodexSkills, type ProviderSkillsFs } from './providerSkills';

const SKILLS = join('C:', 'cuentas', 'codex-a', 'skills');

// Un FS en memoria: `files` por ruta completa; las carpetas salen de las rutas de esos ficheros.
function memoryFs(files: Readonly<Record<string, string>>): ProviderSkillsFs {
  return {
    listDirs: (dir) => {
      const prefix = `${dir}${sep}`;
      const names = Object.keys(files)
        .filter((path) => path.startsWith(prefix))
        .map((path) => path.slice(prefix.length).split(sep))
        .filter((parts) => parts.length > 1)
        .map((parts) => parts[0] as string);
      return [...new Set(names)];
    },
    readFile: (path) => files[path] ?? null,
  };
}

const skillFile = (...parts: string[]): string => join(SKILLS, ...parts, 'SKILL.md');
const frontmatter = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\n\nCuerpo`;

describe('readCodexSkills', () => {
  it('readCodexSkills_carpetaConSkillMd_leeNombreYDescripcionDelFrontmatter', () => {
    const fs = memoryFs({ [skillFile('mi-skill')]: frontmatter('mi-skill', 'Hace algo') });

    expect(readCodexSkills(fs, SKILLS)).toEqual([{ name: 'mi-skill', folder: 'mi-skill', description: 'Hace algo', system: false }]);
  });

  it('readCodexSkills_sinNombreEnElFrontmatter_usaLaCarpeta', () => {
    const fs = memoryFs({ [skillFile('carpeta')]: '---\ndescription: Solo descripción\n---\n' });

    expect(readCodexSkills(fs, SKILLS)).toEqual([{ name: 'carpeta', folder: 'carpeta', description: 'Solo descripción', system: false }]);
  });

  it('readCodexSkills_sinFrontmatter_descripcionVaciaYNombreDeCarpeta', () => {
    const fs = memoryFs({ [skillFile('plana')]: 'Solo texto' });

    expect(readCodexSkills(fs, SKILLS)).toEqual([{ name: 'plana', folder: 'plana', description: '', system: false }]);
  });

  it('readCodexSkills_carpetaSinSkillMd_noCuenta', () => {
    const fs = memoryFs({ [join(SKILLS, 'vacia', 'notas.txt')]: 'x' });

    expect(readCodexSkills(fs, SKILLS)).toEqual([]);
  });

  it('readCodexSkills_carpetaSystem_leeLasDelCliMarcadasComoSistema', () => {
    const fs = memoryFs({
      [skillFile('.system', 'imagegen')]: frontmatter('imagegen', 'Genera imágenes'),
      [skillFile('propia')]: frontmatter('propia', 'La mía'),
    });

    expect(readCodexSkills(fs, SKILLS)).toEqual([
      { name: 'imagegen', folder: 'imagegen', description: 'Genera imágenes', system: true },
      { name: 'propia', folder: 'propia', description: 'La mía', system: false },
    ]);
  });

  it('readCodexSkills_otraCarpetaOcultaQueNoEsSystem_seIgnora', () => {
    const fs = memoryFs({ [skillFile('.cache', 'algo')]: frontmatter('algo', 'No es una skill') });

    expect(readCodexSkills(fs, SKILLS)).toEqual([]);
  });

  it('readCodexSkills_sinCarpetaDeSkills_devuelveVacio', () => {
    expect(readCodexSkills(memoryFs({}), SKILLS)).toEqual([]);
  });

  it('readCodexSkills_variasSkills_salenOrdenadasPorNombre', () => {
    const fs = memoryFs({
      [skillFile('zeta')]: frontmatter('zeta', 'z'),
      [skillFile('alfa')]: frontmatter('alfa', 'a'),
      [skillFile('.system', 'beta')]: frontmatter('beta', 'b'),
    });

    expect(readCodexSkills(fs, SKILLS).map((skill) => skill.name)).toEqual(['alfa', 'beta', 'zeta']);
  });

  it('readCodexSkills_nombreRepetidoEntrePropiaYSistema_ganaLaPropia', () => {
    const fs = memoryFs({
      [skillFile('.system', 'doc')]: frontmatter('doc', 'del sistema'),
      [skillFile('doc')]: frontmatter('doc', 'propia'),
    });

    expect(readCodexSkills(fs, SKILLS)).toEqual([{ name: 'doc', folder: 'doc', description: 'propia', system: false }]);
  });
});
