import type { QueuedMessage } from './coordination';

// Cola de mensajes de Mage: con un turno en marcha el mensaje espera y sale como turno propio cuando el turno
// acaba, uno por turno y en orden. La decide main (la coordinación de sesiones); aquí solo está la forma de la cola.

export function enqueueMessage(queue: readonly QueuedMessage[], message: QueuedMessage): readonly QueuedMessage[] {
  if (message.id.length === 0) throw new Error(`Mensaje en cola sin id: ${JSON.stringify(message.text.slice(0, 40))}`);
  return [...queue, message];
}

// El primero sale; el resto espera al turno siguiente.
export function takeNextMessage(queue: readonly QueuedMessage[]): { readonly next: QueuedMessage | null; readonly rest: readonly QueuedMessage[] } {
  const [next, ...rest] = queue;
  return { next: next ?? null, rest };
}

export function removeQueuedMessage(queue: readonly QueuedMessage[], id: string): readonly QueuedMessage[] {
  return queue.filter((message) => message.id !== id);
}

// Cambia un mensaje por su id sin moverlo (la cola se edita y se cancela, no se reordena).
export function updateQueuedMessage(queue: readonly QueuedMessage[], message: QueuedMessage): readonly QueuedMessage[] {
  return queue.map((queued) => (queued.id === message.id ? message : queued));
}
