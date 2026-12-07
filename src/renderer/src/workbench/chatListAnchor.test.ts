import { describe, expect, it } from 'vitest';
import { FIRST_ITEM_INDEX_BASE, INITIAL_ANCHOR, SETTLE_FRAMES, appendedTailKeys, holdAtMatch, keepRowAfterPrepend, nextListAnchor, pinToBottom, settleAtBottom, watchChatBottom, whenRowsVisible, type FrameApi, type ListAnchor, type ScrollIntentEvent, type SizeObserver, type WatchedScroller, resetAway } from './chatListAnchor';

const keyOf = (s: string): string => s;

describe('nextListAnchor', () => {
  it('nextListAnchor_emptyItems_resetsIndexKeepsGeneration', () => {
    const prev: ListAnchor = { firstIndex: 999_800, firstKey: 'a', generation: 2 };
    expect(nextListAnchor(prev, [], keyOf)).toEqual({ firstIndex: FIRST_ITEM_INDEX_BASE, firstKey: null, generation: 2 });
  });

  it('nextListAnchor_firstRender_takesFirstKey', () => {
    expect(nextListAnchor(INITIAL_ANCHOR, ['a', 'b'], keyOf)).toEqual({ firstIndex: 1_000_000, firstKey: 'a', generation: 0 });
  });

  it('nextListAnchor_sameFirstKey_returnsSameReference', () => {
    const prev: ListAnchor = { firstIndex: 1_000_000, firstKey: 'a', generation: 0 };
    expect(nextListAnchor(prev, ['a', 'b', 'c'], keyOf)).toBe(prev);
  });

  it('nextListAnchor_prepend200_lowersIndexBy200', () => {
    const prev: ListAnchor = { firstIndex: 1_000_000, firstKey: 'a', generation: 0 };
    const items = [...Array.from({ length: 200 }, (_, i) => `p${i}`), 'a', 'b'];
    expect(nextListAnchor(prev, items, keyOf)).toEqual({ firstIndex: 999_800, firstKey: 'p0', generation: 0 });
  });

  it('nextListAnchor_appendOnly_keepsIndex', () => {
    const prev: ListAnchor = { firstIndex: 1_000_000, firstKey: 'a', generation: 0 };
    expect(nextListAnchor(prev, ['a', 'b', 'c', 'd'], keyOf)).toBe(prev);
  });

  it('nextListAnchor_replacedContent_bumpsGeneration', () => {
    const prev: ListAnchor = { firstIndex: 999_800, firstKey: 'a', generation: 3 };
    expect(nextListAnchor(prev, ['x', 'y'], keyOf)).toEqual({ firstIndex: 1_000_000, firstKey: 'x', generation: 4 });
  });

  it('nextListAnchor_prependBeyondZero_bumpsGeneration', () => {
    const prev: ListAnchor = { firstIndex: 1, firstKey: 'a', generation: 0 };
    expect(nextListAnchor(prev, ['p0', 'p1', 'a'], keyOf)).toEqual({ firstIndex: 1_000_000, firstKey: 'p0', generation: 1 });
  });
});

describe('appendedTailKeys', () => {
  it('appendedTailKeys_twoAppended_returnsThem', () => {
    expect(appendedTailKeys({ length: 2, lastKey: 'b' }, ['a', 'b', 'c', 'd'])).toEqual(['c', 'd']);
  });

  it('appendedTailKeys_prepend_returnsNone', () => {
    expect(appendedTailKeys({ length: 2, lastKey: 'b' }, ['p0', 'a', 'b'])).toEqual([]);
  });

  it('appendedTailKeys_firstRender_none', () => {
    expect(appendedTailKeys({ length: 0, lastKey: null }, ['a', 'b'])).toEqual([]);
  });

  it('appendedTailKeys_replaced_none', () => {
    expect(appendedTailKeys({ length: 2, lastKey: 'b' }, ['x', 'y'])).toEqual([]);
  });
});

type Listener = (event: ScrollIntentEvent) => void;
type FakeScroller = WatchedScroller<string> & { listener: (() => void) | null; listeners: Map<string, Listener> };

function fakeScroller(init: { scrollTop: number; scrollHeight: number; clientHeight: number; children?: readonly string[] | null }): FakeScroller {
  const scroller: FakeScroller = {
    scrollTop: init.scrollTop,
    scrollHeight: init.scrollHeight,
    clientHeight: init.clientHeight,
    firstElementChild: init.children === null ? null : { children: init.children ?? [] },
    listener: null,
    listeners: new Map(),
    addEventListener: (type, listener) => {
      scroller.listeners.set(type, listener);
      if (type === 'scroll') scroller.listener = () => listener({});
    },
    removeEventListener: (type) => {
      scroller.listeners.delete(type);
      if (type === 'scroll') scroller.listener = null;
    },
  };
  return scroller;
}

function fakeObserver(): { observed: unknown[]; disconnected: boolean; onResize: (() => void) | null; create: (onResize: () => void) => SizeObserver<string> } {
  const state = {
    observed: [] as unknown[],
    disconnected: false,
    onResize: null as (() => void) | null,
    create: (onResize: () => void): SizeObserver<string> => {
      state.onResize = onResize;
      return {
        observe: (target) => state.observed.push(target),
        disconnect: () => {
          state.disconnected = true;
        },
      };
    },
  };
  return state;
}

describe('keepRowAfterPrepend', () => {
  // Filas por su posición en el contenido: la distancia al borde de arriba de la vista es esa posición menos `scrollTop`.
  function keptScroller(): { scroller: FakeScroller; contentY: Map<string, number>; observer: ReturnType<typeof fakeObserver>; stuck: { current: boolean }; stop: () => void } {
    // Medido (CPU ×4): tras anteponer, la fila de arriba queda a 21 px con scrollTop 21003.
    const scroller = fakeScroller({ scrollTop: 21_003, scrollHeight: 37_077, clientHeight: 611, children: ['header', 'list', 'footer'] });
    const contentY = new Map([['a', 20_800], ['b', 21_024], ['c', 21_253]]);
    const observer = fakeObserver();
    const rows = {
      firstVisibleKey: () => [...contentY].find(([, y]) => y + 200 > scroller.scrollTop)?.[0] ?? null,
      topOf: (key: string) => {
        const y = contentY.get(key);
        return y === undefined ? null : y - scroller.scrollTop;
      },
    };
    const stuck = { current: false };
    const stop = keepRowAfterPrepend(scroller, rows, stuck, observer.create);
    return { scroller, contentY, observer, stuck, stop };
  }

  it('keepRowAfterPrepend_filasDeEncimaEncogenSinScroll_devuelveLaFilaASuSitio', () => {
    // Medido: un fotograma después de anteponer, lo de encima encoge 138 px sin ningún scroll y Virtuoso no compensa.
    const { scroller, contentY, observer } = keptScroller();
    contentY.set('a', 20_662);
    contentY.set('b', 20_886);
    observer.onResize?.();
    expect(observer.observed).toHaveLength(4);
    expect(scroller.scrollTop).toBe(20_865);
  });

  it('keepRowAfterPrepend_filasDeEncimaCrecenSinScroll_devuelveLaFilaASuSitio', () => {
    const { scroller, contentY, observer } = keptScroller();
    contentY.set('b', 21_074);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(21_053);
  });

  it('keepRowAfterPrepend_compensacionDeMasDeVirtuoso_laDeshace', () => {
    // Medido: tras la corrección hacia arriba, Virtuoso vuelve a compensar lo ya corregido (scrollBy -296 por 158 px).
    const { scroller, contentY, observer } = keptScroller();
    contentY.set('b', 20_886);
    observer.onResize?.();
    scroller.listener?.();
    contentY.set('b', 20_728);
    scroller.scrollTop -= 296;
    scroller.listener?.();
    expect(scroller.scrollTop).toBe(20_707);
  });

  it('keepRowAfterPrepend_scrollAjenoSinCambioDeTamano_devuelveLaFila', () => {
    const { scroller } = keptScroller();
    scroller.scrollTop = 21_100;
    scroller.listener?.();
    expect(scroller.scrollTop).toBe(21_003);
  });

  it('keepRowAfterPrepend_pegadoAlFinal_dejaDeCorregir', () => {
    // Enviar un mensaje vuelve a pegar el hilo al final: ese scroll no se deshace.
    const { scroller, contentY, observer, stuck } = keptScroller();
    stuck.current = true;
    scroller.scrollTop = 36_466;
    scroller.listener?.();
    contentY.set('b', 20_886);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(36_466);
    expect(observer.disconnected).toBe(true);
  });

  it('keepRowAfterPrepend_variosCambiosAntesDelScroll_corrigeCadaUno', () => {
    // En el mismo fotograma, antes de que llegue el evento de scroll de la corrección, Virtuoso tampoco compensa.
    const { scroller, contentY, observer } = keptScroller();
    contentY.set('b', 20_886);
    observer.onResize?.();
    contentY.set('b', 20_836);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(20_815);
  });

  it.each([
    ['rueda hacia arriba', 'wheel', { deltaY: -40 }],
    ['rueda hacia abajo', 'wheel', { deltaY: 40 }],
    ['RePág', 'keydown', { key: 'PageUp' }],
    ['Fin', 'keydown', { key: 'End' }],
    ['la barra', 'pointerdown', {}],
  ] as const)('keepRowAfterPrepend_gestoDelUsuario_%s_dejaDeCorregir', (_name, type, event) => {
    const { scroller, contentY, observer } = keptScroller();
    scroller.listeners.get(type)?.(event);
    contentY.set('b', 20_886);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(21_003);
    expect(observer.disconnected).toBe(true);
  });

  it('keepRowAfterPrepend_teclaORuedaQueNoDesplazan_siguenCorrigiendo', () => {
    const { scroller, contentY, observer } = keptScroller();
    scroller.listeners.get('keydown')?.({ key: 'a' });
    scroller.listeners.get('wheel')?.({ deltaY: 0 });
    contentY.set('b', 20_886);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(20_865);
  });

  it('keepRowAfterPrepend_filaYaDesmontada_noMueveNada', () => {
    const { scroller, contentY, observer } = keptScroller();
    contentY.delete('b');
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(21_003);
  });

  it('keepRowAfterPrepend_sinFilas_noMueveNada', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 0, clientHeight: 611 });
    const observer = fakeObserver();
    keepRowAfterPrepend(scroller, { firstVisibleKey: () => null, topOf: () => null }, { current: false }, observer.create);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(0);
  });

  it('keepRowAfterPrepend_diferenciaDeSubpixel_noMueve', () => {
    const { scroller, contentY, observer } = keptScroller();
    contentY.set('b', 21_023.7);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(21_003);
  });

  it('keepRowAfterPrepend_desmontar_quitaListenersYObservador', () => {
    const { scroller, observer, stop } = keptScroller();
    stop();
    expect(scroller.listeners.size).toBe(0);
    expect(observer.disconnected).toBe(true);
  });
});

describe('holdAtMatch', () => {
  function heldScroller(row: number | null = 14): { scroller: FakeScroller; held: { current: number | null }; reveals: number[]; releases: number[]; observer: ReturnType<typeof fakeObserver> } {
    const scroller = fakeScroller({ scrollTop: 4368, scrollHeight: 1_870_928, clientHeight: 611, children: ['header', 'list', 'footer'] });
    const held = { current: row };
    const reveals: number[] = [];
    const releases: number[] = [];
    const observer = fakeObserver();
    holdAtMatch(scroller, held, { reveal: (target) => reveals.push(target), released: () => releases.push(1) }, observer.create);
    return { scroller, held, reveals, releases, observer };
  }

  it('holdAtMatch_filasDeEncimaCrecenSinScroll_vuelveALaCoincidencia', () => {
    // Medido con la CPU ×2: tras el salto, las filas de encima se miden más altas y la coincidencia sale de la vista sin
    // que haya ningún scroll.
    const { held, reveals, observer } = heldScroller();
    observer.onResize?.();
    expect(observer.observed).toHaveLength(4);
    expect(reveals).toEqual([14]);
    expect(held.current).toBe(14);
  });

  it('holdAtMatch_cambioDeTamanoSinSalto_noMueveNada', () => {
    const { reveals, observer } = heldScroller(null);
    observer.onResize?.();
    expect(reveals).toEqual([]);
  });

  it('holdAtMatch_scrollSinGestoTrasElSalto_vuelveALaCoincidencia', () => {
    // Virtuoso compensando las filas antepuestas (o el pegado al final de la apertura) DESPUÉS del salto: no es el usuario.
    const { scroller, held, reveals } = heldScroller();
    scroller.scrollTop = 1_870_317;
    scroller.listener?.();
    expect(reveals).toEqual([14]);
    expect(held.current).toBe(14);
  });

  it('holdAtMatch_variosScrollsAjenos_vuelveCadaVez', () => {
    const { scroller, reveals } = heldScroller();
    scroller.listener?.();
    scroller.listener?.();
    expect(reveals).toEqual([14, 14]);
  });

  it('holdAtMatch_sinSalto_noMueveNada', () => {
    // Abrir sin ir a una coincidencia: el hilo sigue el final como siempre.
    const { scroller, reveals } = heldScroller(null);
    scroller.listener?.();
    expect(reveals).toEqual([]);
  });

  it('holdAtMatch_saltoFijadoDespuesDeMontar_valeEnElSiguienteScroll', () => {
    const { scroller, held, reveals } = heldScroller(null);
    held.current = 0;
    scroller.listener?.();
    expect(reveals).toEqual([0]);
  });

  it.each([
    ['rueda hacia arriba', 'wheel', { deltaY: -40 }],
    ['rueda hacia abajo', 'wheel', { deltaY: 40 }],
    ['RePág', 'keydown', { key: 'PageUp' }],
    ['Fin', 'keydown', { key: 'End' }],
    ['la barra', 'pointerdown', {}],
  ] as const)('holdAtMatch_gestoDelUsuario_%s_sueltaAvisaYNoVuelve', (_name, type, event) => {
    const { scroller, held, reveals, releases } = heldScroller();
    scroller.listeners.get(type)?.(event);
    scroller.listener?.();
    expect(held.current).toBeNull();
    expect(reveals).toEqual([]);
    expect(releases).toEqual([1]);
  });

  it('holdAtMatch_gestoSinIntencion_noAvisa', () => {
    const { scroller, releases } = heldScroller(null);
    scroller.listeners.get('wheel')?.({ deltaY: -40 });
    expect(releases).toEqual([]);
  });

  it('holdAtMatch_teclaORuedaQueNoDesplazan_noSueltan', () => {
    const { scroller, held, reveals, releases } = heldScroller();
    scroller.listeners.get('keydown')?.({ key: 'a' });
    scroller.listeners.get('keydown')?.({});
    scroller.listeners.get('wheel')?.({ deltaY: 0 });
    scroller.listener?.();
    expect(held.current).toBe(14);
    expect(reveals).toEqual([14]);
    expect(releases).toEqual([]);
  });

  it('holdAtMatch_desmontar_quitaListenersYObservador', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 500 });
    const observer = fakeObserver();
    const stop = holdAtMatch(scroller, { current: 3 }, { reveal: () => undefined, released: () => undefined }, observer.create);
    stop();
    expect(scroller.listeners.size).toBe(0);
    expect(observer.disconnected).toBe(true);
  });
});

describe('watchChatBottom', () => {
  it('watchChatBottom_resizeWhileStuck_pinsToRealBottom', () => {
    const scroller = fakeScroller({ scrollTop: 100, scrollHeight: 1000, clientHeight: 500 });
    const observer = fakeObserver();
    watchChatBottom(scroller, { current: true }, observer.create);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(500);
  });

  it('watchChatBottom_resizeWhileNotStuck_leavesScroll', () => {
    const scroller = fakeScroller({ scrollTop: 100, scrollHeight: 1000, clientHeight: 500 });
    const observer = fakeObserver();
    watchChatBottom(scroller, { current: false }, observer.create);
    observer.onResize?.();
    expect(scroller.scrollTop).toBe(100);
  });

  it('watchChatBottom_scrollLejosSinGesto_siguePegado', () => {
    // Virtuoso corrigiendo `scrollTop` al remontar la lista (volver a un chat): no es el usuario.
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_arrastrarLaBarraHaciaArriba_despega', () => {
    const scroller = fakeScroller({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listeners.get('pointerdown')?.({});
    scroller.scrollTop = 100;
    scroller.listener?.();
    expect(stuck.current).toBe(false);
    expect(scroller.scrollTop).toBe(100);
  });

  it('watchChatBottom_soltarLaBarraYScrollAjeno_noDespega', () => {
    const scroller = fakeScroller({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listeners.get('pointerdown')?.({});
    scroller.listeners.get('pointerup')?.({});
    scroller.scrollTop = 100;
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_scrollWithinMargin_sticks', () => {
    const scroller = fakeScroller({ scrollTop: 430, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: false };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_scrollAtExactMargin_sticks', () => {
    const scroller = fakeScroller({ scrollTop: 420, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: false };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_observesScrollerAndViewportChildren', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 500, children: ['cabecera', 'lista', 'pie'] });
    const observer = fakeObserver();
    watchChatBottom(scroller, { current: true }, observer.create);
    expect(observer.observed).toEqual([scroller, 'cabecera', 'lista', 'pie']);
  });

  it('watchChatBottom_noViewport_observesOnlyScroller', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 500, children: null });
    const observer = fakeObserver();
    watchChatBottom(scroller, { current: true }, observer.create);
    expect(observer.observed).toEqual([scroller]);
  });

  it('watchChatBottom_ruedaHaciaArribaDentroDelMargen_despegaYNoRepega', () => {
    const scroller = fakeScroller({ scrollTop: 480, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    const observer = fakeObserver();
    watchChatBottom(scroller, stuck, observer.create);
    scroller.listeners.get('wheel')?.({ deltaY: -40 });
    scroller.scrollTop = 460;
    scroller.listener?.();
    observer.onResize?.();
    expect(stuck.current).toBe(false);
    expect(scroller.scrollTop).toBe(460);
  });

  it('watchChatBottom_trasSubirLlegaAlFinal_vuelveAPegar', () => {
    const scroller = fakeScroller({ scrollTop: 400, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listeners.get('keydown')?.({ key: 'PageUp' });
    scroller.scrollTop = 470;
    scroller.listener?.();
    expect(stuck.current).toBe(false);
    scroller.listeners.get('wheel')?.({ deltaY: 40 });
    scroller.scrollTop = 500;
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  // MEDIDO en verify:gui: Virtuoso emite un scroll al final (distancia 0) al medir el texto que llega, sin que el
  // usuario haya hecho nada. Eso no puede reenganchar.
  it('watchChatBottom_trasSubirUnScrollAlFinalSinGesto_noVuelveAPegar', () => {
    const scroller = fakeScroller({ scrollTop: 460, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listeners.get('wheel')?.({ deltaY: -40 });
    scroller.scrollTop = 500;
    scroller.listener?.();
    expect(stuck.current).toBe(false);
  });

  it('watchChatBottom_resetAwayTrasEnviar_vuelveAPegarConElSiguienteScroll', () => {
    const scroller = fakeScroller({ scrollTop: 400, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    const state = { away: false, downIntent: false };
    watchChatBottom(scroller, stuck, fakeObserver().create, state);
    scroller.listeners.get('wheel')?.({ deltaY: -40 });
    resetAway(state);
    scroller.scrollTop = 500;
    scroller.listener?.();
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_ruedaHaciaAbajoOTeclaAjena_noDespega', () => {
    const scroller = fakeScroller({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 });
    const stuck = { current: true };
    watchChatBottom(scroller, stuck, fakeObserver().create);
    scroller.listeners.get('wheel')?.({ deltaY: 40 });
    scroller.listeners.get('keydown')?.({ key: 'a' });
    expect(stuck.current).toBe(true);
  });

  it('watchChatBottom_dispose_disconnectsAndRemovesListener', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 500 });
    const observer = fakeObserver();
    const dispose = watchChatBottom(scroller, { current: true }, observer.create);
    dispose();
    expect(observer.disconnected).toBe(true);
    expect(scroller.listener).toBeNull();
    expect(scroller.listeners.size).toBe(0);
  });
});

describe('pinToBottom', () => {
  it('pinToBottom_contentShorterThanView_staysAtZero', () => {
    const scroller = { scrollTop: 0, scrollHeight: 300, clientHeight: 500 };
    pinToBottom(scroller);
    expect(scroller.scrollTop).toBe(0);
  });
});

function fakeFrames(): { requested: number; run: () => void; pendingCount: () => number; api: FrameApi } {
  const queue: { id: number; callback: () => void }[] = [];
  const state = {
    requested: 0,
    run: (): void => {
      queue.shift()?.callback();
    },
    pendingCount: (): number => queue.length,
    api: {
      request: (callback: () => void): number => {
        state.requested += 1;
        queue.push({ id: state.requested, callback });
        return state.requested;
      },
      cancel: (id: number): void => {
        const at = queue.findIndex((entry) => entry.id === id);
        if (at >= 0) queue.splice(at, 1);
      },
    },
  };
  return state;
}

function drain(frames: { run: () => void; pendingCount: () => number }): void {
  while (frames.pendingCount() > 0) frames.run();
}

describe('whenRowsVisible', () => {
  it('whenRowsVisible_visiblesAlTercerFotograma_avisaUnaVezEnEse', () => {
    // Medido: Virtuoso deja la lista oculta unos fotogramas tras montar las filas, hasta colocarla en el final.
    const frames = fakeFrames();
    let visibles = false;
    const avisos: number[] = [];
    whenRowsVisible(() => visibles, () => avisos.push(frames.requested), frames.api, 10);
    frames.run();
    frames.run();
    visibles = true;
    frames.run();
    frames.run();
    expect(avisos).toEqual([3]);
    expect(frames.pendingCount()).toBe(0);
  });

  it('whenRowsVisible_yaVisibles_avisaEnElPrimerFotogramaNoAntes', () => {
    const frames = fakeFrames();
    const avisos: string[] = [];
    whenRowsVisible(() => true, () => avisos.push('ya'), frames.api, 10);
    expect(avisos).toEqual([]);
    frames.run();
    expect(avisos).toEqual(['ya']);
  });

  it('whenRowsVisible_nuncaVisibles_dejaDeMirarSinAvisar', () => {
    const frames = fakeFrames();
    const avisos: string[] = [];
    whenRowsVisible(() => false, () => avisos.push('no'), frames.api, 3);
    for (let i = 0; i < 5; i += 1) frames.run();
    expect(avisos).toEqual([]);
    expect(frames.requested).toBe(3);
    expect(frames.pendingCount()).toBe(0);
  });

  it('whenRowsVisible_cancelado_noAvisa', () => {
    const frames = fakeFrames();
    const avisos: string[] = [];
    const cancel = whenRowsVisible(() => true, () => avisos.push('no'), frames.api, 10);
    cancel();
    frames.run();
    expect(avisos).toEqual([]);
    expect(frames.pendingCount()).toBe(0);
  });

  it.each([0, -1, 1.5, Number.NaN])('whenRowsVisible_fotogramas%s_lanzaConElValor', (fotogramas) => {
    expect(() => whenRowsVisible(() => true, () => undefined, fakeFrames().api, fotogramas)).toThrow(String(fotogramas));
  });
});

describe('settleAtBottom', () => {
  it('settleAtBottom_stuckYDespegado_pegaEnElSiguienteFrame', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    settleAtBottom(scroller, { current: true }, frames.api);
    frames.run();
    expect(scroller.scrollTop).toBe(800);
  });

  it('settleAtBottom_virtuosoLoMueveDespues_vuelveAPegar', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    settleAtBottom(scroller, { current: true }, frames.api);
    frames.run();
    scroller.scrollTop = 790;
    frames.run();
    expect(scroller.scrollTop).toBe(800);
  });

  it('settleAtBottom_noPegado_noTocaYNoPideMas', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    settleAtBottom(scroller, { current: false }, frames.api);
    frames.run();
    expect(scroller.scrollTop).toBe(0);
    expect(frames.requested).toBe(1);
  });

  it('settleAtBottom_trasLosFrames_para', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    settleAtBottom(scroller, { current: true }, frames.api, 3);
    drain(frames);
    expect(frames.requested).toBe(4);
  });

  it('settleAtBottom_cancelar_noEjecutaMas', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    const cancel = settleAtBottom(scroller, { current: true }, frames.api);
    cancel();
    frames.run();
    expect(scroller.scrollTop).toBe(0);
  });

  it('settleAtBottom_framesNegativo_lanzaConElValor', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    expect(() => settleAtBottom(scroller, { current: true }, fakeFrames().api, -1)).toThrow('-1');
  });

  it('settleAtBottom_porDefecto_usaSettleFrames', () => {
    const scroller = fakeScroller({ scrollTop: 0, scrollHeight: 1000, clientHeight: 200 });
    const frames = fakeFrames();
    settleAtBottom(scroller, { current: true }, frames.api);
    drain(frames);
    expect(frames.requested).toBe(SETTLE_FRAMES + 1);
  });
});
