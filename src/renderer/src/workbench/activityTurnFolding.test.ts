import { describe, expect, it } from 'vitest';
import { isTurnOpen, stepNumbers, toggledManual } from './activityTurnFolding';
import type { Block } from './types';

const tool = (id: string, parentToolUseId: string | null = null): Block => ({
  kind: 'tool',
  id,
  toolUseId: `u-${id}`,
  tool: 'Bash',
  toolClass: 'command',
  command: 'ls',
  meta: 'ok',
  isError: false,
  output: [],
  filePath: null,
  diff: null,
  writtenContent: null,
  artifact: null,
  artifactDraft: null,
  parentToolUseId,
});
const thinking = (id: string): Block => ({ kind: 'thinking', id, runs: [], streaming: false, elapsedMs: null });

describe('isTurnOpen', () => {
  it('isTurnOpen_sinInteraccion_soloElUltimoAbierto', () => {
    const keys = ['1', '2', '3'];
    expect(keys.map((key) => isTurnOpen(key, '3', {}))).toEqual([false, false, true]);
  });

  it('isTurnOpen_turnoNuevo_abreElNuevoYPliegaElAnterior', () => {
    const before = ['1', '2'].map((key) => isTurnOpen(key, '2', {}));
    const after = ['1', '2', '3'].map((key) => isTurnOpen(key, '3', {}));
    expect(before).toEqual([false, true]);
    expect(after).toEqual([false, false, true]);
  });

  it('isTurnOpen_abiertoAMano_sigueAbiertoAlLlegarUnoNuevo', () => {
    const manual = { '1': true };
    expect(['1', '2', '3'].map((key) => isTurnOpen(key, '3', manual))).toEqual([true, false, true]);
  });

  it('isTurnOpen_activoCerradoAMano_sigueCerrado', () => {
    expect(isTurnOpen('3', '3', { '3': false })).toBe(false);
  });

  it('isTurnOpen_sinTurnos_nadaAbierto', () => {
    expect(isTurnOpen('1', null, {})).toBe(false);
  });
});

describe('toggledManual', () => {
  it('toggledManual_ultimoAbiertoPorDefecto_loCierra', () => {
    expect(toggledManual({}, '3', '3')).toEqual({ '3': false });
  });

  it('toggledManual_viejoPlegado_loAbre', () => {
    expect(toggledManual({}, '1', '3')).toEqual({ '1': true });
  });

  it('toggledManual_dosVeces_vuelveAlEstadoInicial', () => {
    const once = toggledManual({}, '1', '3');
    expect(isTurnOpen('1', '3', toggledManual(once, '1', '3'))).toBe(false);
  });

  it('toggledManual_noMutaElOriginal', () => {
    const manual = { '1': true };
    toggledManual(manual, '2', '3');
    expect(manual).toEqual({ '1': true });
  });
});

describe('stepNumbers', () => {
  it('stepNumbers_vacio_vacio', () => {
    expect(stepNumbers([])).toEqual([]);
  });

  it('stepNumbers_pasosSueltos_numeraDesdeUno', () => {
    expect(stepNumbers([tool('a'), thinking('b'), tool('c')])).toEqual([1, 2, 3]);
  });

  it('stepNumbers_herramientaDeSubagente_sinNumeroYNoGastaElContador', () => {
    expect(stepNumbers([tool('a'), tool('n1', 'sub'), tool('n2', 'sub'), tool('b')])).toEqual([1, null, null, 2]);
  });
});
