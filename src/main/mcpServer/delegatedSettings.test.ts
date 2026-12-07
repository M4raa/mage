import type { ProviderModel } from '@shared/providers';
import { describe, expect, it } from 'vitest';
import { grantsFullAccess, permissionRank, resolveDelegatedSettings } from './delegatedSettings';
import type { SessionSettings } from './delegatedSettings';
import { MagePolicyError, MageValidationError } from './errors';

const claude = (permissionMode?: string, model = 'sonnet', effort = 'high'): SessionSettings => ({
  provider: 'claude', model, effort, ...(permissionMode === undefined ? {} : { permissionMode }),
});
const codex = (permissionMode: string): SessionSettings => ({ provider: 'codex', model: 'gpt-x', permissionMode });
const ask = (
  creator: SessionSettings | null,
  targetProvider: 'claude' | 'codex' | 'agy',
  requested: { model?: string; effort?: string; permissionMode?: string } = {},
  catalog: readonly ProviderModel[] = [],
) => resolveDelegatedSettings({ creator, targetProvider, requested, catalog });

const GPT_X: ProviderModel = { id: 'gpt-x', label: 'GPT X', supportedEfforts: ['low', 'high'] };

describe('resolveDelegatedSettings', () => {
  it('resolveDelegatedSettings_sinParametrosMismoProveedor_heredaModeloEsfuerzoYModo', () => {
    expect(ask(claude('plan'), 'claude')).toEqual({ model: 'sonnet', effort: 'high', permissionMode: 'plan' });
  });

  it('resolveDelegatedSettings_creadoraEnOmitirPermisos_heredaOmitirPermisos', () => {
    expect(ask(claude('bypassPermissions'), 'claude').permissionMode).toBe('bypassPermissions');
  });

  it.each([
    ['acceptEdits', 'plan'],
    ['default', 'default'],
    ['bypassPermissions', 'auto'],
  ])('resolveDelegatedSettings_modoPedidoIgualOMasRestrictivo_loUsa (%s, pedido %s)', (creatorMode, requestedMode) => {
    expect(ask(claude(creatorMode), 'claude', { permissionMode: requestedMode }).permissionMode).toBe(requestedMode);
  });

  it('resolveDelegatedSettings_modoPedidoMasPermisivo_rechazaConMotivo', () => {
    const act = () => ask(claude('default'), 'claude', { permissionMode: 'bypassPermissions' });
    expect(act).toThrow(MagePolicyError);
    expect(act).toThrow(MageValidationError);
    expect(act).toThrow('permission_mode_exceeds_creator: bypassPermissions (creadora: default)');
  });

  it('resolveDelegatedSettings_modoQueNoExisteEnElDestino_rechaza', () => {
    expect(() => ask(claude('bypassPermissions'), 'claude', { permissionMode: 'dontAsk' })).toThrow(MageValidationError);
    expect(() => ask(claude('bypassPermissions'), 'claude', { permissionMode: 'dontAsk' })).toThrow('invalid_permission_mode: dontAsk (claude)');
    expect(() => ask(claude('bypassPermissions'), 'codex', { permissionMode: 'plan' })).toThrow('invalid_permission_mode: plan (codex)');
  });

  it('resolveDelegatedSettings_creadoraSinModoConocido_cuentaComoManual', () => {
    expect(ask(claude(undefined), 'claude').permissionMode).toBe('default');
    expect(() => ask(claude(undefined), 'claude', { permissionMode: 'acceptEdits' })).toThrow('permission_mode_exceeds_creator: acceptEdits (creadora: desconocido)');
  });

  it('resolveDelegatedSettings_sinCreadora_nadaHeredadoYManual', () => {
    const result = ask(null, 'codex');

    expect(result).toEqual({ permissionMode: ':read-only' });
    expect(result).not.toHaveProperty('model');
    expect(result).not.toHaveProperty('effort');
  });

  it('resolveDelegatedSettings_otroProveedorSinParametros_modeloYEsfuerzoDelDestino', () => {
    expect(ask(claude('plan'), 'codex')).toEqual({ permissionMode: ':read-only|never' });
  });

  it.each([
    ['plan', ':read-only|never'],
    ['default', ':read-only'],
    ['acceptEdits', ':workspace'],
    ['auto', ':workspace|never'],
    ['bypassPermissions', ':danger-full-access|never'],
  ])('resolveDelegatedSettings_traduccionDeClaudeACodex (%s)', (from, to) => {
    expect(ask(claude(from), 'codex').permissionMode).toBe(to);
  });

  it.each([
    [':read-only|never', 'plan'],
    [':read-only', 'default'],
    [':workspace', 'acceptEdits'],
    [':workspace|never', 'auto'],
    [':danger-full-access', 'bypassPermissions'],
    [':danger-full-access|never', 'bypassPermissions'],
    [':custom', 'default'],
  ])('resolveDelegatedSettings_traduccionDeCodexAClaude (%s)', (from, to) => {
    expect(ask(codex(from), 'claude').permissionMode).toBe(to);
  });

  it('resolveDelegatedSettings_codexPedidoEnFormaLarga_seNormaliza', () => {
    expect(ask(claude('acceptEdits'), 'codex', { permissionMode: ':workspace|on-request' }).permissionMode).toBe(':workspace');
  });

  it('resolveDelegatedSettings_codexSinSandboxDesdeAuto_rechaza', () => {
    expect(() => ask(claude('auto'), 'codex', { permissionMode: ':danger-full-access' })).toThrow('permission_mode_exceeds_creator');
  });

  it('resolveDelegatedSettings_perfilDesconocidoPedido_soloDesdeOmitirPermisos', () => {
    expect(() => ask(claude('auto'), 'codex', { permissionMode: ':custom' })).toThrow('permission_mode_exceeds_creator');
    expect(ask(claude('bypassPermissions'), 'codex', { permissionMode: ':custom' }).permissionMode).toBe(':custom');
  });

  it('resolveDelegatedSettings_mismoCodexConPerfilDesconocido_loHereda', () => {
    expect(ask(codex(':custom'), 'codex').permissionMode).toBe(':custom');
  });

  it('resolveDelegatedSettings_modeloPedidoEnElCatalogo_loUsa', () => {
    const result = ask(claude('plan'), 'codex', { model: 'gpt-x', effort: 'high' }, [GPT_X]);

    expect(result).toEqual({ model: 'gpt-x', effort: 'high', permissionMode: ':read-only|never' });
  });

  it('resolveDelegatedSettings_modeloFueraDelCatalogo_loAceptaYLoMarcaComoNoAnunciado', () => {
    const catalog = [{ id: 'gpt-x', label: 'X' }, { id: 'gpt-y', label: 'Y' }];

    const result = ask(claude('plan'), 'codex', { model: 'kev' }, catalog);

    expect(result).toEqual({ model: 'kev', permissionMode: ':read-only|never', modelNotInCatalog: true });
  });

  it('resolveDelegatedSettings_modeloEnElCatalogo_noLoMarca', () => {
    expect(ask(claude('plan'), 'codex', { model: 'gpt-x' }, [GPT_X])).not.toHaveProperty('modelNotInCatalog');
  });

  it('resolveDelegatedSettings_catalogoVacio_noValidaElModeloNiLoMarca', () => {
    const result = ask(claude('plan'), 'codex', { model: 'cualquiera' }, []);

    expect(result.model).toBe('cualquiera');
    expect(result).not.toHaveProperty('modelNotInCatalog');
  });

  it('resolveDelegatedSettings_sinModeloPedido_noMarcaNada', () => {
    expect(ask(claude('plan'), 'codex', {}, [GPT_X])).not.toHaveProperty('modelNotInCatalog');
  });

  it('resolveDelegatedSettings_modeloNoAnunciadoConEsfuerzo_aceptaElEsfuerzoPorqueNoSabeLosDelModelo', () => {
    expect(ask(claude('plan'), 'codex', { model: 'kev', effort: 'max' }, [GPT_X]).effort).toBe('max');
  });

  it.each([['vacío', ''], ['solo espacios', '   '], ['con salto de línea', 'gpt\n--dangerous'], ['con carácter de control', 'gpt\u0007'], ['más de 128 caracteres', 'm'.repeat(129)]])(
    'resolveDelegatedSettings_idDeModelo%s_rechazaConElValor', (_name, model) => {
      expect(() => ask(claude('plan'), 'codex', { model }, [GPT_X])).toThrow(MageValidationError);
      expect(() => ask(claude('plan'), 'codex', { model }, [GPT_X])).toThrow(`invalid_model: ${JSON.stringify(model)}`);
    });

  it('resolveDelegatedSettings_idDeModeloMalformadoYCatalogoVacio_tambienRechaza', () => {
    expect(() => ask(claude('plan'), 'codex', { model: '' }, [])).toThrow('invalid_model: ""');
  });

  it('resolveDelegatedSettings_esfuerzoNoSoportadoPorElModelo_rechaza', () => {
    expect(() => ask(claude('plan'), 'codex', { model: 'gpt-x', effort: 'max' }, [GPT_X])).toThrow(MageValidationError);
    expect(() => ask(claude('plan'), 'codex', { model: 'gpt-x', effort: 'max' }, [GPT_X])).toThrow('invalid_effort: max (válidos para gpt-x: low, high)');
  });

  it('resolveDelegatedSettings_esfuerzoHeredadoNoSeValida', () => {
    const catalog = [{ id: 'sonnet', label: 'S', supportedEfforts: ['low'] }];

    expect(ask(claude('plan', 'sonnet', 'max'), 'claude', {}, catalog).effort).toBe('max');
  });
});

describe('resolveDelegatedSettings con agy', () => {
  const agy = (permissionMode: string): SessionSettings => ({ provider: 'agy', model: 'gemini-4-hydrogen-medium', permissionMode });

  it('resolveDelegatedSettings_agyAAgySinParametros_heredaModeloYModo', () => {
    expect(ask(agy('acceptEdits'), 'agy')).toEqual({ model: 'gemini-4-hydrogen-medium', permissionMode: 'acceptEdits' });
  });

  it.each([
    ['plan', 'plan'],
    ['default', 'default'],
    ['acceptEdits', 'acceptEdits'],
    ['auto', 'auto'],
    ['bypassPermissions', 'auto'],
  ])('resolveDelegatedSettings_traduccionDeClaudeAAgy (%s)', (from, to) => {
    expect(ask(claude(from), 'agy').permissionMode).toBe(to);
  });

  it.each([
    ['plan', 'plan'],
    ['default', 'default'],
    ['acceptEdits', 'acceptEdits'],
    ['auto', 'auto'],
  ])('resolveDelegatedSettings_traduccionDeAgyAClaude (%s)', (from, to) => {
    expect(ask(agy(from), 'claude').permissionMode).toBe(to);
  });

  it('resolveDelegatedSettings_agyPideBypass_rechazaPorqueAgyNoLoTiene', () => {
    expect(() => ask(claude('bypassPermissions'), 'agy', { permissionMode: 'bypassPermissions' })).toThrow('invalid_permission_mode: bypassPermissions (agy)');
  });

  it('resolveDelegatedSettings_agyPideMasQueSuCreadora_rechaza', () => {
    expect(() => ask(agy('default'), 'agy', { permissionMode: 'auto' })).toThrow('permission_mode_exceeds_creator: auto');
  });
});

describe('permissionRank', () => {
  it('permissionRank_proveedorSinMcp_null', () => {
    expect(permissionRank('openai-compatible', 'plan')).toBeNull();
  });

  it.each([['plan', 1], ['default', 2], ['acceptEdits', 3], ['auto', 4], ['bypassPermissions', null]])('permissionRank_agy (%s)', (mode, rank) => {
    expect(permissionRank('agy', mode)).toBe(rank);
  });
});

describe('grantsFullAccess', () => {
  it.each([
    ['bypassPermissions', 'bypassPermissions'],
    ['codexDangerFullAccessNever', ':danger-full-access|never'],
    ['codexDangerFullAccess', ':danger-full-access'],
    ['codexPerfilDesconocido', ':otro'],
  ])('grantsFullAccess_%s_true', (_case, mode) => {
    expect(grantsFullAccess(mode)).toBe(true);
  });

  it.each([
    ['auto', 'auto'],
    ['codexWorkspaceNever', ':workspace|never'],
    ['vacio', ''],
  ])('grantsFullAccess_%s_false', (_case, mode) => {
    expect(grantsFullAccess(mode)).toBe(false);
  });
});
