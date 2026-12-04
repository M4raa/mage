import { describe, expect, it } from 'vitest';
import esCatalog from './catalogs/es.json';
import enCatalog from './catalogs/en.json';

const es = esCatalog as Readonly<Record<string, string>>;
const en = enCatalog as Readonly<Record<string, string>>;
const FOLDER_PICKER_KEYS = ['chat.project.pick', 'chat.project.pickAria'] as const;

// El botón abre el diálogo de carpetas del sistema: una carpeta no mete la conversación en ningún proyecto, así que su
// rótulo no puede hablar de proyectos (los proyectos se eligen en su propia columna).
describe('rótulo del botón del diálogo de carpetas', () => {
  it('catalogo_botonDelDialogoDeCarpetas_nombraLaCarpetaYNoElProyecto', () => {
    for (const key of FOLDER_PICKER_KEYS) {
      expect(es[key], key).toMatch(/carpeta/i);
      expect(es[key], key).not.toMatch(/proyecto/i);
      expect(en[key], key).toMatch(/folder/i);
      expect(en[key], key).not.toMatch(/project/i);
    }
  });
});
