import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { foreignText } from '@shared/i18n/localizedText';
import { inAppNoticeForEvent, notificationForEvent } from './notify';

describe('notificationForEvent', () => {
  it('result_avisaDeTurnoCompletadoConElTitulo', () => {
    const content = notificationForEvent({ kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } }, { tabTitle: 'mi-proyecto' });

    expect(content).toEqual({ title: 'Turno completado', body: 'mi-proyecto' });
  });

  it('result_turnoAbiertoPorNotificacionDeTarea_noAvisa', () => {
    // `origin.kind` medido en 2.1.284: el turno lo abrio el CLI al terminar un subagente en segundo plano.
    const event: MageEvent = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1, origin: 'task-notification' } };

    expect(notificationForEvent(event, { tabTitle: 'mi-proyecto' })).toBeNull();
  });

  it('permissionRequest_incluyeElNombreDeLaTool', () => {
    const event = {
      kind: 'permission_request',
      request: { requestId: 'r1', toolUseId: 'u1', toolName: 'Bash', input: {}, description: null },
    } as MageEvent;

    expect(notificationForEvent(event, { tabTitle: 'proj' })).toEqual({ title: 'Permiso requerido', body: 'proj: Bash' });
  });

  it('notificationForEvent_permisoPendiente_notifica', () => {
    const event = {
      kind: 'permission_request',
      request: { requestId: 'r1', toolUseId: 'u1', toolName: 'Write', input: {}, description: null },
    } as MageEvent;

    expect(notificationForEvent(event, { tabTitle: 'proj' })?.title).toBe('Permiso requerido');
  });

  it('error_incluyeElMensaje', () => {
    const content = notificationForEvent({ kind: 'error', localized: foreignText('boom') } as MageEvent, { tabTitle: 'proj' });

    expect(content).toEqual({ title: 'Error en la conversación', body: 'proj: boom' });
  });

  const SUB = { tabTitle: 'sub', isSubsession: true };
  const okResult: MageEvent = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } };
  const errorResult: MageEvent = { kind: 'result', result: { isError: true, subtype: 'error_during_execution', numTurns: 1 } };

  it('notificationForEvent_resultCorrectoDeSubsesion_sinAviso', () => {
    expect(notificationForEvent(okResult, SUB)).toBeNull();
    expect(inAppNoticeForEvent(okResult, SUB)).toBeNull();
  });

  it('notificationForEvent_resultConErrorDeSubsesion_avisaError', () => {
    expect(notificationForEvent(errorResult, SUB)).toEqual({ title: 'Turno completado', body: 'sub' });
    expect(inAppNoticeForEvent(errorResult, SUB)?.level).toBe('error');
  });

  it('notificationForEvent_errorDeSubsesion_avisaError', () => {
    const event = { kind: 'error', localized: foreignText('boom') } as MageEvent;
    expect(notificationForEvent(event, SUB)).toEqual({ title: 'Error en la conversación', body: 'sub: boom' });
  });

  it('notificationForEvent_resultDeConversacionNormal_turnoCompletado', () => {
    expect(notificationForEvent(okResult, { tabTitle: 'proj', isSubsession: false })).toEqual({ title: 'Turno completado', body: 'proj' });
  });

  it('notificationForEvent_permisoDeSubsesion_avisa', () => {
    const event = { kind: 'permission_request', request: { requestId: 'r1', toolUseId: 'u1', toolName: 'Bash', input: {}, description: null } } as MageEvent;
    expect(notificationForEvent(event, SUB)).toEqual({ title: 'Permiso requerido', body: 'sub: Bash' });
  });

  it('eventosDeRuido_devuelvenNull', () => {
    expect(notificationForEvent({ kind: 'stream_delta', text: 'x' } as MageEvent, { tabTitle: 'proj' })).toBeNull();
    expect(notificationForEvent({ kind: 'tool_result' } as MageEvent, { tabTitle: 'proj' })).toBeNull();
  });

  it('hookNotification_usaElMensajeDelCli', () => {
    // Fuente FIABLE de "necesito atencion": lo dice el CLI, no una regex sobre su texto.
    const event: MageEvent = {
      kind: 'hook_fired',
      requestId: 'r1',
      event: 'Notification',
      detail: 'Claude está esperando tu confirmación',
    };

    expect(notificationForEvent(event, { tabTitle: 'proj' })).toEqual({
      title: 'Claude necesita tu atención',
      body: 'proj: Claude está esperando tu confirmación',
    });
  });

  it('hookNotificationSinDetalle_caeAlTituloDeLaPestana', () => {
    const event: MageEvent = { kind: 'hook_fired', requestId: 'r1', event: 'Notification', detail: null };

    expect(notificationForEvent(event, { tabTitle: 'proj' })).toEqual({ title: 'Claude necesita tu atención', body: 'proj' });
  });

  it('hookSubagentStop_avisaDelSubagente', () => {
    const event: MageEvent = { kind: 'hook_fired', requestId: 'r1', event: 'SubagentStop', detail: null };

    expect(notificationForEvent(event, { tabTitle: 'proj' })).toEqual({ title: 'Subagente terminado', body: 'proj', opensActivity: true });
  });

  it('hookStop_noNotifica_paraNoDuplicarElResult', () => {
    // `result` ya avisa de "Turno completado": notificar tambien el hook Stop seria spam.
    const event: MageEvent = { kind: 'hook_fired', requestId: 'r1', event: 'Stop', detail: null };

    expect(notificationForEvent(event, { tabTitle: 'proj' })).toBeNull();
  });

  it('hooksDeCicloDeVida_noNotifican', () => {
    for (const hook of ['UserPromptSubmit', 'PreCompact', 'SessionEnd', 'Desconocido']) {
      const event: MageEvent = { kind: 'hook_fired', requestId: 'r1', event: hook, detail: null };

      expect(notificationForEvent(event, { tabTitle: 'proj' })).toBeNull();
    }
  });
});

describe('notificationForEvent con reglas regex (assistant_text)', () => {
  const textEvent = (text: string): MageEvent => ({ kind: 'assistant_text', text });
  const rule = (pattern: string, overrides: Partial<{ label: string; enabled: boolean }> = {}) => ({
    id: 'r1',
    label: overrides.label ?? 'Deploy',
    pattern,
    enabled: overrides.enabled ?? true,
  });

  it('assistantText_reglaQueCasa_notificaConLabelYExtracto', () => {
    const content = notificationForEvent(textEvent('El deploy listo en prod'), { tabTitle: 'proj', rules: [rule('deploy listo')] });

    expect(content).toEqual({ title: 'Coincidencia: Deploy', body: 'proj: El deploy listo en prod' });
  });

  it('assistantText_sinCoincidencia_devuelveNull', () => {
    expect(notificationForEvent(textEvent('otra cosa'), { tabTitle: 'proj', rules: [rule('deploy listo')] })).toBeNull();
  });

  it('assistantText_reglaDesactivada_noNotifica', () => {
    expect(notificationForEvent(textEvent('deploy listo'), { tabTitle: 'proj', rules: [rule('deploy listo', { enabled: false })] })).toBeNull();
  });

  it('assistantText_regexInvalida_seIgnoraSinLanzar', () => {
    expect(notificationForEvent(textEvent('lo que sea'), { tabTitle: 'proj', rules: [rule('([invalida')] })).toBeNull();
  });

  it('assistantText_variasReglas_ganaLaPrimeraQueCasa', () => {
    const rules = [
      { id: 'a', label: 'NoCasa', pattern: 'zzz', enabled: true },
      { id: 'b', label: 'Tests', pattern: 'tests? en verde', enabled: true },
      { id: 'c', label: 'Tambien', pattern: 'verde', enabled: true },
    ];

    const content = notificationForEvent(textEvent('369 tests en verde'), { tabTitle: 'proj', rules: rules });

    expect(content?.title).toBe('Coincidencia: Tests');
  });

  it('assistantText_sinReglas_devuelveNull', () => {
    expect(notificationForEvent(textEvent('texto'), { tabTitle: 'proj' })).toBeNull();
  });

  it('assistantText_textoLargo_recortaElExtracto', () => {
    const long = `deploy listo ${'x'.repeat(300)}`;
    const content = notificationForEvent(textEvent(long), { tabTitle: 'proj', rules: [rule('deploy listo')] });

    expect(content?.body.length).toBeLessThanOrEqual('proj: '.length + 121);
    expect(content?.body.endsWith('…')).toBe(true);
  });
});

describe('inAppNoticeForEvent', () => {
  it('inAppNoticeForEvent_limiteDeUso_avisoConElTextoDelCli', () => {
    const event: MageEvent = { kind: 'rate_limit', summary: 'You have hit your limit', resetsAtMs: null };

    expect(inAppNoticeForEvent(event, { tabTitle: 'proj' })).toEqual({
      level: 'warning',
      content: { title: 'Límite de uso alcanzado', body: 'proj: You have hit your limit' },
    });
  });

  it('inAppNoticeForEvent_turnoCompletado_esSuccess', () => {
    const event: MageEvent = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } };

    expect(inAppNoticeForEvent(event, { tabTitle: 'proj' })?.level).toBe('success');
  });

  it('inAppNoticeForEvent_resultConError_nivelError', () => {
    const event: MageEvent = { kind: 'result', result: { isError: true, subtype: 'success', numTurns: 1 } };

    expect(inAppNoticeForEvent(event, { tabTitle: 'proj' })?.level).toBe('error');
  });

  it('inAppNoticeForEvent_resultSinError_nivelExito', () => {
    const event: MageEvent = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } };

    expect(inAppNoticeForEvent(event, { tabTitle: 'proj' })?.level).toBe('success');
  });

  it('inAppNoticeForEvent_eventoDeRuido_esNull', () => {
    expect(inAppNoticeForEvent({ kind: 'stream_delta', text: 'x' }, { tabTitle: 'proj' })).toBeNull();
  });
});
