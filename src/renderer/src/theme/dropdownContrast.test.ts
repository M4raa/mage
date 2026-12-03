import { describe, expect, it } from 'vitest';
import { contrastHex } from './themeFallbacks';
import { mapVscodeTheme } from '../workbench/vscodeTheme';
import themes from './__fixtures__/vscodeThemes.json';
import { themeBlock, token } from './__fixtures__/indexCssTokens';

// Contraste del selector (Dropdown): la opción elegida (`bg-mg-sel` + `text-mg-sel-ink`) y el botón (`text-mg-text`).
const WCAG_TEXT = 4.5;

describe('Dropdown en los temas de serie', () => {
  it.each(['dark', 'light'] as const)('contraste_temaDeSerie_%s_opcionElegidaYBotonA4coma5', (theme) => {
    const block = themeBlock(theme);

    expect(contrastHex(token(block, '--color-mg-sel-ink'), token(block, '--color-mg-sel'))).toBeGreaterThanOrEqual(WCAG_TEXT);
    expect(contrastHex(token(block, '--color-mg-text'), token(block, '--color-mg-panel'))).toBeGreaterThanOrEqual(WCAG_TEXT);
  });
});

// «Tu turno» (texto de la pastilla y glifo de la fila) sobre el panel del lateral.
describe('Estado «Tu turno» en los temas de serie', () => {
  it.each(['dark', 'light'] as const)('contraste_temaDeSerie_%s_waitSobrePanelA4coma5', (theme) => {
    const block = themeBlock(theme);

    expect(contrastHex(token(block, '--color-mg-wait'), token(block, '--color-mg-panel'))).toBeGreaterThanOrEqual(WCAG_TEXT);
  });
});

describe('Dropdown en temas importados', () => {
  it.each(Object.keys(themes) as (keyof typeof themes)[])('contraste_temaImportado_%s_opcionElegidaA4coma5YBotonNoPeorQueAntes', (id) => {
    const tokens = mapVscodeTheme({ label: id, path: `./${id}.json`, uiTheme: 'vs-dark', type: null, colors: themes[id], tokenColors: [] }).tokens;
    const read = (name: string): string => {
      const value = tokens[name];
      if (value === undefined) throw new Error(`${id} sin ${name}`);
      return value;
    };

    expect(contrastHex(read('--color-mg-sel-ink'), read('--color-mg-sel'))).toBeGreaterThanOrEqual(WCAG_TEXT);
    expect(contrastHex(read('--color-mg-text'), read('--color-mg-panel'))).toBeGreaterThanOrEqual(
      contrastHex(tokens['--color-mg-sec'] ?? read('--color-mg-text'), read('--color-mg-panel')),
    );
  });
});
