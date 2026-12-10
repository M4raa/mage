// Catálogo de PRUEBA para verify:gui: el incluido en la app solo trae MCP enlazados, y la comprobación de instalar y
// quitar una skill necesita una entrada copiada. Se siembra en un fichero dentro del userData y, como las cuentas de
// prueba, solo lo lee una app sin empaquetar (decideTestLibraryCatalogFile).
import { z } from 'zod';
import { parseLibraryCatalog, type LibraryCatalogEntry } from '../catalog/libraryCatalog';

const seedSchema = z.object({
  catalog: z.unknown(),
  // id de la entrada → relPath → texto del fichero.
  contents: z.record(z.string(), z.record(z.string(), z.string())),
});

export interface TestLibraryCatalog {
  readonly entries: readonly LibraryCatalogEntry[];
  readonly contentsOf: (entry: LibraryCatalogEntry) => ReadonlyMap<string, Buffer>;
}

export function parseTestLibraryCatalog(json: string, source: string): TestLibraryCatalog {
  const result = seedSchema.safeParse(JSON.parse(json));
  if (!result.success) throw new Error(`Catálogo de prueba inválido en ${source}: ${result.error.message}`);
  const { catalog, contents } = result.data;
  return {
    entries: parseLibraryCatalog(catalog),
    contentsOf: (entry) => {
      const files = contents[entry.id];
      if (files === undefined) throw new Error(`El catálogo de prueba no trae contenido para ${entry.id}`);
      return new Map(Object.entries(files).map(([relPath, text]) => [relPath, Buffer.from(text, 'utf8')]));
    },
  };
}
