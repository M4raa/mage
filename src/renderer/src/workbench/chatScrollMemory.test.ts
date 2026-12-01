import { describe, expect, it } from 'vitest';
import { firstVisibleRow, restoreLocation } from './chatScrollMemory';

const ROWS = [
  { key: 'a', top: 0, bottom: 100 },
  { key: 'b', top: 100, bottom: 300 },
];

describe('firstVisibleRow', () => {
  it('firstVisibleRow_filaCortadaPorArriba_devuelveSuClaveYDesplazamiento', () => {
    expect(firstVisibleRow(ROWS, 150)).toEqual({ rowKey: 'b', offsetPx: 50 });
  });

  it('firstVisibleRow_bordeExacto_tomaLaSiguiente', () => {
    expect(firstVisibleRow(ROWS, 100)).toEqual({ rowKey: 'b', offsetPx: 0 });
  });

  it('firstVisibleRow_sinFilas_null', () => {
    expect(firstVisibleRow([], 0)).toBeNull();
  });
});

describe('restoreLocation', () => {
  it('restoreLocation_sinMemoria_null', () => {
    expect(restoreLocation(undefined, ['a'])).toBeNull();
  });

  it('restoreLocation_abajo_null', () => {
    expect(restoreLocation({ kind: 'bottom' }, ['a'])).toBeNull();
  });

  it('restoreLocation_filaQueYaNoEsta_null', () => {
    expect(restoreLocation({ kind: 'row', rowKey: 'z', offsetPx: 5 }, ['a', 'b'])).toBeNull();
  });

  it('restoreLocation_filaPresente_indiceYDesplazamiento', () => {
    expect(restoreLocation({ kind: 'row', rowKey: 'b', offsetPx: 50 }, ['a', 'b', 'c'])).toEqual({ index: 1, align: 'start', offset: 50 });
  });
});
