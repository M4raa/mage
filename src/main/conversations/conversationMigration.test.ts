import { describe, expect, it, vi } from 'vitest';
import type { MigrateConversationParams } from '@shared/conversations';
import type { NeutralConversation } from '@shared/neutralConversation';
import { ConversationMigrationService, type ConversationSink, type ConversationSource, type LightCopyDeps, type MigrationEndpoints } from './conversationMigration';
import { LIGHT_COPY_ACK } from './lightCopy';
import { UserFacingError } from '@shared/i18n/localizedText';

const CONVERSATION: NeutralConversation = {
  cwd: 'C:\\p',
  title: 't',
  items: [{ kind: 'user', text: 'hola', atMs: null }, { kind: 'assistant', text: 'ok', atMs: null }],
};
const PARAMS: MigrateConversationParams = { sourceAccountDir: 'A', sourceProvider: 'codex', sessionId: 's1', cwd: 'C:\\p', destAccountDir: 'B', destProvider: 'claude' };

function endpoints(over: { source?: Partial<ConversationSource>; sink?: Partial<ConversationSink> } = {}): MigrationEndpoints {
  const source: ConversationSource = { read: async () => CONVERSATION, remove: vi.fn().mockResolvedValue(undefined), ...over.source };
  const sink: ConversationSink = { write: vi.fn(() => ({ sessionId: 'nuevo', configDir: 'B' })), discard: vi.fn().mockResolvedValue(undefined), ...over.sink };
  return { source, sink };
}

const TRANSCRIPT = 'C:\\datos\\light-copies\\s1-1000.md';

function lightDeps(over: Partial<LightCopyDeps> = {}): LightCopyDeps {
  return {
    transcriptPathFor: (sessionId, atMs) => `C:\\datos\\light-copies\\${sessionId}-${atMs}.md`,
    writeText: vi.fn(),
    removeFile: vi.fn(),
    nowMs: () => 1000,
    isInside: () => false,
    ...over,
  };
}

function service(origin: MigrationEndpoints, target: MigrationEndpoints, other: MigrationEndpoints = endpoints(), light: LightCopyDeps = lightDeps()): ConversationMigrationService {
  return new ConversationMigrationService({ codex: origin, claude: target, agy: other }, light);
}

describe('ConversationMigrationService.migrate', () => {
  it('migrate_conversacionValida_escribeComprueba_yRetiraElOrigen', async () => {
    const origin = endpoints();
    const target = endpoints();

    const result = await service(origin, target).migrate(PARAMS);

    expect(result).toEqual({ sessionId: 'nuevo', configDir: 'B', provider: 'claude', sourceSegment: null, lightCopyOf: null });
    expect(target.sink.write).toHaveBeenCalledWith(CONVERSATION, { accountDir: 'B' });
    expect(origin.source.remove).toHaveBeenCalledWith({ accountDir: 'A', sessionId: 's1', cwd: 'C:\\p' });
  });

  // El tramo del proveedor anterior llega hasta el último mensaje tal como lo lee el destino (lo que pintará).
  it('migrate_entreProveedores_devuelveElTramoDelOrigenHastaElUltimoMensajeLeidoEnElDestino', async () => {
    const written: NeutralConversation = { ...CONVERSATION, items: [{ kind: 'user', text: 'hola', atMs: 100 }, { kind: 'assistant', text: 'ok', atMs: 300 }, { kind: 'assistant', text: 'y', atMs: 200 }] };
    const target = endpoints({ source: { read: async () => written } });

    const result = await service(endpoints(), target).migrate(PARAMS);

    expect(result.sourceSegment).toEqual({ provider: 'codex', untilMs: 300 });
  });

  it('migrate_mismoProveedor_sinTramo', async () => {
    const timed: NeutralConversation = { ...CONVERSATION, items: [{ kind: 'user', text: 'hola', atMs: 100 }] };
    const codex = endpoints({ source: { read: async () => timed } });

    const result = await new ConversationMigrationService({ codex, claude: endpoints(), agy: endpoints() }, lightDeps()).migrate({ ...PARAMS, destProvider: 'codex' });

    expect(result.sourceSegment).toBeNull();
  });

  it('migrate_conTitulo_loEscribeEnLaConversacionDelDestino', async () => {
    const origin = endpoints();
    const target = endpoints();

    await service(origin, target).migrate({ ...PARAMS, title: 'Refactor del login' });

    expect(target.sink.write).toHaveBeenCalledWith({ ...CONVERSATION, title: 'Refactor del login' }, { accountDir: 'B' });
  });

  it('migrate_laVerificacionLeeMenosMensajes_deshaceElDestinoYNoTocaElOrigen', async () => {
    const origin = endpoints();
    const target = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [CONVERSATION.items[0]!] }) } });

    await expect(service(origin, target).migrate(PARAMS)).rejects.toThrow('solo se leyeron 1 de 2');

    expect(target.sink.discard).toHaveBeenCalledTimes(1);
    expect(origin.source.remove).not.toHaveBeenCalled();
  });

  it('migrate_laVerificacionFalla_deshaceElDestinoConElMotivo', async () => {
    const origin = endpoints();
    const target = endpoints({ source: { read: async () => { throw new Error('base corrupta'); } } });

    await expect(service(origin, target).migrate(PARAMS)).rejects.toThrow('base corrupta');

    expect(target.sink.discard).toHaveBeenCalledTimes(1);
    expect(origin.source.remove).not.toHaveBeenCalled();
  });

  it('migrate_conversacionVacia_noEscribeNada', async () => {
    const origin = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [] }) } });
    const target = endpoints();

    await expect(service(origin, target).migrate(PARAMS)).rejects.toThrow('no tiene mensajes');

    expect(target.sink.write).not.toHaveBeenCalled();
  });

  it('migrate_mismaCuenta_lanza', async () => {
    await expect(service(endpoints(), endpoints()).migrate({ ...PARAMS, destAccountDir: 'A' })).rejects.toThrow('la misma');
  });

  it('migrate_entreCuentasDeClaude_lanzaPorqueSeMueve', async () => {
    await expect(service(endpoints(), endpoints()).migrate({ ...PARAMS, sourceProvider: 'claude' })).rejects.toThrow('se mueve, no se traduce');
  });

  it('migrate_mismoProveedorConCopia_copiaSinTraducir', async () => {
    const copyFrom = vi.fn(() => ({ sessionId: 's1', configDir: 'B' }));
    const origin = endpoints();
    const target = endpoints({ sink: { copyFrom } });

    const result = await new ConversationMigrationService({ codex: { source: origin.source, sink: target.sink }, claude: endpoints(), agy: endpoints() }, lightDeps()).migrate({ ...PARAMS, destProvider: 'codex' });

    expect(copyFrom).toHaveBeenCalledTimes(1);
    expect(target.sink.write).not.toHaveBeenCalled();
    expect(result.provider).toBe('codex');
  });

  it('migrate_mismoProveedorSinCopiaPosible_leeYEscribe', async () => {
    const copyFrom = vi.fn(() => null);
    const origin = endpoints();
    const target = endpoints({ sink: { copyFrom } });

    const result = await new ConversationMigrationService({ codex: { source: origin.source, sink: target.sink }, claude: endpoints(), agy: endpoints() }, lightDeps()).migrate({ ...PARAMS, destProvider: 'codex' });

    expect(copyFrom).toHaveBeenCalledTimes(1);
    expect(target.sink.write).toHaveBeenCalledWith(CONVERSATION, { accountDir: 'B' });
    expect(result).toEqual({ sessionId: 'nuevo', configDir: 'B', provider: 'codex', sourceSegment: null, lightCopyOf: null });
  });

  it('migrate_origenSinCwd_usaElDeLosParametrosAlEscribir', async () => {
    const origin = endpoints({ source: { read: async () => ({ ...CONVERSATION, cwd: '' }) } });
    const target = endpoints();

    await service(origin, target).migrate(PARAMS);

    expect(target.sink.write).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'C:\\p' }), expect.anything());
  });
});

describe('ConversationMigrationService — copia ligera', () => {
  const LIGHT = { ...PARAMS, mode: 'light' as const, title: 'Login', sourceAccountLabel: 'Trabajo' };
  const BIG: NeutralConversation = {
    ...CONVERSATION,
    items: [1, 2, 3, 4].flatMap((n) => [
      { kind: 'user' as const, text: `pregunta ${n}`, atMs: null },
      { kind: 'tool' as const, id: `t${n}`, name: 'Read', input: { file_path: `f${n}` }, output: `SALIDA-${n} `.repeat(300), isError: false, atMs: null },
      { kind: 'assistant' as const, text: `respuesta ${n}.`, atMs: null },
    ]),
  };
  const writtenOf = (target: MigrationEndpoints): NeutralConversation => vi.mocked(target.sink.write).mock.calls[0]![0];

  it('migrate_ligera_escribeElResumenYSuAcuseYNoRetiraElOrigen', async () => {
    const origin = endpoints({ source: { read: async () => BIG } });
    const target = endpoints();

    await service(origin, target).migrate(LIGHT);

    const written = writtenOf(target);
    expect(written.items.map((item) => item.kind)).toEqual(['user', 'assistant']);
    expect(written.items[0]!.kind === 'user' && written.items[0]!.text).toContain(TRANSCRIPT);
    expect(written.items[0]!.kind === 'user' && written.items[0]!.text).not.toContain('SALIDA-1');
    expect(written.items[1]).toMatchObject({ kind: 'assistant', text: LIGHT_COPY_ACK });
    expect(written.title).toBe('Login');
    expect(origin.source.remove).not.toHaveBeenCalled();
  });

  it('migrate_ligera_guardaLaTranscripcionEnteraYDevuelveElOrigenDeLaCopia', async () => {
    const light = lightDeps();
    const origin = endpoints({ source: { read: async () => BIG } });

    const result = await service(origin, endpoints(), endpoints(), light).migrate(LIGHT);

    expect(light.writeText).toHaveBeenCalledWith(TRANSCRIPT, expect.stringContaining('SALIDA-1 '.repeat(300).trim()));
    expect(result.lightCopyOf).toEqual({ sessionId: 's1', accountDir: 'A', provider: 'codex', title: 'Login', transcriptPath: TRANSCRIPT });
    expect(result.sourceSegment).toBeNull();
  });

  it('migrate_ligeraEntreCuentasDeClaude_seCopiaEnVezDeMoverse', async () => {
    const claude = endpoints();

    const result = await new ConversationMigrationService({ claude, codex: endpoints(), agy: endpoints() }, lightDeps()).migrate({ ...LIGHT, sourceProvider: 'claude', destProvider: 'claude' });

    expect(result.sessionId).toBe('nuevo');
    expect(claude.source.remove).not.toHaveBeenCalled();
  });

  it('migrate_ligeraLaVerificacionFalla_deshaceElDestinoYBorraLaTranscripcion', async () => {
    const light = lightDeps();
    const target = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [CONVERSATION.items[0]!] }) } });

    await expect(service(endpoints(), target, endpoints(), light).migrate(LIGHT)).rejects.toThrow('solo se leyeron 1 de 2');

    expect(target.sink.discard).toHaveBeenCalledTimes(1);
    expect(light.removeFile).toHaveBeenCalledWith(TRANSCRIPT);
  });

  it('migrate_ligeraConversacionVacia_noEscribeNada', async () => {
    const light = lightDeps();
    const target = endpoints();
    const origin = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [] }) } });

    await expect(service(origin, target, endpoints(), light).migrate(LIGHT)).rejects.toThrow('no tiene mensajes');

    expect(light.writeText).not.toHaveBeenCalled();
    expect(target.sink.write).not.toHaveBeenCalled();
  });

  it('migrate_ligeraTranscripcionDentroDeLaCarpeta_noAvisaDelModoDePermisos', async () => {
    const target = endpoints();

    await service(endpoints(), target, endpoints(), lightDeps({ isInside: () => true })).migrate(LIGHT);

    const first = writtenOf(target).items[0]!;
    expect(first.kind === 'user' && first.text).not.toContain('modo de permisos');
  });

  it('migrate_ligeraSinTitulo_usaElPrimerMensajeDelUsuario', async () => {
    const target = endpoints();
    const { title: _title, ...untitled } = LIGHT;

    const result = await service(endpoints({ source: { read: async () => BIG } }), target).migrate(untitled);

    expect(result.lightCopyOf?.title).toBe('pregunta 1');
  });

  it('estimate_conversacionGrande_laLigeraCuestaMenosQueLaCompleta', async () => {
    const light = lightDeps();
    const origin = endpoints({ source: { read: async () => BIG } });

    const estimate = await service(origin, endpoints(), endpoints(), light).estimate(LIGHT);

    expect(estimate.turns).toBe(4);
    expect(estimate.lightTokens).toBeGreaterThan(0);
    expect(estimate.lightTokens).toBeLessThan(estimate.fullTokens);
    expect(light.writeText).not.toHaveBeenCalled();
  });
});

describe('ConversationMigrationService — errores de cara al usuario', () => {
  const failureOf = async (origin: MigrationEndpoints, target: MigrationEndpoints): Promise<UserFacingError> => {
    const err: unknown = await service(origin, target).migrate(PARAMS).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    return err as UserFacingError;
  };

  it('migrate_conversacionVacia_lanzaLaClaveConElId', async () => {
    const origin = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [] }) } });

    expect((await failureOf(origin, endpoints())).localized).toEqual({ key: 'errors.conversations.migrationEmpty', values: { sessionId: 's1' } });
  });

  it('migrate_laVerificacionLeeMenosMensajes_elMotivoEsLaCuentaComoParte', async () => {
    const target = endpoints({ source: { read: async () => ({ ...CONVERSATION, items: [CONVERSATION.items[0]!] }) } });

    expect((await failureOf(endpoints(), target)).localized).toEqual({
      key: 'errors.conversations.migrationVerifyFailed',
      values: {},
      parts: { detail: { key: 'errors.conversations.migrationVerifyShort', values: { found: '1', expected: '2' } } },
    });
  });

  it('migrate_laVerificacionFallaConUnErrorDeMage_parteDetailEsElDeDentro', async () => {
    const inner = new UserFacingError({ key: 'errors.conversations.sourceMissing', values: { provider: 'Codex', id: 'x' } });
    const target = endpoints({ source: { read: async () => { throw inner; } } });

    expect((await failureOf(endpoints(), target)).localized.parts).toEqual({ detail: inner.localized });
  });

  it('migrate_laVerificacionFallaConUnErrorAjeno_parteDetailEsTextoAjeno', async () => {
    const target = endpoints({ source: { read: async () => { throw new Error('base corrupta'); } } });

    expect((await failureOf(endpoints(), target)).localized.parts).toEqual({ detail: { key: 'events.detailOnly', values: { detail: 'base corrupta' } } });
  });
});
