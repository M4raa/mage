import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { MAX_IMPORT_DEPTH, resolveImports, type ImportFs } from './claudeImports';

const HOME = resolve('fixture-home');
const DIR = join(HOME, '.claude');
const ROOT = join(DIR, 'CLAUDE.md');

function fsOf(files: Readonly<Record<string, string>>): ImportFs {
  return {
    exists: (path) => path in files,
    isFile: (path) => path in files,
    readFile: (path) => files[path] ?? '',
  };
}

function importsOf(content: string, files: Readonly<Record<string, string>> = {}): readonly { path: string; content: string }[] {
  return resolveImports(fsOf(files), { path: ROOT, content }, HOME).map(({ path, content: text }) => ({ path, content: text }));
}

describe('resolveImports', () => {
  it('resolveImports_importRelativo_leeElFicheroDeLaCarpetaDelImportador', () => {
    const extra = join(DIR, 'extra.md');

    expect(importsOf('# Global\n@extra.md\n', { [extra]: 'EXTRA' })).toEqual([{ path: extra, content: 'EXTRA' }]);
  });

  it('resolveImports_importAbsoluto_leeEsaRuta', () => {
    const absolute = resolve('fixture-elsewhere', 'abs.md');

    expect(importsOf(`@${absolute.replaceAll('\\', '/')}`, { [absolute]: 'ABS' })).toEqual([{ path: absolute, content: 'ABS' }]);
  });

  it('resolveImports_importConTilde_seResuelveContraElHome', () => {
    const tilde = join(HOME, 'tilde.md');

    expect(importsOf('@~/tilde.md', { [tilde]: 'TILDE' })).toEqual([{ path: tilde, content: 'TILDE' }]);
  });

  it('resolveImports_importAnidado_loSigueEnOrdenDePrimeroEnProfundidad', () => {
    const [nested, deep] = [join(DIR, 'nested.md'), join(DIR, 'deep.md')];

    expect(importsOf('@nested.md', { [nested]: 'N\n@deep.md', [deep]: 'D' })).toEqual([
      { path: nested, content: 'N\n@deep.md' },
      { path: deep, content: 'D' },
    ]);
  });

  it('resolveImports_enCodigoEnLineaOEnBloque_noSeImporta', () => {
    const files = { [join(DIR, 'a.md')]: 'A', [join(DIR, 'b.md')]: 'B' };

    expect(importsOf('Mira `@a.md`\n```\n@b.md\n```\n', files)).toEqual([]);
  });

  it('resolveImports_arrobaPegadaAUnaPalabra_noSeImporta', () => {
    expect(importsOf('correo@pegado.md', { [join(DIR, 'pegado.md')]: 'P' })).toEqual([]);
  });

  it('resolveImports_ficheroInexistenteOCarpeta_seDejaComoTexto', () => {
    const folder = join(DIR, 'carpeta');
    const fs: ImportFs = { exists: (path) => path === folder, isFile: () => false, readFile: () => { throw new Error('EISDIR'); } };

    expect(resolveImports(fs, { path: ROOT, content: '@falta.md y @carpeta' }, HOME)).toEqual([]);
  });

  it('resolveImports_puntuacionFinalDelToken_noFormaParteDeLaRuta', () => {
    const extra = join(DIR, 'extra.md');

    expect(importsOf('Ver @extra.md.', { [extra]: 'EXTRA' })).toEqual([{ path: extra, content: 'EXTRA' }]);
  });

  it('resolveImports_cicloEntreFicheros_cadaFicheroSeLeeUnaVez', () => {
    const [a, b] = [join(DIR, 'a.md'), join(DIR, 'b.md')];

    expect(importsOf('@a.md', { [a]: '@b.md', [b]: '@a.md @CLAUDE.md', [ROOT]: '@a.md' }).map((file) => file.path)).toEqual([a, b]);
  });

  it('resolveImports_cadenaMasLargaQueElTope_seCortaEnLaProfundidadMaxima', () => {
    const chain: Record<string, string> = {};
    for (let level = 1; level <= MAX_IMPORT_DEPTH + 2; level += 1) chain[join(DIR, `f${level}.md`)] = `L${level}\n@f${level + 1}.md`;

    expect(importsOf('@f1.md', chain)).toHaveLength(MAX_IMPORT_DEPTH);
  });

  it('resolveImports_sinImports_devuelveVacio', () => {
    expect(importsOf('# Solo texto')).toEqual([]);
  });

  it('resolveImports_errorDeLecturaDeUnFicheroQueExiste_lanza', () => {
    const extra = join(DIR, 'extra.md');
    const fs: ImportFs = { exists: () => true, isFile: (path) => path === extra, readFile: () => { throw new Error('EACCES: permission denied'); } };

    expect(() => resolveImports(fs, { path: ROOT, content: '@extra.md' }, HOME)).toThrow(/EACCES/);
  });
});
