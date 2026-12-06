// Juicio de «Chat: una conversación grande se abre por el final y carga el resto al subir sin saltar». Ver
// docs/arquitectura/verificacion.md#conversación-grande.

// Cuántas veces el primer pintado de una conversación del tamaño de su cola puede tardar la grande.
export const LARGE_CONVERSATION_PAINT_RATIO_MAX = 2;
// Lo que puede moverse la fila de arriba al anteponer un tramo (subpíxeles de las alturas medidas).
export const LARGE_CONVERSATION_JUMP_TOLERANCE_PX = 2;

// `apertura`: primer pintado de la grande (ms y bloques en ese fotograma) y bloques ya entera. `referenciasMs`: primeros
// pintados, en la MISMA ejecución, de una conversación del tamaño de la cola, que pagan la misma carga de la máquina.
// `subida`: lo que mide subir hasta cargar otro tramo. Devuelve `ok` y, si no, los motivos.
export function judgeLargeConversation({ apertura, referenciasMs, subida }) {
  if (!Array.isArray(referenciasMs) || referenciasMs.length === 0 || !referenciasMs.every((ms) => Number.isFinite(ms) && ms > 0)) {
    throw new Error(`referenciasMs no válidas: ${JSON.stringify(referenciasMs)}`);
  }
  const referencia = Math.max(...referenciasMs);
  const motivos = [];
  if (apertura.filasMontadas <= 0) motivos.push('sin filas montadas');
  if (apertura.bloquesAlPintar >= apertura.bloquesEntera) motivos.push('pinta con la conversación entera');
  if (apertura.msPrimerPintado > referencia * LARGE_CONVERSATION_PAINT_RATIO_MAX) {
    motivos.push(`primer pintado ${apertura.msPrimerPintado} ms > ${LARGE_CONVERSATION_PAINT_RATIO_MAX} × ${referencia} ms`);
  }
  motivos.push(...scrollUpProblems(subida));
  return { ok: motivos.length === 0, motivos };
}

function scrollUpProblems({ cargoMas, saltoPx, sesion }) {
  const motivos = [];
  if (!cargoMas) motivos.push('subir no carga más');
  if (saltoPx === null) motivos.push('salto sin medir');
  else if (Math.abs(saltoPx) > LARGE_CONVERSATION_JUMP_TOLERANCE_PX) motivos.push(`salto ${saltoPx} px`);
  if (sesion !== null) motivos.push('la pestaña tiene sesión viva');
  return motivos;
}
