import { describe, expect, it } from 'vitest';
import { CLOSE_AFTER_DONE_MS } from './delegatedCloser';
import { REQUEST, assistant, result, running, subsessionWorld } from './subsessionWithoutCreator.harness';

type World = ReturnType<typeof subsessionWorld>;

// Con la creadora cerrada, la subsesión: (a) trabajando, (b) terminada después, sin resultado leído, (c) esperando la
// respuesta de `mage_ask_creator` y (d) retirada (cerrada sola tras acabar).
const CASES: Record<string, (w: World) => void> = {
  trabajando: (w) => { w.emit(w.subsession, running); w.closeCreator(); },
  terminadaSinLeer: (w) => { w.emit(w.subsession, running); w.closeCreator(); w.emit(w.subsession, assistant('hecho'), result); },
  esperandoACreadora: (w) => {
    w.emit(w.subsession, running);
    void w.portFor(w.subsession).askCreator({ requestId: REQUEST, text: '¿sigo?' });
    w.emit(w.subsession, assistant('pregunto'), result);
    w.closeCreator();
  },
  retirada: (w) => {
    w.emit(w.subsession, running, assistant('hecho'), result);
    w.advance(CLOSE_AFTER_DONE_MS);
    w.fireTimers();
    w.closeCreator();
  },
};

// Lo que puede hacer el usuario o la cadena con ella. Escribirle va a la sesión viva; a una retirada se escribe
// reabriéndola desde su pestaña o el lateral (alta de sesión con `resumeSessionId`).
const OPERATIONS: Record<string, (w: World) => unknown> = {
  usuarioEscribe: (w) => (w.coordinator.ownerOf(w.subsession) === undefined
    ? w.create({ resumeSessionId: w.subsession })
    : w.coordinator.send({ sessionId: w.subsession, text: 'hola' }).status),
  askCreator: (w) => w.portFor(w.subsession).askCreator({ requestId: REQUEST, text: '¿y ahora?' }).then((out) => out.receipt),
  antepasadaMageSend: (w) => w.portFor(w.ancestor).send({ requestId: REQUEST, conversationId: w.subsession, text: 'sigue', mode: 'queue' }).then((out) => out.receipt),
};

async function attempt(prepare: (w: World) => void, operation: (w: World) => unknown): Promise<string> {
  const w = subsessionWorld();
  prepare(w);
  try {
    return String(await operation(w));
  } catch (error) {
    return `lanza: ${error instanceof Error ? error.message : String(error)}`;
  }
}

describe('subsesión con la creadora cerrada', () => {
  it('matriz_creadoraCerrada_ningunaOperacionFalla', async () => {
    const outcomes: Record<string, Record<string, string>> = {};
    for (const [name, prepare] of Object.entries(CASES)) {
      outcomes[name] = {};
      for (const [op, run] of Object.entries(OPERATIONS)) outcomes[name][op] = await attempt(prepare, run);
    }

    expect(outcomes).toEqual({
      trabajando: { usuarioEscribe: 'queued', askCreator: 'to_user', antepasadaMageSend: 'queued' },
      terminadaSinLeer: { usuarioEscribe: 'accepted', askCreator: 'to_user', antepasadaMageSend: 'accepted' },
      esperandoACreadora: { usuarioEscribe: 'accepted', askCreator: 'to_user', antepasadaMageSend: 'accepted' },
      retirada: { usuarioEscribe: 's3', askCreator: 'to_user', antepasadaMageSend: 'accepted' },
    });
  });

  it('askCreator_creadoraCerrada_preguntaAlUsuario', async () => {
    const w = subsessionWorld();
    w.emit(w.subsession, running);
    w.closeCreator();

    const out = await w.portFor(w.subsession).askCreator({ requestId: REQUEST, text: '¿borro la rama?' });
    w.emit(w.subsession, assistant('Te pregunto a ti'), result);

    expect(out).toEqual({ receipt: 'to_user' });
    expect(w.log.get(w.subsession)?.state).toBe('waiting_answer');
    expect(w.log.messagesAfter(w.subsession, 0).filter((m) => m.role === 'question').map((m) => m.text)).toEqual(['¿borro la rama?']);
    const waiting = w.tabOf.get(w.subsession)!.flatMap((p) => (p.event.kind === 'delegation_waiting' ? [p.event.waiting] : []));
    expect(waiting).toEqual([true]);
    // Esperando al usuario no se cierra sola: el plazo no se arma.
    expect(w.timers.filter((t) => !t.cancelled && t.ms === CLOSE_AFTER_DONE_MS)).toEqual([]);
  });

  it('askCreator_creadoraCerradaYElUsuarioContesta_dejaDeEsperar', async () => {
    const w = subsessionWorld();
    w.emit(w.subsession, running);
    w.closeCreator();
    await w.portFor(w.subsession).askCreator({ requestId: REQUEST, text: '¿borro la rama?' });
    w.emit(w.subsession, assistant('Te pregunto a ti'), result);

    w.coordinator.send({ sessionId: w.subsession, text: 'Sí, bórrala' });
    w.emit(w.subsession, running, assistant('Borrada'), result);

    const waiting = w.tabOf.get(w.subsession)!.flatMap((p) => (p.event.kind === 'delegation_waiting' ? [p.event.waiting] : []));
    expect(waiting).toEqual([true, false]);
    expect(w.log.get(w.subsession)?.state).toBe('done');
  });

  it('turnDone_creadoraCerradaOnDoneClose_seCierraTrasElPlazo', () => {
    const w = subsessionWorld();
    w.emit(w.subsession, running);
    w.closeCreator();
    w.emit(w.subsession, assistant('hecho'), result);

    w.advance(CLOSE_AFTER_DONE_MS);
    w.fireTimers();

    expect(w.coordinator.ownerOf(w.subsession)).toBeUndefined();
    expect(w.log.get(w.subsession)).toMatchObject({ closed: true, retired: true, state: 'done' });
    expect(w.tabOf.get(w.subsession)!.map((p) => p.event.kind)).toContain('closed_by_mage');
  });

  it('reabrirRetirada_creadoraCerrada_abreComoConversacionNormal', () => {
    const w = subsessionWorld();
    CASES.retirada!(w);

    const reopened = w.create({ resumeSessionId: w.subsession });
    const sent = w.coordinator.send({ sessionId: reopened, text: 'una cosa más' });

    expect(reopened).toBe(w.subsession);
    expect(sent.status).toBe('accepted');
  });
});
