import { describe, expect, it } from 'vitest';
import { answeringProvider, sanitizeAnsweredBy } from './answeredBy';

const CLAUDE_UNTIL = 1_000;
const CODEX_UNTIL = 2_000;
const TWO_MIGRATIONS = [{ provider: 'claude', untilMs: CLAUDE_UNTIL }, { provider: 'codex', untilMs: CODEX_UNTIL }];

describe('answeringProvider', () => {
  it('answeringProvider_sinTramos_esElDeLaPestana', () => {
    expect(answeringProvider(undefined, 500, 'agy')).toBe('agy');
  });

  it('answeringProvider_mensajeHastaElCorte_esElDelTramo', () => {
    expect(answeringProvider(TWO_MIGRATIONS, CLAUDE_UNTIL, 'agy')).toBe('claude');
  });

  it('answeringProvider_dosMigraciones_cadaMensajeConElSuyo', () => {
    expect(answeringProvider(TWO_MIGRATIONS, 1_500, 'agy')).toBe('codex');
    expect(answeringProvider(TWO_MIGRATIONS, CODEX_UNTIL + 1, 'agy')).toBe('agy');
  });

  it('answeringProvider_mensajeSinHora_esElDeLaPestana', () => {
    expect(answeringProvider(TWO_MIGRATIONS, undefined, 'agy')).toBe('agy');
  });
});

describe('sanitizeAnsweredBy', () => {
  it('sanitizeAnsweredBy_entradasRaras_seQuedanSoloLasValidas', () => {
    const raw: unknown = [{ provider: 'claude', untilMs: 1 }, { provider: '', untilMs: 2 }, { provider: 'codex', untilMs: -1 }, null, 'x', { provider: 'agy', untilMs: 1.5 }];

    expect(sanitizeAnsweredBy(raw)).toEqual([{ provider: 'claude', untilMs: 1 }]);
  });

  it('sanitizeAnsweredBy_noEsLista_devuelveUndefined', () => {
    expect(sanitizeAnsweredBy(undefined)).toBeUndefined();
    expect(sanitizeAnsweredBy({ provider: 'claude', untilMs: 1 })).toBeUndefined();
    expect(sanitizeAnsweredBy([])).toBeUndefined();
  });
});
