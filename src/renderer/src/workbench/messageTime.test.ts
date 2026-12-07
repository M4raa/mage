import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTranslator } from '@shared/i18n/translator';
import { useUiLanguageStore } from '../i18n/uiLanguage';
import { formatMessageTime } from './messageTime';

const SPANISH = { language: 'es', systemLanguage: 'es', formatLocale: 'es-ES' } as const;
const ENGLISH = { language: 'en', systemLanguage: 'en', formatLocale: 'en-US' } as const;
const DAY_MS = 24 * 60 * 60 * 1000;
// Mediodía local de un día cualquiera: ±1 día nunca cruza la medianoche por el huso.
const NOON = new Date(2026, 9, 5, 12, 0, 0).getTime();

beforeEach(() => {
  useUiLanguageStore.setState({ resolved: SPANISH, t: createTranslator('es') });
});

afterEach(() => {
  useUiLanguageStore.setState({ resolved: SPANISH, t: createTranslator('es') });
});

describe('formatMessageTime', () => {
  it('formatMessageTime_mensajeDeHoy_soloLaHora', () => {
    const at = new Date(2026, 9, 5, 9, 7, 0).getTime();

    expect(formatMessageTime(at, NOON)).toBe('09:07');
  });

  it('formatMessageTime_mensajeDeOtroDia_fechaCortaYHora', () => {
    const at = NOON - 2 * DAY_MS;

    expect(formatMessageTime(at, NOON)).toBe('03/10 12:00');
  });

  it('formatMessageTime_localeEnUS_siguePatronDelLocale', () => {
    useUiLanguageStore.setState({ resolved: ENGLISH, t: createTranslator('en') });

    expect(formatMessageTime(NOON - 2 * DAY_MS, NOON)).toBe('10/03 12:00 PM');
  });

  it('formatMessageTime_sinMarcaDeTiempo_nadaQuePintar', () => {
    expect(formatMessageTime(null, NOON)).toBeNull();
    expect(formatMessageTime(undefined, NOON)).toBeNull();
  });

  it('formatMessageTime_marcaNoFinita_lanzaConElValor', () => {
    expect(() => formatMessageTime(Number.NaN, NOON)).toThrow(/NaN/);
  });

  it('formatMessageTime_medianocheDeHoy_cuentaComoHoy', () => {
    const midnight = new Date(2026, 9, 5, 0, 0, 0).getTime();

    expect(formatMessageTime(midnight, NOON)).toBe('00:00');
  });
});
