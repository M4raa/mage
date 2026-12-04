import type { PersistedWorkspace } from '@shared/state';
import { WORKSPACE_SCHEMA } from '@shared/stateSchema';
import { writeAtomic, type AtomicWriteDeps } from '../os/atomicFile';

// Persistencia del estado del workspace en un JSON bajo userData, con FS inyectado. Lectura tolerante (ausente o
// corrupto da null y arranque limpio: es cache local) y escritura atomica (os/atomicFile.ts). El sufijo unico del
// temporal importa aqui: con un nombre fijo, dos instancias comparten el tmp y el rename de una publica el contenido a
// medias de la otra; el `load()` devuelve null y el usuario pierde todas sus pestañas sin ver un error.
export interface WorkspaceStoreDeps extends AtomicWriteDeps {
  readonly filePath: string;
}

// El esquema (laxo en la frontera: valida forma y tipos e ignora campos extra) vive en `@shared/stateSchema`, de donde
// `PersistedWorkspace` deriva su tipo: declararlo aqui otra vez hizo que cuatro campos se perdieran al cargar y guardar.
// Un estado que no encaja se descarta (null) en vez de propagar datos corruptos al renderer.

export class WorkspaceStore {
  constructor(private readonly deps: WorkspaceStoreDeps) {}

  // Lee el estado persistido; null si no existe, no es JSON válido o no encaja con el esquema.
  load(): PersistedWorkspace | null {
    if (!this.deps.exists(this.deps.filePath)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.deps.readFile(this.deps.filePath));
    } catch (err) {
      // Solo un JSON mal formado justifica caer a los valores por defecto. Un EACCES o EBUSY (antivirus o backup
      // reteniendo el fichero, habitual en Windows) no: el siguiente `save()` sobrescribiria los datos reales.
      if (!(err instanceof SyntaxError)) {
        throw new Error(`No se pudo leer ${this.deps.filePath}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return null; // JSON corrupto: arranque limpio
    }
    const result = WORKSPACE_SCHEMA.safeParse(parsed);
    return result.success ? result.data : null;
  }

  // Guarda el estado de forma atómica; valida antes de escribir y un estado mal formado lanza con el detalle.
  save(state: PersistedWorkspace): void {
    const result = WORKSPACE_SCHEMA.safeParse(state);
    if (!result.success) {
      throw new Error(`Estado de workspace invalido al guardar: ${result.error.message}`);
    }
    writeAtomic(this.deps, this.deps.filePath, JSON.stringify(result.data, null, 2));
  }
}
