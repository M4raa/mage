import { describe, expect, it, vi } from 'vitest';
import type { ImportedTheme } from '@shared/settings';
import type { FetchedVscodeTheme } from '@shared/themeMarket';
import { buildVariantThemes, parseOvsxThemeId, reimportTheme, variantName, variantThemeId } from './themeReimport';

function fetched(path: string, background: string): FetchedVscodeTheme {
  return { label: path, uiTheme: 'vs-dark', type: 'dark', path, colors: { 'editor.background': background }, tokenColors: [] };
}

function imported(id: string): ImportedTheme {
  return { id, label: 'Default Themes · Dark Modern', type: 'dark', tokens: {}, tokenColors: [] };
}

describe('parseOvsxThemeId', () => {
  it('parseOvsxThemeId_valid_splits', () => {
    expect(parseOvsxThemeId('ovsx:arcticicestudio.nord-visual-studio-code')).toEqual({ namespace: 'arcticicestudio', name: 'nord-visual-studio-code' });
  });

  it('parseOvsxThemeId_otherPrefix_null', () => {
    expect(parseOvsxThemeId('local:acme.dark')).toBeNull();
  });

  it('parseOvsxThemeId_noDot_null', () => {
    expect(parseOvsxThemeId('ovsx:acme')).toBeNull();
    expect(parseOvsxThemeId('ovsx:.dark')).toBeNull();
    expect(parseOvsxThemeId('ovsx:acme.')).toBeNull();
  });

  it('parseOvsxThemeId_conRuta_laDevuelve', () => {
    expect(parseOvsxThemeId('ovsx:vscode.theme-defaults#./themes/dark_modern.json')).toEqual({
      namespace: 'vscode',
      name: 'theme-defaults',
      path: './themes/dark_modern.json',
    });
  });

  it('parseOvsxThemeId_sinRuta_comoHoy', () => {
    expect(parseOvsxThemeId('ovsx:vscode.theme-defaults')).toStrictEqual({ namespace: 'vscode', name: 'theme-defaults' });
  });

  it('parseOvsxThemeId_rutaVacia_null', () => {
    expect(parseOvsxThemeId('ovsx:vscode.theme-defaults#')).toBeNull();
  });
});

describe('variantThemeId', () => {
  it('variantThemeId_primeraVariante_idDeSiempre', () => {
    expect(variantThemeId('vscode', 'theme-defaults', './themes/dark_plus.json', './themes/dark_plus.json')).toBe('ovsx:vscode.theme-defaults');
  });

  it('variantThemeId_otraVariante_conRuta', () => {
    expect(variantThemeId('vscode', 'theme-defaults', './themes/dark_modern.json', './themes/dark_plus.json')).toBe(
      'ovsx:vscode.theme-defaults#./themes/dark_modern.json',
    );
  });
});

describe('buildVariantThemes', () => {
  const item = { namespace: 'vscode', name: 'theme-defaults', displayName: 'Default Themes' };

  it('buildVariantThemes_variasVariantes_idsYEtiquetasPorVariante', () => {
    const result = buildVariantThemes(item, [fetched('./a.json', '#111111'), fetched('./b.json', '#222222')]);

    expect(result.map((theme) => theme.id)).toEqual(['ovsx:vscode.theme-defaults', 'ovsx:vscode.theme-defaults#./b.json']);
    expect(result.map((theme) => theme.label)).toEqual(['Default Themes · ./a.json', 'Default Themes · ./b.json']);
  });

  it('buildVariantThemes_unaVariante_laEtiquetaDeSiempre', () => {
    const result = buildVariantThemes(item, [fetched('./a.json', '#111111')]);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: 'ovsx:vscode.theme-defaults', label: 'Default Themes' });
  });

  it('variantName_conPrefijo_ledevuelveSoloLaVariante', () => {
    const [second] = buildVariantThemes(item, [fetched('./a.json', '#111111'), fetched('Dark Modern', '#222222')]).slice(1);

    expect(variantName(second?.label ?? '', item.displayName)).toBe('Dark Modern');
    expect(variantName('Sin prefijo', item.displayName)).toBe('Sin prefijo');
  });
});

describe('reimportTheme', () => {
  const variants = [fetched('./themes/dark_plus.json', '#1e1e1e'), fetched('./themes/dark_modern.json', '#1f1f1f')];

  it('reimportTheme_conRuta_eligeEsaVariante', async () => {
    const fetchThemes = vi.fn(async () => variants);

    const result = await reimportTheme(imported('ovsx:vscode.theme-defaults#./themes/dark_modern.json'), fetchThemes);

    expect(fetchThemes).toHaveBeenCalledWith({ namespace: 'vscode', name: 'theme-defaults', version: 'latest' });
    expect(result.id).toBe('ovsx:vscode.theme-defaults#./themes/dark_modern.json');
    expect(result.tokens['--color-mg-window']).toBe('#1f1f1f');
  });

  it('reimportTheme_sinRuta_laPrimera', async () => {
    const result = await reimportTheme(imported('ovsx:vscode.theme-defaults'), async () => variants);

    expect(result.id).toBe('ovsx:vscode.theme-defaults');
    expect(result.tokens['--color-mg-window']).toBe('#1e1e1e');
  });

  it('reimportTheme_rutaQueYaNoExiste_lanza', async () => {
    const id = 'ovsx:vscode.theme-defaults#./themes/borrado.json';

    await expect(reimportTheme(imported(id), async () => variants)).rejects.toThrow(id);
  });
});
