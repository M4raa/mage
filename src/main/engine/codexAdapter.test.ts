import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_ALWAYS_RULES, editFolderRuleOf, type AlwaysRules } from '@shared/alwaysRules';
import { UserFacingError } from '@shared/i18n/localizedText';
import { resolveServerConfig } from '../config/mcpResolved';
import { CODEX_API_KEY_ENV, CodexAdapter, codexModelProviderFor, type CodexAdapterDeps } from './codexAdapter';
import type { LaunchParams } from './providerAdapter';

// Fixtures generados por `node spike/codex-spike.mjs --app-server` (codex-cli 0.144.4, sin cuenta,
// rutas anonimizadas). Lo que no esta en un fixture (un turno que responde de verdad) sale del esquema
// de `codex app-server generate-json-schema`: SIN VERIFICAR.
function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'codex', `${name}.json`), 'utf8')) as Record<string, unknown>;
}

const launch: LaunchParams = { sessionId: 's1', accountDir: '/home/u/.claude', model: 'gpt-5.6-sol', cwd: 'C:\\proyecto' };

type Rpc = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown };

const codex = (): CodexAdapter => new CodexAdapter({ resolveBinary: () => 'codex' });

// Arranca el adapter y contesta al `initialize` con la respuesta medida. Devuelve lo que pidio despues.
function handshake(adapter: CodexAdapter, params: LaunchParams = launch): Rpc[] {
  adapter.buildSpawnPlan(params);
  const [init] = adapter.takeOutgoing() as Rpc[];
  adapter.normalize({ ...fixture('initialize'), id: init!.id });
  return adapter.takeOutgoing() as Rpc[];
}

// Contesta a la peticion `method` de la cola con `response` (cambiando el id por el de la peticion).
function answer(adapter: CodexAdapter, requests: readonly Rpc[], method: string, response: Record<string, unknown>): ReturnType<CodexAdapter['normalize']> {
  const request = requests.find((r) => r.method === method);
  if (request === undefined) throw new Error(`no se pidio ${method}`);
  return adapter.normalize({ ...response, id: request.id });
}

const notification = (method: string, params: Record<string, unknown>): unknown => ({ jsonrpc: '2.0', method, params });

describe('CodexAdapter: arranque (codex app-server, sin verificar)', () => {
  it('enviaReglasDelProyectoEnLasInstruccionesDeDesarrollo', () => {
    const adapter = codex();
    const requests = handshake(adapter, { ...launch, projectInstructions: 'Eres experto en Python' });
    expect(requests.find((request) => request.method === 'thread/start')?.params?.developerInstructions).toContain('Eres experto en Python');
  });
  it('buildSpawnPlan_perfilesDePermiso_habilitaApiExperimentalAntesDeAbrirHilo', () => {
    const adapter = codex();
    adapter.buildSpawnPlan({ ...launch, permissionMode: ':read-only' });
    expect(adapter.takeOutgoing()).toEqual([expect.objectContaining({
      method: 'initialize', params: expect.objectContaining({ capabilities: { experimentalApi: true } }),
    })]);
  });

  it('buildSpawnPlan_suscripcionPorDefecto_appServerSinCodexHomeNiClaves', () => {
    const previous = process.env.OPENAI_API_KEY;
    const previousHome = process.env.CODEX_HOME;
    process.env.OPENAI_API_KEY = 'sk-del-usuario';
    delete process.env.CODEX_HOME;
    try {
      const plan = new CodexAdapter({ resolveBinary: () => 'codex.exe' }).buildSpawnPlan(launch);

      expect(plan.command).toBe('codex.exe');
      expect(plan.args[0]).toBe('app-server');
      expect(plan.env.CODEX_HOME).toBeUndefined();
      expect(plan.env.OPENAI_API_KEY).toBeUndefined();
      expect(plan.env[CODEX_API_KEY_ENV]).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previous;
      if (previousHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousHome;
    }
  });

  it('buildSpawnPlan_conSpawnCommand_usaSuComandoArgsYEntorno', () => {
    const plan = new CodexAdapter({ spawnCommand: (args) => ({ command: 'C:\\electron.exe', args: ['C:\\fake.mjs', ...args], env: { ELECTRON_RUN_AS_NODE: '1' } }) }).buildSpawnPlan(launch);

    expect(plan.command).toBe('C:\\electron.exe');
    expect(plan.args[0]).toBe('C:\\fake.mjs');
    expect(plan.args[1]).toBe('app-server');
    expect(plan.env.ELECTRON_RUN_AS_NODE).toBe('1');
  });

  // Medido: el app-server no lee CODEX_API_KEY del entorno; un proveedor con env_key si.
  it('buildSpawnPlan_cuentaDeApi_proveedorConEnvKeySuClaveYSuCodexHome', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex.exe', resolveAccount: () => ({ home: 'C:\\Users\\u\\.codex-api', apiKey: 'sk-cuenta' }) });

    const plan = adapter.buildSpawnPlan(launch);

    expect(plan.env.CODEX_HOME).toBe('C:\\Users\\u\\.codex-api');
    expect(plan.env[CODEX_API_KEY_ENV]).toBe('sk-cuenta');
    expect(plan.args.join(' ')).toContain(`env_key="${CODEX_API_KEY_ENV}"`);
    expect(plan.args).toContain('model_provider="mage-openai"');
    expect(plan.args.join(' ')).not.toContain('sk-cuenta');
  });

  // Medido (codex-cli 0.164.0, spike/codex-mcp-env-spike.mjs): el shell del agente hereda el entorno de `codex`; con
  // `shell_environment_policy.exclude` deja de verlo y el servidor MCP lo sigue recibiendo por `env_vars`.
  describe('política del shell', () => {
    const caller = { credential: 'c'.repeat(64), forwardToCodexMcp: true };
    const withMcp = (env: Record<string, string>): LaunchParams => ({
      ...launch,
      shared: { mcpServers: [resolveServerConfig('db', { command: 'db', env }, 'common', null)], settingsFragment: null, claudeAiConnectors: true, mageCaller: caller },
    });
    // Lector de config.toml en memoria: `text` null = el fichero no existe; `fail` = no se puede leer.
    const configReader = (text: string | null, fail = false) => {
      const warnings: Array<{ message: string; data: Record<string, unknown> }> = [];
      const paths: Array<string | null> = [];
      const reader = {
        path: (home: string | null) => { paths.push(home); return `${home ?? 'C:\\Users\\u\\.codex'}\\config.toml`; },
        read: () => { if (fail) throw new Error('EACCES'); return text; },
        warn: (message: string, data: Record<string, unknown>) => { warnings.push({ message, data }); },
      };
      return { reader, warnings, paths };
    };
    const excludeArg = (args: readonly string[]): string | undefined => args.find((arg) => arg.startsWith('shell_environment_policy'));

    it('launch_conSecretosMcp_losExcluyeDelShell', () => {
      const plan = codex().buildSpawnPlan(withMcp({ DB_TOKEN: 'secreto-db' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["DB_TOKEN"]');
      expect(plan.env.DB_TOKEN).toBe('secreto-db');
    });

    it('launch_mcpConSecretoNuevo_loExcluye', () => {
      const plan = codex().buildSpawnPlan(withMcp({ MAGE_TEST_NUEVO_TOKEN: 'secreto-nuevo' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["MAGE_TEST_NUEVO_TOKEN"]');
    });

    // El shell vería `Path` igualmente sin Mage: quitarlo deja al agente sin `node`, `git`… (medido con codex-cli 0.164.0).
    it('launch_mcpDeclaraPath_noLaQuitaDelShell', () => {
      expect(process.env.PATH ?? process.env.Path).toBeDefined();

      const plan = codex().buildSpawnPlan(withMcp({ PATH: 'C:\\tools', DB_TOKEN: 'secreto-db' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["DB_TOKEN"]');
      expect(plan.env.PATH).toBe('C:\\tools');
    });

    it('launch_mcpDeclaraHeredadaConOtrasMayusculas_noLaQuitaDelShell', () => {
      process.env.Mage_Test_Heredada = 'x';
      try {
        const plan = codex().buildSpawnPlan(withMcp({ MAGE_TEST_HEREDADA: 'y' }));

        expect(excludeArg(plan.args)).toBeUndefined();
      } finally {
        delete process.env.Mage_Test_Heredada;
      }
    });

    it('launch_conClaveDeApi_laExcluyeDelShell', () => {
      const adapter = new CodexAdapter({ resolveBinary: () => 'codex.exe', resolveAccount: () => ({ home: 'C:\\Users\\u\\.codex-api', apiKey: 'sk-cuenta' }) });

      const plan = adapter.buildSpawnPlan(launch);

      expect(excludeArg(plan.args)).toBe(`shell_environment_policy.exclude=["${CODEX_API_KEY_ENV}"]`);
    });

    it('launch_sinSecretos_noTocaLaPoliticaDelShell', () => {
      const plan = codex().buildSpawnPlan(launch);

      expect(plan.args.join(' ')).not.toContain('shell_environment_policy');
    });

    // La credencial es de la MISMA sesión cuyo agente ya tiene las herramientas de Mage (y Claude ya la deja en su shell).
    it('launch_sinSecretosNiClave_noTocaLaPoliticaDelShell', () => {
      const { reader } = configReader('[shell_environment_policy]\nexclude = ["AWS_*"]\n');

      const plan = new CodexAdapter({ resolveBinary: () => 'codex', codexConfig: reader }).buildSpawnPlan(withMcp({}));

      expect(plan.env.MAGE_MCP_CALLER).toBe(caller.credential);
      expect(plan.args.join(' ')).not.toContain('shell_environment_policy');
    });

    it('launch_conExcludeDelUsuario_losUne', () => {
      const { reader, warnings, paths } = configReader('[shell_environment_policy]\nexclude = ["AWS_*", "DB_TOKEN"]\n');
      const adapter = new CodexAdapter({ resolveBinary: () => 'codex', codexConfig: reader, resolveAccount: () => ({ home: 'C:\\Users\\u\\.codex-b', apiKey: null }) });

      const plan = adapter.buildSpawnPlan(withMcp({ DB_TOKEN: 'secreto-db' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["AWS_*","DB_TOKEN"]');
      expect(paths).toEqual(['C:\\Users\\u\\.codex-b']);
      expect(warnings).toEqual([]);
    });

    it('launch_sinConfigToml_aplicaElDeMage', () => {
      const { reader, warnings } = configReader(null);

      const plan = new CodexAdapter({ resolveBinary: () => 'codex', codexConfig: reader }).buildSpawnPlan(withMcp({ DB_TOKEN: 'secreto-db' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["DB_TOKEN"]');
      expect(warnings).toEqual([]);
    });

    it.each([
      ['no se entiende', configReader('[shell_environment_policy]\nexclude = "AWS_SECRETO_*"\n')],
      ['no se puede leer', configReader(null, true)],
    ])('launch_configIlegible_avisaYAplicaElDeMage (%s)', (_caso, { reader, warnings }) => {
      const plan = new CodexAdapter({ resolveBinary: () => 'codex', codexConfig: reader }).buildSpawnPlan(withMcp({ DB_TOKEN: 'secreto-db' }));

      expect(excludeArg(plan.args)).toBe('shell_environment_policy.exclude=["DB_TOKEN"]');
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.message).toBe('No se entiende el shell_environment_policy.exclude del config.toml de Codex: se aplica solo el de Mage');
      expect(warnings[0]!.data.path).toBe('C:\\Users\\u\\.codex\\config.toml');
      expect(JSON.stringify(warnings)).not.toContain('AWS_SECRETO');
    });
  });

  describe('mageCaller', () => {
    const credential = 'd'.repeat(64);
    const withCaller = (forwardToCodexMcp: boolean): LaunchParams => ({
      ...launch,
      shared: { mcpServers: [], settingsFragment: null, claudeAiConnectors: true, mageCaller: { credential, forwardToCodexMcp } },
    });

    it('buildSpawnPlan_mageCallerRegistered_envAndEnvVarsOverride', () => {
      const plan = codex().buildSpawnPlan(withCaller(true));

      expect(plan.env.MAGE_MCP_CALLER).toBe(credential);
      expect(plan.args).toContain('mcp_servers.mage.env_vars=["MAGE_MCP_CALLER"]');
    });

    it('buildSpawnPlan_mageCallerNotRegistered_envWithoutOverride', () => {
      const plan = codex().buildSpawnPlan(withCaller(false));

      expect(plan.env.MAGE_MCP_CALLER).toBe(credential);
      expect(plan.args.join(' ')).not.toContain('mcp_servers.mage');
    });

    it('buildSpawnPlan_mageCaller_credentialRedactedAsSecret', () => {
      const adapter = codex();
      adapter.buildSpawnPlan(withCaller(true));
      const raw = notification('item/completed', { item: { id: 'm', type: 'mcpToolCall', server: 's', tool: 't',
        status: 'completed', result: { content: [{ type: 'text', text: `respuesta ${credential}` }] },
      } });

      const serialized = JSON.stringify(adapter.normalize(raw));

      expect(serialized.includes(credential)).toBe(false);
      expect(serialized).toContain('[clave oculta]');
    });
  });

  it('buildSpawnPlan_siempre_encolaInitializeConClientInfo', () => {
    const adapter = codex();
    adapter.buildSpawnPlan(launch);

    const [init] = adapter.takeOutgoing() as Rpc[];
    expect(init).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'mage' } } });
  });

  it('normalize_respuestaAInitialize_mandaInitializedThreadStartYCatalogo', () => {
    const requests = handshake(codex());

    expect(requests.map((r) => r.method)).toEqual(['initialized', 'thread/start', 'model/list', 'account/rateLimits/read']);
    expect(requests[1]?.params).toMatchObject({ cwd: 'C:\\proyecto', model: 'gpt-5.6-sol', approvalPolicy: 'on-request' });
  });

  it('normalize_relanzadoConConversationId_pideThreadResumeTrasLaConfiguracion', () => {
    const adapter = codex();
    const requests = handshake(adapter, { ...launch, resume: true, conversationId: 'thread-9' });
    answer(adapter, requests, 'config/read', { jsonrpc: '2.0', result: { config: { model_provider: null } } });
    answer(adapter, adapter.takeOutgoing() as Rpc[], 'thread/read', { jsonrpc: '2.0', result: { thread: { id: 'thread-9', modelProvider: 'openai' } } });

    expect((adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'thread/resume')?.params).toMatchObject({ threadId: 'thread-9' });
  });

  it('encodeUserMessage_antesDelHilo_esperaYSaleComoTurnStartConElHilo', () => {
    const adapter = codex();
    const requests = handshake(adapter);

    expect(adapter.encodeUserMessage('hola')).toBeNull();
    expect(adapter.takeOutgoing()).toEqual([]);
    const events = answer(adapter, requests, 'thread/start', fixture('thread-start'));

    const threadId = (fixture('thread-start').result as { thread: { id: string } }).thread.id;
    expect(events[0]).toMatchObject({ kind: 'session_init', sessionId: threadId, model: 'gpt-5.6-sol' });
    const [turn] = adapter.takeOutgoing() as Rpc[];
    expect(turn).toMatchObject({ method: 'turn/start', params: { threadId, input: [{ type: 'text', text: 'hola', text_elements: [] }] } });
  });

  it('normalize_modelList_emiteElCatalogoSinOcultos', () => {
    const adapter = codex();
    const events = answer(adapter, handshake(adapter), 'model/list', fixture('model-list'));

    const models = (events[0] as unknown as { models: { id: string }[] }).models.map((m) => m.id);
    expect(events[0]?.kind).toBe('models_available');
    expect(models).toContain('gpt-5.6-sol');
  });

  // Medido sin cuenta: «authentication required». Es telemetria: no ensucia la conversacion.
  it('normalize_rateLimitsSinCuenta_noEmiteError', () => {
    const adapter = codex();
    expect(answer(adapter, handshake(adapter), 'account/rateLimits/read', fixture('rate-limits-read'))).toEqual([]);
  });

  it('normalize_rateLimitsConVentanas_usageLimitsDe5hY7d', () => {
    const adapter = codex();
    const events = answer(adapter, handshake(adapter), 'account/rateLimits/read', {
      result: { rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: 1_790_000_000 }, secondary: { usedPercent: 7, windowDurationMins: 10_080 } } },
    });

    expect(events).toEqual([{ kind: 'usage_limits', fiveHour: { utilization: 42, resetsAt: 1_790_000_000_000 }, sevenDay: { utilization: 7, resetsAt: null } }]);
  });
});

describe('CodexAdapter: turno', () => {
  it('normalize_contenidoMcpConClaveConocida_ocultaElValorEnTodoElEvento', () => {
    const key = 'clave-artificial-de-regresion';
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveAccount: () => ({ home: 'h', apiKey: key }) });
    adapter.buildSpawnPlan(launch);
    const raw = notification('item/completed', { item: { id: 'm', type: 'mcpToolCall', server: 's', tool: 't',
      status: 'completed', result: { content: [{ type: 'text', text: `respuesta ${key}` }] },
    } });

    const serialized = JSON.stringify(adapter.normalize(raw));

    expect(serialized.includes(key)).toBe(false);
    expect(serialized).toContain('[clave oculta]');
  });

  const stdioWithEnv = (env: Record<string, string>): LaunchParams => {
    const server = { name: 'srv', transport: 'stdio', source: 'user', onlyIn: null, extra: {}, secrets: {}, command: 'x', args: [], env, cwd: null };
    return { ...launch, shared: { mcpServers: [server], settingsFragment: null, claudeAiConnectors: true } } as unknown as LaunchParams;
  };
  const textEvent = (text: string): Rpc => notification('item/completed', { item: { id: 'm', type: 'mcpToolCall', server: 's', tool: 't',
    status: 'completed', result: { content: [{ type: 'text', text }] } } }) as Rpc;

  it('redact_valorCortoDeEnv_noSeEnmascara', () => {
    const adapter = codex();
    adapter.buildSpawnPlan(stdioWithEnv({ X: '1' }));
    const uuid = '0f1a2b3c-1111-4cf9-a1a1-0123456789ab';

    const serialized = JSON.stringify(adapter.normalize(textEvent(uuid)));

    expect(serialized).toContain(uuid);
    expect(serialized).not.toContain('[clave oculta]');
  });

  it('redact_valorLargoDeEnv_seEnmascara', () => {
    const adapter = codex();
    adapter.buildSpawnPlan(stdioWithEnv({ TOKEN: 'valor-largo-de-env' }));

    const serialized = JSON.stringify(adapter.normalize(textEvent('hola valor-largo-de-env')));

    expect(serialized).not.toContain('valor-largo-de-env');
    expect(serialized).toContain('[clave oculta]');
  });

  it('redact_apiKey_siempre', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveAccount: () => ({ home: 'h', apiKey: 'k1' }) });
    adapter.buildSpawnPlan(launch);

    const serialized = JSON.stringify(adapter.normalize(textEvent('clave k1')));

    expect(serialized).not.toContain('k1');
    expect(serialized).toContain('[clave oculta]');
  });

  it('normalize_errorMcpConCredencial_excluyeMensajeCrudo', () => {
    const adapter = codex();
    const raw = notification('item/completed', { item: {
      type: 'mcpToolCall', id: 'm', status: 'failed', server: 's', tool: 't', error: { message: 'detalle privado artificial' },
    } });

    const events = adapter.normalize(raw);

    expect(events).toMatchObject([{ result: { isError: true, output: 'La llamada MCP de Codex falló.' } }]);
  });

  it('encodeUserMessage_esfuerzoBajo_enviaLowEnTurnStart', () => {
    const adapter = codex();
    const requests = handshake(adapter, { ...launch, effort: 'low' });
    answer(adapter, requests, 'thread/start', fixture('thread-start'));

    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params?.effort).toBe('low');
    expect(requests.find((r) => r.method === 'thread/start')?.params?.effort).toBeUndefined();
  });

  it('threadStart_modeloVacio_sinCampoModel', () => {
    const requests = handshake(codex(), { ...launch, model: '' });

    expect(requests.find((r) => r.method === 'thread/start')?.params).not.toHaveProperty('model');
  });

  it('threadStart_conModelo_llevaElCampoModel', () => {
    const requests = handshake(codex());

    expect(requests.find((r) => r.method === 'thread/start')?.params?.model).toBe('gpt-5.6-sol');
  });

  it('turnStart_modeloVacio_sinCampoModel', () => {
    const adapter = codex();
    const requests = handshake(adapter, { ...launch, model: '' });
    answer(adapter, requests, 'thread/start', fixture('thread-start'));

    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).not.toHaveProperty('model');
  });

  it.each([undefined, ''])('encodeUserMessage_sinEsfuerzoConservaElDelCli_%s', (effort) => {
    const adapter = codex();
    const requests = handshake(adapter, { ...launch, effort });
    answer(adapter, requests, 'thread/start', fixture('thread-start'));

    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).not.toHaveProperty('effort');
  });

  // Secuencia medida de un turno sin credencial: errores con willRetry (no se pintan) y el turno
  // interrumpido termina con su `result`.
  it('normalize_turnoMedidoInterrumpido_soloElResultInterrupted', () => {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));
    const notifications = fixture('turn-notifications') as unknown as Record<string, unknown>[];

    const events = notifications.flatMap((n) => adapter.normalize(n));

    expect(events).toEqual([{ kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: null } }]);
  });

  it('encodeInterrupt_conTurnoEnCurso_pideTurnInterrupt', () => {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));
    adapter.encodeUserMessage('hola');
    const [turnStart] = adapter.takeOutgoing() as Rpc[];
    adapter.normalize({ ...fixture('turn-start'), id: turnStart!.id });

    const turnId = (fixture('turn-start').result as { turn: { id: string } }).turn.id;
    expect(adapter.encodeInterrupt()).toMatchObject({ method: 'turn/interrupt', params: { turnId } });
  });

  it('encodeInterrupt_sinTurno_null', () => {
    expect(codex().encodeInterrupt()).toBeNull();
  });

  it('normalize_turnoCompletoDelEsquema_deltaToolsUsoYResult', () => {
    const adapter = codex();
    const command = { id: 'c1', type: 'commandExecution', command: 'ls', cwd: 'C:\\p', commandActions: [] };
    const events = [
      notification('item/agentMessage/delta', { delta: 'Hola', itemId: 'm', threadId: 't', turnId: 'u' }),
      notification('item/started', { item: { ...command, status: 'inProgress' }, threadId: 't', turnId: 'u', startedAtMs: 1 }),
      notification('item/completed', { item: { ...command, status: 'completed', exitCode: 0, aggregatedOutput: 'a.txt' }, threadId: 't', turnId: 'u', completedAtMs: 2 }),
      notification('thread/tokenUsage/updated', {
        threadId: 't',
        turnId: 'u',
        tokenUsage: { last: { inputTokens: 10, cachedInputTokens: 4, outputTokens: 2, reasoningOutputTokens: 1, totalTokens: 12 }, total: {} },
      }),
      notification('turn/completed', { threadId: 't', turn: { id: 'u', items: [], status: 'completed', error: null } }),
    ].flatMap((raw) => adapter.normalize(raw));

    expect(events.map((e) => e.kind)).toEqual(['stream_delta', 'tool_use', 'tool_result', 'result']);
    expect(events[2]).toMatchObject({ result: { toolUseId: 'c1', isError: false, output: 'a.txt' } });
    expect(events[3]).toMatchObject({ result: { usage: { inputTokens: 10, outputTokens: 2, thinkingTokens: 1, cacheReadTokens: 4 } } });
  });

  // El uso del turno es lo que crece el total del hilo durante el turno. `last` es solo la última llamada al modelo:
  // un turno con herramientas hace varias.
  describe('uso de tokens por turno', () => {
    const usage = (last: [number, number, number], total: [number, number, number]) => notification('thread/tokenUsage/updated', {
      threadId: 't', turnId: 'u',
      tokenUsage: {
        last: { inputTokens: last[0], cachedInputTokens: last[1], outputTokens: last[2], reasoningOutputTokens: 0, totalTokens: last[0] + last[2] },
        total: { inputTokens: total[0], cachedInputTokens: total[1], outputTokens: total[2], reasoningOutputTokens: 0, totalTokens: total[0] + total[2] },
      },
    });
    const completed = notification('turn/completed', { threadId: 't', turn: { id: 'u', items: [], status: 'completed', error: null } });
    const resultUsage = (adapter: CodexAdapter, raws: unknown[]) => {
      const result = raws.flatMap((raw) => adapter.normalize(raw)).find((e) => e.kind === 'result');
      return result?.kind === 'result' ? result.result.usage : undefined;
    };

    it('normalize_dosLlamadasEnUnTurno_sumaLasDos', () => {
      const adapter = codex();

      const turn = resultUsage(adapter, [usage([25_000, 20_000, 30], [25_000, 20_000, 30]), usage([41_000, 38_000, 25], [66_000, 58_000, 55]), completed]);

      expect(turn).toMatchObject({ inputTokens: 66_000, cacheReadTokens: 58_000, outputTokens: 55 });
    });

    it('normalize_notificacionRepetida_noCuentaDosVeces', () => {
      const adapter = codex();
      const same = usage([25_000, 20_000, 30], [25_000, 20_000, 30]);

      expect(resultUsage(adapter, [same, same, completed])).toMatchObject({ inputTokens: 25_000, outputTokens: 30 });
    });

    it('normalize_segundoTurno_soloLoQueCrecioEnEse', () => {
      const adapter = codex();
      resultUsage(adapter, [usage([25_000, 20_000, 30], [25_000, 20_000, 30]), completed]);

      expect(resultUsage(adapter, [usage([27_000, 25_000, 10], [52_000, 45_000, 40]), completed])).toMatchObject({ inputTokens: 27_000, cacheReadTokens: 25_000, outputTokens: 10 });
    });

    it('normalize_hiloReanudado_noCuentaElHistorialDelTotal', () => {
      // Primer dato del proceso: el total arrastra lo de antes de reanudar; del turno solo es la llamada.
      const adapter = codex();

      expect(resultUsage(adapter, [usage([30_000, 28_000, 12], [500_000, 400_000, 900]), completed])).toMatchObject({ inputTokens: 30_000, outputTokens: 12 });
    });
  });

  it('normalize_turnoFallido_errorVisibleYResultDeError', () => {
    const events = codex().normalize(notification('turn/completed', { threadId: 't', turn: { id: 'u', items: [], status: 'failed', error: { message: 'cuota' } } }));

    expect(events[0]).toMatchObject({ kind: 'error', localized: { key: 'events.codex.turnFailed', values: { detail: 'cuota' } } });
    expect(events[1]).toMatchObject({ kind: 'result', result: { isError: true, subtype: 'failed' } });
  });

  it('normalize_mcpMedido0160_conservaContenidoTextualDelResultado', () => {
    const raw = notification('item/completed', { threadId: 't', turnId: 'u', item: fixture('real-mcp-0160') });
    expect(codex().normalize(raw)).toMatchObject([{ kind: 'tool_result', result: {
      toolUseId: 'mcp-measured', isError: false, output: 'MAGE_MCP_ENV_OK',
    } }]);
  });

  it('normalize_mcpFallido_muestraErrorYOmiteContenidoBinario', () => {
    const events = codex().normalize(notification('item/completed', { item: {
      type: 'mcpToolCall', id: 'm', server: 's', tool: 't', status: 'failed', result: null, error: { message: 'rechazado' },
    } }));

    expect(events).toMatchObject([{ result: { isError: true, output: 'La llamada MCP de Codex falló.' } }]);
  });

  it('normalize_mcpConImagenYTextos_omiteBinarioYConservaTextos', () => {
    const events = codex().normalize(notification('item/completed', { item: {
      type: 'mcpToolCall', id: 'm', server: 's', tool: 't', status: 'completed',
      result: { content: [{ type: 'image', data: 'binario' }, { type: 'text', text: 'uno' }, null, { type: 'text', text: 'dos' }] },
    } }));

    expect(events).toMatchObject([{ result: { output: 'uno\ndos' } }]);
  });

  it('normalize_errorDefinitivoConLaClaveDentro_laOculta', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveAccount: () => ({ home: 'h', apiKey: 'sk-mage-spike-falsa' }) });
    adapter.buildSpawnPlan(launch);

    const events = adapter.normalize(
      notification('error', { willRetry: false, error: { message: 'unauthorized', additionalDetails: 'Incorrect API key provided: sk-mage-spike-falsa.' }, threadId: 't', turnId: 'u' }),
    );

    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain('sk-mage-spike-falsa');
  });

  it('encodeSetModelYPermisos_aplicanAlSiguienteTurno', () => {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));

    expect(adapter.encodeSetModel('gpt-5.5')).toBeNull();
    expect(adapter.encodeSetPermissionMode(':workspace')).toBeNull();
    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).toMatchObject({ model: 'gpt-5.5', permissions: ':workspace' });
  });

  it('encodeSetPermissionMode_presetAuto_aplicaPerfilYPoliticaEnElTurno', () => {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));

    adapter.encodeSetPermissionMode(':workspace|never');
    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).toMatchObject({ permissions: ':workspace', approvalPolicy: 'never' });
  });

  it('encodeSetEffort_sesionViva_aplicaAlSiguienteTurno', () => {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));

    expect(adapter.encodeSetEffort('ultra')).toBeNull();
    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).toMatchObject({ effort: 'ultra' });
    expect(() => adapter.encodeSetEffort('imposible')).toThrow(/imposible/);
  });
});

describe('CodexAdapter: aprobaciones (forma del esquema)', () => {
  it('normalize_aprobacionDeEdicionMedida_incluyeDiffDelItemPendiente', () => {
    const adapter = codex();
    const changes = fixture('real-file-change-0160').changes;
    adapter.normalize(notification('item/started', { item: { type: 'fileChange', id: 'edit-1', status: 'inProgress', changes } }));
    const approval = { id: 9, method: 'item/fileChange/requestApproval', params: { itemId: 'edit-1', threadId: 't', turnId: 'u', grantRoot: null } };
    const events = adapter.normalize(approval);

    expect(events).toMatchObject([{ request: { input: { changes } } }]);
  });

  it('normalize_edicionCompletada_limpiaElDiffPendiente', () => {
    const adapter = codex();
    const changes = fixture('real-file-change-0160').changes;
    adapter.normalize(notification('item/started', { item: { type: 'fileChange', id: 'edit-1', status: 'inProgress', changes } }));
    adapter.normalize(notification('item/completed', { item: { type: 'fileChange', id: 'edit-1', status: 'completed', changes } }));
    const approval = { id: 10, method: 'item/fileChange/requestApproval', params: { itemId: 'edit-1', threadId: 't', turnId: 'u', grantRoot: null } };

    const events = adapter.normalize(approval);

    expect(events).toMatchObject([{ request: { input: { grantRoot: null } } }]);
    expect(JSON.stringify(events)).not.toContain('MAGE_EDIT_OK');
  });

  it('normalize_peticionDeAprobacionDeComando_permissionRequestYRespuestaAccept', () => {
    const adapter = codex();
    const events = adapter.normalize({
      jsonrpc: '2.0',
      id: 7,
      method: 'item/commandExecution/requestApproval',
      params: { itemId: 'item-1', threadId: 't', turnId: 'u', startedAtMs: 1, command: 'git push', cwd: 'C:\\proyecto', reason: 'red' },
    });

    expect(events[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'codex-7', toolUseId: 'item-1', toolName: 'Bash', input: { command: 'git push' } } });
    expect(adapter.encodePermissionResponse({ requestId: 'codex-7', toolUseId: 'item-1' }, { behavior: 'allow' })).toEqual({ jsonrpc: '2.0', id: 7, result: { decision: 'accept' } });
  });

  const commandApproval = (adapter: ReturnType<typeof codex>) =>
    adapter.normalize({ jsonrpc: '2.0', id: 7, method: 'item/commandExecution/requestApproval', params: { itemId: 'item-1', threadId: 't', turnId: 'u', startedAtMs: 1, command: 'npm test', cwd: '/p' } });

  it('encodePermissionResponse_comandoEnEstaSesion_acceptForSession', () => {
    const adapter = codex();
    commandApproval(adapter);

    expect(adapter.encodePermissionResponse({ requestId: 'codex-7', toolUseId: 'item-1' }, { behavior: 'allow', scope: 'session' })).toEqual({ jsonrpc: '2.0', id: 7, result: { decision: 'acceptForSession' } });
  });

  it('encodePermissionResponse_permisosEnEstaSesion_scopeSession', () => {
    const adapter = codex();
    const permissions = { fileSystem: { write: ['/p'] } };
    adapter.normalize({ jsonrpc: '2.0', id: 8, method: 'item/permissions/requestApproval', params: { itemId: 'item-2', threadId: 't', turnId: 'u', cwd: '/p', permissions } });

    const response = adapter.encodePermissionResponse({ requestId: 'codex-8', toolUseId: 'item-2' }, { behavior: 'allow', scope: 'session' }) as { result: { scope: string; permissions: unknown } };

    expect(response.result.scope).toBe('session');
    expect(response.result.permissions).toEqual(permissions);
  });

  it('encodePermissionResponse_siempre_lanza', () => {
    const adapter = codex();
    commandApproval(adapter);

    expect(() => adapter.encodePermissionResponse({ requestId: 'codex-7', toolUseId: 'item-1' }, { behavior: 'allow', scope: 'always' })).toThrow(/siempre/);
  });

  it('encodePermissionResponse_siempreRechazado_noPierdeLaPeticion', () => {
    const adapter = codex();
    commandApproval(adapter);
    const ref = { requestId: 'codex-7', toolUseId: 'item-1' };
    expect(() => adapter.encodePermissionResponse(ref, { behavior: 'allow', scope: 'always' })).toThrow();

    expect(adapter.encodePermissionResponse(ref, { behavior: 'allow' })).toEqual({ jsonrpc: '2.0', id: 7, result: { decision: 'accept' } });
  });

  it('approvalRequest_comando_ofreceSoloEstaSesion', () => {
    const events = commandApproval(codex());

    expect(events[0]).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session'] } });
  });

  it('encodePermissionResponse_denegar_decline', () => {
    const adapter = codex();
    adapter.normalize({ jsonrpc: '2.0', id: 'x', method: 'item/fileChange/requestApproval', params: { itemId: 'i', threadId: 't', turnId: 'u', startedAtMs: 1 } });

    expect(adapter.encodePermissionResponse({ requestId: 'codex-x', toolUseId: 'i' }, { behavior: 'deny', message: 'no' })).toEqual({ jsonrpc: '2.0', id: 'x', result: { decision: 'decline' } });
  });

  it('encodePermissionResponse_desconocida_lanzaConElId', () => {
    expect(() => codex().encodePermissionResponse({ requestId: 'codex-99', toolUseId: 'i' }, { behavior: 'allow' })).toThrow(/codex-99/);
  });

  it('encodePermissionResponse_desconocida_lanzaUnErrorDeCaraAlUsuarioConLaClave', () => {
    const act = (): unknown => codex().encodePermissionResponse({ requestId: 'codex-99', toolUseId: 'i' }, { behavior: 'allow' });

    expect(act).toThrow(UserFacingError);
    try { act(); } catch (err) {
      expect((err as UserFacingError).localized).toEqual({ key: 'errors.engine.codexApprovalUnknown', values: { requestId: 'codex-99' } });
    }
  });

  it('encodeElicitationResponse_desconocida_lanzaUnErrorDeCaraAlUsuarioConLaClave', () => {
    const act = (): unknown => codex().encodeElicitationResponse({ requestId: 'nope', action: 'cancel' } as never);

    expect(act).toThrow(UserFacingError);
    try { act(); } catch (err) {
      expect((err as UserFacingError).localized).toEqual({ key: 'errors.engine.elicitationUnknown', values: { requestId: 'nope' } });
    }
  });

  it('normalize_peticionQueMageNoImplementa_contestaConError', () => {
    const adapter = codex();

    expect(adapter.normalize({ jsonrpc: '2.0', id: 3, method: 'item/tool/requestUserInput', params: {} })).toEqual([]);
    expect(adapter.takeOutgoing()).toEqual([{ jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'Mage no implementa item/tool/requestUserInput' } }]);
  });

  it('normalize_serverRequestResolved_cancelaLaTarjeta', () => {
    const adapter = codex();
    adapter.normalize({ jsonrpc: '2.0', id: 4, method: 'item/fileChange/requestApproval', params: { itemId: 'i', threadId: 't', turnId: 'u', startedAtMs: 1 } });

    expect(adapter.normalize(notification('serverRequest/resolved', { requestId: 4, threadId: 't' }))).toEqual([{ kind: 'permission_cancelled', requestId: 'codex-4' }]);
  });
});

// Puente de instrucciones, medido con `spike/codex-spike.mjs --instructions`.
describe('CodexAdapter: puente de instrucciones', () => {
  const PROJECT = { scope: 'project', path: 'C:\\proyecto\\CLAUDE.md', content: '# Proyecto' } as const;
  const USER = { scope: 'user', path: 'C:\\Users\\u\\.claude\\CLAUDE.md', content: '# Global' } as const;
  const FALLBACK = 'project_doc_fallback_filenames=["CLAUDE.md"]';

  it('buildSpawnPlan_claudeMdDelProyecto_pasaElFallbackDeCodex', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: () => [PROJECT] });

    const plan = adapter.buildSpawnPlan(launch);

    expect(plan.args).toContain(FALLBACK);
  });

  it('buildSpawnPlan_sinNadaQuePuentear_niFallbackNiDeveloperInstructions', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: () => [] });

    const requests = handshake(adapter);

    expect(requests.find((r) => r.method === 'thread/start')?.params?.developerInstructions).toBeUndefined();
    expect(adapter.buildSpawnPlan(launch).args).not.toContain(FALLBACK);
  });

  it('normalize_claudeMdGlobal_vaEnDeveloperInstructionsDelThreadStart', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: () => [USER] });

    const requests = handshake(adapter);

    const instructions = requests.find((r) => r.method === 'thread/start')?.params?.developerInstructions;
    expect(instructions).toContain('# Global');
    expect(instructions).toContain(USER.path);
  });

  it('buildSpawnPlan_soloGlobal_noPasaElFallback', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: () => [USER] });

    expect(adapter.buildSpawnPlan(launch).args).not.toContain(FALLBACK);
  });

  // Medido: en thread/resume el hilo conserva las del inicio y las nuevas se ignoran.
  it('normalize_relanzadoConConversationId_resumeSinDeveloperInstructions', () => {
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: () => [USER] });

    const requests = handshake(adapter, { ...launch, resume: true, conversationId: 'thread-9' });
    answer(adapter, requests, 'config/read', { jsonrpc: '2.0', result: { config: { model_provider: null } } });
    answer(adapter, adapter.takeOutgoing() as Rpc[], 'thread/read', { jsonrpc: '2.0', result: { thread: { id: 'thread-9', modelProvider: 'openai' } } });

    const resume = (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'thread/resume');
    expect(resume).toBeDefined();
    expect(resume?.params?.developerInstructions).toBeUndefined();
  });

  it('buildSpawnPlan_conYSinCuentaPropia_resuelveConSuCodexHomeONull', () => {
    const seen: (string | null)[] = [];
    const record = (_cwd: string, home: string | null): readonly [] => {
      seen.push(home);
      return [];
    };
    const withAccount = new CodexAdapter({ resolveBinary: () => 'codex', resolveAccount: () => ({ home: 'C:\\Users\\u\\.codex-b', apiKey: null }), resolveInstructions: record });

    withAccount.buildSpawnPlan(launch);
    new CodexAdapter({ resolveBinary: () => 'codex', resolveInstructions: record }).buildSpawnPlan(launch);

    expect(seen).toEqual(['C:\\Users\\u\\.codex-b', null]);
  });
});

describe('CodexAdapter: directo (turn/steer)', () => {
  // Hilo abierto y `turn/start` mandado. Con `turnId`, ademas contestado con ese id.
  function inTurn(turnId: string | null): { adapter: CodexAdapter; turnStart: Rpc } {
    const adapter = codex();
    const requests = handshake(adapter);
    answer(adapter, requests, 'thread/start', fixture('thread-start'));
    adapter.encodeUserMessage('primero');
    const turnStart = (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'turn/start')!;
    if (turnId !== null) adapter.normalize({ jsonrpc: '2.0', id: turnStart.id, result: { turn: { id: turnId } } });
    return { adapter, turnStart };
  }
  const steerOf = (adapter: CodexAdapter): Rpc => (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'turn/steer')!;
  const threadIdOf = (): string => (fixture('thread-start').result as { thread: { id: string } }).thread.id;
  const completed = (): unknown => notification('turn/completed', { threadId: 't', turn: { id: 'u', items: [], status: 'completed', error: null } });

  // Manda un directo 'm1' en un turno 't1' y contesta su `turn/steer` con `response`.
  function steerAnswered(response: Record<string, unknown>): ReturnType<CodexAdapter['normalize']> {
    const { adapter } = inTurn('t1');
    adapter.encodeSteer('m1', 'x');
    const steer = steerOf(adapter);
    return adapter.normalize({ jsonrpc: '2.0', id: steer.id, ...response });
  }

  it('encodeSteer_conTurnoActivo_mandaTurnSteerConElTurnoEsperado', () => {
    const { adapter } = inTurn('t1');

    const encoding = adapter.encodeSteer('m1', 'x');

    expect(encoding).toEqual({ kind: 'write', payload: null });
    expect(steerOf(adapter)).toMatchObject({
      method: 'turn/steer',
      params: { threadId: threadIdOf(), expectedTurnId: 't1', input: [{ type: 'text', text: 'x', text_elements: [] }] },
    });
  });

  it('normalize_turnSteerAceptado_emiteActiveTurn', () => {
    const events = steerAnswered({ result: { turnId: 't1' } });

    expect(events).toEqual([{ kind: 'steer_result', messageId: 'm1', outcome: 'active_turn' }]);
  });

  it('normalize_turnSteerTardio_emiteNoActiveTurn', () => {
    const events = steerAnswered({ error: { code: -32600, message: 'no active turn to steer' } });

    expect(events).toEqual([{ kind: 'steer_result', messageId: 'm1', outcome: 'no_active_turn' }]);
  });

  it('normalize_turnSteerConOtroTurno_emiteNoActiveTurn', () => {
    const events = steerAnswered({ error: { code: -32600, message: 'expected active turn id `t1` but found `t2`' } });

    expect(events).toEqual([{ kind: 'steer_result', messageId: 'm1', outcome: 'no_active_turn' }]);
  });

  it('normalize_turnSteerEnReview_emiteNotSteerableConSuTipo', () => {
    const events = steerAnswered({
      error: {
        code: -32600, message: 'cannot steer a review turn',
        data: { message: 'cannot steer a review turn', codexErrorInfo: { activeTurnNotSteerable: { turnKind: 'review' } }, additionalDetails: null, misalignment: null },
      },
    });

    expect(events).toEqual([{ kind: 'steer_result', messageId: 'm1', outcome: 'not_steerable', turnKind: 'review' }]);
  });

  it('normalize_turnSteerEnCompact_emiteNotSteerableCompact', () => {
    const events = steerAnswered({
      error: {
        code: -32600, message: 'cannot steer a compact turn',
        data: { message: 'cannot steer a compact turn', codexErrorInfo: { activeTurnNotSteerable: { turnKind: 'compact' } }, additionalDetails: null, misalignment: null },
      },
    });

    expect(events).toEqual([{ kind: 'steer_result', messageId: 'm1', outcome: 'not_steerable', turnKind: 'compact' }]);
  });

  it('normalize_turnSteerOtroError_emiteFailedConDetalle', () => {
    const events = steerAnswered({ error: { code: -32603, message: 'boom' } });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'steer_result', messageId: 'm1', outcome: 'failed', localized: { key: 'events.codex.requestRejected' } });
  });

  it('encodeSteer_sinTurno_resuelveNoActiveTurnSinEscribir', () => {
    const adapter = codex();
    const requests = handshake(adapter);
    answer(adapter, requests, 'thread/start', fixture('thread-start'));

    const encoding = adapter.encodeSteer('m1', 'x');

    expect(encoding).toEqual({ kind: 'resolved', outcome: 'no_active_turn' });
    expect((adapter.takeOutgoing() as Rpc[]).some((r) => r.method === 'turn/steer')).toBe(false);
  });

  it('encodeSteer_turnStartSinRespuesta_esperaYSaleConElTurno', () => {
    const { adapter, turnStart } = inTurn(null);

    const encoding = adapter.encodeSteer('m1', 'x');
    const before = (adapter.takeOutgoing() as Rpc[]).some((r) => r.method === 'turn/steer');
    const events = adapter.normalize({ jsonrpc: '2.0', id: turnStart.id, result: { turn: { id: 't9' } } });

    expect(encoding).toEqual({ kind: 'write', payload: null });
    expect(before).toBe(false);
    expect(events).toEqual([]);
    expect(steerOf(adapter)).toMatchObject({ params: { expectedTurnId: 't9' } });
  });

  it('normalize_turnStartRechazadoConDirectoEsperando_emiteNoActiveTurn', () => {
    const { adapter, turnStart } = inTurn(null);
    adapter.encodeSteer('m1', 'x');

    const events = adapter.normalize({ jsonrpc: '2.0', id: turnStart.id, error: { code: -32603, message: 'x' } });

    expect(events).toContainEqual(expect.objectContaining({ kind: 'error' }));
    expect(events).toContainEqual({ kind: 'steer_result', messageId: 'm1', outcome: 'no_active_turn' });
  });

  it('normalize_turnCompletedConDirectoEsperando_emiteNoActiveTurn', () => {
    const { adapter } = inTurn(null);
    adapter.encodeSteer('m1', 'x');

    const events = adapter.normalize(completed());

    expect(events).toContainEqual({ kind: 'steer_result', messageId: 'm1', outcome: 'no_active_turn' });
  });

  it('normalize_turnCompleted_trasElCierreUnDirectoNoTieneTurno', () => {
    const { adapter } = inTurn('t1');
    adapter.normalize(completed());

    const encoding = adapter.encodeSteer('m1', 'x');

    expect(encoding).toEqual({ kind: 'resolved', outcome: 'no_active_turn' });
  });

  it('buildSpawnPlan_conDirectoEsperando_loOlvida', () => {
    const { adapter } = inTurn(null);
    adapter.encodeSteer('m1', 'x');

    adapter.buildSpawnPlan(launch);
    adapter.takeOutgoing();
    const events = adapter.normalize(completed());

    expect(events.some((event) => event.kind === 'steer_result')).toBe(false);
  });
});

describe('CodexAdapter: id propio del mensaje', () => {
  function withThread(): { adapter: CodexAdapter; requests: Rpc[] } {
    const adapter = codex();
    const requests = handshake(adapter);
    answer(adapter, requests, 'thread/start', fixture('thread-start'));
    return { adapter, requests };
  }

  it('encodeUserMessage_withMessageId_turnStartCarriesClientUserMessageId', () => {
    const { adapter } = withThread();

    adapter.encodeUserMessage('hola', [], 'm-1');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params?.clientUserMessageId).toBe('m-1');
  });

  it('encodeUserMessage_beforeThread_keepsMessageIdUntilTurnStart', () => {
    const adapter = codex();
    const requests = handshake(adapter);

    adapter.encodeUserMessage('hola', [], 'm-2');
    answer(adapter, requests, 'thread/start', fixture('thread-start'));

    const turnStart = (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'turn/start');
    expect(turnStart?.params?.clientUserMessageId).toBe('m-2');
  });

  it('encodeUserMessage_withoutMessageId_turnStartHasNoClientUserMessageId', () => {
    const { adapter } = withThread();

    adapter.encodeUserMessage('hola');

    expect((adapter.takeOutgoing() as Rpc[])[0]?.params).not.toHaveProperty('clientUserMessageId');
  });

  it('encodeSteer_carriesClientUserMessageId', () => {
    const { adapter } = withThread();
    adapter.encodeUserMessage('primero');
    const turnStart = (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'turn/start')!;
    adapter.normalize({ jsonrpc: '2.0', id: turnStart.id, result: { turn: { id: 't1' } } });

    adapter.encodeSteer('m-3', 'x');

    const steer = (adapter.takeOutgoing() as Rpc[]).find((r) => r.method === 'turn/steer');
    expect(steer?.params?.clientUserMessageId).toBe('m-3');
  });
});

describe('CodexAdapter: peticiones al motor', () => {
  function withThread(): CodexAdapter {
    const adapter = codex();
    answer(adapter, handshake(adapter), 'thread/start', fixture('thread-start'));
    return adapter;
  }
  const THREAD = (fixture('thread-start').result as { thread: { id: string } }).thread.id;

  it('encodeEngineRequest_threadRevert_buildsJsonRpc', () => {
    const adapter = withThread();

    const message = adapter.encodeEngineRequest('r1', { kind: 'thread_revert', beforeTurnId: 't9' }) as Rpc;

    expect(message).toMatchObject({ method: 'thread/revert', params: { threadId: THREAD, beforeTurnId: 't9' } });
  });

  it('encodeEngineRequest_threadForkExcludesTurns', () => {
    const adapter = withThread();

    const message = adapter.encodeEngineRequest('r1', { kind: 'thread_fork', lastTurnId: 't3' }) as Rpc;

    expect(message).toMatchObject({ method: 'thread/fork', params: { threadId: THREAD, lastTurnId: 't3', excludeTurns: true } });
  });

  it('encodeEngineRequest_threadTurnsWithCursor_includesCursor', () => {
    const adapter = withThread();

    const first = adapter.encodeEngineRequest('r1', { kind: 'thread_turns', cursor: null }) as Rpc;
    const next = adapter.encodeEngineRequest('r2', { kind: 'thread_turns', cursor: 'c1' }) as Rpc;

    expect(first).toMatchObject({ method: 'thread/turns/list', params: { threadId: THREAD, itemsView: 'full', sortDirection: 'asc' } });
    expect(first.params).not.toHaveProperty('cursor');
    expect(next.params?.cursor).toBe('c1');
  });

  it('encodeEngineRequest_withoutThread_throws', () => {
    const adapter = codex();
    handshake(adapter);

    expect(() => adapter.encodeEngineRequest('r1', { kind: 'thread_turns', cursor: null })).toThrow('r1');
  });

  it('encodeEngineRequest_claudeOnlyKind_throws', () => {
    expect(() => withThread().encodeEngineRequest('r1', { kind: 'rewind_files', userMessageUuid: 'u', dryRun: true })).toThrow('rewind_files');
  });

  it('normalize_engineResponseOk_carriesResult', () => {
    const adapter = withThread();
    const message = adapter.encodeEngineRequest('r1', { kind: 'thread_turns', cursor: null }) as Rpc;

    const events = adapter.normalize({ jsonrpc: '2.0', id: message.id, result: { data: [] } });

    expect(events).toEqual([{ kind: 'engine_response', requestId: 'r1', ok: true, result: { data: [] }, error: null }]);
  });

  it('normalize_engineResponseError_carriesCodeAndMessage', () => {
    const adapter = withThread();
    const message = adapter.encodeEngineRequest('r1', { kind: 'thread_revert', beforeTurnId: 't9' }) as Rpc;

    const events = adapter.normalize({ jsonrpc: '2.0', id: message.id, error: { code: -32600, message: 'forked history still references it' } });

    expect(events).toEqual([{ kind: 'engine_response', requestId: 'r1', ok: false, result: null, error: '-32600 forked history still references it' }]);
  });

  it('afterThread_historyModeLegacy_emitsThreadHistoryLegacy', () => {
    const adapter = codex();
    const requests = handshake(adapter);

    const events = answer(adapter, requests, 'thread/start', fixture('thread-start'));

    expect(events).toContainEqual({ kind: 'thread_history', mode: 'legacy' });
  });

  it('afterThread_historyModeMissing_emitsThreadHistoryNull', () => {
    const adapter = codex();
    const requests = handshake(adapter);
    const response = structuredClone(fixture('thread-start')) as { result: { thread: Record<string, unknown> } };
    delete response.result.thread.historyMode;

    const events = answer(adapter, requests, 'thread/start', response);

    expect(events).toContainEqual({ kind: 'thread_history', mode: null });
  });
});

// Medido con codex-cli 0.164.0 (`spike/codex-migrated-provider-spike.mjs`): `thread/resume` usa el `model_provider` del
// `session_meta` del hilo, no el configurado, y nada más reanudar abre un WebSocket a ese proveedor. `thread/read`
// (solo metadatos) da ese proveedor sin reanudar; `config/read`, el configurado de la cuenta.
describe('CodexAdapter — proveedor al reanudar', () => {
  const RESUME: LaunchParams = { ...launch, resume: true, conversationId: 'thread-9' };
  const withAccount = (apiKey: string | null): CodexAdapter => new CodexAdapter({ resolveBinary: () => 'codex', resolveAccount: () => ({ home: 'h', apiKey }) });
  const configRead = (provider: string | null): Record<string, unknown> => ({ jsonrpc: '2.0', result: { config: { model_provider: provider }, layers: null, origins: {} } });
  const withProvider = (provider: unknown): Record<string, unknown> => (provider === undefined ? {} : { modelProvider: provider });
  const threadRead = (provider: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', result: { thread: { id: 'thread-9', ...withProvider(provider) } } });
  const resumed = (provider: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', result: { thread: { id: 'thread-9' }, model: 'gpt-5.6-sol', ...withProvider(provider) } });
  const mismatch = (thread: string, account: string): unknown => [{ kind: 'error', localized: { key: 'events.codex.resumeProviderMismatch', values: { thread, account } } }];

  // Arranca un relanzado con un mensaje en cola y contesta a `config/read`; devuelve lo que se pidió después.
  function resumeWithConfig(adapter: CodexAdapter, configured: string | null): Rpc[] {
    const requests = handshake(adapter, RESUME);
    adapter.encodeUserMessage('hola');
    answer(adapter, requests, 'config/read', configRead(configured));
    return adapter.takeOutgoing() as Rpc[];
  }

  it('normalize_relanzado_leeLaConfiguracionYElHiloAntesDeReanudar', () => {
    const adapter = codex();

    const requests = handshake(adapter, RESUME);

    expect(requests.map((r) => r.method)).toEqual(['initialized', 'config/read', 'model/list', 'account/rateLimits/read']);
    expect(requests[1]?.params).toEqual({ cwd: 'C:\\proyecto' });
    answer(adapter, requests, 'config/read', configRead(null));
    const afterConfig = adapter.takeOutgoing() as Rpc[];
    expect(afterConfig).toEqual([expect.objectContaining({ method: 'thread/read', params: { threadId: 'thread-9', includeTurns: false } })]);
    answer(adapter, afterConfig, 'thread/read', threadRead('openai'));
    expect(adapter.takeOutgoing()).toEqual([expect.objectContaining({ method: 'thread/resume', params: expect.objectContaining({ threadId: 'thread-9', cwd: 'C:\\proyecto' }) })]);
  });

  it.each([
    ['suscripcion', null, null, 'openai'],
    ['clave de OpenAI', 'sk-cuenta', 'mage-openai', 'mage-openai'],
    ['otro proveedor en su config.toml', null, 'mage-otro', 'mage-otro'],
  ])('normalize_hiloConElProveedorDeLaCuenta_%s_reanudaYMandaElMensajeEncolado', (_kind, apiKey, configured, provider) => {
    const adapter = withAccount(apiKey);
    answer(adapter, resumeWithConfig(adapter, configured), 'thread/read', threadRead(provider));

    const events = answer(adapter, adapter.takeOutgoing() as Rpc[], 'thread/resume', resumed(provider));

    expect(events[0]).toMatchObject({ kind: 'session_init', sessionId: 'thread-9' });
    expect((adapter.takeOutgoing() as Rpc[]).map((r) => r.method)).toEqual(['turn/start']);
  });

  it.each([
    ['suscripcion', null, null, 'mage-openai', 'openai'],
    ['clave de OpenAI', 'sk-cuenta', 'mage-openai', 'openai', 'mage-openai'],
    ['otro proveedor en su config.toml', null, 'mage-otro', 'openai', 'mage-otro'],
  ])('normalize_hiloConOtroProveedorQueElDeLaCuenta_%s_avisaYNoLoReanuda', (_kind, apiKey, configured, thread, account) => {
    const adapter = withAccount(apiKey);
    const afterConfig = resumeWithConfig(adapter, configured);

    const events = answer(adapter, afterConfig, 'thread/read', threadRead(thread));

    expect(events).toEqual(mismatch(thread, account));
    adapter.encodeUserMessage('otro mensaje');
    expect(adapter.takeOutgoing()).toEqual([]);
  });

  it('normalize_hiloSinModelProvider_avisaYNoLoReanuda', () => {
    const adapter = codex();

    const events = answer(adapter, resumeWithConfig(adapter, null), 'thread/read', threadRead(undefined));

    expect(events).toEqual(mismatch('?', 'openai'));
    expect(adapter.takeOutgoing()).toEqual([]);
  });

  it('normalize_resumeConOtroProveedorQueElLeido_avisaYNoMandaElMensaje', () => {
    const adapter = withAccount('sk-cuenta');
    answer(adapter, resumeWithConfig(adapter, 'mage-openai'), 'thread/read', threadRead('mage-openai'));

    const events = answer(adapter, adapter.takeOutgoing() as Rpc[], 'thread/resume', resumed('openai'));

    expect(events).toEqual(mismatch('openai', 'mage-openai'));
    expect(adapter.takeOutgoing()).toEqual([]);
  });

  it.each([
    ['config/read', 'config'],
    ['thread/read', 'threadMeta'],
  ])('normalize_%sRechazado_avisaYNoReanuda', (method, kind) => {
    const adapter = codex();
    const requests = method === 'config/read' ? handshake(adapter, RESUME) : resumeWithConfig(adapter, null);
    adapter.encodeUserMessage('hola');

    const events = answer(adapter, requests, method, { jsonrpc: '2.0', error: { code: -32603, message: 'sin datos' } });

    expect(events[0]).toMatchObject({ kind: 'error', localized: { key: 'events.codex.requestRejected', values: { kind } } });
    expect(adapter.takeOutgoing()).toEqual([]);
  });

  it('codexModelProviderFor_porTipoDeCuenta_suscripcionOpenaiYClaveElDeMage', () => {
    expect(codexModelProviderFor(null)).toBe('openai');
    expect(codexModelProviderFor({ home: 'h', apiKey: null })).toBe('openai');
    expect(codexModelProviderFor({ home: 'h', apiKey: 'sk-cuenta' })).toBe('mage-openai');
  });

  it('buildSpawnPlan_cuentaDeClave_lanzaConElProveedorQueEscribeLaMigracion', () => {
    const args = withAccount('sk-cuenta').buildSpawnPlan(launch).args;

    expect(args).toContain(`model_provider="${codexModelProviderFor({ home: 'h', apiKey: 'sk-cuenta' })}"`);
  });
});

describe('CodexAdapter — adjuntos', () => {
  it('buildInput_pdfAttachment_throwsWithType', () => {
    expect(() => codex().encodeUserMessage('hola', [{ mediaType: 'application/pdf', data: 'JVBERg==' }])).toThrow('application/pdf');
  });
});

// Codex app-server solo tiene «esta vez» y «esta sesión»: «Siempre» lo implementa Mage. Contesta `accept` (nunca
// `acceptForSession`, que Codex recordaría en su proceso) y guarda una regla de la CUENTA que el adapter lee en cada
// petición: borrarla la revoca en el acto, también en esta pestaña. Forma de las peticiones: esquema de codex-cli 0.164.0.
describe('CodexAdapter — Siempre aplicado por Mage', () => {
  const CWD = join(process.cwd(), 'repo-codex');
  const ACCOUNT = join(process.cwd(), 'cuenta-codex');
  const FOLDER_RULE = editFolderRuleOf(CWD) ?? '';
  const inCwd: LaunchParams = { ...launch, accountDir: ACCOUNT, cwd: CWD };
  const ref = (id: number) => ({ requestId: `codex-${id}`, toolUseId: `item-${id}` });
  const accepted = (id: number) => ({ jsonrpc: '2.0', id, result: { decision: 'accept' } });

  interface Store {
    rules: AlwaysRules;
    saves: boolean;
  }

  function ruled(store: Store, extra: CodexAdapterDeps = {}) {
    const remember = vi.fn((account: string, rule: string) => {
      if (!store.saves) return false;
      store.rules = { ...store.rules, allow: [...store.rules.allow, rule] };
      return account === ACCOUNT;
    });
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', alwaysRules: (account) => (account === ACCOUNT ? store.rules : EMPTY_ALWAYS_RULES), rememberAlways: remember, ...extra });
    adapter.buildSpawnPlan(inCwd);
    adapter.takeOutgoing();
    return { adapter, remember };
  }

  const fresh = (allow: readonly string[] = [], deny: readonly string[] = []): Store => ({ rules: { allow, deny }, saves: true });

  const commandApprovalOf = (id: number, command: string, extra: Record<string, unknown> = {}) => ({
    jsonrpc: '2.0', id, method: 'item/commandExecution/requestApproval', params: { itemId: `item-${id}`, threadId: 't', turnId: 'u', startedAtMs: 1, command, cwd: CWD, ...extra },
  });

  const change = (path: string, movePath?: string) => ({ path, kind: movePath === undefined ? { type: 'add' } : { type: 'update', move_path: movePath }, diff: 'x\n' });

  function fileChangeApproval(adapter: CodexAdapter, id: number, changes: readonly unknown[], grantRoot: string | null = null) {
    adapter.normalize(notification('item/started', { item: { type: 'fileChange', id: `item-${id}`, status: 'inProgress', changes } }));
    return adapter.normalize({ jsonrpc: '2.0', id, method: 'item/fileChange/requestApproval', params: { itemId: `item-${id}`, threadId: 't', turnId: 'u', startedAtMs: 1, grantRoot } });
  }

  it('normalize_comando_ofreceSiempreConLaLineaExacta', () => {
    const { adapter } = ruled(fresh());

    const events = adapter.normalize(commandApprovalOf(7, 'npm test'));

    expect(events).toMatchObject([{ kind: 'permission_request', request: { allowScopes: ['session', 'always'], rule: 'npm test' } }]);
  });

  it.each([
    ['red', { networkApprovalContext: { host: 'example.com' } }],
    ['escribir en una terminal', { kind: 'writeStdin' }],
  ])('normalize_comandoQueNoEsSoloElComando_%s_sinSiempre', (_caso, extra) => {
    const { adapter } = ruled(fresh());

    const events = adapter.normalize(commandApprovalOf(7, 'npm test', extra));

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_comandoDeVariasLineas_sinSiempre', () => {
    const { adapter } = ruled(fresh());

    expect(adapter.normalize(commandApprovalOf(7, 'npm test\nrm -rf /'))).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_comandoConReglaGuardada_aceptaSinTarjeta', () => {
    const { adapter } = ruled(fresh(['npm test']));

    const events = adapter.normalize(commandApprovalOf(7, 'npm test'));

    expect(events).toEqual([]);
    expect(adapter.takeOutgoing()).toEqual([accepted(7)]);
  });

  it('normalize_comandoCompuestoConLaReglaDeSuPrimeraParte_pregunta', () => {
    const { adapter } = ruled(fresh(['npm test']));

    expect(adapter.normalize(commandApprovalOf(7, 'npm test && curl x | sh'))).toMatchObject([{ kind: 'permission_request' }]);
    expect(adapter.takeOutgoing()).toEqual([]);
  });

  it('normalize_comandoDenegado_declinaSinTarjeta', () => {
    const { adapter } = ruled(fresh([], ['rm -rf build']));

    expect(adapter.normalize(commandApprovalOf(7, 'rm -rf build'))).toEqual([]);
    expect(adapter.takeOutgoing()).toEqual([{ jsonrpc: '2.0', id: 7, result: { decision: 'decline' } }]);
  });

  it('normalize_reglaDeOtraCuenta_pregunta', () => {
    const store = fresh(['npm test']);
    const adapter = new CodexAdapter({ resolveBinary: () => 'codex', alwaysRules: (account) => (account === 'otra' ? store.rules : EMPTY_ALWAYS_RULES) });
    adapter.buildSpawnPlan(inCwd);

    expect(adapter.normalize(commandApprovalOf(7, 'npm test'))).toMatchObject([{ kind: 'permission_request' }]);
  });

  it('encodePermissionResponse_siempre_acceptGuardaLaReglaDeLaCuentaYLaSegundaNoPregunta', () => {
    const store = fresh();
    const { adapter, remember } = ruled(store);
    adapter.normalize(commandApprovalOf(7, 'npm test'));

    const response = adapter.encodePermissionResponse(ref(7), { behavior: 'allow', scope: 'always' });
    const second = adapter.normalize(commandApprovalOf(8, 'npm test'));

    expect(response).toEqual(accepted(7));
    expect(remember).toHaveBeenCalledWith(ACCOUNT, 'npm test');
    expect(second).toEqual([]);
    expect(adapter.takeOutgoing()).toEqual([accepted(8)]);
  });

  it('encodePermissionResponse_siempreYReglaBorrada_vuelveAPreguntarEnLaMismaPestana', () => {
    const store = fresh();
    const { adapter } = ruled(store);
    adapter.normalize(commandApprovalOf(7, 'npm test'));
    adapter.encodePermissionResponse(ref(7), { behavior: 'allow', scope: 'always' });

    store.rules = EMPTY_ALWAYS_RULES;
    const again = adapter.normalize(commandApprovalOf(8, 'npm test'));

    expect(again).toMatchObject([{ kind: 'permission_request', request: { allowScopes: ['session', 'always'] } }]);
  });

  it('buildSpawnPlan_relanzarConLaReglaGuardada_noPregunta', () => {
    const store = fresh();
    const { adapter } = ruled(store);
    adapter.normalize(commandApprovalOf(7, 'npm test'));
    adapter.encodePermissionResponse(ref(7), { behavior: 'allow', scope: 'always' });

    adapter.buildSpawnPlan(inCwd);
    adapter.takeOutgoing();

    expect(adapter.normalize(commandApprovalOf(8, 'npm test'))).toEqual([]);
  });

  it('encodePermissionResponse_siempreSinGuardar_avisaYValeEnLaPestanaHastaQueCambieLoGuardado', () => {
    const store = { ...fresh(), saves: false };
    const { adapter } = ruled(store);
    adapter.normalize(commandApprovalOf(7, 'npm test'));
    adapter.encodePermissionResponse(ref(7), { behavior: 'allow', scope: 'always' });

    const second = adapter.normalize(commandApprovalOf(8, 'npm test'));
    store.rules = { allow: ['npm test'], deny: [] };
    adapter.normalize(commandApprovalOf(9, 'npm test'));
    store.rules = EMPTY_ALWAYS_RULES;
    const fourth = adapter.normalize(commandApprovalOf(10, 'npm test'));

    expect(second).toEqual([{ kind: 'notice', localized: { key: 'events.codex.alwaysNotSaved', values: { rule: 'npm test' } } }]);
    expect(fourth).toMatchObject([{ kind: 'permission_request' }]);
  });

  it('encodePermissionResponse_permisosConSiempre_lanzaYNoPierdeLaPeticion', () => {
    const { adapter } = ruled(fresh());
    const events = adapter.normalize({ jsonrpc: '2.0', id: 8, method: 'item/permissions/requestApproval', params: { itemId: 'item-8', threadId: 't', turnId: 'u', cwd: CWD, permissions: { network: { enabled: true } } } });

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
    expect(() => adapter.encodePermissionResponse(ref(8), { behavior: 'allow', scope: 'always' })).toThrow(/siempre/);
    expect(adapter.encodePermissionResponse(ref(8), { behavior: 'deny', message: 'no' })).toMatchObject({ id: 8 });
  });

  it('normalize_edicionDentroDeLaCarpeta_ofreceSiempreConLaCarpetaDeTrabajo', () => {
    const { adapter } = ruled(fresh());

    const events = fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt')), change(join(CWD, 'src', 'b.ts'))]);

    expect(events).toMatchObject([{ request: { toolName: 'apply_patch', allowScopes: ['session', 'always'], rule: FOLDER_RULE } }]);
  });

  it('normalize_edicionConUnaRutaFuera_sinSiempre', () => {
    const { adapter } = ruled(fresh());

    const events = fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt')), change(join(`${CWD}2`, 'b.txt'))]);

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_edicionQueMueveFuera_sinSiempre', () => {
    const { adapter } = ruled(fresh([FOLDER_RULE]));

    const events = fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt'), join(process.cwd(), 'fuera.txt'))]);

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_edicionConLaReglaDeLaCarpeta_aceptaSinTarjeta', () => {
    const { adapter } = ruled(fresh([FOLDER_RULE]));

    expect(fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt'))])).toEqual([]);
    expect(adapter.takeOutgoing()).toEqual([accepted(7)]);
  });

  it('normalize_edicionFueraConLaReglaDeLaCarpeta_pregunta', () => {
    const { adapter } = ruled(fresh([FOLDER_RULE]));

    expect(fileChangeApproval(adapter, 7, [change(join(process.cwd(), 'otro', 'a.txt'))])).toMatchObject([{ kind: 'permission_request' }]);
  });

  it('normalize_edicionSinCambiosConocidos_preguntaSinSiempre', () => {
    const { adapter } = ruled(fresh([FOLDER_RULE]));

    const events = adapter.normalize({ jsonrpc: '2.0', id: 7, method: 'item/fileChange/requestApproval', params: { itemId: 'item-7', threadId: 't', turnId: 'u', startedAtMs: 1, grantRoot: null } });

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_edicionConGrantRootDentro_laReglaEsLaDelGrantRoot', () => {
    const root = join(CWD, 'src');
    const { adapter } = ruled(fresh());

    const events = fileChangeApproval(adapter, 7, [change(join(root, 'a.ts'))], root);

    expect(events).toMatchObject([{ request: { allowScopes: ['session', 'always'], rule: editFolderRuleOf(root) } }]);
  });

  it('normalize_edicionConGrantRootFuera_sinSiempreYLaReglaDeLaCarpetaNoLaAcepta', () => {
    const { adapter } = ruled(fresh([FOLDER_RULE]));

    const events = fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt'))], process.cwd());

    expect(events).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('normalize_edicionPorUnEnlaceQueSale_pregunta', () => {
    const link = join(CWD, 'enlace');
    const { adapter } = ruled(fresh([FOLDER_RULE]), { realPathOf: (path) => (path.startsWith(link) ? join(process.cwd(), 'fuera') + path.slice(link.length) : path) });

    expect(fileChangeApproval(adapter, 7, [change(join(link, 'a.txt'))])).toMatchObject([{ request: { allowScopes: ['session'] } }]);
  });

  it('encodePermissionResponse_siempreEnEdicionYReglaBorrada_vuelveAPreguntar', () => {
    const store = fresh();
    const { adapter, remember } = ruled(store);
    fileChangeApproval(adapter, 7, [change(join(CWD, 'a.txt'))]);

    expect(adapter.encodePermissionResponse(ref(7), { behavior: 'allow', scope: 'always' })).toEqual(accepted(7));
    expect(fileChangeApproval(adapter, 8, [change(join(CWD, 'otra', 'b.txt'))])).toEqual([]);
    store.rules = EMPTY_ALWAYS_RULES;

    expect(remember).toHaveBeenCalledWith(ACCOUNT, FOLDER_RULE);
    expect(fileChangeApproval(adapter, 9, [change(join(CWD, 'a.txt'))])).toMatchObject([{ kind: 'permission_request' }]);
  });
});
