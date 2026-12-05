import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLinkDeps, LinkService, type LinkKind } from '../os/linkService';
import { linkAgySkills, type AgySkillsLinkDeps } from './agyProfileSkills';

const PROFILE = join(tmpdir(), 'mage-agy-skills-fake', 'agy-accounts', 'gemini');
const COMMON = join(tmpdir(), 'mage-agy-skills-fake', '.claude', 'skills');
const LINK = join(PROFILE, '.agents', 'skills');

interface FakeState {
  readonly kind: LinkKind;
  readonly resolvesTo?: string;
  readonly commonExists?: boolean;
}

// Disco falso: lo unico que importa es que clase de cosa hay en `LINK` y a donde apunta.
function fakeDeps(state: FakeState) {
  const deps: AgySkillsLinkDeps = {
    links: {
      classifyLink: vi.fn(() => state.kind),
      createDirLink: vi.fn(() => 'link' as const),
      removeDirLink: vi.fn(),
    },
    exists: vi.fn((path: string) => (path === COMMON ? state.commonExists !== false : false)),
    mkdir: vi.fn(),
    realpath: vi.fn((path: string) => (path === LINK ? (state.resolvesTo ?? COMMON) : path)),
    log: vi.fn(),
  };
  return deps;
}

describe('linkAgySkills', () => {
  it('linkAgySkills_sinEnlace_creaElEnlaceALaComunYSuCarpetaPadre', () => {
    const deps = fakeDeps({ kind: 'missing' });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('linked');
    expect(deps.mkdir).toHaveBeenCalledWith(join(PROFILE, '.agents'));
    expect(deps.links.createDirLink).toHaveBeenCalledWith(COMMON, LINK);
    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
  });

  it('linkAgySkills_enlaceCorrecto_noTocaNada', () => {
    const deps = fakeDeps({ kind: 'link' });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('kept');
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
  });

  it('linkAgySkills_enlaceAOtroSitio_loRehaceYAvisa', () => {
    const elsewhere = join(tmpdir(), 'mage-agy-skills-fake', 'otra-carpeta');
    const deps = fakeDeps({ kind: 'link', resolvesTo: elsewhere });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('relinked');
    expect(deps.links.removeDirLink).toHaveBeenCalledWith(LINK);
    expect(deps.links.createDirLink).toHaveBeenCalledWith(COMMON, LINK);
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ link: LINK, resolvesTo: elsewhere }));
  });

  it('linkAgySkills_enlaceColgante_loRehaceYAvisaConDestinoNulo', () => {
    const deps = fakeDeps({ kind: 'link' });
    vi.mocked(deps.realpath).mockImplementation((path: string) => {
      if (path === LINK) throw new Error(`ENOENT: ${path}`);
      return path;
    });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('relinked');
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ link: LINK, resolvesTo: null }));
  });

  it('linkAgySkills_directorioRealEnElPerfil_noLoTocaYAvisa', () => {
    const deps = fakeDeps({ kind: 'private' });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('private');
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ link: LINK }));
  });

  it('linkAgySkills_sinCarpetaComun_noCreaNada', () => {
    const deps = fakeDeps({ kind: 'missing', commonExists: false });

    const result = linkAgySkills(deps, PROFILE, COMMON);

    expect(result).toBe('no-common');
    expect(deps.mkdir).not.toHaveBeenCalled();
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
  });

  it.each([
    ['carpeta de cuenta vacia', '', COMMON, ''],
    ['carpeta de cuenta relativa', 'agy-accounts/gemini', COMMON, 'agy-accounts/gemini'],
    ['carpeta comun vacia', PROFILE, '', ''],
    ['carpeta comun relativa', PROFILE, '.claude/skills', '.claude/skills'],
  ])('linkAgySkills_%s_lanzaConElValorRecibido', (_name, profile, common, received) => {
    const deps = fakeDeps({ kind: 'missing' });

    expect(() => linkAgySkills(deps, profile, common)).toThrow(JSON.stringify(received));
    expect(deps.links.createDirLink).not.toHaveBeenCalled();
  });
});

// Con enlaces de verdad (junction en Windows, symlink en POSIX) en un temporal.
describe('linkAgySkills con el disco real', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function realSetup() {
    const root = mkdtempSync(join(tmpdir(), 'mage-agy-skills-'));
    roots.push(root);
    const common = join(root, 'claude', 'skills');
    mkdirSync(join(common, 'mi-skill'), { recursive: true });
    writeFileSync(join(common, 'mi-skill', 'SKILL.md'), '---\nname: mi-skill\ndescription: de prueba\n---\n');
    const profile = join(root, 'agy-accounts', 'gemini');
    mkdirSync(profile, { recursive: true });
    const links = new LinkService(defaultLinkDeps(() => undefined));
    const deps: AgySkillsLinkDeps = {
      links,
      exists: existsSync,
      mkdir: (path) => mkdirSync(path, { recursive: true }),
      realpath: (path) => realpathSync(path),
      log: vi.fn(),
    };
    return { root, common, profile, links, deps, link: join(profile, '.agents', 'skills') };
  }

  it('linkAgySkills_conDiscoReal_agyVeLaSkillComunYUnaSegundaVezNoCambiaNada', () => {
    const { common, profile, deps, link } = realSetup();

    const first = linkAgySkills(deps, profile, common);
    const second = linkAgySkills(deps, profile, common);

    expect([first, second]).toEqual(['linked', 'kept']);
    expect(readFileSync(join(link, 'mi-skill', 'SKILL.md'), 'utf8')).toContain('name: mi-skill');
    expect(realpathSync(link)).toBe(realpathSync(common));
  });

  it('linkAgySkills_conDiscoReal_quitarElEnlaceDejaLaCarpetaComunIntacta', () => {
    const { common, profile, deps, links, link } = realSetup();
    linkAgySkills(deps, profile, common);
    expect(links.classifyLink(link)).toBe('link');

    links.removeDirLink(link);

    expect(lstatSync(link, { throwIfNoEntry: false })).toBeUndefined();
    expect(existsSync(join(common, 'mi-skill', 'SKILL.md'))).toBe(true);
  });

  it('linkAgySkills_conDiscoReal_enlaceAOtraCarpeta_loRehaceSinBorrarNingunDestino', () => {
    const { root, common, profile, deps, links, link } = realSetup();
    const stale = join(root, 'vieja');
    mkdirSync(join(stale, 'otra'), { recursive: true });
    mkdirSync(join(profile, '.agents'), { recursive: true });
    links.createDirLink(stale, link);

    const result = linkAgySkills(deps, profile, common);

    expect(result).toBe('relinked');
    expect(realpathSync(link)).toBe(realpathSync(common));
    expect(existsSync(join(stale, 'otra'))).toBe(true);
  });

  it('linkAgySkills_conDiscoReal_directorioRealEnElPerfil_conservaSuContenido', () => {
    const { common, profile, deps, link } = realSetup();
    mkdirSync(join(link, 'del-usuario'), { recursive: true });

    const result = linkAgySkills(deps, profile, common);

    expect(result).toBe('private');
    expect(existsSync(join(link, 'del-usuario'))).toBe(true);
  });
});
