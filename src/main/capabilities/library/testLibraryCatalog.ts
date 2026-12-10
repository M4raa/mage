// Catálogo de PRUEBA para verify:gui: el incluido en la app solo trae MCP, y la comprobación del catálogo de Plugins
// necesita una entrada de plugin. Se siembra en un fichero dentro del userData y, como las cuentas de prueba, solo lo lee
// una app sin empaquetar (decideTestLibraryCatalogFile).
import { z } from 'zod';
import { parseLibraryCatalog, type LibraryCatalogEntry } from '../catalog/libraryCatalog';

const seedSchema = z.object({ catalog: z.unknown() });

export function parseTestLibraryCatalog(json: string, source: string): readonly LibraryCatalogEntry[] {
  const result = seedSchema.safeParse(JSON.parse(json));
  if (!result.success) throw new Error(`Catálogo de prueba inválido en ${source}: ${result.error.message}`);
  try {
    return parseLibraryCatalog(result.data.catalog);
  } catch (cause) {
    throw new Error(`Catálogo de prueba inválido en ${source}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}
