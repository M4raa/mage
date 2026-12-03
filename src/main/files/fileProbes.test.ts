import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BINARY_SNIFF_BYTES, countPdfFilePages, hasNulByte, isBinaryFile, isRegularFile } from './fileProbes';
import { MAX_PDF_PAGE_COUNT_BYTES } from './pdfPages';

const temporaryDirs: string[] = [];
function fileWith(content: Buffer | string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-probes-')));
  temporaryDirs.push(dir);
  const path = join(dir, 'f.bin');
  writeFileSync(path, content);
  return path;
}
afterEach(() => {
  // Todos los destinos son directorios temporales creados por este fichero.
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('hasNulByte', () => {
  it('hasNulByte_nulInside_true', () => {
    expect(hasNulByte(Uint8Array.from([65, 0, 66]))).toBe(true);
  });

  it('hasNulByte_plainText_false', () => {
    expect(hasNulByte(Buffer.from('hola, ñandú'))).toBe(false);
  });

  it('hasNulByte_empty_false', () => {
    expect(hasNulByte(new Uint8Array())).toBe(false);
  });
});

describe('isRegularFile', () => {
  it('isRegularFile_regularFile_true', () => {
    expect(isRegularFile(fileWith('x'))).toBe(true);
  });

  it('isRegularFile_emptyRegularFile_true', () => {
    expect(isRegularFile(fileWith(''))).toBe(true);
  });

  it('isRegularFile_directoryNamedLikeAPdf_false', () => {
    // El caso medido: una carpeta `datos.pdf` hacía lanzar EISDIR a quien intentaba leerla.
    const dir = join(realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-probes-'))), 'datos.pdf');
    temporaryDirs.push(join(dir, '..'));
    mkdirSync(dir);

    expect(isRegularFile(dir)).toBe(false);
  });

  it('isRegularFile_missing_false', () => {
    expect(isRegularFile(join(tmpdir(), 'mage-no-existe-sondeo.bin'))).toBe(false);
  });

  // Un FIFO sin escritor bloquea `readFileSync` para siempre: solo existe en POSIX.
  it.skipIf(process.platform === 'win32')('isRegularFile_fifoNamedLikeAPdf_falseWithoutBlocking', () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-probes-')));
    temporaryDirs.push(dir);
    const fifo = join(dir, 'informe.pdf');
    execFileSync('mkfifo', [fifo]);

    expect(isRegularFile(fifo)).toBe(false);
  });
});

describe('isBinaryFile', () => {
  it('isBinaryFile_nulInFirstBytes_true', () => {
    expect(isBinaryFile(fileWith(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])))).toBe(true);
  });

  it('isBinaryFile_utf8Text_false', () => {
    expect(isBinaryFile(fileWith('# Título\n\nTexto con tildes: áéí'))).toBe(false);
  });

  it('isBinaryFile_emptyFile_false', () => {
    expect(isBinaryFile(fileWith(''))).toBe(false);
  });

  it('isBinaryFile_nulAfterTheSniffWindow_false', () => {
    // Solo se miran los primeros bytes: un NUL más allá no cambia el veredicto (y no se lee el fichero entero).
    expect(isBinaryFile(fileWith(Buffer.concat([Buffer.alloc(BINARY_SNIFF_BYTES, 65), Buffer.from([0])])))).toBe(false);
  });

  it('isBinaryFile_missingFile_throwsWithPath', () => {
    expect(() => isBinaryFile(join(tmpdir(), 'mage-no-existe-sondeo.bin'))).toThrow(/mage-no-existe-sondeo\.bin/);
  });
});

describe('countPdfFilePages', () => {
  it('countPdfFilePages_pdfWithTwoPages_two', () => {
    expect(countPdfFilePages(fileWith('1 0 obj<</Type /Page>>endobj 2 0 obj<</Type /Page>>endobj'))).toBe(2);
  });

  it('countPdfFilePages_overTheCap_nullWithoutCounting', () => {
    expect(countPdfFilePages(fileWith(Buffer.alloc(MAX_PDF_PAGE_COUNT_BYTES + 1, 65)))).toBeNull();
  });
});
