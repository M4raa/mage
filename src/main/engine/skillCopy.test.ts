import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultLinkDeps, LinkService } from '../os/linkService';
import { copySkill, fingerprintSkill, listSkillFiles } from './skillCopy';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'mage-skill-copy-'));
  roots.push(root);
  return root;
}

function write(path: string, text: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

// Una skill con SKILL.md, un fichero auxiliar y otro anidado.
function makeSkill(dir: string): void {
  write(join(dir, 'SKILL.md'), '---\nname: demo\ndescription: de prueba\n---\n');
  write(join(dir, 'ayuda.md'), 'auxiliar');
  write(join(dir, 'datos', 'hondo', 'tabla.txt'), 'anidado');
}

describe('listSkillFiles', () => {
  it('listSkillFiles_skillConSubcarpetas_devuelveTodosLosFicherosRelativosYOrdenados', async () => {
    const dir = join(tmpRoot(), 'demo');
    makeSkill(dir);

    const files = await listSkillFiles(dir);

    expect(files).toEqual(['SKILL.md', 'ayuda.md', join('datos', 'hondo', 'tabla.txt')]);
  });

  it('listSkillFiles_carpetaVacia_devuelveVacio', async () => {
    const dir = join(tmpRoot(), 'vacia');
    mkdirSync(dir);

    expect(await listSkillFiles(dir)).toEqual([]);
  });

  it('listSkillFiles_unaSubcarpetaEsUnEnlace_incluyeLosFicherosDeSuDestino', async () => {
    const root = tmpRoot();
    const dir = join(root, 'demo');
    write(join(dir, 'SKILL.md'), 'x');
    write(join(root, 'fuera', 'extra.txt'), 'de fuera');
    new LinkService(defaultLinkDeps(() => undefined)).createDirLink(join(root, 'fuera'), join(dir, 'ref'));

    const files = await listSkillFiles(dir);

    expect(files).toEqual(['SKILL.md', join('ref', 'extra.txt')]);
  });

  it('listSkillFiles_unEnlaceQueApuntaAUnAncestro_noSeQuedaEnBucle', async () => {
    const root = tmpRoot();
    const dir = join(root, 'demo');
    write(join(dir, 'SKILL.md'), 'x');
    new LinkService(defaultLinkDeps(() => undefined)).createDirLink(dir, join(dir, 'bucle'));

    const files = await listSkillFiles(dir);

    expect(files).toEqual(['SKILL.md']);
  });
});

describe('fingerprintSkill', () => {
  it('fingerprintSkill_mismoContenidoEnOtraCarpeta_dalaMismaHuella', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'a'));
    makeSkill(join(root, 'b'));

    expect(await fingerprintSkill(join(root,'a'))).toBe(await fingerprintSkill(join(root,'b')));
    expect(await fingerprintSkill(join(root,'a'))).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fingerprintSkill_cambiaUnaLetraDeUnFicheroAnidado_cambiaLaHuella', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'a'));
    const before = await fingerprintSkill(join(root,'a'));

    write(join(root, 'a', 'datos', 'hondo', 'tabla.txt'), 'anidadO');

    expect(await fingerprintSkill(join(root,'a'))).not.toBe(before);
  });

  it('fingerprintSkill_ficheroNuevoOBorrado_cambiaLaHuella', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'a'));
    const base = await fingerprintSkill(join(root,'a'));

    write(join(root, 'a', 'nuevo.md'), '');
    const withNew = await fingerprintSkill(join(root,'a'));
    rmSync(join(root, 'a', 'nuevo.md'));

    expect(withNew).not.toBe(base);
    expect(await fingerprintSkill(join(root,'a'))).toBe(base);
  });

  it('fingerprintSkill_mismoTextoEnOtroFichero_noSeConfundeConElContenidoMovido', async () => {
    const root = tmpRoot();
    write(join(root, 'a', 'uno.md'), 'x');
    write(join(root, 'b', 'dos.md'), 'x');

    expect(await fingerprintSkill(join(root,'a'))).not.toBe(await fingerprintSkill(join(root,'b')));
  });
});

describe('copySkill', () => {
  it('copySkill_skillConSubcarpetasYBinarios_copiaTodosLosFicherosIguales', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'src'));
    const binary = Buffer.from([0, 255, 1, 254, 13, 10]);
    write(join(root, 'src', 'img.bin'), binary);

    await copySkill(join(root, 'src'), join(root, 'skills', 'demo'));

    expect(await listSkillFiles(join(root,'skills', 'demo'))).toEqual(await listSkillFiles(join(root,'src')));
    expect(readFileSync(join(root, 'skills', 'demo', 'datos', 'hondo', 'tabla.txt'), 'utf8')).toBe('anidado');
    expect(readFileSync(join(root, 'skills', 'demo', 'img.bin'))).toEqual(binary);
  });

  it('copySkill_destinoConUnFicheroQueYaNoExisteEnElOrigen_loQuita', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'src'));
    write(join(root, 'skills', 'demo', 'viejo.md'), 'sobra');

    await copySkill(join(root, 'src'), join(root, 'skills', 'demo'));

    expect(existsSync(join(root, 'skills', 'demo', 'viejo.md'))).toBe(false);
    expect(existsSync(join(root, 'skills', 'demo', 'SKILL.md'))).toBe(true);
  });

  it('copySkill_origenEnlazadoALaCarpetaDelUsuario_copiaContenidoRealYNoUnEnlace', async () => {
    const root = tmpRoot();
    makeSkill(join(root, 'repo', 'demo'));
    mkdirSync(join(root, 'comun'), { recursive: true });
    new LinkService(defaultLinkDeps(() => undefined)).createDirLink(join(root, 'repo', 'demo'), join(root, 'comun', 'demo'));

    await copySkill(join(root, 'comun', 'demo'), join(root, 'skills', 'demo'));

    expect(lstatSync(join(root, 'skills', 'demo')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(root, 'skills', 'demo', 'ayuda.md'), 'utf8')).toBe('auxiliar');
    expect(existsSync(join(root, 'repo', 'demo', 'SKILL.md'))).toBe(true);
  });

  it('copySkill_origenQueNoExiste_lanzaConLaRutaRecibida', async () => {
    const root = tmpRoot();
    const missing = join(root, 'no-existe');

    await expect(copySkill(missing, join(root, 'skills', 'demo'))).rejects.toThrow(missing);
  });
});
