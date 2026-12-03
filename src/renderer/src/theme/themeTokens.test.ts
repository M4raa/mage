import { describe, expect, it } from 'vitest';
import { contrastHex } from './themeFallbacks';
import { themeBlock, tokenOrNull, type SeriesTheme } from './__fixtures__/indexCssTokens';

const THEMES: readonly SeriesTheme[] = ['dark', 'light'];
const WCAG_TEXT = 4.5;
const WCAG_COMPONENT = 3;
// Tinta de texto 3 (sec, muted): con el valor del claro medido para llegar a AA en texto pequeño sobre el lateral.
const WCAG_TEXT_3 = 4.5;

// Nombre del token (sin `--color-mg-`), valor oscuro y valor claro de la paleta Hoja.
const PALETTE: readonly (readonly [string, string, string])[] = [
  ['window', '#161412', '#f5f1e9'],
  ['rail', '#1a1815', '#eee8dd'],
  ['panel', '#1a1815', '#eee8dd'],
  ['block', '#211e1a', '#fffdf9'],
  ['tool', '#211e1a', '#fffdf9'],
  ['code', '#211e1a', '#fffdf9'],
  ['popover', '#211e1a', '#fffdf9'],
  ['sel', '#2a2620', '#f6f1e8'],
  ['hover', '#24201c', '#f3ede4'],
  ['border', '#2b2722', '#e4dccf'],
  ['border-subtle', '#2b2722', '#e4dccf'],
  ['border-ctrl', '#3b352e', '#d3c9b9'],
  ['border-emph', '#3b352e', '#d3c9b9'],
  ['border-pop', '#3b352e', '#d3c9b9'],
  ['text', '#efe9df', '#231f1a'],
  ['sel-ink', '#efe9df', '#231f1a'],
  ['body', '#cdc5b8', '#4a443b'],
  ['body2', '#cdc5b8', '#4a443b'],
  ['sec2', '#cdc5b8', '#4a443b'],
  ['sec', '#9a9082', '#71675a'],
  ['ter', '#9a9082', '#71675a'],
  ['muted', '#9a9082', '#71675a'],
  ['icon', '#9a9082', '#71675a'],
  ['fill', '#9a9082', '#71675a'],
  ['disabled', '#6b6358', '#a39a8c'],
  ['idle', '#6b6358', '#a39a8c'],
  ['track', '#3b352e', '#d3c9b9'],
  ['primary', '#ef7f45', '#c4511a'],
  ['focus', '#ef7f45', '#c4511a'],
  ['focus-ring', '#ef7f45', '#c4511a'],
  ['sel-mark', '#ef7f45', '#c4511a'],
  ['activity', '#ef7f45', '#c4511a'],
  ['primary-ink', '#1b0f08', '#ffffff'],
  ['tooltip', '#efe9df', '#231f1a'],
  ['tooltip-ink', '#161412', '#f5f1e9'],
  ['danger', '#f06a5e', '#ad3127'],
  ['danger-emph', '#f06a5e', '#ad3127'],
  ['danger-ink', '#f06a5e', '#ad3127'],
  ['diff-del', '#f06a5e', '#ad3127'],
  ['danger-bg', '#3c2823', '#f4e2de'],
  ['diff-del-bg', '#3c2823', '#f4e2de'],
  ['danger-border', '#743c35', '#deaba5'],
  ['danger-strong', '#211e1a', '#fffdf9'],
  ['danger-strong-hover', '#2a2620', '#f6f1e8'],
  ['warn', '#e6ad52', '#8a5608'],
  ['warn-text', '#e6ad52', '#8a5608'],
  ['warn-bg', '#3d3222', '#efe6d7'],
  ['warn-border', '#7a5e33', '#cab28d'],
  ['wait', '#7fb6e8', '#26619c'],
  ['diff-add', '#8cc07a', '#3d7230'],
  ['diff-add-bg', '#303527', '#e4eadd'],
  ['accent-text', '#f39563', '#b5470f'],
  ['ok', '#8cc07a', '#3d7230'],
  ['warn-ink', '#1a1205', '#ffffff'],
  ['monogram-ink', '#16120e', '#ffffff'],
];

const SCRIM: Readonly<Record<SeriesTheme, string>> = { dark: 'rgba(22, 20, 18, 0.55)', light: 'rgba(245, 241, 233, 0.55)' };

// Valor de un token `--color-mg-<name>` en el bloque; '(ausente)' si falta, para que el fallo sea una aserción.
function read(theme: SeriesTheme, name: string): string {
  return tokenOrNull(themeBlock(theme), `--color-mg-${name}`) ?? '(ausente)';
}

// Contraste entre dos tokens; 0 si falta alguno, para que el fallo sea una aserción y no una excepción.
function ratio(theme: SeriesTheme, foreground: string, background: string): number {
  const first = read(theme, foreground);
  const second = read(theme, background);
  if (first === '(ausente)' || second === '(ausente)') return 0;
  return contrastHex(first, second);
}

function minRatio(theme: SeriesTheme, foregrounds: readonly string[], backgrounds: readonly string[]): number {
  const ratios = foregrounds.flatMap((foreground) => backgrounds.map((background) => ratio(theme, foreground, background)));
  return Math.min(...ratios);
}

function expectedColumn(theme: SeriesTheme): Record<string, string> {
  const column = theme === 'dark' ? 1 : 2;
  return Object.fromEntries(PALETTE.map((row) => [row[0], row[column] ?? '']));
}

describe('Paleta Hoja de los temas de serie', () => {
  it('themeTokens_dark_matchHojaPalette', () => {
    const actual = Object.fromEntries(PALETTE.map((row) => [row[0], read('dark', row[0])]));

    expect(actual).toEqual(expectedColumn('dark'));
  });

  it('themeTokens_light_matchHojaPalette', () => {
    const actual = Object.fromEntries(PALETTE.map((row) => [row[0], read('light', row[0])]));

    expect(actual).toEqual(expectedColumn('light'));
  });

  it.each(THEMES)('themeTokens_%s_scrimIsBackgroundAt55Percent', (theme) => {
    const match = /--color-mg-scrim:\s*(rgba\([^)]*\))\s*;/.exec(themeBlock(theme));

    expect(match?.[1] ?? '(ausente)').toBe(SCRIM[theme]);
  });
});

describe('Contraste de la paleta Hoja', () => {
  const SURFACES = ['window', 'panel', 'popover', 'sel', 'hover'];

  it.each(THEMES)('contraste_temaDeSerie_%s_texto1y2A4coma5', (theme) => {
    expect(minRatio(theme, ['text', 'body', 'sel-ink'], SURFACES)).toBeGreaterThanOrEqual(WCAG_TEXT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_texto3A3', (theme) => {
    expect(minRatio(theme, ['sec', 'muted'], SURFACES)).toBeGreaterThanOrEqual(WCAG_COMPONENT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_texto3SobreSuperficiesA4coma5', (theme) => {
    expect(minRatio(theme, ['sec', 'muted'], SURFACES)).toBeGreaterThanOrEqual(WCAG_TEXT_3);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_accentTextSobreFondosA4coma5', (theme) => {
    expect(minRatio(theme, ['accent-text'], ['window', 'popover', 'sel'])).toBeGreaterThanOrEqual(WCAG_TEXT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_primaryInkSobrePrimaryA4coma5', (theme) => {
    expect(ratio(theme, 'primary-ink', 'primary')).toBeGreaterThanOrEqual(WCAG_TEXT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_warnInkSobreWarnA4coma5', (theme) => {
    expect(ratio(theme, 'warn-ink', 'warn')).toBeGreaterThanOrEqual(WCAG_TEXT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_estadosSobreSusFondosA4coma5', (theme) => {
    const pairs: readonly (readonly [string, string])[] = [
      ['warn-text', 'warn-bg'],
      ['danger', 'danger-bg'],
      ['wait', 'panel'],
      ['ok', 'popover'],
      ['danger-ink', 'danger-strong'],
    ];
    const lowest = Math.min(...pairs.map(([foreground, background]) => ratio(theme, foreground, background)));

    expect(lowest).toBeGreaterThanOrEqual(WCAG_TEXT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_focoA3', (theme) => {
    expect(minRatio(theme, ['focus-ring'], ['window', 'panel', 'popover'])).toBeGreaterThanOrEqual(WCAG_COMPONENT);
  });

  it.each(THEMES)('contraste_temaDeSerie_%s_tooltipA4coma5', (theme) => {
    expect(ratio(theme, 'tooltip-ink', 'tooltip')).toBeGreaterThanOrEqual(WCAG_TEXT);
  });
});
