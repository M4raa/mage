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
