import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLinkDeps, LinkService } from '../os/linkService';
import { AGY_LINKS_MANIFEST, removeAgyProfileLinks, type AgyLinksCleanupDeps } from './agyProfileLinksCleanup';

const PROFILE = join('/data', 'agy-accounts', 'personal');
const MANIFEST = join(PROFILE, AGY_LINKS_MANIFEST);

// Disco en memoria: solo la lista de enlaces; los enlaces los "quita" un espia.
function fakeDeps(manifest: string | null, failOn: readonly string[] = []) {
  const files = new Map<string, string>();
  if (manifest !== null) files.set(MANIFEST, manifest);
  const deps: AgyLinksCleanupDeps = {
    links: {
      removeDirLink: vi.fn((link: string) => {
        if (failOn.includes(link)) throw new Error(`EPERM: ${link}`);
      }),
    },
    readFile: (path) => files.get(path) ?? null,
    removeFile: vi.fn((path: string) => {
      files.delete(path);
    }),
    log: vi.fn(),
  };
  return { deps, files };
}

describe('removeAgyProfileLinks', () => {
  it('removeAgyProfileLinks_conEnlacesDeMage_losQuitaYBorraLaLista', () => {
    const { deps, files } = fakeDeps(JSON.stringify(['.gemini/config', '.ssh']));

    removeAgyProfileLinks(deps, PROFILE);

    expect(vi.mocked(deps.links.removeDirLink).mock.calls).toEqual([[join(PROFILE, '.gemini', 'config')], [join(PROFILE, '.ssh')]]);
    expect(files.has(MANIFEST)).toBe(false);
  });

  it('removeAgyProfileLinks_sinLista_noTocaNada', () => {
    const { deps } = fakeDeps(null);

    removeAgyProfileLinks(deps, PROFILE);

    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(deps.removeFile).not.toHaveBeenCalled();
    expect(deps.log).not.toHaveBeenCalled();
  });

  // Lo que no esta en la lista no lo puso Mage: no se toca aunque sea un enlace.
  it('removeAgyProfileLinks_enlaceQueNoEsDeMage_noSeToca', () => {
    const { deps } = fakeDeps(JSON.stringify(['.ssh']));

    removeAgyProfileLinks(deps, PROFILE);

    expect(vi.mocked(deps.links.removeDirLink).mock.calls).toEqual([[join(PROFILE, '.ssh')]]);
  });

  it('removeAgyProfileLinks_segundaVez_noHaceNada', () => {
    const { deps } = fakeDeps(JSON.stringify(['.ssh']));

    removeAgyProfileLinks(deps, PROFILE);
    removeAgyProfileLinks(deps, PROFILE);

    expect(deps.links.removeDirLink).toHaveBeenCalledTimes(1);
  });

  it('removeAgyProfileLinks_unoFalla_avisaQuitaLosDemasYConservaLaLista', () => {
    const ssh = join(PROFILE, '.ssh');
    const { deps, files } = fakeDeps(JSON.stringify(['.ssh', '.gemini/config']), [ssh]);

    removeAgyProfileLinks(deps, PROFILE);

    expect(deps.links.removeDirLink).toHaveBeenCalledWith(join(PROFILE, '.gemini', 'config'));
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ link: ssh, error: expect.stringContaining('EPERM') }));
    expect(files.has(MANIFEST)).toBe(true);
  });

  it.each(['{no es json', JSON.stringify({ paths: ['.ssh'] }), JSON.stringify([''])])('removeAgyProfileLinks_listaIlegible_avisaYNoQuitaNada_%s', (manifest) => {
    const { deps, files } = fakeDeps(manifest);

    removeAgyProfileLinks(deps, PROFILE);

    expect(deps.links.removeDirLink).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ path: MANIFEST }));
    expect(files.has(MANIFEST)).toBe(true);
  });

  // La lista es un fichero en disco: una entrada que saliera de la carpeta de cuenta no se sigue.
  it.each(['../fuera', '/etc', 'a/../../fuera'])('removeAgyProfileLinks_entradaFueraDeLaCarpeta_noSeSigue_%s', (entry) => {
    const { deps, files } = fakeDeps(JSON.stringify([entry, '.ssh']));

    removeAgyProfileLinks(deps, PROFILE);

    expect(vi.mocked(deps.links.removeDirLink).mock.calls).toEqual([[join(PROFILE, '.ssh')]]);
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ entry }));
    expect(files.has(MANIFEST)).toBe(false);
  });

  it.each(['', '   '])('removeAgyProfileLinks_carpetaVacia_lanza_%j', (profileDir) => {
    expect(() => removeAgyProfileLinks(fakeDeps(null).deps, profileDir)).toThrow(JSON.stringify(profileDir));
  });
});

// Con enlaces de verdad (junction en Windows, symlink en POSIX): el destino en la casa del usuario sobrevive.
describe('removeAgyProfileLinks en disco', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  it('removeAgyProfileLinks_enlaceReal_quitaElEnlaceSinTocarSuDestinoNiLoAjeno', () => {
    const root = mkdtempSync(join(tmpdir(), 'mage-agy-links-'));
    roots.push(root);
    const home = join(root, 'casa');
    const profile = join(root, 'perfil');
    const links = new LinkService(defaultLinkDeps(() => undefined));
    for (const dir of [join(home, '.ssh'), join(home, '.aws'), join(profile, '.gemini', 'config')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(home, '.ssh', 'id_test'), 'clave', 'utf8');
    writeFileSync(join(profile, '.gemini', 'config', 'propio.json'), '{}', 'utf8');
    links.createDirLink(join(home, '.ssh'), join(profile, '.ssh'));
    links.createDirLink(join(home, '.aws'), join(profile, '.aws'));
    writeFileSync(join(profile, AGY_LINKS_MANIFEST), JSON.stringify(['.ssh', '.gemini/config']), 'utf8');

    removeAgyProfileLinks({
      links,
      readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
      removeFile: (path) => rmSync(path, { force: true }),
      log: () => undefined,
    }, profile);

    expect(links.classifyLink(join(profile, '.ssh'))).toBe('missing');
    expect(readFileSync(join(home, '.ssh', 'id_test'), 'utf8')).toBe('clave');
    expect(links.classifyLink(join(profile, '.aws'))).toBe('link');
    expect(existsSync(join(profile, '.gemini', 'config', 'propio.json'))).toBe(true);
    expect(lstatSync(join(profile, '.gemini', 'config')).isDirectory()).toBe(true);
    expect(existsSync(join(profile, AGY_LINKS_MANIFEST))).toBe(false);
  });
});
