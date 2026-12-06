import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathEquals, realPathOfMaybeMissing, rulePathOf } from './pathUtils';

const missing = (path: string): Error => Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' });

describe('realPathOfMaybeMissing', () => {
  const ROOT = join(process.cwd(), 'raiz');
  const LINK = join(ROOT, 'enlace');
  const TARGET = join(process.cwd(), 'destino');
  // Existen ROOT y el enlace (que apunta a TARGET); lo demás no.
  const realpath = (path: string): string => {
    if (path === ROOT) return ROOT;
    if (path === LINK) return TARGET;
    throw missing(path);
  };

  it('realPathOfMaybeMissing_ficheroNuevoBajoUnEnlace_cuelgaDelDestino', () => {
    expect(realPathOfMaybeMissing(join(LINK, 'nueva', 'a.txt'), realpath)).toBe(join(TARGET, 'nueva', 'a.txt'));
  });

  it('realPathOfMaybeMissing_ficheroNuevoFueraDeEnlaces_laMismaRuta', () => {
    expect(realPathOfMaybeMissing(join(ROOT, 'a.txt'), realpath)).toBe(join(ROOT, 'a.txt'));
  });

  it('realPathOfMaybeMissing_errorQueNoEsNoExiste_seLanza', () => {
    const denied = (): string => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    };
    expect(() => realPathOfMaybeMissing(join(ROOT, 'a.txt'), denied)).toThrow('EACCES');
  });
});

describe('rulePathOf', () => {
  const BASE = join(process.cwd(), 'repo');

  it('rulePathOf_relativa_cuelgaDeLaBaseYSeResuelve', () => {
    expect(rulePathOf('src/a.ts', BASE, (path) => path.toUpperCase())).toBe(join(BASE, 'src', 'a.ts').toUpperCase());
  });

  it('rulePathOf_conPuntoPunto_nullSinResolver', () => {
    let asked = false;
    const result = rulePathOf(`${BASE}/enlace/../a.ts`, BASE, (path) => {
      asked = true;
      return path;
    });
    expect(result).toBeNull();
    expect(asked).toBe(false);
  });

  it('rulePathOf_noSePuedeResolver_null', () => {
    expect(rulePathOf(join(BASE, 'a.ts'), BASE, () => null)).toBeNull();
  });
});

// De pathEquals cuelgan fronteras de seguridad (guardas de cuenta de AccountService y la deteccion de
// junctions de LinkService), asi que se cubren tambien los casos raros de forma de ruta.
describe('pathEquals', () => {
  it('pathEquals_mismaRuta_devuelveTrue', () => {
    expect(pathEquals('/home/u/.claude', '/home/u/.claude')).toBe(true);
  });

  it('pathEquals_rutasDistintas_devuelveFalse', () => {
    expect(pathEquals('/home/u/.claude', '/home/u/.claude-p')).toBe(false);
  });

  it('pathEquals_barraFinal_seIgnora', () => {
    // `normalize` CONSERVA la barra final: sin tratarla, un configDir con barra fallaria las guardas
    // de cuenta y la conversacion no arrancaria ("Ruta de cuenta no valida").
    expect(pathEquals('/home/u/.claude/', '/home/u/.claude')).toBe(true);
    expect(pathEquals('/home/u/.claude', '/home/u/.claude/')).toBe(true);
    expect(pathEquals('/home/u/.claude//', '/home/u/.claude')).toBe(true);
  });

  it('pathEquals_barraFinalEnWindows_seIgnora', () => {
    expect(pathEquals('C:\\Users\\u\\.claude\\', 'C:\\Users\\u\\.claude')).toBe(true);
  });

  it('pathEquals_raizPosix_noSeVaciaAlQuitarLaBarra', () => {
    // Quitarle la barra a "/" dejaria "": la raiz debe seguir comparandose consigo misma y no con nada.
    expect(pathEquals('/', '/')).toBe(true);
    expect(pathEquals('/', '')).toBe(false);
  });

  it('pathEquals_raizWindows_noSeConfundeConLaRutaRelativaALaUnidad', () => {
    // "C:\" (raiz de la unidad) y "C:" (ruta RELATIVA al directorio actual de esa unidad) no son la
    // misma cosa; el recorte de barra final no puede convertir una en la otra.
    expect(pathEquals('C:\\', 'C:\\')).toBe(true);
    expect(pathEquals('C:\\', 'C:')).toBe(false);
  });

  it('pathEquals_mayusculas_soloSeIgnoranEnWindows', () => {
    expect(pathEquals('/Home/U/.Claude', '/home/u/.claude')).toBe(process.platform === 'win32');
  });

  it('pathEquals_segmentosRedundantes_seResuelven', () => {
    expect(pathEquals('/home/u/./.claude', '/home/u/.claude')).toBe(true);
    expect(pathEquals('/home/u/x/../.claude', '/home/u/.claude')).toBe(true);
  });

  it('pathEquals_prefijoQueNoEsSegmentoCompleto_devuelveFalse', () => {
    // Guarda contra el fallo clasico de comparar por prefijo: perfil NO es perfil-old.
    expect(pathEquals('/home/u/.claude/perfil', '/home/u/.claude/perfil-old')).toBe(false);
  });

  it('pathEquals_rutaVaciaContraRutaReal_devuelveFalse', () => {
    expect(pathEquals('', '/home/u/.claude')).toBe(false);
  });

  it('pathEquals_ambasVacias_devuelveTrue', () => {
    // normalize('') es '.', asi que dos vacias siguen siendo iguales entre si (no coincide con nada mas).
    expect(pathEquals('', '')).toBe(true);
  });
});
