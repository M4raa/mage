import { MIN_CONTENT_QUERY_LENGTH, type ContentSearchEvent, type ContentSearchParams } from '@shared/conversationSearch';
import type { ContentSearchRun, ContentSearchSummary } from './conversationContentIndex';

// Una búsqueda por contenido en marcha: empuja sus resultados al renderer que la pidió y cede a la siguiente. Solo hay una
// activa: escribir otra letra en el buscador deja sin objeto lo que quedaba de la anterior.
export class ContentSearchService {
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly index: { search(run: ContentSearchRun): Promise<ContentSearchSummary> },
    private readonly log: (level: 'warn', message: string, data: Record<string, unknown>) => void,
  ) {}

  // Devuelve en cuanto arranca: los resultados llegan por `emit`, que devuelve false si quien escucha ya no está.
  start(params: ContentSearchParams, emit: (event: ContentSearchEvent) => boolean): void {
    if (params.query.trim().length < MIN_CONTENT_QUERY_LENGTH) {
      throw new Error(`Consulta demasiado corta para buscar en el contenido (mínimo ${MIN_CONTENT_QUERY_LENGTH} caracteres): ${JSON.stringify(params.query)}`);
    }
    this.abortAll();
    const controller = new AbortController();
    this.active.set(params.searchId, controller);
    void this.run(params, controller, emit);
  }

  cancel(searchId: string): void {
    this.active.get(searchId)?.abort();
    this.active.delete(searchId);
  }

  private abortAll(): void {
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
  }

  private async run(params: ContentSearchParams, controller: AbortController, emit: (event: ContentSearchEvent) => boolean): Promise<void> {
    const { searchId } = params;
    const send = (event: ContentSearchEvent): void => {
      if (controller.signal.aborted) return;
      if (!emit(event)) controller.abort();
    };
    let unreadable = 0;
    try {
      const summary = await this.index.search({
        query: params.query,
        targets: params.targets,
        signal: controller.signal,
        onHits: (hits) => send({ searchId, hits, done: false, unreadable: 0 }),
      });
      unreadable = summary.unreadable;
    } catch (error) {
      this.log('warn', 'Falló la búsqueda por contenido', { searchId, error: error instanceof Error ? error.message : String(error) });
    } finally {
      send({ searchId, hits: [], done: true, unreadable });
      if (this.active.get(searchId) === controller) this.active.delete(searchId);
    }
  }
}
