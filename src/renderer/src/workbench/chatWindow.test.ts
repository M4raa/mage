import { describe, expect, it } from 'vitest';
import { anchorAt, anchorIncludingRow, anchorOneTramoUp, CHAT_WINDOW_ROWS, chatWindowStart } from './chatWindow';

const keys = (n: number): string[] => Array.from({ length: n }, (_, i) => `k${i}`);

describe('chatWindow', () => {
  it('chatWindowStart_sinAncla_pintaSoloElUltimoTramo', () => {
    expect(chatWindowStart(keys(1000), null)).toBe(1000 - CHAT_WINDOW_ROWS);
  });

  it('chatWindowStart_menosFilasQueElTramoOVacio_empiezaEnCero', () => {
    expect(chatWindowStart(keys(CHAT_WINDOW_ROWS - 1), null)).toBe(0);
    expect(chatWindowStart([], null)).toBe(0);
  });

  it('chatWindowStart_anclaPresente_noCambiaAunqueLleguenFilasDelanteODetras', () => {
    const before = keys(500);
    const grown = ['p0', 'p1', ...before, 'nueva'];

    expect(chatWindowStart(grown, anchorAt(before, 400))).toBe(402);
  });

  it('chatWindowStart_anclaQueYaNoExiste_conservaLaDistanciaAlFinal', () => {
    expect(chatWindowStart(keys(500), { key: 'desaparecida', fromEnd: 150 })).toBe(350);
    expect(chatWindowStart(keys(100), { key: 'desaparecida', fromEnd: 150 })).toBe(0);
  });

  it('anchorAt_fueraDeRango_null', () => {
    expect(anchorAt(keys(3), 3)).toBeNull();
    expect(anchorAt(keys(3), 1)).toEqual({ key: 'k1', fromEnd: 2 });
  });

  it('anchorOneTramoUp_alSubir_unTramoMasArribaSinPasarDelPrincipio', () => {
    const all = keys(500);

    expect(anchorOneTramoUp(all, 300)?.key).toBe(`k${300 - CHAT_WINDOW_ROWS}`);
    expect(anchorOneTramoUp(all, 10)?.key).toBe('k0');
    expect(anchorOneTramoUp(all, 0)).toBeNull();
  });

  it('anchorIncludingRow_filaFueraDeLaVentana_anclaEnEllaYDentroNoCambia', () => {
    const all = keys(500);

    expect(anchorIncludingRow(all, 400, 120)?.key).toBe('k120');
    expect(anchorIncludingRow(all, 400, 450)?.key).toBe('k400');
    expect(anchorIncludingRow(all, 400, -1)?.key).toBe('k400');
  });
});
