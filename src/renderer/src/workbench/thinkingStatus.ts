// Estado del indicador de «pensando»: palabra cambiante, tiempo transcurrido y detección de inactividad (posible
// cuelgue). Módulo PURO (sin reloj ni DOM): el componente le pasa los ms ya calculados y lo re-renderiza cada
// segundo. Da feedback de que el turno sigue vivo.

const VERB_SEPARATOR = '|';
const KNUTH_MULTIPLIER = 2_654_435_761; // hash multiplicativo: dispersa marcas de tiempo cercanas
const STALL_THRESHOLD_MS = 25_000; // sin actividad del motor -> se avisa de posible cuelgue

export interface ThinkingStatus {
  readonly label: string; // verbo del turno (fijo mientras dura, elegido por la semilla)
  readonly elapsedText: string | null; // "12 s" / "1 m 05 s"; null si no se sabe cuándo empezó el turno
  readonly stalled: boolean; // sin actividad reciente del motor (posible cuelgue)
  readonly sinceActivityText: string; // tiempo desde la ultima actividad (para mostrar cuando stalled)
}

// La lista de verbos de cada idioma vive en el catálogo (`chat.thinking.verbs`) como un solo texto separado por «|».
export function parseSpinnerVerbs(text: string): readonly string[] {
  const verbs = text.split(VERB_SEPARATOR).map((verb) => verb.trim()).filter((verb) => verb.length > 0);
  if (verbs.length === 0) throw new Error(`La lista de verbos del indicador no tiene ninguno: ${JSON.stringify(text)}`);
  return verbs;
}

// Un verbo por turno, estable con la misma semilla (el `turnStart`): no rota, como en el CLI.
export function pickSpinnerVerb(seed: number, verbs: readonly string[]): string {
  if (verbs.length === 0) throw new Error('La lista de verbos del indicador está vacía');
  const index = (Math.imul(Math.trunc(seed), KNUTH_MULTIPLIER) >>> 0) % verbs.length;
  return verbs[index]!;
}

// `elapsedMs` null = sin inicio conocido (pestaña que llegó a mitad de turno): mejor sin cifra que un «0 s» fijo.
export function computeThinkingStatus(elapsedMs: number | null, sinceActivityMs: number, seed: number, verbs: readonly string[]): ThinkingStatus {
  return {
    label: pickSpinnerVerb(seed, verbs),
    elapsedText: elapsedMs === null ? null : formatElapsed(Math.max(0, elapsedMs)),
    stalled: sinceActivityMs >= STALL_THRESHOLD_MS,
    sinceActivityText: formatElapsed(sinceActivityMs),
  };
}

export function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec} s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min} m ${sec.toString().padStart(2, '0')} s`;
}
