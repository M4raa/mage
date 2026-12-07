import { describe, expect, it } from 'vitest';
import { judgeLargeConversation } from './largeConversationCheck.mjs';

// Medido en calma: la grande pinta su cola a ~190 ms con 300 de sus 12 000 bloques.
const APERTURA = { msPrimerPintado: 190, filasMontadas: 8, bloquesAlPintar: 300, bloquesEntera: 12_000 };
const SUBIDA = { cargoMas: true, saltoPx: -0.2, sesion: null };

describe('judgeLargeConversation', () => {
  it('judgeLargeConversation_enCalma_pasa', () => {
    expect(judgeLargeConversation({ apertura: APERTURA, referenciasMs: [170, 175], subida: SUBIDA })).toEqual({ ok: true, motivos: [] });
  });

  it('judgeLargeConversation_conCargaQueRetrasaLasDosAperturas_pasa', () => {
    // Medido con otras tandas en marcha: 340 ms frente al tope fijo de 300; la referencia, en la misma ejecución, también tarda.
    const apertura = { ...APERTURA, msPrimerPintado: 340 };
    expect(judgeLargeConversation({ apertura, referenciasMs: [290, 310], subida: SUBIDA }).ok).toBe(true);
  });

  it('judgeLargeConversation_pintaConLaConversacionEntera_falla', () => {
    // Lo que la cola vino a quitar: esperar a la conversación entera para pintar (medido antes: 728 ms).
    const apertura = { ...APERTURA, msPrimerPintado: 728, bloquesAlPintar: 12_000 };
    const juicio = judgeLargeConversation({ apertura, referenciasMs: [170, 175], subida: SUBIDA });
    expect(juicio.ok).toBe(false);
    expect(juicio.motivos).toEqual(['pinta con la conversación entera', 'primer pintado 728 ms > 2 × 175 ms']);
  });

  it('judgeLargeConversation_justoEnElLimite_pasa', () => {
    const apertura = { ...APERTURA, msPrimerPintado: 350 };
    expect(judgeLargeConversation({ apertura, referenciasMs: [175, 150], subida: SUBIDA }).ok).toBe(true);
  });

  it('judgeLargeConversation_sinFilasMontadas_falla', () => {
    const juicio = judgeLargeConversation({ apertura: { ...APERTURA, filasMontadas: 0 }, referenciasMs: [170], subida: SUBIDA });
    expect(juicio.motivos).toEqual(['sin filas montadas']);
  });

  it.each([
    ['el salto medido', { saltoPx: -158 }, 'salto -158 px'],
    ['el salto hacia abajo', { saltoPx: 138 }, 'salto 138 px'],
    ['sin ancla que medir', { saltoPx: null }, 'salto sin medir'],
    ['sin cargar más', { cargoMas: false }, 'subir no carga más'],
    ['con sesión viva', { sesion: 'vg-sesion' }, 'la pestaña tiene sesión viva'],
  ])('judgeLargeConversation_%s_falla', (_nombre, cambio, motivo) => {
    const juicio = judgeLargeConversation({ apertura: APERTURA, referenciasMs: [170], subida: { ...SUBIDA, ...cambio } });
    expect(juicio).toEqual({ ok: false, motivos: [motivo] });
  });

  it('judgeLargeConversation_saltoDentroDeLaTolerancia_pasa', () => {
    expect(judgeLargeConversation({ apertura: APERTURA, referenciasMs: [170], subida: { ...SUBIDA, saltoPx: 2 } }).ok).toBe(true);
  });

  it.each([
    ['vacías', []],
    ['con cero', [0]],
    ['con negativo', [-5]],
    ['con NaN', [Number.NaN]],
    ['sin lista', null],
  ])('judgeLargeConversation_referencias%s_lanzaConElValor', (_nombre, referenciasMs) => {
    expect(() => judgeLargeConversation({ apertura: APERTURA, referenciasMs, subida: SUBIDA })).toThrow(JSON.stringify(referenciasMs));
  });
});
