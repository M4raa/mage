import { describe, expect, it, vi } from 'vitest';
import { OwnerKeys, type OwnerKeysDeps } from './ownerKeys';

const UUID = '11111111-2222-4333-8444-555555555555';
const HEX_64 = /^[0-9a-f]{64}$/;

function setup(initial: string | null, bytes: Buffer[] = [Buffer.alloc(32, 7)], writeError?: Error) {
  let stored = initial;
  const queue = [...bytes];
  const writes: string[] = [];
  const deps: OwnerKeysDeps = {
    readSecret: () => stored,
    writeSecret: (text) => {
      if (writeError !== undefined) throw writeError;
      writes.push(text);
      stored = text;
    },
    randomBytes: vi.fn((size: number) => {
      const next = queue.shift();
      if (next === undefined || next.length !== size) throw new Error(`sin bytes aleatorios de ${size}`);
      return next;
    }),
    warn: vi.fn(),
  };
  return { keys: new OwnerKeys(deps), deps, writes, stored: () => stored };
}

describe('OwnerKeys', () => {
  it('keyOf_sinFicheroDeClave_creaUnaDe32BytesYLaGuarda', () => {
    const h = setup(null);

    const key = h.keys.keyOf(UUID);

    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatch(HEX_64);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(h.deps.warn).not.toHaveBeenCalled();
  });

  it('keyOf_mismaClaveEnDosArranques_mismoResultadoYSinReescribir', () => {
    const first = setup(null);
    const key = first.keys.keyOf(UUID);
    const second = setup(first.stored());

    expect(second.keys.keyOf(UUID)).toBe(key);
    expect(second.writes).toHaveLength(0);
    expect(second.deps.randomBytes).not.toHaveBeenCalled();
  });

  it('keyOf_otraClaveEnElFichero_otroResultadoParaElMismoUuid', () => {
    const a = setup(null, [Buffer.alloc(32, 1)]);
    const b = setup(null, [Buffer.alloc(32, 2)]);

    expect(a.keys.keyOf(UUID)).not.toBe(b.keys.keyOf(UUID));
  });

  it.each([
    ['vacio', ''],
    ['no es hexadecimal', 'zz'.repeat(32)],
    ['demasiado corta', 'ab'.repeat(16)],
    ['demasiado larga', 'ab'.repeat(33)],
  ])('keyOf_ficheroDeClaveIlegible_%s_seRegeneraYAvisa', (_name, text) => {
    const h = setup(text, [Buffer.alloc(32, 9)]);

    const key = h.keys.keyOf(UUID);

    expect(h.writes).toEqual([Buffer.alloc(32, 9).toString('hex')]);
    expect(h.deps.warn).toHaveBeenCalledTimes(1);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
  });

  it('keyOf_clavePedidaVariasVeces_leeYCreaUnaSolaVez', () => {
    const h = setup(null);

    h.keys.keyOf(UUID);
    h.keys.keyOf(UUID);
    h.keys.id();

    expect(h.writes).toHaveLength(1);
    expect(h.deps.randomBytes).toHaveBeenCalledTimes(1);
  });

  it('keyOf_laEscrituraFalla_lanzaYNoUsaUnaClaveSinGuardar', () => {
    const h = setup(null, undefined, new Error('disco lleno'));

    expect(() => h.keys.keyOf(UUID)).toThrow(/disco lleno/);
  });

  it('id_claveDistinta_identificadorDistintoYSinLaClave', () => {
    const a = setup(null, [Buffer.alloc(32, 1)]);
    const b = setup(null, [Buffer.alloc(32, 2)]);

    expect(a.keys.id()).toMatch(/^[0-9a-f]{16}$/);
    expect(a.keys.id()).not.toBe(b.keys.id());
    expect(a.keys.id()).not.toContain(Buffer.alloc(32, 1).toString('hex').slice(0, 16));
  });

  it('id_mismaClave_mismoIdentificador', () => {
    const first = setup(null);
    first.keys.keyOf(UUID);

    expect(setup(first.stored()).keys.id()).toBe(first.keys.id());
  });
});
