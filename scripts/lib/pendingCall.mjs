// Una llamada cuyo resultado se espera DESPUÉS de otros pasos (p. ej. `host.pair`: la promesa nace al pedir el
// emparejamiento y solo se espera tras pulsar «Autorizar» en la ventana). Mientras tanto nadie la escucha: si el host la
// rechaza en ese hueco (un Escape o un clic fuera del diálogo bajo carga), Node la da por no capturada y tumba el
// proceso entero del verificador en vez de poner rojo a su comprobación. Aquí se escucha desde el primer instante y el
// resultado se entrega, o se lanza, cuando llega su turno.

// Devuelve `[valor de pending, resultado de during]`. Si `pending` rechaza, el error se lanza aquí, dentro de la
// comprobación que lo creó. Si falla `during`, su error manda; si `pending` ya había rechazado, el mensaje lo dice.
export async function runWhilePending(pending, during) {
  const settled = pending.then((value) => ({ value }), (error) => ({ error }));
  let duringResult;
  try {
    duringResult = await during();
  } catch (cause) {
    const early = await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 0))]);
    if (early?.error === undefined) throw cause;
    throw new Error(`${cause.message} (la llamada pendiente ya había fallado: ${early.error.message})`, { cause });
  }
  const outcome = await settled;
  if (outcome.error !== undefined) throw outcome.error;
  return [outcome.value, duringResult];
}
