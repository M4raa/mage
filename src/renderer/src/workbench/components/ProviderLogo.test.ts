import { describe, expect, it } from 'vitest';
import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID, CUSTOM_PROVIDER_ID_PREFIX } from '@shared/providers';
import { markFill, providerMark } from './ProviderLogo';

describe('markFill', () => {
  it.each([
    ['claude', '#D97757'],
    [AGY_PROVIDER_ID, '#8E75B2'],
  ])('markFill_logoConColorDeMarca_%s_devuelveElColorDeMarca', (id, color) => {
    expect(markFill(providerMark(id, id))).toBe(color);
  });

  it('markFill_logoMonocromoDeOpenAI_devuelveElColorDelTexto', () => {
    expect(markFill(providerMark(CODEX_PROVIDER_ID, 'Codex'))).toBe('currentColor');
  });

  it('markFill_proveedorDelUsuario_devuelveElColorDelTexto', () => {
    expect(markFill(providerMark(`${CUSTOM_PROVIDER_ID_PREFIX}abc`, 'Ollama'))).toBe('currentColor');
  });
});

describe('providerMark', () => {
  it('providerMark_proveedoresDeSerie_devuelveSuLogo', () => {
    for (const id of ['claude', CODEX_PROVIDER_ID, AGY_PROVIDER_ID]) {
      const mark = providerMark(id, id);

      expect(mark.kind).toBe('logo');
      expect(mark.kind === 'logo' && mark.path.length > 0).toBe(true);
    }
  });

  it('providerMark_sinId_esClaude', () => {
    expect(providerMark('', 'Claude')).toEqual(providerMark('claude', 'Claude'));
  });

  it('providerMark_logoDeOpenAI_vaEnElColorDelTexto', () => {
    expect(providerMark(CODEX_PROVIDER_ID, 'Codex')).toMatchObject({ kind: 'logo', color: null });
  });

  it('providerMark_proveedorDelUsuario_llevaLaInicialMayuscula', () => {
    expect(providerMark(`${CUSTOM_PROVIDER_ID_PREFIX}abc`, '  ollama local')).toEqual({ kind: 'initial', letter: 'O' });
  });

  it('providerMark_etiquetaVacia_interrogacion', () => {
    expect(providerMark(`${CUSTOM_PROVIDER_ID_PREFIX}abc`, '   ')).toEqual({ kind: 'initial', letter: '?' });
  });
});
