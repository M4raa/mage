import { describe, expect, it } from 'vitest';
import { EMPTY_PROMPT_TOKEN_CONTEXT, tokenRangesFor, type PromptTokenContext } from './promptTokens';

const context = (slashNames: readonly string[], mentionPaths: readonly string[]): PromptTokenContext => ({ slashNames: new Set(slashNames), mentionPaths });

const marked = (text: string, ctx: PromptTokenContext): readonly string[] => tokenRangesFor(text, ctx).map((range) => `${range.kind}:${text.slice(range.from, range.to)}`);

describe('tokenRangesFor', () => {
  it('tokenRangesFor_urlConPuntoFinal_excluyeElPunto', () => {
    expect(marked('mira https://ejemplo.com/a.', EMPTY_PROMPT_TOKEN_CONTEXT)).toEqual(['link:https://ejemplo.com/a']);
  });

  it('tokenRangesFor_urlEntreParentesis_excluyeElCierre', () => {
    expect(marked('(ver https://ejemplo.com)', EMPTY_PROMPT_TOKEN_CONTEXT)).toEqual(['link:https://ejemplo.com']);
  });

  it('tokenRangesFor_barraConNombreDelCatalogo_marcaSkill', () => {
    expect(marked('/review y luego /compact', context(['review', 'compact'], []))).toEqual(['skill:/review', 'skill:/compact']);
  });

  it('tokenRangesFor_rutaAbsolutaFueraDelCatalogo_noMarcaNada', () => {
    expect(marked('ejecuta /usr/bin/env', context(['review'], []))).toEqual([]);
  });

  it('tokenRangesFor_barraPegadaAUnaPalabra_noMarcaSkill', () => {
    expect(marked('a/review', context(['review'], []))).toEqual([]);
  });

  it('tokenRangesFor_mencionDelBorrador_marcaElToken', () => {
    expect(marked('lee @notas.md y @notas.md', context([], ['notas.md']))).toEqual(['mention:@notas.md', 'mention:@notas.md']);
  });

  it('tokenRangesFor_mencionQueEsPrefijoDeOtra_soloMarcaLaCompleta', () => {
    expect(marked('lee @src/ab', context([], ['src/a', 'src/ab']))).toEqual(['mention:@src/ab']);
  });

  it('tokenRangesFor_dentroDeCodigoOValla_noMarcaNada', () => {
    const text = '`/review https://a.com @x.md`\n```\n/review https://a.com @x.md\n```';

    expect(marked(text, context(['review'], ['x.md']))).toEqual([]);
  });

  it('tokenRangesFor_textoVacio_devuelveVacio', () => {
    expect(tokenRangesFor('', context(['review'], ['x.md']))).toEqual([]);
  });

  it('tokenRangesFor_correoConArroba_noMarcaMencion', () => {
    expect(marked('escribe a ana@notas.md', context([], ['notas.md']))).toEqual([]);
  });

  it('tokenRangesFor_mencionConUrlDentro_noSolapa', () => {
    const ranges = tokenRangesFor('@https://a.com/x', context([], ['https://a.com/x']));

    expect(ranges).toEqual([{ from: 0, to: 16, kind: 'mention' }]);
  });

  it('tokenRangesFor_losTresJuntos_enOrdenYSinVacios', () => {
    const ranges = tokenRangesFor('mira https://ejemplo.com /review @notas.md', context(['review'], ['notas.md']));

    expect(ranges.map((range) => range.kind)).toEqual(['link', 'skill', 'mention']);
    expect(ranges.every((range) => range.to > range.from)).toBe(true);
  });
});
