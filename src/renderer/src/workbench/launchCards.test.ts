import { describe, expect, it } from 'vitest';
import { EFFORT_LEVELS } from '@shared/ipc';
import type { LaunchOutcome } from '@shared/events';
import { DEFAULT_CHOICE, applyLaunchEvent, effortAfterModelChange, effortOptionsOf, launchCardPhase, launchParamsOf, modelOptionsOf, openableConversationOf, patchLaunchCard } from './launchCards';
import type { LaunchCards, LaunchEvent } from './launchCards';

const LAUNCH: LaunchEvent = {
  kind: 'delegation_launch', childId: 'pend-1', title: 'Hija', provider: 'claude', accountId: 'acc1', model: 'sonnet', effort: 'high',
  models: [{ id: 'haiku', label: 'Haiku', efforts: ['low'] }, { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] }], detached: false,
};
const LAUNCHED: LaunchOutcome = { launched: true, model: 'haiku', effort: 'low', conversationId: 'child-c' };
const cardOf = (cards: LaunchCards) => {
  const card = cards['pend-1'];
  if (card === undefined) throw new Error('falta la tarjeta pend-1');
  return card;
};

describe('applyLaunchEvent', () => {
  it('applyLaunchEvent_aviso_creaTarjetaSinContestar', () => {
    const cards = applyLaunchEvent({}, LAUNCH);
    expect(cardOf(cards)).toMatchObject({ title: 'Hija', model: 'sonnet', effort: 'high', outcome: null, requested: null, error: null });
  });
  it('applyLaunchEvent_settledTrasLaunching_conservaElPedido', () => {
    const launching = patchLaunchCard(applyLaunchEvent({}, LAUNCH), 'pend-1', { requested: 'launch' });
    const settled = applyLaunchEvent(launching, { kind: 'delegation_launch_settled', childId: 'pend-1', outcome: LAUNCHED });
    expect(cardOf(settled)).toMatchObject({ requested: 'launch', outcome: LAUNCHED });
  });
  it('applyLaunchEvent_avisoRepetidoMientrasSeLanza_sigueLanzando', () => {
    const launching = patchLaunchCard(applyLaunchEvent({}, LAUNCH), 'pend-1', { requested: 'launch' });
    expect(launchCardPhase(cardOf(applyLaunchEvent(launching, LAUNCH)))).toBe('launching');
  });
  it('applyLaunchEvent_contestada_guardaElResultado', () => {
    const cards = applyLaunchEvent(applyLaunchEvent({}, LAUNCH), { kind: 'delegation_launch_settled', childId: 'pend-1', outcome: { launched: false } });
    expect(cardOf(cards).outcome).toEqual({ launched: false });
  });
  it('applyLaunchEvent_contestadaDesconocida_noInventaTarjeta', () => {
    const cards = applyLaunchEvent({}, { kind: 'delegation_launch_settled', childId: 'otra', outcome: { launched: false } });
    expect(cards).toEqual({});
  });
  it('applyLaunchEvent_avisoRepetido_conservaLaRespuesta', () => {
    const settled = patchLaunchCard(applyLaunchEvent({}, LAUNCH), 'pend-1', { outcome: { launched: false } });
    expect(cardOf(applyLaunchEvent(settled, LAUNCH)).outcome).toEqual({ launched: false });
  });
});

describe('launchCardPhase', () => {
  const fresh = cardOf(applyLaunchEvent({}, LAUNCH));
  const detached = cardOf(applyLaunchEvent({}, { ...LAUNCH, detached: true }));
  it('launchCardPhase_independienteLanzada_ofreceAbrir', () => {
    const launched = { ...detached, requested: 'launch' as const, outcome: LAUNCHED };
    expect(launchCardPhase(launched)).toBe('launched');
    expect(openableConversationOf(launched)).toBe('child-c');
  });
  it('openableConversationOf_independienteSinLanzarOLanzando_null', () => {
    expect(openableConversationOf(detached)).toBeNull();
    expect(openableConversationOf({ ...detached, requested: 'launch' })).toBeNull();
    expect(openableConversationOf({ ...detached, outcome: { launched: false } })).toBeNull();
  });
  it('openableConversationOf_subsesionNormalLanzada_null', () => {
    expect(openableConversationOf({ ...fresh, outcome: LAUNCHED })).toBeNull();
  });
  it('launchCardPhase_sinPeticion_form', () => {
    expect(launchCardPhase(fresh)).toBe('form');
  });
  it('launchCardPhase_lanzarPedidoSinOutcome_launching', () => {
    expect(launchCardPhase({ ...fresh, requested: 'launch' })).toBe('launching');
  });
  it('launchCardPhase_ipcVueltoSinOutcome_sigueLaunching', () => {
    // El IPC contesta antes que `delegation_launch_settled`: lo pedido sigue puesto hasta que llega el resultado.
    const returned = patchLaunchCard({ 'pend-1': { ...fresh, requested: 'launch' } }, 'pend-1', { error: null });
    expect(launchCardPhase(cardOf(returned))).toBe('launching');
  });
  it('launchCardPhase_descarteEnVuelo_form', () => {
    expect(launchCardPhase({ ...fresh, requested: 'cancel' })).toBe('form');
  });
  it('launchCardPhase_outcomeLanzada_launched', () => {
    expect(launchCardPhase({ ...fresh, requested: 'launch', outcome: LAUNCHED })).toBe('launched');
  });
  it('launchCardPhase_outcomeLanzadaSinPeticion_launched', () => {
    // Al recargar no se sabe qué se pulsó: manda el resultado.
    expect(launchCardPhase({ ...fresh, outcome: LAUNCHED })).toBe('launched');
  });
  it('launchCardPhase_outcomeNoLanzada_cancelled', () => {
    expect(launchCardPhase({ ...fresh, requested: 'cancel', outcome: { launched: false } })).toBe('cancelled');
  });
  it('launchCardPhase_falloDelIpc_formConError', () => {
    const failed = cardOf(patchLaunchCard({ 'pend-1': { ...fresh, requested: 'launch' } }, 'pend-1', { requested: null, error: 'No se pudo: x' }));
    expect({ phase: launchCardPhase(failed), error: failed.error }).toEqual({ phase: 'form', error: 'No se pudo: x' });
  });
});

describe('opciones de la tarjeta', () => {
  const card = cardOf(applyLaunchEvent({}, LAUNCH));
  it('modelOptionsOf_catalogo_porDefectoYLosDelCatalogo', () => {
    expect(modelOptionsOf(card, 'Por defecto').map((option) => option.value)).toEqual([DEFAULT_CHOICE, 'haiku', 'sonnet']);
  });
  it('modelOptionsOf_heredadoFueraDelCatalogo_loAnade', () => {
    expect(modelOptionsOf({ ...card, model: 'opus' }, '').map((option) => option.value)).toEqual([DEFAULT_CHOICE, 'haiku', 'sonnet', 'opus']);
  });
  it('effortOptionsOf_modeloConCatalogo_susEsfuerzos', () => {
    expect(effortOptionsOf(card, 'sonnet', '').map((option) => option.value)).toEqual([DEFAULT_CHOICE, 'low', 'high']);
  });
  it('effortOptionsOf_sinCatalogo_todosLosNiveles', () => {
    expect(effortOptionsOf({ ...card, models: [], effort: null }, DEFAULT_CHOICE, '').map((option) => option.value)).toEqual([DEFAULT_CHOICE, ...EFFORT_LEVELS]);
  });
  it('effortAfterModelChange_noAdmitido_vuelveAPorDefecto', () => {
    expect(effortAfterModelChange({ ...card, effort: null }, 'haiku', 'high')).toBe(DEFAULT_CHOICE);
  });
  it('effortAfterModelChange_admitido_seMantiene', () => {
    expect(effortAfterModelChange(card, 'haiku', 'low')).toBe('low');
  });
});

describe('launchParamsOf', () => {
  it('launchParamsOf_porDefecto_noMandaNada', () => {
    expect(launchParamsOf('pend-1', { model: DEFAULT_CHOICE, effort: DEFAULT_CHOICE })).toEqual({ conversationId: 'pend-1' });
  });
  it('launchParamsOf_elegidos_losManda', () => {
    expect(launchParamsOf('pend-1', { model: 'haiku', effort: 'low' })).toEqual({ conversationId: 'pend-1', model: 'haiku', effort: 'low' });
  });
});
