import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLinkDeps, LinkService, type LinkKind } from '../os/linkService';
import { CODEX_SKILL_LINKS_MANIFEST, linkCommonSkillsIntoCodex, type CodexSkillLinksDeps } from './codexHomeSkills';

const BASE = join(tmpdir(), 'mage-codex-skills-fake');
const HOME = join(BASE, '.codex-trabajo');
const COMMON = join(BASE, '.claude', 'skills');
const SKILLS = join(HOME, 'skills');
const MANIFEST = join(HOME, CODEX_SKILL_LINKS_MANIFEST);

// Disco falso: lo que hay en cada ruta del enlace (`kinds`), la lista guardada y las skills de la comun.
function fakeDeps(options: { commonSkills?: readonly string[]; kinds?: Record<string, LinkKind>; manifest?: string | null; commonExists?: boolean }) {
  const kinds = options.kinds ?? {};
  const files = new Map<string, string>();
  if (options.manifest !== null && options.manifest !== undefined) files.set(MANIFEST, options.manifest);
  const deps: CodexSkillLinksDeps = {
    links: {
      classifyLink: vi.fn((path: string) => kinds[path] ?? 'missing'),
      createDirLink: vi.fn(() => 'link' as const),
      removeDirLink: vi.fn(),
    },
    exists: vi.fn((path: string) => (path === COMMON ? options.commonExists !== false : false)),
    mkdir: vi.fn(),
    realpath: vi.fn((path: string) => (path.startsWith(SKILLS) ? join(COMMON, path.slice(SKILLS.length + 1)) : path)),
    log: vi.fn(),
    listSkillNames: vi.fn(() => options.commonSkills ?? []),
    readFile: (path) => files.get(path) ?? null,
    writeFile: vi.fn((path: string, text: string) => {
      files.set(path, text);
    }),
  };
  return { deps, files };
}

describe('linkCommonSkillsIntoCodex', () => {
  it('linkCommonSkillsIntoCodex_sinEnlaces_creaUnoPorSkillYApuntaLaLista', () => {
    const { deps, files } = fakeDeps({ commonSkills: ['tdd', 'graphify'] });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result).toEqual({ linked: ['graphify', 'tdd'], removed: [], skipped: [] });
    expect(vi.mocked(deps.links.createDirLink).mock.calls).toEqual([
      [join(COMMON, 'graphify'), join(SKILLS, 'graphify')],
      [join(COMMON, 'tdd'), join(SKILLS, 'tdd')],
    ]);
    expect(deps.mkdir).toHaveBeenCalledWith(SKILLS);
    expect(JSON.parse(files.get(MANIFEST) ?? 'null')).toEqual(['graphify', 'tdd']);
  });

  it('linkCommonSkillsIntoCodex_nombresOcultos_losIgnora', () => {
    const { deps } = fakeDeps({ commonSkills: ['.system', '.trash', 'tdd'] });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result.linked).toEqual(['tdd']);
    expect(deps.links.createDirLink).toHaveBeenCalledTimes(1);
  });

  it('linkCommonSkillsIntoCodex_segundaVezConLoMismo_noRecreaNiReescribeLaLista', () => {
    const kinds = { [join(SKILLS, 'tdd')]: 'link' as const };
    const { deps } = fakeDeps({ commonSkills: ['tdd'], kinds, manifest: JSON.stringify(['tdd']) });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result).toEqual({ linked: ['tdd'], removed: [], skipped: [] });
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
    expect(deps.writeFile).not.toHaveBeenCalled();
  });

  it('linkCommonSkillsIntoCodex_skillQueYaNoEsta_quitaSoloSuEnlaceYLaSacaDeLaLista', () => {
    const kinds = { [join(SKILLS, 'tdd')]: 'link' as const, [join(SKILLS, 'vieja')]: 'link' as const };
    const { deps, files } = fakeDeps({ commonSkills: ['tdd'], kinds, manifest: JSON.stringify(['tdd', 'vieja']) });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result.removed).toEqual(['vieja']);
    expect(vi.mocked(deps.links.removeDirLink).mock.calls).toEqual([[join(SKILLS, 'vieja')]]);
    expect(JSON.parse(files.get(MANIFEST) ?? 'null')).toEqual(['tdd']);
  });

  it('linkCommonSkillsIntoCodex_carpetaRealConElNombre_laDejaYNoLaApunta', () => {
    const kinds = { [join(SKILLS, 'tdd')]: 'private' as const };
    const { deps, files } = fakeDeps({ commonSkills: ['tdd', 'graphify'], kinds });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result).toEqual({ linked: ['graphify'], removed: [], skipped: ['tdd'] });
    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(JSON.parse(files.get(MANIFEST) ?? 'null')).toEqual(['graphify']);
  });

  // Lo que no esta en la lista no lo puso Mage: aunque ya no este en la comun, no se quita.
  it('linkCommonSkillsIntoCodex_enlaceAjenoQueNoEstaEnLaLista_noLoQuita', () => {
    const kinds = { [join(SKILLS, 'del-usuario')]: 'link' as const };
    const { deps } = fakeDeps({ commonSkills: ['tdd'], kinds, manifest: JSON.stringify([]) });

    linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
  });

  it('linkCommonSkillsIntoCodex_sinCarpetaComun_noHaceNadaNiToscaLaLista', () => {
    const { deps } = fakeDeps({ commonExists: false, manifest: JSON.stringify(['tdd']) });

    const result = linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(result).toEqual({ linked: [], removed: [], skipped: [] });
    expect(deps.mkdir).not.toHaveBeenCalled();
    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(deps.writeFile).not.toHaveBeenCalled();
  });

  it.each([
    ['no es JSON', 'esto no es json'],
    ['no es una lista de nombres', JSON.stringify({ tdd: true })],
  ])('linkCommonSkillsIntoCodex_listaQue_%s_avisaYNoQuitaNinguno', (_name, manifest) => {
    const kinds = { [join(SKILLS, 'vieja')]: 'link' as const };
    const { deps } = fakeDeps({ commonSkills: ['tdd'], kinds, manifest });

    linkCommonSkillsIntoCodex(deps, HOME, COMMON);

    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith('warn', expect.stringContaining('lista'), expect.objectContaining({ path: MANIFEST }));
  });

  it.each([
    ['carpeta de cuenta vacia', '', COMMON, ''],
    ['carpeta de cuenta relativa', '.codex-trabajo', COMMON, '.codex-trabajo'],
    ['carpeta comun relativa', HOME, '.claude/skills', '.claude/skills'],
  ])('linkCommonSkillsIntoCodex_%s_lanzaConElValorRecibido', (_name, home, common, received) => {
    const { deps } = fakeDeps({ commonSkills: ['tdd'] });

    expect(() => linkCommonSkillsIntoCodex(deps, home, common)).toThrow(JSON.stringify(received));
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
  });
});

// Con enlaces de verdad (junction en Windows, symlink en POSIX) en un temporal.
describe('linkCommonSkillsIntoCodex con el disco real', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function writeSkill(dir: string, name: string): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: de prueba\n---\n`);
  }

  function realSetup() {
    const root = mkdtempSync(join(tmpdir(), 'mage-codex-skills-'));
    roots.push(root);
    const common = join(root, 'claude', 'skills');
    writeSkill(join(common, 'real'), 'real');
    const elsewhere = join(root, 'repo-del-usuario', 'enlazada');
    writeSkill(elsewhere, 'enlazada');
    const links = new LinkService(defaultLinkDeps(() => undefined));
    links.createDirLink(elsewhere, join(common, 'enlazada')); // una skill de la comun que ya es un enlace del usuario
    mkdirSync(join(common, 'synced', 'org'), { recursive: true }); // carpeta que no es una skill
    const home = join(root, '.codex-trabajo');
    mkdirSync(join(home, 'skills', '.system'), { recursive: true }); // lo que escribe Codex
    const deps: CodexSkillLinksDeps = {
      links,
      exists: existsSync,
      mkdir: (path) => mkdirSync(path, { recursive: true }),
      realpath: (path) => realpathSync(path),
      log: vi.fn(),
      listSkillNames: (dir) => readdirSync(dir).filter((name) => existsSync(join(dir, name, 'SKILL.md'))),
      readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
      writeFile: (path, text) => writeFileSync(path, text, 'utf8'),
    };
    return { root, common, home, links, deps, skills: join(home, 'skills') };
  }

  it('linkCommonSkillsIntoCodex_conDiscoReal_codexVeLasSkillsIncluidaLaQueYaEraUnEnlace', () => {
    const { common, home, deps, skills } = realSetup();

    const result = linkCommonSkillsIntoCodex(deps, home, common);

    expect(result.linked).toEqual(['enlazada', 'real']);
    expect(readFileSync(join(skills, 'real', 'SKILL.md'), 'utf8')).toContain('name: real');
    expect(readFileSync(join(skills, 'enlazada', 'SKILL.md'), 'utf8')).toContain('name: enlazada');
    expect(existsSync(join(skills, 'synced'))).toBe(false);
    expect(existsSync(join(skills, '.system'))).toBe(true);
    expect(existsSync(join(common, '.system'))).toBe(false);
  });

  it('linkCommonSkillsIntoCodex_conDiscoReal_unaSkillBorradaDeLaComun_quitaSuEnlaceYNoSuDestino', () => {
    const { root, common, home, links, deps, skills } = realSetup();
    linkCommonSkillsIntoCodex(deps, home, common);
    links.removeDirLink(join(common, 'enlazada'));

    const result = linkCommonSkillsIntoCodex(deps, home, common);

    expect(result.removed).toEqual(['enlazada']);
    expect(lstatSync(join(skills, 'enlazada'), { throwIfNoEntry: false })).toBeUndefined();
    expect(existsSync(join(root, 'repo-del-usuario', 'enlazada', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(skills, 'real', 'SKILL.md'))).toBe(true);
  });

  it('linkCommonSkillsIntoCodex_conDiscoReal_skillInstaladaPorElUsuario_seConservaIntacta', () => {
    const { common, home, deps, skills } = realSetup();
    writeSkill(join(skills, 'real'), 'real-del-usuario');

    const result = linkCommonSkillsIntoCodex(deps, home, common);

    expect(result.skipped).toEqual(['real']);
    expect(readFileSync(join(skills, 'real', 'SKILL.md'), 'utf8')).toContain('real-del-usuario');
  });
});
