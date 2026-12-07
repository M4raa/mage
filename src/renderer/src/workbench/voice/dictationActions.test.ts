import { describe, expect, it, vi } from 'vitest';
import { dictateAction, escapeCancelsDictation } from './dictationActions';
import type { DictationState } from './useDictation';

describe('dictateAction', () => {
  it('promptActions_dictate_alternaSoloSiDisponible', () => {
    const toggle = vi.fn();

    const consumed = dictateAction(true, toggle);

    expect(toggle).toHaveBeenCalledTimes(1);
    expect(consumed).toBe(true);
  });

  it('promptActions_dictate_noDisponible_noAlternaNiSeQuedaConLaTecla', () => {
    const toggle = vi.fn();

    const consumed = dictateAction(false, toggle);

    expect(toggle).not.toHaveBeenCalled();
    expect(consumed).toBe(false);
  });
});

describe('escapeCancelsDictation', () => {
  it.each<DictationState>(['starting', 'listening', 'stopping'])('escapeCancelsDictation_%s_conEscape_cancela', (state) => {
    expect(escapeCancelsDictation(state, 'Escape')).toBe(true);
  });

  it('escapeCancelsDictation_enReposo_noSeQuedaConLaTecla', () => {
    expect(escapeCancelsDictation('idle', 'Escape')).toBe(false);
  });

  it('escapeCancelsDictation_otraTecla_noCancela', () => {
    expect(escapeCancelsDictation('listening', 'Enter')).toBe(false);
  });
});
