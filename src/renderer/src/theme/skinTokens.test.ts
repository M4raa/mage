/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Piel por tokens: los radios de control, tarjeta y diálogo y las dos familias tipográficas viven en `index.css`; el
// código no escribe radios a mano en esa horquilla ni el CSS repite las pilas de fuentes.
const RENDERER_SRC = fileURLToPath(new URL('../', import.meta.url));
const css = readFileSync(join(RENDERER_SRC, 'index.css'), 'utf8');
const ARBITRARY_RADIUS = /rounded(-t|-b|-l|-r|-tl|-tr|-bl|-br)?-\[(6|7|8|9|10|11|12)px\]/g;
const SOURCE_FILE = /\.tsx?$/;
const TEST_FILE = /\.test\.tsx?$/;

// Todos los ficheros `.ts`/`.tsx` de producción bajo un directorio (sin los tests).
function productionSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return productionSources(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [path] : [];
  });
}

describe('radios por token', () => {
  it('renderer_sources_noArbitraryRadiiFrom6To12px', () => {
    const offenders = productionSources(RENDERER_SRC).flatMap((file) => {
      const found = readFileSync(file, 'utf8').match(ARBITRARY_RADIUS) ?? [];
      return found.length === 0 ? [] : [`${file.slice(RENDERER_SRC.length)}: ${found.length}`];
    });

    expect(offenders).toEqual([]);
  });

  it('indexCss_theme_declaresRadiusTokens', () => {
    expect(css).toMatch(/--radius-mg-ctl:\s*7px;/);
    expect(css).toMatch(/--radius-mg-card:\s*12px;/);
    expect(css).toMatch(/--radius-mg-dialog:\s*16px;/);
  });

  it('indexCss_settingFound_usesControlRadiusToken', () => {
    const block = /\.mg-setting-found\s*\{[^}]*\}/.exec(css)?.[0] ?? '';

    expect(block).toContain('border-radius: var(--radius-mg-ctl);');
  });
});

// Una sola lista de offenders por patrón: fichero y número de apariciones.
function offendersOf(pattern: RegExp): string[] {
  return productionSources(RENDERER_SRC).flatMap((file) => {
    const found = readFileSync(file, 'utf8').match(pattern) ?? [];
    return found.length === 0 ? [] : [`${file.slice(RENDERER_SRC.length)}: ${found.length}`];
  });
}

describe('escala tipográfica por token', () => {
  it('renderer_sources_noArbitraryFontSizes', () => {
    expect(offendersOf(/\btext-\[\d+(\.\d+)?px\]/g)).toEqual([]);
  });

  it('renderer_sources_noUppercaseLabels', () => {
    expect(offendersOf(/\buppercase\b/g)).toEqual([]);
  });

  it('indexCss_theme_declaresFontSizeScale', () => {
    const scale = [
      ['3xs', '9.5px'], ['2xs', '10.5px'], ['xs', '11px'], ['sm', '11.5px'], ['md', '12px'], ['lg', '12.5px'],
      ['base', '13.5px'], ['xl', '14px'], ['2xl', '15px'], ['title', '17px'], ['display', '19px'], ['hero', '22px'],
    ];

    for (const [name, size] of scale) expect(css).toContain(`--text-ui-${name}: ${size};`);
    expect(css).toContain('--text-chat: 14.5px;');
  });

  it('indexCss_body_usesBaseSizeAndLineHeight', () => {
    const block = /\nbody\s*\{[^}]*\}/.exec(css)?.[0] ?? '';

    expect(block).toContain('font-size: var(--text-ui-base);');
    expect(block).toContain('line-height: 1.4;');
  });
});

describe('fuentes por token', () => {
  it('indexCss_fonts_importPackagedFamiliesAfterTailwind', () => {
    const imports = [...css.matchAll(/^@import\s+['"]([^'"]+)['"];/gm)].map((match) => match[1]);

    expect(imports).toEqual(['tailwindcss', '@fontsource-variable/figtree', '@fontsource-variable/jetbrains-mono']);
  });

  it('indexCss_theme_declaresFontTokensWithPackagedFamilyFirst', () => {
    expect(css).toMatch(/--font-sans:\s*'Figtree Variable',/);
    expect(css).toMatch(/--font-mono:\s*'JetBrains Mono Variable',/);
  });

  it('indexCss_body_usesFontSansToken', () => {
    const block = /\nbody\s*\{[^}]*\}/.exec(css)?.[0] ?? '';

    expect(block).toContain('font-family: var(--font-sans);');
  });

  it('indexCss_codeMirrorCode_usesFontMonoToken', () => {
    expect(/\.cm-mg-code\s*\{[^}]*font-family: var\(--font-mono\);/.test(css)).toBe(true);
    expect(/\.cm-mg-fence\s*\{[^}]*font-family: var\(--font-mono\);/.test(css)).toBe(true);
  });
});
