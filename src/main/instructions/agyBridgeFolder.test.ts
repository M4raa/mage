import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGY_BRIDGE_FILE,
  agyBridgeDirectory,
  placeAgyBridge,
  refreshAgyBridge,
  removeAgyBridgeOf,
  sweepAgyBridges,
  type AgyBridgeEntry,
  type AgyBridgeFolderDeps,
} from './agyBridgeFolder';

const ROOT = join('/data', 'agy-instructions');
const RULES = '# Instrucciones de CLAUDE.md\n\nResponde en castellano.';

interface Harness {
  readonly deps: AgyBridgeFolderDeps;
  readonly files: Map<string, string>;
  readonly dirs: Set<string>;
  readonly records: Map<string, string>;
  readonly forks: Map<string, string>;
  readonly writes: string[];
}

function harness(text: string | null = RULES): Harness {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const records = new Map<string, string>();
  const forks = new Map<string, string>();
  const writes: string[] = [];
  let next = 0;
  const deps: AgyBridgeFolderDeps = {
    root: ROOT,
    fs: {
      readFile: (path) => files.get(path) ?? null,
      writeFile: (path, content) => { writes.push(path); files.set(path, content); },
      mkdir: (path) => { dirs.add(path); },
      removeFile: (path) => { files.delete(path); },
      removeDir: (path) => {
        dirs.delete(path);
        for (const file of [...files.keys()]) if (file.startsWith(path)) files.delete(file);
      },
      listDirs: (path) => [...dirs].filter((dir) => dir.startsWith(path) && dir !== path).map((dir) => dir.slice(path.length + 1)),
    },
    bridgeText: () => text,
    keys: {
      keyOf: (id) => records.get(id) ?? null,
      record: (id, key) => { records.set(id, key); },
      forkParentOf: (id) => forks.get(id) ?? null,
      entries: () => [...records].map(([conversationId, key]): AgyBridgeEntry => ({ conversationId, key })),
    },
    newKey: () => `clave-${++next}`,
  };
  return { deps, files, dirs, records, forks, writes };
}

const geminiOf = (key: string): string => join(ROOT, key, AGY_BRIDGE_FILE);

describe('agyBridgeDirectory', () => {
  it('agyBridgeDirectory_claveValida_carpetaDentroDeLaRaiz', () => {
    expect(agyBridgeDirectory(ROOT, 'a638d847-5c9e-4a9b-9db3-a8af07539f42')).toBe(join(ROOT, 'a638d847-5c9e-4a9b-9db3-a8af07539f42'));
  });

  it.each(['', '..', '../fuera', 'a/b', 'a\\b', 'C:', 'x'.repeat(129), ' espacio'])('agyBridgeDirectory_claveQueEscapa_%s_lanzaConElValor', (key) => {
    expect(() => agyBridgeDirectory(ROOT, key)).toThrow(JSON.stringify(key));
  });
});

describe('placeAgyBridge', () => {
  it('placeAgyBridge_conversacionNueva_claveNuevaGeminiEscritoYSeManda', () => {
    const h = harness();

    const placement = placeAgyBridge(h.deps, null, '/proj');

    expect(placement).toEqual({ key: 'clave-1', directory: join(ROOT, 'clave-1'), send: true });
    expect(h.files.get(geminiOf('clave-1'))).toBe(RULES);
    expect(h.records.size).toBe(0); // agy no guarda la ruta hasta el primer turno: la clave se apunta despues
  });

  it('placeAgyBridge_conversacionConClave_reescribeYNoSeManda', () => {
    const h = harness();
    h.records.set('conv-1', 'clave-vieja');

    const placement = placeAgyBridge(h.deps, 'conv-1', '/proj');

    expect(placement).toEqual({ key: 'clave-vieja', directory: join(ROOT, 'clave-vieja'), send: false });
    expect(h.files.get(geminiOf('clave-vieja'))).toBe(RULES);
  });

  // Borrada a mano: agy sigue apuntando a la misma ruta, asi que basta con volver a escribirla.
  it('placeAgyBridge_carpetaBorradaAMano_laVuelveAEscribirEnLaMismaRuta', () => {
    const h = harness();
    h.records.set('conv-1', 'clave-1');

    placeAgyBridge(h.deps, 'conv-1', '/proj');

    expect(h.files.get(geminiOf('clave-1'))).toBe(RULES);
    expect(h.dirs.has(join(ROOT, 'clave-1'))).toBe(true);
  });

  // La bifurcacion hereda de agy la carpeta de la original: comparte su clave y la apunta como suya.
  it('placeAgyBridge_bifurcacion_heredaLaClaveDeLaOriginalYLaApunta', () => {
    const h = harness();
    h.records.set('raiz', 'clave-raiz');
    h.forks.set('hija', 'raiz');
    h.forks.set('nieta', 'hija');

    const placement = placeAgyBridge(h.deps, 'nieta', '/proj');

    expect(placement).toEqual({ key: 'clave-raiz', directory: join(ROOT, 'clave-raiz'), send: false });
    expect(h.records.get('nieta')).toBe('clave-raiz');
  });

  it('placeAgyBridge_bifurcacionEnCiclo_noSeCuelgaYCaeALaPropia', () => {
    const h = harness();
    h.forks.set('a', 'b');
    h.forks.set('b', 'a');

    expect(placeAgyBridge(h.deps, 'a', '/proj')).toEqual({ key: 'a', directory: join(ROOT, 'a'), send: true });
  });

  // Creada por una version anterior (puente en el temporal): carpeta nueva con el id de la conversacion, que se manda.
  it('placeAgyBridge_conversacionSinClave_carpetaConSuIdQueSeManda', () => {
    const h = harness();

    const placement = placeAgyBridge(h.deps, 'a638d847-5c9e-4a9b-9db3-a8af07539f42', '/proj');

    expect(placement).toEqual({ key: 'a638d847-5c9e-4a9b-9db3-a8af07539f42', directory: join(ROOT, 'a638d847-5c9e-4a9b-9db3-a8af07539f42'), send: true });
    expect(h.records.size).toBe(0);
  });

  it('placeAgyBridge_idQueEscapa_lanzaSinEscribir', () => {
    const h = harness();

    expect(() => placeAgyBridge(h.deps, '../../fuera', '/proj')).toThrow('"../../fuera"');
    expect(h.writes).toEqual([]);
  });

  // Sin nada que puentear la carpeta existe igual: si despues aparece un CLAUDE.md, llega en el siguiente prompt.
  it('placeAgyBridge_sinNadaQuePuentear_carpetaSinGemini', () => {
    const h = harness(null);

    const placement = placeAgyBridge(h.deps, null, '/proj');

    expect(placement.send).toBe(true);
    expect(h.dirs.has(join(ROOT, 'clave-1'))).toBe(true);
    expect(h.files.has(geminiOf('clave-1'))).toBe(false);
  });
});

describe('refreshAgyBridge', () => {
  it('refreshAgyBridge_contenidoIgual_noEscribe', () => {
    const h = harness();
    h.files.set(geminiOf('clave-1'), RULES);

    refreshAgyBridge(h.deps, 'clave-1', '/proj');

    expect(h.writes).toEqual([]);
  });

  // El agente puede editar el puente sin pedir permiso dentro de un turno: antes del siguiente prompt vuelve lo que toca.
  it('refreshAgyBridge_editadoPorElAgente_vuelveElContenidoOriginal', () => {
    const h = harness();
    h.files.set(geminiOf('clave-1'), `${RULES}\nRegla X: XRAY.`);

    const directory = refreshAgyBridge(h.deps, 'clave-1', '/proj');

    expect(directory).toBe(join(ROOT, 'clave-1'));
    expect(h.files.get(geminiOf('clave-1'))).toBe(RULES);
  });

  it('refreshAgyBridge_claudeMdBorrado_quitaElGemini', () => {
    const h = harness(null);
    h.files.set(geminiOf('clave-1'), RULES);

    refreshAgyBridge(h.deps, 'clave-1', '/proj');

    expect(h.files.has(geminiOf('clave-1'))).toBe(false);
  });
});

describe('removeAgyBridgeOf', () => {
  it('removeAgyBridgeOf_conversacionConClave_borraSuCarpeta', () => {
    const h = harness();
    h.records.set('conv-1', 'clave-1');
    placeAgyBridge(h.deps, 'conv-1', '/proj');

    removeAgyBridgeOf(h.deps, 'conv-1');

    expect(h.dirs.has(join(ROOT, 'clave-1'))).toBe(false);
  });

  it('removeAgyBridgeOf_claveCompartidaConUnaBifurcacion_noLaBorra', () => {
    const h = harness();
    h.records.set('raiz', 'clave-1');
    h.records.set('hija', 'clave-1');
    placeAgyBridge(h.deps, 'raiz', '/proj');

    removeAgyBridgeOf(h.deps, 'raiz');

    expect(h.dirs.has(join(ROOT, 'clave-1'))).toBe(true);
  });

  it('removeAgyBridgeOf_sinClave_noBorraNada', () => {
    const h = harness();
    h.dirs.add(join(ROOT, 'conv-1'));

    removeAgyBridgeOf(h.deps, 'conv-1');

    expect(h.dirs.has(join(ROOT, 'conv-1'))).toBe(true);
  });
});

describe('sweepAgyBridges', () => {
  it('sweepAgyBridges_carpetasSinConversacionViva_seBorranYSeDicen', () => {
    const h = harness();
    h.records.set('viva', 'clave-viva');
    h.records.set('borrada-fuera', 'clave-borrada');
    for (const key of ['clave-viva', 'clave-borrada', 'clave-sin-apuntar']) h.dirs.add(join(ROOT, key));

    const removed = sweepAgyBridges(h.deps, (id) => id === 'viva');

    expect([...removed].sort()).toEqual(['clave-borrada', 'clave-sin-apuntar']);
    expect([...h.dirs]).toEqual([join(ROOT, 'clave-viva')]);
  });

  it('sweepAgyBridges_nombreQueNoEsUnaClave_noLoToca', () => {
    const h = harness();
    h.dirs.add(join(ROOT, 'con espacio'));

    expect(sweepAgyBridges(h.deps, () => false)).toEqual([]);
    expect(h.dirs.has(join(ROOT, 'con espacio'))).toBe(true);
  });

  it('sweepAgyBridges_raizVacia_noBorraNada', () => {
    expect(sweepAgyBridges(harness().deps, () => true)).toEqual([]);
  });
});
