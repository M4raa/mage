import { describe, expect, it } from 'vitest';
import { CLI_SPINNER_VERBS } from './spinnerVerbs.generated';
import { createTranslator } from '@shared/i18n/translator';
import type { UiLanguage } from '@shared/i18n/language';
import { computeThinkingStatus, parseSpinnerVerbs, pickSpinnerVerb } from './thinkingStatus';

const VERBS = Array.from({ length: 40 }, (_, i) => `Verbo${i}`);

const verbsOf = (language: UiLanguage): readonly string[] => parseSpinnerVerbs(createTranslator(language)('chat.thinking.verbs'));

describe('computeThinkingStatus', () => {
  it('computeThinkingStatus_sinInicio_sinCifra', () => {
    const status = computeThinkingStatus(null, 0, 1, VERBS);
    expect(status.elapsedText).toBeNull();
    expect(status.label.length).toBeGreaterThan(0);
  });

  it('elapsedBajoUnMinuto_muestraSegundos', () => {
    expect(computeThinkingStatus(12_000, 0, 1, VERBS).elapsedText).toBe('12 s');
  });

  it('elapsedSobreUnMinuto_muestraMinutosYSegundosConPad', () => {
    expect(computeThinkingStatus(65_000, 0, 1, VERBS).elapsedText).toBe('1 m 05 s');
  });

  it('mismaSemilla_dalaMismaPalabraAunqueCorraElTiempo', () => {
    const first = computeThinkingStatus(0, 0, 1_790_000_000_000, VERBS).label;
    const later = computeThinkingStatus(120_000, 0, 1_790_000_000_000, VERBS).label;

    expect(later).toBe(first);
  });

  it('sinActividadRecienteBajoUmbral_noStalled', () => {
    expect(computeThinkingStatus(30_000, 10_000, 1, VERBS).stalled).toBe(false);
  });

  it('sinActividadSobreUmbral_stalled', () => {
    const status = computeThinkingStatus(60_000, 30_000, 1, VERBS);

    expect(status.stalled).toBe(true);
    expect(status.sinceActivityText).toBe('30 s');
  });

  it('elapsedNegativo_seSaneaA0', () => {
    expect(computeThinkingStatus(-5, 0, 1, VERBS).elapsedText).toBe('0 s');
  });
});

describe('pickSpinnerVerb', () => {
  it('semillasDistintas_recorrenVariosVerbos', () => {
    const labels = new Set(Array.from({ length: 50 }, (_, i) => pickSpinnerVerb(1_790_000_000_000 + i * 977, VERBS)));

    expect(labels.size).toBeGreaterThan(10);
  });

  it('semillaNegativaOCero_daUnVerboDeLaLista', () => {
    expect(VERBS).toContain(pickSpinnerVerb(0, VERBS));
    expect(VERBS).toContain(pickSpinnerVerb(-7, VERBS));
  });

  it('listaVacia_lanzaConElMensajeDelValorRecibido', () => {
    expect(() => pickSpinnerVerb(1, [])).toThrow(/vac/i);
  });
});

describe('parseSpinnerVerbs', () => {
  it('textoConBarras_devuelveCadaVerboSinEspacios', () => {
    expect(parseSpinnerVerbs('Uno | Dos|Tres')).toEqual(['Uno', 'Dos', 'Tres']);
  });

  it('entradasVacias_seDescartan', () => {
    expect(parseSpinnerVerbs('Uno||Dos| |')).toEqual(['Uno', 'Dos']);
  });

  it('textoSinVerbos_lanzaConElValorRecibido', () => {
    expect(() => parseSpinnerVerbs(' | ')).toThrow(/" \| "/);
  });
});

describe('verbos del indicador en cada idioma', () => {
  it('catalogoEs_traeVerbosEnCastellanoSinRepetirNiMezclarIdiomas', () => {
    const verbs = verbsOf('es');

    expect(verbs.length).toBeGreaterThanOrEqual(50);
    expect(new Set(verbs).size).toBe(verbs.length);
    expect(verbs).toContain('Hechizando');
    expect(verbs.filter((verb) => !/(ando|endo|iendo)$/i.test(verb))).toEqual([]);
    expect(verbs.filter((verb) => CLI_SPINNER_VERBS.includes(verb))).toEqual([]);
  });

  it('catalogoEn_incluyeTodosLosDelCliYLosPropiosDeMage', () => {
    const verbs = verbsOf('en');

    expect(new Set(verbs).size).toBe(verbs.length);
    expect(CLI_SPINNER_VERBS.filter((verb) => !verbs.includes(verb))).toEqual([]);
    expect(verbs).toContain('Spellcasting');
  });
});
