import { describe, expect, it } from 'vitest';
import { hasConversationBlocks, modelForReassignedTab, planAccountSwitch, quickMenuEntries, type AccountSwitchContext } from './accountSwitch';

const A = 'C:/Users/u/.claude';
const B = 'C:/Users/u/.claude-p';

function ctx(over: Partial<AccountSwitchContext> = {}): AccountSwitchContext {
  return {
    activeTab: { accountId: A, resumeSessionId: 's1' },
    status: 'idle',
    liveSessionId: undefined,
    destAccountId: B,
    destLoggedIn: true,
    hasBlocks: false,
    ownerMissing: false,
    ...over,
  };
}

describe('planAccountSwitch', () => {
  it('planAccountSwitch_sinPestana_switch', () => {
    expect(planAccountSwitch(ctx({ activeTab: undefined }))).toBe('switch');
  });

  it('planAccountSwitch_mismaCuenta_switch', () => {
    expect(planAccountSwitch(ctx({ destAccountId: A }))).toBe('switch');
  });

  it('planAccountSwitch_destinoSinLogin_switch', () => {
    expect(planAccountSwitch(ctx({ destLoggedIn: false, status: 'streaming' }))).toBe('switch');
  });

  it('planAccountSwitch_turnoEnMarcha_switchAndNewChat', () => {
    expect(planAccountSwitch(ctx({ status: 'streaming', liveSessionId: 'live' }))).toBe('switch-and-new-chat');
    expect(planAccountSwitch(ctx({ status: 'needs_permission', liveSessionId: 'live' }))).toBe('switch-and-new-chat');
  });

  it('planAccountSwitch_pestanaParadaDeOtraCuenta_ask', () => {
    // Restaurada: solo `resumeSessionId`, sin sesion viva (el caso que `continueInAccount` ignoraba).
    expect(planAccountSwitch(ctx())).toBe('ask');
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A }, liveSessionId: 'live', hasBlocks: true }))).toBe('ask');
  });

  it('planAccountSwitch_sesionVivaSinTurnos_reassign', () => {
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A }, liveSessionId: 'live', hasBlocks: false }))).toBe('reassign');
  });

  // Subsesión o conversación adoptada del host: el usuario puede llevársela a otra cuenta como cualquier pestaña.
  it('planAccountSwitch_pinnedTabStopped_ask', () => {
    const activeTab = { accountId: A, resumeSessionId: 'r', accountPinned: true };

    expect(planAccountSwitch(ctx({ activeTab, status: 'idle' }))).toBe('ask');
  });

  it('planAccountSwitch_pinnedTabWorking_sameAsNormalTab', () => {
    const activeTab = { accountId: A, resumeSessionId: 'r', accountPinned: true };

    expect(planAccountSwitch(ctx({ activeTab, status: 'streaming', liveSessionId: 'live' }))).toBe('switch-and-new-chat');
    expect(planAccountSwitch(ctx({ activeTab, status: 'needs_permission', liveSessionId: 'live' }))).toBe('switch-and-new-chat');
  });

  it('planAccountSwitch_pinnedTabWithoutConversation_switch', () => {
    // Recién adoptada, sin turnos: no hay conversación que llevarse y su sesión es de la creadora.
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A, accountPinned: true }, liveSessionId: 'live', hasBlocks: false }))).toBe('switch');
  });

  it('planAccountSwitch_pinnedTabOwnerMissing_switch', () => {
    const activeTab = { accountId: A, resumeSessionId: 'r', accountPinned: true };

    expect(planAccountSwitch(ctx({ activeTab, status: 'idle', ownerMissing: true }))).toBe('switch');
  });

  it('planAccountSwitch_chatNuevoSinBloques_reassign', () => {
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A } }))).toBe('reassign');
  });

  it('planAccountSwitch_conBloquesSinSesion_switch', () => {
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A }, hasBlocks: true }))).toBe('switch');
  });

  it('planAccountSwitch_chatNuevoDestinoSinLogin_switch', () => {
    expect(planAccountSwitch(ctx({ activeTab: { accountId: A }, destLoggedIn: false }))).toBe('switch');
  });

  it('planAccountSwitch_pestanaConError_ask', () => {
    // Un turno que fallo ya no esta en marcha: la conversacion se puede llevar.
    expect(planAccountSwitch(ctx({ status: 'error' }))).toBe('ask');
  });
});

describe('hasConversationBlocks', () => {
  it('hasConversationBlocks_vacio_false', () => {
    expect(hasConversationBlocks([])).toBe(false);
  });

  it('hasConversationBlocks_soloAvisos_false', () => {
    expect(hasConversationBlocks([{ kind: 'system' }, { kind: 'error' }, { kind: 'command-output' }])).toBe(false);
  });

  it('hasConversationBlocks_conMensajeDeUsuario_true', () => {
    expect(hasConversationBlocks([{ kind: 'system' }, { kind: 'user', text: 'hola' }])).toBe(true);
  });

  it('hasConversationBlocks_ecoDeComandoYSuSalida_false', () => {
    expect(hasConversationBlocks([{ kind: 'user', text: '/model', attachments: [] }, { kind: 'command-output' }])).toBe(false);
  });

  it('hasConversationBlocks_mensajeNormal_true', () => {
    expect(hasConversationBlocks([{ kind: 'user', text: 'hola', attachments: [] }])).toBe(true);
  });

  it('hasConversationBlocks_comandoConImagen_true', () => {
    expect(hasConversationBlocks([{ kind: 'user', text: '/model', attachments: [{}] }])).toBe(true);
  });

  it('hasConversationBlocks_rutaQueEmpiezaPorBarra_true', () => {
    expect(hasConversationBlocks([{ kind: 'user', text: '/src/app.ts falla', attachments: [] }])).toBe(true);
  });

  it.each(['agent', 'tool', 'subagent', 'thinking', 'question', 'permission'])('hasConversationBlocks_bloque_%s_true', (kind) => {
    expect(hasConversationBlocks([{ kind }])).toBe(true);
  });
});

describe('quickMenuEntries', () => {
  const sub = (id: string) => ({ id, apiBilled: false });
  const api = (id: string) => ({ id, apiBilled: true });

  it('quickMenuEntries_activeFirst', () => {
    // Arrange
    const accounts = [sub('a'), sub('b'), sub('c')];

    // Act
    const result = quickMenuEntries(accounts, 'b', []);

    // Assert
    expect(result.map((entry) => entry.id)).toEqual(['b', 'a', 'c']);
  });

  it('quickMenuEntries_excludesHiddenAndApi', () => {
    // Arrange
    const accounts = [sub('a'), sub('b'), api('k'), sub('h')];

    // Act
    const result = quickMenuEntries(accounts, 'a', ['h']);

    // Assert
    expect(result.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('quickMenuEntries_noOthers_onlyActive', () => {
    expect(quickMenuEntries([sub('a'), api('k')], 'a', []).map((entry) => entry.id)).toEqual(['a']);
  });

  it('quickMenuEntries_hiddenActive_stillListed', () => {
    // Ocultar la cuenta en uso no la quita: la ventana no puede quedarse sin cuenta a la vista.
    expect(quickMenuEntries([sub('a'), sub('b')], 'a', ['a']).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('quickMenuEntries_activeNotInList_returnsOthers', () => {
    expect(quickMenuEntries([sub('b')], 'zzz', []).map((entry) => entry.id)).toEqual(['b']);
  });
});

describe('modelForReassignedTab', () => {
  it('modelForReassignedTab_estaEnElCatalogoDestino_seConserva', () => {
    expect(modelForReassignedTab('opus', ['sonnet', 'opus'], () => 'sonnet')).toBe('opus');
  });

  it('modelForReassignedTab_noEstaEnElCatalogo_seReResuelve', () => {
    expect(modelForReassignedTab('claude-fable-5-1', ['sonnet', 'opus'], () => 'sonnet')).toBe('sonnet');
  });

  it('modelForReassignedTab_catalogoDesconocido_seConserva', () => {
    expect(modelForReassignedTab('opus', undefined, () => 'sonnet')).toBe('opus');
  });

  it('modelForReassignedTab_catalogoVacio_seReResuelve', () => {
    expect(modelForReassignedTab('opus', [], () => 'sonnet')).toBe('sonnet');
  });
});
