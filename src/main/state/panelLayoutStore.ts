import { z } from 'zod';
import {
  PANEL_LAYOUT_VERSION,
  reconcileLayoutWithRegistry,
  type PanelId,
  type PanelLayoutState,
  type PanelPlacement,
} from '@shared/panelLayout';
import { PANEL_LAYOUT_SCHEMA } from '@shared/panelLayoutSchema';
import { writeAtomic, type AtomicWriteDeps } from '../os/atomicFile';

// Persistencia del layout de paneles acoplables en userData/panels-layout.json. Como WorkspaceStore y SettingsStore:
// FS inyectado, lectura tolerante (nunca lanza: ausente o corrupto da `reconcileLayoutWithRegistry(null, registry)`) y
// escritura atomica. El «registro» contra el que se reconcilia es el catalogo real de paneles, que vive en el renderer
// (panelRegistry.ts) porque cada PanelDefinition trae un `render` de React que no puede cruzar a main (un fichero de
// main que importe algo bajo `src/renderer/` rompe `tsc -p tsconfig.node.json`). Por eso `load()` lo recibe como
// parametro (id, defaultAnchor y defaultZone, sin `render`) y main nunca duplica el catalogo.
export interface PanelLayoutStoreDeps extends AtomicWriteDeps {
  readonly filePath: string;
  // Aviso para no silenciar: un panelId persistido que ya no existe en el registro se descarta al reconciliar y el
  // llamador con acceso al LogBus se entera por aqui.
  readonly log: (level: 'warn', message: string) => void;
}

// Esquema laxo para la lectura (envoltura minima): solo descarta basura de otro tipo o sin ninguna forma de `stripes`.
// El detalle de cada zona y panel (ids desconocidos, tamaños invalidos, zonas a medias) lo resuelve
// reconcileLayoutWithRegistry, que ya trata cada campo como `unknown`. Un esquema mas estricto perderia la
// reconciliacion parcial: un fichero con solo `left.a` debe completar el resto desde el registro, no descartarse.
const PANEL_LAYOUT_ENVELOPE_SCHEMA = z.object({
  version: z.number().catch(PANEL_LAYOUT_VERSION),
  stripes: z.record(z.string(), z.unknown()),
  // Sin declararlo, Zod lo descarta al leer y los paneles escondidos reaparecerian en cada arranque.
  hiddenPanelIds: z.unknown().optional(),
});

type PanelLayoutEnvelope = z.infer<typeof PANEL_LAYOUT_ENVELOPE_SCHEMA>;

// El esquema estricto de escritura vive en `@shared/panelLayoutSchema`, de donde `PanelLayoutState` deriva su tipo
// (declararlo aqui otra vez hizo que `splitPx` se perdiera en cada guardado). El estado que llega a `save()` ya paso por
// reconcileLayoutWithRegistry en el renderer: uno mal formado es un error de programacion y lanza con el detalle.

// Ids de panel presentes en una zona cruda (solo hace falta saber si `panelIds` es un array de strings). Nunca lanza.
function panelIdsInZone(rawZone: unknown): readonly PanelId[] {
  if (typeof rawZone !== 'object' || rawZone === null) return [];
  const panelIds = (rawZone as Record<string, unknown>).panelIds;
  if (!Array.isArray(panelIds)) return [];
  return panelIds.filter((id): id is PanelId => typeof id === 'string');
}

// Ids de panel presentes en una stripe cruda (sus dos zonas, 'a' y 'b').
function panelIdsInStripe(rawStripe: unknown): readonly PanelId[] {
  if (typeof rawStripe !== 'object' || rawStripe === null) return [];
  const stripe = rawStripe as Record<string, unknown>;
  return [...panelIdsInZone(stripe.a), ...panelIdsInZone(stripe.b)];
}

// Todos los panelIds de cualquier zona de cualquier stripe del fichero persistido, sin deduplicar (lo hace el llamador).
// Pura: el aviso al LogBus es de quien la invoca (`PanelLayoutStore.load`).
function allPersistedPanelIds(rawStripes: Record<string, unknown>): readonly PanelId[] {
  return Object.values(rawStripes).flatMap(panelIdsInStripe);
}

// Ids persistidos que ya no existen en el registro (panel eliminado en una version posterior): reconcileLayoutWithRegistry
// los descarta en silencio (es pura) y esta funcion permite al store avisar por el LogBus sin duplicar la reconciliacion.
export function findDiscardedPanelIds(rawStripes: Record<string, unknown> | null, registry: readonly PanelPlacement[]): readonly PanelId[] {
  if (rawStripes === null) return [];
  const validIds = new Set(registry.map((p) => p.id));
  const discarded = allPersistedPanelIds(rawStripes).filter((id) => !validIds.has(id));
  return [...new Set(discarded)];
}

export class PanelLayoutStore {
  constructor(private readonly deps: PanelLayoutStoreDeps) {}

  // Lee el fichero persistido y lo reconcilia contra el catalogo actual de paneles (`registry`, enviado por el renderer
  // por IPC). Nunca lanza: fichero ausente, JSON invalido o sin forma de `stripes` da `reconcileLayoutWithRegistry(null,
  // registry)`, que construye el layout desde los valores por defecto del registro.
  load(registry: readonly PanelPlacement[]): PanelLayoutState {
    const envelope = this.readEnvelopeOrNull();
    this.warnAboutDiscardedPanels(envelope, registry);
    return reconcileLayoutWithRegistry(envelope as unknown as PanelLayoutState | null, registry);
  }

  // Guarda de forma atomica; valida la forma completa antes de escribir. El estado que llega ya esta reconciliado.
  save(state: PanelLayoutState): void {
    const result = PANEL_LAYOUT_SCHEMA.safeParse(state);
    if (!result.success) {
      throw new Error(`Layout de paneles invalido al guardar: ${result.error.message}`);
    }
    writeAtomic(this.deps, this.deps.filePath, JSON.stringify(result.data, null, 2));
  }

  private readEnvelopeOrNull(): PanelLayoutEnvelope | null {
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
      return null; // JSON corrupto: igual que «nunca hubo fichero»
    }
    const result = PANEL_LAYOUT_ENVELOPE_SCHEMA.safeParse(parsed);
    return result.success ? result.data : null;
  }

  private warnAboutDiscardedPanels(envelope: PanelLayoutEnvelope | null, registry: readonly PanelPlacement[]): void {
    const discarded = findDiscardedPanelIds(envelope?.stripes ?? null, registry);
    for (const id of discarded) {
      this.deps.log('warn', `panels-layout.json: panel "${id}" ya no existe en el registro de paneles; se descarta al reconciliar`);
    }
  }
}
