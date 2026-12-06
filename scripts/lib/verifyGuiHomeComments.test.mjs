import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SNIPPET_CHARS = 80;

// Los comentarios que dicen que el arnés NO aísla el HOME: desde que la tanda lleva un HOME de prueba (`MAGE_TEST_HOME`)
// ya no es cierto, salvo con `--turn=real`. Se juntan los saltos de línea de los comentarios para ver las frases partidas.
const STALE_HOME_CLAIM = /\b(?:no|NO) (?:siempre )?(?:a[ií]sla )?el HOME|\bno a[ií]sla el HOME/g;

function findStaleHomeClaims(source) {
  const joined = source.replace(/\n\s*\/\/\s*/g, ' ');
  return [...joined.matchAll(STALE_HOME_CLAIM)].map((match) => joined.slice(Math.max(0, match.index - 40), match.index + SNIPPET_CHARS));
}

describe('findStaleHomeClaims', () => {
  it('findStaleHomeClaims_fraseDeUnaLinea_laEncuentra', () => {
    expect(findStaleHomeClaims('// el harness aísla `userData`, no siempre el HOME')).toHaveLength(1);
  });

  it('findStaleHomeClaims_fraseCortadaPorElSaltoDeLinea_laEncuentra', () => {
    expect(findStaleHomeClaims('// (el harness no\n// aísla el HOME). Solo la lee')).toHaveLength(1);
  });

  it('findStaleHomeClaims_homeDePrueba_noLaEncuentra', () => {
    expect(findStaleHomeClaims('// Escribe en el HOME de prueba: nunca contra el HOME real.')).toEqual([]);
  });
});

describe('verify:gui: comentarios del HOME', () => {
  it('verifyGui_comentariosDelHome_ningunoDiceQueElArnesNoLoAisla', () => {
    const source = readFileSync(join(ROOT, 'scripts', 'verify-gui.mjs'), 'utf-8');

    expect(findStaleHomeClaims(source)).toEqual([]);
  });
});
