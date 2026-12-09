import { describe, expect, it } from 'vitest';
import { lineExists } from './lineTarget';

describe('lineExists', () => {
  it('lineExists_lineaDentro_true', () => {
    expect(lineExists('a\nb\nc', 2)).toBe(true);
  });

  it('lineExists_lineaFinal_true', () => {
    expect(lineExists('a\nb\nc', 3)).toBe(true);
  });

  it('lineExists_masAllaDelFinal_false', () => {
    expect(lineExists('a\nb\nc', 4)).toBe(false);
  });

  it('lineExists_ceroONegativo_false', () => {
    expect(lineExists('a\nb', 0)).toBe(false);
    expect(lineExists('a\nb', -1)).toBe(false);
  });

  it('lineExists_noEntera_false', () => {
    expect(lineExists('a\nb', 1.5)).toBe(false);
    expect(lineExists('a\nb', Number.NaN)).toBe(false);
  });

  it('lineExists_textoVacio_soloLaUno', () => {
    expect(lineExists('', 1)).toBe(true);
    expect(lineExists('', 2)).toBe(false);
  });

  it('lineExists_textoQueAcabaEnSalto_cuentaLaUltimaVacia', () => {
    expect(lineExists('a\n', 2)).toBe(true);
    expect(lineExists('a\n', 3)).toBe(false);
  });
});
