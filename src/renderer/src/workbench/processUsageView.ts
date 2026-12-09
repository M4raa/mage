// Lógica PURA de la sección de consumo del panel de Contexto: cuándo se mide y cómo se escribe la CPU.

// Cada cuánto se pide una muestra mientras se ve el panel.
export const PROCESS_USAGE_POLL_MS = 5000;
// Por debajo de esto la CPU lleva un decimal (0,4 %); por encima, entera (12 %).
const CPU_ONE_DECIMAL_BELOW = 10;

export interface ProcessUsageSamplingState {
  readonly mounted: boolean; // la sección está montada: el panel de Contexto se ve
  readonly documentVisible: boolean; // la ventana no está minimizada ni tapada del todo
  readonly sessionId: string | undefined; // la sesión VIVA de la pestaña activa
}

// Solo se mide lo que se ve: sección montada, ventana visible y una sesión viva que medir.
export function shouldSampleProcessUsage(state: ProcessUsageSamplingState): boolean {
  return state.mounted && state.documentVisible && state.sessionId !== undefined && state.sessionId.length > 0;
}

export function cpuFractionDigits(pct: number): 0 | 1 {
  return pct < CPU_ONE_DECIMAL_BELOW ? 1 : 0;
}
