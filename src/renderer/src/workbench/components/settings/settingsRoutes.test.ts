import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslator } from '@shared/i18n/translator';
import type { UiLanguage } from '@shared/i18n/language';
import { SETTINGS_SECTIONS, settingsRoute } from './settingsSections';

const SRC_ROOT = resolve(__dirname, '../../../../..');
const SCANNED_EXTENSION = /\.(ts|tsx|json|mjs)$/;
const EN_CATALOG = 'en.json';

// La cabecera que ya no existe: el diálogo se llama «Ajustes»/«Settings». Las rutas del sistema operativo («Windows:
// Configuración › Privacidad…», «System Settings ›») son de otro programa y no cuentan.
const ROUTE = /(?<!Windows: )(?<!System )\b(Ajustes|Settings|Configuraci[oó]n|Configuration) (›|→|>) (.+)/g;

// Fuera de `src/`, en castellano: la documentación y los nombres y comentarios del arnés de verify:gui.
const REPO_ROOT = resolve(SRC_ROOT, '..');
const DOCS_DIR = join(REPO_ROOT, 'docs', 'arquitectura');
const DOCUMENT_FILES = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md'];

// El nombre de una comprobación (`name: '…'`) con la cabecera vieja del diálogo.
const CHECK_NAME_WITH_OLD_HEAD = /^\s*name: '.*Configuraci[oó]n/;
// «Biblioteca» es el nombre interno del módulo de capacidades: en Ajustes sus skills, plugins y MCP viven en su sección.
// El corte en `»` y en backticks evita leer dos citas distintas de una misma línea como una sola ruta.
const LIBRARY_NAME = 'Biblioteca';
const LIBRARY_AS_SETTINGS_ROUTE = /Ajustes › [^.`«»]*\bBiblioteca\b/;

interface RouteLabels {
  readonly head: string;
  readonly sections: readonly string[];
}

function labelsOf(language: UiLanguage): RouteLabels {
  const t = createTranslator(language);
  return { head: t('settings.dialog.title'), sections: SETTINGS_SECTIONS.map((section) => t(section.nav)) };
}

// Cada ruta «Ajustes › X» de un texto debe empezar por la cabecera del diálogo y por el nombre de una sección real.
// Devuelve las que no (la ruta tal como está escrita). Los segundos niveles («› MCP de Mage») no se miran.
function findInvalidRoutes(text: string, labels: RouteLabels): string[] {
  const invalid: string[] = [];
  for (const match of text.matchAll(ROUTE)) {
    const [route, head, , rest] = match;
    const namesSection = labels.sections.some((section) => rest?.startsWith(section));
    if (head !== labels.head || !namesSection) invalid.push(route);
  }
  return invalid;
}

function listSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listSources(path);
    const scanned = SCANNED_EXTENSION.test(entry.name) && !/\.test\.(ts|tsx|mjs)$/.test(entry.name);
    return scanned ? [path] : [];
  });
}

describe('findInvalidRoutes', () => {
  const es = labelsOf('es');
  const en = labelsOf('en');

  it('findInvalidRoutes_seccionInexistente_laDevuelve', () => {
    expect(findInvalidRoutes('Se guarda en Ajustes › Permisos (para todas).', es)).toEqual(['Ajustes › Permisos (para todas).']);
  });

  it('findInvalidRoutes_cabeceraAntigua_laDevuelve', () => {
    expect(findInvalidRoutes('Se ve en Configuración › Atajos de teclado.', es)).toHaveLength(1);
  });

  it('findInvalidRoutes_seccionRealConSubseccion_noDevuelveNada', () => {
    expect(findInvalidRoutes('Ajustes › MCP y conectores › MCP de Mage.', es)).toEqual([]);
    expect(findInvalidRoutes('Settings › Hooks and permissions.', en)).toEqual([]);
  });

  it('findInvalidRoutes_rutaDelSistemaOperativo_laIgnora', () => {
    expect(findInvalidRoutes('Windows: Configuración › Privacidad y seguridad › Micrófono. macOS: Ajustes del Sistema › Privacidad.', es)).toEqual([]);
    expect(findInvalidRoutes('macOS: System Settings › Privacy & Security › Microphone.', en)).toEqual([]);
  });

  it('findInvalidRoutes_etiquetaDeOtroIdioma_laDevuelve', () => {
    expect(findInvalidRoutes('Settings › Cuentas', en)).toHaveLength(1);
  });
});

describe('textos que nombran una sección de Ajustes', () => {
  it('fuentes_rutasDeAjustes_nombranUnaSeccionQueExiste', () => {
    const labelsByLanguage: Record<UiLanguage, RouteLabels> = { es: labelsOf('es'), en: labelsOf('en') };
    const invalid = listSources(SRC_ROOT).flatMap((path) => {
      const language: UiLanguage = path.endsWith(EN_CATALOG) ? 'en' : 'es';
      const lines = readFileSync(path, 'utf8').split('\n');
      return lines.flatMap((line, index) => findInvalidRoutes(line, labelsByLanguage[language]).map((route) => `${path.slice(SRC_ROOT.length + 1)}:${index + 1} ${route.slice(0, 60)}`));
    });

    expect(invalid).toEqual([]);
  });
});

function findInvalidRoutesInFiles(paths: readonly string[]): string[] {
  const es = labelsOf('es');
  return paths.flatMap((path) => {
    const lines = readFileSync(path, 'utf8').split('\n');
    return lines.flatMap((line, index) => findInvalidRoutes(line, es).map((route) => `${path.slice(REPO_ROOT.length + 1)}:${index + 1} ${route.slice(0, 60)}`));
  });
}

describe('documentación y arnés que nombran una sección de Ajustes', () => {
  it('docs_rutasDeAjustes_nombranUnaSeccionQueExiste', () => {
    const docs = readdirSync(DOCS_DIR).filter((name) => name.endsWith('.md')).map((name) => join(DOCS_DIR, name));
    const guides = DOCUMENT_FILES.map((name) => join(REPO_ROOT, name));

    expect(findInvalidRoutesInFiles([...docs, ...guides])).toEqual([]);
  });

  it('arnesVerifyGui_rutasDeAjustes_nombranUnaSeccionQueExiste', () => {
    expect(findInvalidRoutesInFiles([join(REPO_ROOT, 'scripts', 'verify-gui.mjs')])).toEqual([]);
  });

  it('arnesVerifyGui_nombresDeComprobacion_noLlamanConfiguracionAlDialogo', () => {
    const lines = readFileSync(join(REPO_ROOT, 'scripts', 'verify-gui.mjs'), 'utf8').split('\n');
    const stale = lines.flatMap((line, index) => (CHECK_NAME_WITH_OLD_HEAD.test(line) ? [`${index + 1} ${line.trim().slice(0, 70)}`] : []));

    expect(stale).toEqual([]);
  });

  it('docs_biblioteca_noEsUnaSeccionDeAjustes', () => {
    const es = labelsOf('es');
    const docs = readdirSync(DOCS_DIR).filter((name) => name.endsWith('.md')).map((name) => join(DOCS_DIR, name));
    const named = docs.flatMap((path) => readFileSync(path, 'utf8').split('\n').flatMap((line, index) => (LIBRARY_AS_SETTINGS_ROUTE.test(line) ? [`${path.slice(REPO_ROOT.length + 1)}:${index + 1}`] : [])));

    expect(es.sections).not.toContain(LIBRARY_NAME);
    expect(named).toEqual([]);
  });
});

interface RetiredName {
  readonly pattern: RegExp;
  readonly today: string;
}

// «Configuración» como nombre del diálogo (hoy «Ajustes»). Lo que viene detrás de los usos comunes del sustantivo
// (la configuración compartida, la del sondeo, la del CLI…) y las rutas de otro programa se dejan pasar.
const DIALOG_CALLED_CONFIGURATION = /(?<!Windows: )\bConfiguraci[oó]n\b(?! (?:compartida|común|comun|de la app|de app|del sondeo|del CLI|del módulo|para listar|rápida|›))/;

// Nombres de la interfaz que ya no están en el catálogo de textos, con el de hoy: ni la documentación, ni los comentarios
// de `src/` y de `scripts/`, ni los nombres de comprobación de verify:gui los citan.
const RETIRED_NAMES: readonly RetiredName[] = [
  { pattern: /Comandos de agy/, today: 'el grupo «Gemini (agy)» de Ajustes › Hooks y permisos' },
  { pattern: /Permisos y hooks/, today: 'Hooks y permisos' },
  { pattern: /Conectores y Skills/, today: 'MCP y conectores › Conectores (y Skills, su sección)' },
  { pattern: /Hooks y permisos › Clientes/, today: 'Hooks y permisos › Programas emparejados' },
  { pattern: /Abrir Proveedores y modelos/, today: 'Abrir Ajustes ahora (asistente de bienvenida)' },
  { pattern: /«Mover a…»/, today: 'el menú de mover panel (cabecera «Mover «título»»)' },
  { pattern: /«Traer la base»/, today: 'Traer {base} (lleva el nombre de la rama)' },
  { pattern: /«Compartidos conmigo»/, today: 'Compartido contigo' },
  { pattern: /«Nueva cuenta»/, today: 'Añadir cuenta' },
  { pattern: /«Quitarlas»/, today: 'Quitarlos' },
  { pattern: /«Adjuntar imagen»/, today: 'Adjuntar archivo' },
  { pattern: /«Guardar copia»/, today: 'Guardar una copia…' },
  { pattern: /Plugins y MCP\b/, today: 'Plugins y MCP y conectores (dos secciones)' },
  { pattern: DIALOG_CALLED_CONFIGURATION, today: 'Ajustes' },
];
const SOURCE_FILE = /\.(ts|tsx|mjs|cjs|js)$/;
const DOCUMENT_FILE = /\.md$/;
const CATALOG_DIR = join('shared', 'i18n', 'catalogs');
const CONTEXT_CATALOG = join(SRC_ROOT, CATALOG_DIR, 'context.json');

function listFiles(dir: string, accepts: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' || path.endsWith(CATALOG_DIR) ? [] : listFiles(path, accepts);
    return accepts.test(entry.name) ? [path] : [];
  });
}

function findRetiredNames(paths: readonly string[]): string[] {
  return paths.flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) => RETIRED_NAMES.filter(({ pattern }) => pattern.test(line)).map(({ today }) => `${path.slice(REPO_ROOT.length + 1)}:${index + 1} → ${today}`)),
  );
}

describe('nombres de la interfaz que ya no existen', () => {
  it('retiredNames_patrones_distinguenElNombreDelDialogoDeUnUsoComun', () => {
    expect(DIALOG_CALLED_CONFIGURATION.test('// abre Configuracion y la cierra')).toBe(true);
    expect(DIALOG_CALLED_CONFIGURATION.test('// Configuracion compartida de un lanzamiento')).toBe(false);
    expect(DIALOG_CALLED_CONFIGURATION.test('Windows: Configuración › Privacidad')).toBe(false);
    expect(RETIRED_NAMES.some(({ pattern }) => pattern.test('los «Comandos de agy» guardados'))).toBe(true);
  });

  it('docs_nombresRetirados_noSeCitan', () => {
    const docs = listFiles(join(REPO_ROOT, 'docs'), DOCUMENT_FILE);
    const guides = DOCUMENT_FILES.map((name) => join(REPO_ROOT, name));

    expect(findRetiredNames([...docs, ...guides])).toEqual([]);
  });

  it('src_comentarios_nombresRetirados_noSeCitan', () => {
    const sources = listFiles(SRC_ROOT, SOURCE_FILE).filter((path) => path !== __filename);

    expect(findRetiredNames(sources)).toEqual([]);
  });

  it('scripts_comentariosYNombresDeComprobacion_nombresRetirados_noSeCitan', () => {
    expect(findRetiredNames(listFiles(join(REPO_ROOT, 'scripts'), SOURCE_FILE))).toEqual([]);
  });

  it('contexto_notasParaTraductores_nombresRetirados_noSeCitan', () => {
    const context: Record<string, { description?: string }> = JSON.parse(readFileSync(CONTEXT_CATALOG, 'utf8'));
    const stale = Object.entries(context).flatMap(([key, { description = '' }]) =>
      RETIRED_NAMES.filter(({ pattern }) => pattern.test(description)).map(({ today }) => `${key} → ${today}`),
    );

    expect(stale).toEqual([]);
  });
});

describe('settingsRoute', () => {
  it('settingsRoute_seccionConocida_unaLaCabeceraYElNombreDeLaSeccion', () => {
    expect(settingsRoute(createTranslator('es'), 'hooksPermissions')).toBe('Ajustes › Hooks y permisos');
    expect(settingsRoute(createTranslator('en'), 'accounts')).toBe('Settings › Accounts');
  });
});
