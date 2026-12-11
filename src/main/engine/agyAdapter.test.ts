import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { MageEvent } from '@shared/events';
import { editFolderRuleOf } from '@shared/alwaysRules';
import { AgyAdapter, type AgyAdapterDeps } from './agyAdapter';
import type { LaunchParams, ProviderAdapter } from './providerAdapter';
import type { ResolvedStdioServer } from '../config/mcpResolved';

const deps: AgyAdapterDeps = { resolveBinary: () => 'agy.exe' };
const adapter = new AgyAdapter(deps);

const launch: LaunchParams = {
  sessionId: 'mage-session-1',
  accountDir: '/home/u/.claude',
  model: 'gemini-3.8-flash-low',
  cwd: '/proj',
};

// Mensaje JSON-RPC tal como lo escribe o lo recibe el adapter.
interface Rpc {
  readonly jsonrpc?: string;
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

function fixture(name: string): Rpc {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'acp', `${name}.json`), 'utf8')) as Rpc;
}

// Respuesta medida de `session/new` (agy 1.5.19), sin su `sessionId`: tambien es la forma de `session/load`.
const { sessionId: _measuredId, ...SESSION_SETUP } = fixture('session-new').result as Record<string, unknown>;
const EXECUTE_PERMISSION = fixture('request-permission-execute');
const PROTOCOL_V1 = { protocolVersion: 1 };
const RED_PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

function withEnv(values: Record<string, string>, body: () => void): void {
  const previous = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  Object.assign(process.env, values);
  try {
    body();
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const sent = (target: AgyAdapter): Rpc[] => target.takeOutgoing() as Rpc[];
const respond = (target: AgyAdapter, id: Rpc['id'], result: unknown): MageEvent[] => target.normalize({ jsonrpc: '2.0', id, result });
const fail = (target: AgyAdapter, id: Rpc['id'], code: number, message: string): MageEvent[] =>
  target.normalize({ jsonrpc: '2.0', id, error: { code, message } });
const updateFor = (target: AgyAdapter, sessionId: string, update: Record<string, unknown>): MageEvent[] =>
  target.normalize({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
const sessionUpdate = (target: AgyAdapter, update: Record<string, unknown>): MageEvent[] => updateFor(target, 'sess-1', update);
const API_KEY = 'gm-secreta-123';
const apiAccount: AgyAdapterDeps = { resolveApiAccount: () => ({ profileDir: '/data/agy-accounts/trabajo', apiKey: API_KEY }) };

// El error que lanza `body` (falla si no lanza).
function thrownBy(body: () => unknown): Error {
  try {
    body();
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error(`se lanzo algo que no es un Error: ${String(error)}`);
  }
  throw new Error('se esperaba que lanzara');
}

// Peticion de permiso de comando con el `toolCall` dado (sin `args` ni `rawInput` salvo los que se pasen).
function executePermission(id: string, toolCall: Record<string, unknown>, options = EXECUTE_PERMISSION.params?.options): Record<string, unknown> {
  const params = EXECUTE_PERMISSION.params ?? {};
  return { ...EXECUTE_PERMISSION, id, params: { ...params, options, toolCall: { toolCallId: `call_${id}`, kind: 'execute', name: 'run_command', title: '', ...toolCall } } };
}
const byMethod = (messages: readonly Rpc[], method: string): Rpc | undefined => messages.find((message) => message.method === method);

// Lanza y contesta el `initialize`; devuelve lo que el adapter pide despues (`session/new` o `session/load`).
function initialized(target: AgyAdapter, params: LaunchParams = launch): Rpc {
  target.buildSpawnPlan(params);
  const [initialize] = sent(target);
  respond(target, initialize?.id, PROTOCOL_V1);
  const [open] = sent(target);
  if (open === undefined) throw new Error('el adapter no abrio sesion tras initialize');
  return open;
}

// Sesion abierta y con los ajustes de arranque aplicados (todas sus respuestas contestadas): lista para un turno.
function readyAdapter(extra: AgyAdapterDeps = {}, params: LaunchParams = launch): AgyAdapter {
  const target = new AgyAdapter({ ...deps, ...extra });
  const open = initialized(target, params);
  respond(target, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });
  for (const setting of sent(target)) respond(target, setting.id, {});
  return target;
}

// Manda un mensaje y devuelve la peticion `session/prompt` que sale.
function promptOf(target: AgyAdapter, text = 'hola'): Rpc {
  target.encodeUserMessage(text);
  const prompt = byMethod(sent(target), 'session/prompt');
  if (prompt === undefined) throw new Error('no salio session/prompt');
  return prompt;
}

type PermissionEvent = Extract<MageEvent, { kind: 'permission_request' }>;

// Turno con un permiso de comando pendiente; devuelve la tarjeta y el id de su `session/prompt`.
function pendingTurn(target: AgyAdapter, id = '1'): { readonly event: PermissionEvent; readonly promptId: Rpc['id'] } {
  const prompt = promptOf(target, '[perm]');
  const [event] = target.normalize({ ...EXECUTE_PERMISSION, id });
  if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);
  return { event, promptId: prompt.id };
}

const withPendingPermission = (target: AgyAdapter, id = '1'): PermissionEvent => pendingTurn(target, id).event;

// El servidor MCP de Mage tal como lo resuelve main (stdio, con la credencial de la sesion en su `env`).
const MAGE_CREDENTIAL = 'cred-de-la-sesion-0123456789';
const MAGE_SERVER: ResolvedStdioServer = {
  name: 'mage',
  source: 'common',
  onlyIn: null,
  extra: {},
  secrets: {},
  transport: 'stdio',
  command: 'C:\\Mage\\electron.exe',
  args: ['C:\\Mage\\mageMcp.mjs', 'mcp', '--user-data-dir', 'C:\\data'],
  env: { ELECTRON_RUN_AS_NODE: '1', MAGE_MCP_CALLER: MAGE_CREDENTIAL },
  cwd: null,
};
const MAGE_ACP = {
  name: 'mage',
  command: MAGE_SERVER.command,
  args: MAGE_SERVER.args,
  env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }, { name: 'MAGE_MCP_CALLER', value: MAGE_CREDENTIAL }],
};
const withMcp = (mcpServers: readonly ResolvedStdioServer[]): LaunchParams => ({
  ...launch,
  shared: { mcpServers, settingsFragment: null, claudeAiConnectors: true, mageCaller: { credential: MAGE_CREDENTIAL, forwardToCodexMcp: false } },
});

describe('AgyAdapter: lanzamiento por ACP (agy 1.5.19)', () => {
  it.each([undefined, 'default', 'plan', 'acceptEdits', 'auto'])('buildSpawnPlan_anyMode_argsAreAcpWithoutModeModelOrCwdFlags_%s', (permissionMode) => {
    const plan = adapter.buildSpawnPlan({ ...launch, permissionMode, effort: 'high', conversationId: 'c-7' });

    expect(plan.command).toBe('agy.exe');
    expect(plan.args).toEqual(['acp']);
  });

  it('buildSpawnPlan_queuesInitializeProtocolV1', () => {
    const local = new AgyAdapter(deps);

    local.buildSpawnPlan(launch);

    expect(sent(local)).toEqual([
      {
        jsonrpc: '2.0',
        id: expect.any(Number),
        method: 'initialize',
        params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } },
      },
    ]);
  });

  it('buildSpawnPlan_spawnCommandInyectado_loUsaConLosArgsYSuEntorno', () => {
    const spawnCommand = vi.fn((args: readonly string[]) => ({ command: 'node', args: ['fake.mjs', ...args], env: { MAGE_FAKE_AGY_LOG: 'x.log' } }));

    const plan = new AgyAdapter({ spawnCommand }).buildSpawnPlan(launch);

    expect(spawnCommand).toHaveBeenCalledWith(['acp']);
    expect(plan.command).toBe('node');
    expect(plan.args).toEqual(['fake.mjs', 'acp']);
    expect(plan.env.MAGE_FAKE_AGY_LOG).toBe('x.log');
  });

  // Invariante: una cuenta de suscripcion no recibe NINGUNA clave, aunque el usuario la tenga exportada.
  it('buildSpawnPlan_suscripcionConClavesEnElEntorno_lasBorraDelProcesoHijo', () => {
    withEnv({ ANTHROPIC_API_KEY: 'sk-ant-xxx', GEMINI_API_KEY: 'gm-xxx', GOOGLE_API_KEY: 'go-xxx' }, () => {
      const plan = adapter.buildSpawnPlan(launch);

      expect(plan.env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(plan.env.GEMINI_API_KEY).toBeUndefined();
      expect(plan.env.GOOGLE_API_KEY).toBeUndefined();
      expect(plan.env.USERPROFILE).toBe(process.env.USERPROFILE);
    });
  });

  it('buildSpawnPlan_cuentaPorClave_suCarpetaDeCuentaSuClaveYCasaReal', () => {
    const prepareProfile = vi.fn();
    const keyed = new AgyAdapter({
      resolveBinary: () => 'agy.exe',
      resolveApiAccount: (dir) => (dir === '/data/agy-accounts/trabajo' ? { profileDir: dir, apiKey: 'gm-de-la-cuenta' } : null),
      prepareProfile,
    });

    withEnv({ GEMINI_API_KEY: 'gm-del-usuario' }, () => {
      const plan = keyed.buildSpawnPlan({ ...launch, accountDir: '/data/agy-accounts/trabajo' });

      expect(plan.env.GEMINI_API_KEY).toBe('gm-de-la-cuenta');
      expect(plan.args).toEqual(['acp', '--gemini-dir', join('/data/agy-accounts/trabajo', '.gemini')]);
      expect(plan.env.USERPROFILE).toBe(process.env.USERPROFILE);
      expect(plan.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
      expect(prepareProfile).toHaveBeenCalledWith('/data/agy-accounts/trabajo', 'api-key');
    });
  });

  // La suscripcion tambien corre con perfil propio de Mage, sin clave.
  it('buildSpawnPlan_suscripcionConPerfilDeMage_suCarpetaDeCuentaSinClaveYCasaReal', () => {
    const prepareProfile = vi.fn();
    const subscribed = new AgyAdapter({
      resolveBinary: () => 'agy.exe',
      resolveApiAccount: () => null,
      subscriptionProfileDir: () => '/data/agy-profile',
      prepareProfile,
    });

    withEnv({ GEMINI_API_KEY: 'gm-del-usuario' }, () => {
      const plan = subscribed.buildSpawnPlan(launch);

      expect(plan.env.GEMINI_API_KEY).toBeUndefined();
      expect(plan.args).toEqual(['acp', '--gemini-dir', join('/data/agy-profile', '.gemini')]);
      expect(plan.env.USERPROFILE).toBe(process.env.USERPROFILE);
      expect(prepareProfile).toHaveBeenCalledWith('/data/agy-profile', 'subscription');
    });
  });

  // Multicuenta de suscripcion: carpeta de cuenta propia y el token forzado a un fichero de esa carpeta.
  it('buildSpawnPlan_cuentaDeSuscripcionConPerfilPropio_suCarpetaDeCuentaYElTokenEnFichero', () => {
    const prepareProfile = vi.fn();
    const own = new AgyAdapter({
      resolveBinary: () => 'agy.exe',
      resolveSubscriptionAccount: (dir) => (dir === '/data/agy-accounts/personal' ? { profileDir: dir } : null),
      hasSubscriptionLogin: () => true,
      subscriptionProfileDir: () => '/data/agy-profile',
      prepareProfile,
    });

    const plan = own.buildSpawnPlan({ ...launch, accountDir: '/data/agy-accounts/personal' });

    expect(plan.args).toEqual(['acp', '--gemini-dir', join('/data/agy-accounts/personal', '.gemini')]);
    expect(plan.env.USERPROFILE).toBe(process.env.USERPROFILE);
    expect(plan.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe('1');
    expect(plan.env.SSH_CONNECTION).toBe(process.env.SSH_CONNECTION);
    expect(plan.env.GEMINI_API_KEY).toBeUndefined();
    expect(prepareProfile).toHaveBeenCalledWith('/data/agy-accounts/personal', 'subscription');
  });

  it('buildSpawnPlan_cuentaSinSesion_lanzaLaClaveConElPerfil', () => {
    const own = new AgyAdapter({ resolveBinary: () => 'agy.exe', resolveSubscriptionAccount: (dir) => ({ profileDir: dir }), hasSubscriptionLogin: () => false });

    expect(() => own.buildSpawnPlan({ ...launch, accountDir: '/data/agy-accounts/personal' })).toThrow(
      expect.objectContaining({ localized: { key: 'errors.engine.agyLoginMissing', values: { profileDir: '/data/agy-accounts/personal' } } }),
    );
  });

  it('buildSpawnPlan_cuentaSinPerfilPropio_noForzaElTokenEnFichero', () => {
    const plan = new AgyAdapter({ resolveBinary: () => 'agy.exe', resolveApiAccount: () => null, subscriptionProfileDir: () => '/data/agy-profile', prepareProfile: vi.fn() }).buildSpawnPlan(launch);

    expect(plan.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
    expect(plan.env.SSH_CONNECTION).toBe(process.env.SSH_CONNECTION);
  });

  // La carpeta de cuenta va pegada a `acp`; el puente de instrucciones ya no es un argumento (va por sesion).
  it('buildSpawnPlan_conPuenteDeInstrucciones_soloLaCarpetaDeCuenta', () => {
    const plan = new AgyAdapter({
      resolveBinary: () => 'agy.exe',
      resolveApiAccount: () => null,
      subscriptionProfileDir: () => '/data/agy-profile',
      prepareProfile: vi.fn(),
      instructionsBridge: { place: () => ({ key: 'k', directory: '/datos/puente', send: true }), refresh: vi.fn(), bind: vi.fn() },
    }).buildSpawnPlan(launch);

    expect(plan.args).toEqual(['acp', '--gemini-dir', join('/data/agy-profile', '.gemini')]);
  });

  it('metodosQueAgyNoTiene_noEstanDeclarados', () => {
    const asContract: ProviderAdapter = adapter;

    expect(asContract.encodeGetContextUsage).toBeUndefined();
    expect(asContract.encodeInitialize).toBeUndefined();
    expect(asContract.encodeSteer).toBeUndefined();
  });
});

describe('AgyAdapter: handshake y sesion', () => {
  it('normalize_initializeResponse_queuesSessionNewWithCwdAndNoMcp', () => {
    const open = initialized(new AgyAdapter(deps));

    expect(open).toMatchObject({ method: 'session/new', params: { cwd: '/proj', mcpServers: [] } });
  });

  // Medido en 1.5.25: `_meta.antigravity.systemPrompt.append` llega al modelo (como instruccion de sistema, por debajo de las
  // reglas del usuario) y agy lo guarda en la conversacion: `load` y `fork` lo conservan, y mandarlo otra vez lo duplicaria.
  const APPEND = (text: string) => ({ antigravity: { systemPrompt: { append: text } } });

  it('normalize_initializeWithProjectInstructions_sessionNewCarriesThemAsSystemPromptAppend', () => {
    const open = initialized(new AgyAdapter(deps), { ...launch, projectInstructions: 'Eres experto en Python' });

    expect(open).toMatchObject({ method: 'session/new', params: { cwd: '/proj', mcpServers: [], _meta: APPEND('Eres experto en Python') } });
  });

  it('normalize_initializeWithoutProjectInstructions_sessionNewHasNoMeta', () => {
    expect(initialized(new AgyAdapter(deps)).params).not.toHaveProperty('_meta');
  });

  it('normalize_initializeWithBlankProjectInstructions_sessionNewHasNoMeta', () => {
    expect(initialized(new AgyAdapter(deps), { ...launch, projectInstructions: '  \n' }).params).not.toHaveProperty('_meta');
  });

  it('normalize_initializeWithConversationAndProjectInstructions_sessionLoadDoesNotResendThem', () => {
    const open = initialized(new AgyAdapter(deps), { ...launch, conversationId: 'conv-9', projectInstructions: 'Eres experto en Python' });

    expect(open.method).toBe('session/load');
    expect(open.params).not.toHaveProperty('_meta');
  });

  // Un `load` que falla abre una conversacion NUEVA: esa si lleva las instrucciones.
  it('normalize_loadNotFoundWithProjectInstructions_newSessionCarriesThem', () => {
    const local = new AgyAdapter(deps);
    const load = initialized(local, { ...launch, conversationId: 'conv-9', projectInstructions: 'Eres experto en Python' });

    fail(local, load.id, -32002, 'Session not found: conv-9');

    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/new', params: expect.objectContaining({ _meta: APPEND('Eres experto en Python') }) })]);
  });

  it('normalize_initializeWithConversationId_queuesSessionLoad', () => {
    const open = initialized(new AgyAdapter(deps), { ...launch, conversationId: 'conv-9' });

    expect(open).toMatchObject({ method: 'session/load', params: { sessionId: 'conv-9', cwd: '/proj', mcpServers: [] } });
  });

  it('normalize_initializeWithSharedMcp_sessionNewCarriesMageServerOverStdin', () => {
    const open = initialized(new AgyAdapter(deps), withMcp([MAGE_SERVER]));

    expect(open).toMatchObject({ method: 'session/new', params: { cwd: '/proj', mcpServers: [MAGE_ACP] } });
  });

  it('normalize_initializeWithSharedMcpAndConversation_sessionLoadCarriesServers', () => {
    const open = initialized(new AgyAdapter(deps), { ...withMcp([MAGE_SERVER]), conversationId: 'conv-9' });

    expect(open).toMatchObject({ method: 'session/load', params: { sessionId: 'conv-9', mcpServers: [MAGE_ACP] } });
  });

  it('normalize_loadNotFoundWithSharedMcp_newSessionKeepsServers', () => {
    const local = new AgyAdapter(deps);
    const load = initialized(local, { ...withMcp([MAGE_SERVER]), conversationId: 'conv-9' });

    fail(local, load.id, -32002, 'Session not found: conv-9');

    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/new', params: { cwd: '/proj', mcpServers: [MAGE_ACP] } })]);
  });

  it('buildSpawnPlan_withMageServer_credentialNeverInArgsOrEnv', () => {
    const plan = new AgyAdapter(deps).buildSpawnPlan(withMcp([MAGE_SERVER]));

    expect(JSON.stringify({ args: plan.args, command: plan.command })).not.toContain(MAGE_CREDENTIAL);
    expect(Object.values(plan.env)).not.toContain(MAGE_CREDENTIAL);
  });

  it('normalize_sessionErrorEchoingMcpValues_masksCredentialAndEnvSecrets', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, withMcp([MAGE_SERVER, { ...MAGE_SERVER, name: 'db', env: { DB_TOKEN: 'token-largo-db', SHORT: 'x' } }]));

    const events = fail(local, open.id, -32602, `bad server: ${MAGE_CREDENTIAL} token-largo-db x`);

    const text = JSON.stringify(events);
    expect(text).not.toContain(MAGE_CREDENTIAL);
    expect(text).not.toContain('token-largo-db');
    expect(text).toContain(' x');
  });

  it('normalize_sessionOpenedWithOmittedServer_emitsNoticeWithReason', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, withMcp([{ ...MAGE_SERVER, name: 'conCarpeta', cwd: '/srv' }, MAGE_SERVER]));

    const events = respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });

    expect(open.params?.mcpServers).toEqual([MAGE_ACP]);
    expect(events).toContainEqual({ kind: 'notice', localized: { key: 'events.agy.mcpCwdUnsupported', values: { name: 'conCarpeta', cwd: '/srv' } } });
  });

  it('normalize_initializeProtocolV2_emitsErrorWithVersion', () => {
    const local = new AgyAdapter(deps);
    local.buildSpawnPlan(launch);
    const [initialize] = sent(local);

    const events = respond(local, initialize?.id, { protocolVersion: 2 });

    expect(events).toEqual([{ kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'initialize', detail: 'protocolVersion 2' } } }]);
    expect(sent(local)).toEqual([]);
  });

  it('normalize_initializeAuthError_emitsLoginMissing', () => {
    const local = new AgyAdapter({ ...deps, subscriptionProfileDir: () => '/data/agy-profile' });
    local.buildSpawnPlan(launch);
    const [initialize] = sent(local);

    const events = fail(local, initialize?.id, -32000, 'Authentication required');

    expect(events).toEqual([{ kind: 'error', localized: { key: 'errors.engine.agyLoginMissing', values: { profileDir: '/data/agy-profile' } } }]);
  });

  it('normalize_sessionNewResponse_emitsSessionInitAndModelsAndAppliesSettings', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, { ...launch, model: 'claude-sonnet-4-6', effort: 'medium', permissionMode: 'acceptEdits' });

    const events = respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });
    const settings = sent(local);

    expect(events[0]).toMatchObject({ kind: 'session_init', sessionId: 'sess-1', model: 'claude-sonnet-4-6' });
    expect(events[1]).toMatchObject({ kind: 'models_available', models: expect.arrayContaining([{ id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' }]) });
    expect(byMethod(settings, 'session/set_model')?.params).toEqual({ sessionId: 'sess-1', modelId: 'claude-sonnet-4-6' });
    expect(byMethod(settings, 'session/set_config_option')?.params).toEqual({ sessionId: 'sess-1', configId: 'thought_level', value: 'medium' });
    expect(byMethod(settings, 'session/set_mode')?.params).toEqual({ sessionId: 'sess-1', modeId: 'accept-edits' });
  });

  // Los modos que ofrece agy (los de `session/new`) viajan en el `session_init`: la pestaña ofrece esos y no otros.
  it('normalize_sessionNewResponse_sessionInitLlevaLosModosDeAgy', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local);

    const [init] = respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });

    expect(init).toMatchObject({ kind: 'session_init', permissionModes: ['default', 'acceptEdits', 'auto', 'plan'] });
  });

  // Un modo guardado que agy no ofrece aquí (`auto` sin sandbox de terminal) no se manda a ciegas: arranca en el que
  // pregunta, y agy lo dice con su `current_mode_update`.
  it('normalize_modoGuardadoQueAgyNoOfrece_aplicaDefault', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, { ...launch, permissionMode: 'auto' });
    const setup = SESSION_SETUP as { readonly modes: { readonly availableModes: readonly Record<string, unknown>[] } };
    const modes = { ...setup.modes, availableModes: setup.modes.availableModes.filter((mode) => mode.id !== 'auto') };

    const [init] = respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP, modes });

    expect(init).toMatchObject({ kind: 'session_init', permissionModes: ['default', 'acceptEdits', 'plan'] });
    expect(byMethod(sent(local), 'session/set_mode')?.params).toEqual({ sessionId: 'sess-1', modeId: 'default' });
  });

  // Sin modo elegido la pestaña arranca en el modo que pregunta.
  it('normalize_sessionNewSinModo_aplicaModoDefault', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local);

    respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });

    expect(byMethod(sent(local), 'session/set_mode')?.params).toEqual({ sessionId: 'sess-1', modeId: 'default' });
  });

  it('normalize_settingsApplied_flushesQueuedPrompt', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local);
    local.encodeUserMessage('pronto');
    respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });
    const settings = sent(local);
    expect(byMethod(settings, 'session/prompt')).toBeUndefined();

    for (const setting of settings) respond(local, setting.id, {});

    expect(byMethod(sent(local), 'session/prompt')?.params).toEqual({ sessionId: 'sess-1', prompt: [{ type: 'text', text: 'pronto' }] });
  });

  // `session/load` reemite el historial antes de responder; la pestaña ya lo tiene.
  it('normalize_updatesDuringLoad_areSwallowed', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, { ...launch, conversationId: 'conv-9' });

    const replay = [
      ...updateFor(local, 'conv-9', { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'antes' } }),
      ...updateFor(local, 'conv-9', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'respuesta vieja' } }),
    ];
    const loaded = respond(local, open.id, SESSION_SETUP);

    expect(replay).toEqual([]);
    expect(loaded[0]).toMatchObject({ kind: 'session_init', sessionId: 'conv-9' });
  });

  // Al reanudar solo se traga el historial: la lista de comandos, el modo y la ocupacion del contexto pasan.
  it('normalize_stateUpdatesDuringLoad_passAndHistoryIsSwallowed', () => {
    const local = new AgyAdapter(deps);
    initialized(local, { ...launch, conversationId: 'conv-9' });

    const history = [
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'antes' } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'vieja' } },
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'pensada' } },
      { sessionUpdate: 'tool_call', toolCallId: 'call_old', kind: 'read', args: { Path: '/proj/a.txt' } },
      { sessionUpdate: 'tool_call_update', toolCallId: 'call_old', status: 'completed', rawOutput: 'x' },
    ].flatMap((update) => updateFor(local, 'conv-9', update));
    const state = [
      { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'goal', description: 'Meta' }] },
      { sessionUpdate: 'current_mode_update', currentModeId: 'default' },
      { sessionUpdate: 'usage_update', used: 1000, size: 1048576 },
    ].flatMap((update) => updateFor(local, 'conv-9', update));

    expect(history).toEqual([]);
    expect(state.map((event) => event.kind)).toEqual(['commands_available', 'permission_mode', 'context_usage']);
  });

  it('normalize_configUpdateDuringLoad_updatesOfferedEfforts', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, { ...launch, model: 'claude-sonnet-4-6', conversationId: 'conv-9' });
    const { configOptions: _fromResponse, ...withoutOptions } = SESSION_SETUP;

    updateFor(local, 'conv-9', (fixture('set-model-config-update').params?.update ?? {}) as Record<string, unknown>);
    respond(local, open.id, withoutOptions);

    expect(() => local.encodeSetEffort('xhigh')).toThrow(expect.objectContaining({ localized: expect.objectContaining({ key: 'events.agy.requestRejected' }) }));
  });

  it('normalize_updateFromAnotherSession_isIgnored', () => {
    const local = readyAdapter();
    const prompt = promptOf(local);

    const foreign = updateFor(local, 'otra-sesion', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ajeno' } });
    const own = sessionUpdate(local, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'propio' } });
    const end = respond(local, prompt.id, { stopReason: 'end_turn' });

    expect(foreign).toEqual([]);
    expect(own).toEqual([{ kind: 'stream_delta', text: 'propio' }]);
    expect(end[0]).toEqual({ kind: 'assistant_text', text: 'propio' });
  });

  // Tras un arranque fallido no hay sesion: un mensaje se rechaza con el motivo en vez de esperar en silencio.
  it('encodeUserMessage_afterInitializeError_throwsUserFacingWithReason', () => {
    const local = new AgyAdapter(deps);
    local.buildSpawnPlan(launch);
    const [initialize] = sent(local);
    const [notice] = fail(local, initialize?.id, -32603, 'boom');

    const error = thrownBy(() => local.encodeUserMessage('hola'));

    expect(notice).toEqual({ kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'initialize', detail: '-32603 boom' } } });
    expect(error).toMatchObject({ localized: { key: 'events.agy.requestRejected', values: { kind: 'initialize', detail: '-32603 boom' } } });
    expect(sent(local)).toEqual([]);
  });

  it('encodeUserMessage_afterSessionNewError_throwsUserFacingWithReason', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local);
    fail(local, open.id, -32603, 'no session');

    expect(() => local.encodeUserMessage('hola')).toThrow(expect.objectContaining({ localized: { key: 'events.agy.requestRejected', values: { kind: 'session', detail: '-32603 no session' } } }));
  });

  // Los mensajes que esperaban sesion cuando el arranque falla no se quedan sin respuesta: cada uno, el motivo y su `result`.
  it('normalize_startupFailsWithQueuedMessages_eachGetsReasonAndErrorResult', () => {
    const local = new AgyAdapter(deps);
    local.buildSpawnPlan(launch);
    const [initialize] = sent(local);
    local.encodeUserMessage('uno');
    local.encodeUserMessage('dos');

    const events = fail(local, initialize?.id, -32603, 'boom');

    const reason = { kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'initialize', detail: '-32603 boom' } } };
    const result = { kind: 'result', result: { isError: true, subtype: 'error', numTurns: null } };
    expect(events).toEqual([reason, result, reason, result]);
    expect(sent(local)).toEqual([]);
  });

  it('buildSpawnPlan_afterStartupFailureWithQueuedMessages_doesNotResendThem', () => {
    const local = new AgyAdapter(deps);
    local.buildSpawnPlan(launch);
    const [initialize] = sent(local);
    local.encodeUserMessage('uno');
    fail(local, initialize?.id, -32603, 'boom');

    const open = initialized(local);
    respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });
    for (const setting of sent(local)) respond(local, setting.id, {});

    expect(sent(local)).toEqual([]);
  });

  // Con el proceso muerto, el mensaje que el adapter ya habia preparado pero no llego a escribirse sale en el relanzado.
  it('buildSpawnPlan_unsentPromptOfDeadProcess_isSentFirstAfterRelaunch', () => {
    const local = readyAdapter();
    local.encodeUserMessage('pendiente');
    local.encodeUserMessage('detras');

    const open = initialized(local, { ...launch, conversationId: 'sess-1' });
    respond(local, open.id, SESSION_SETUP);
    for (const setting of sent(local)) respond(local, setting.id, {});
    const first = byMethod(sent(local), 'session/prompt');
    respond(local, first?.id, { stopReason: 'end_turn' });
    const second = byMethod(sent(local), 'session/prompt');

    expect(first?.params?.prompt).toEqual([{ type: 'text', text: 'pendiente' }]);
    expect(second?.params?.prompt).toEqual([{ type: 'text', text: 'detras' }]);
  });

  it('normalize_loadError_emitsResumeFailedAndOpensNewSession', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local, { ...launch, conversationId: 'conv-9' });

    const events = fail(local, open.id, -32002, 'Session not found');

    expect(events).toEqual([{ kind: 'error', localized: { key: 'events.agy.resumeFailed', values: { detail: '-32002 Session not found' } } }]);
    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/new', params: { cwd: '/proj', mcpServers: [] } })]);
  });

  it('normalize_serverRequestUnknown_respondsMethodNotFound', () => {
    const local = readyAdapter();

    const events = local.normalize({ jsonrpc: '2.0', id: 'srv-1', method: 'fs/read_text_file', params: { path: '/x' } });

    expect(events).toEqual([]);
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: 'srv-1', error: { code: -32601, message: expect.stringContaining('fs/read_text_file') } }]);
  });
});

describe('AgyAdapter: mensajes y turnos', () => {
  // Un solo `session/prompt` en vuelo; el siguiente espera al `result` del anterior.
  it('encodeUserMessage_turnInFlight_queuesUntilResult', () => {
    const local = readyAdapter();
    const first = promptOf(local, 'uno');

    expect(local.encodeUserMessage('dos')).toBeNull();
    expect(sent(local)).toEqual([]);
    respond(local, first.id, { stopReason: 'end_turn' });

    expect(byMethod(sent(local), 'session/prompt')?.params).toEqual({ sessionId: 'sess-1', prompt: [{ type: 'text', text: 'dos' }] });
  });

  it('encodeUserMessage_images_sendsImageBlocks', () => {
    const local = readyAdapter();

    local.encodeUserMessage('¿de qué color?', [{ mediaType: 'image/png', data: RED_PIXEL }]);

    expect(byMethod(sent(local), 'session/prompt')?.params?.prompt).toEqual([
      { type: 'image', mimeType: 'image/png', data: RED_PIXEL },
      { type: 'text', text: '¿de qué color?' },
    ]);
  });

  it('encodeUserMessage_pdf_throwsWithMediaType', () => {
    expect(() => readyAdapter().encodeUserMessage('hola', [{ mediaType: 'application/pdf', data: 'JVBERg==' }])).toThrow('application/pdf');
  });

  it('normalize_promptResponse_emitsAssistantTextThenResultPerTurnUsage', () => {
    const local = readyAdapter();
    const prompt = promptOf(local);
    sessionUpdate(local, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Ro' } });
    sessionUpdate(local, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'jo' } });

    const events = respond(local, prompt.id, fixture('prompt-result').result);

    expect(events).toEqual([
      { kind: 'assistant_text', text: 'Rojo' },
      {
        kind: 'result',
        result: {
          isError: false,
          subtype: 'success',
          numTurns: null,
          usage: { inputTokens: 14976, outputTokens: 31, totalTokens: 15007, thinkingTokens: 29, cacheReadTokens: 0 },
        },
      },
    ]);
  });

  it('normalize_promptError_emitsRejectedAndErrorResult', () => {
    const local = readyAdapter();
    const prompt = promptOf(local);

    const events = fail(local, prompt.id, -32603, 'fake failure');

    expect(events).toEqual([
      { kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'prompt', detail: '-32603 fake failure' } } },
      { kind: 'result', result: { isError: true, subtype: 'error', numTurns: null } },
    ]);
  });

  it('normalize_apiKeyInToolOutput_isRedacted', () => {
    const local = readyAdapter({ resolveApiAccount: () => ({ profileDir: '/data/agy-accounts/trabajo', apiKey: 'gm-secreta-123' }) });

    const events = sessionUpdate(local, { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'failed', rawOutput: { output: 'API key gm-secreta-123 invalid' } });

    expect(JSON.stringify(events)).not.toContain('gm-secreta-123');
    expect(events).toEqual([{ kind: 'tool_result', result: { toolUseId: 'call_1', isError: true, output: 'API key [clave oculta] invalid', durationMs: null } }]);
  });

  // Lo que lanza la traduccion lleva el mensaje crudo de agy: tambien sale enmascarado.
  it('normalize_toolCallWithoutIdAndApiKeyInCommand_errorDoesNotContainKey', () => {
    const local = readyAdapter(apiAccount);

    const error = thrownBy(() => sessionUpdate(local, { sessionUpdate: 'tool_call', kind: 'execute', args: { CommandLine: `curl -H "x-goog-api-key: ${API_KEY}" x` } }));

    expect(error.message).toContain('tool_call sin toolCallId');
    expect(error.message).toContain('[clave oculta]');
    expect(error.message).not.toContain(API_KEY);
  });
});

describe('AgyAdapter: permisos', () => {
  it('normalize_permissionRequest_emitsCardWithSessionAndAlwaysScopes', () => {
    const event = withPendingPermission(readyAdapter());

    expect(event.request).toMatchObject({ requestId: 'agy-1', toolName: 'Bash', input: { command: 'echo mage-acp-ok' }, allowScopes: ['session', 'always'] });
  });

  it('encodePermissionResponse_allow_respondsAllowOnceToRawStringId', () => {
    const local = readyAdapter();
    const { request } = withPendingPermission(local);

    const response = local.encodePermissionResponse({ requestId: request.requestId, toolUseId: request.toolUseId }, { behavior: 'allow' });

    expect(response).toEqual({ jsonrpc: '2.0', id: '1', result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
  });

  it('encodePermissionResponse_deny_respondsRejectOnce', () => {
    const local = readyAdapter();
    const { request } = withPendingPermission(local);

    const response = local.encodePermissionResponse({ requestId: request.requestId, toolUseId: request.toolUseId }, { behavior: 'deny', message: 'no' });

    expect(response).toEqual({ jsonrpc: '2.0', id: '1', result: { outcome: { outcome: 'selected', optionId: 'deny' } } });
  });

  // «Esta sesión» la recuerda el adapter por el comando EXACTO; un comando distinto vuelve a preguntar.
  it('encodePermissionResponse_sessionScope_nextSameCommandAutoAllowedWithoutEvent', () => {
    const local = readyAdapter();
    const { request } = withPendingPermission(local);
    local.encodePermissionResponse({ requestId: request.requestId, toolUseId: request.toolUseId }, { behavior: 'allow', scope: 'session' });

    const again = local.normalize({ ...EXECUTE_PERMISSION, id: '2' });
    const other = local.normalize({ ...EXECUTE_PERMISSION, id: '3', params: otherCommand('echo distinto') });

    expect(again).toEqual([]);
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '2', result: { outcome: { outcome: 'selected', optionId: 'allow' } } }]);
    expect(other[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-3' } });
  });

  // «Siempre»: `allow_once` hacia agy y la linea exacta a las reglas de agy (lo guarda main); desde ahi, la misma linea
  // se contesta sola porque esta guardada.
  it('encodePermissionResponse_alwaysScope_allowsOnceRemembersCommandAndAutoAllowsIt', () => {
    let allow: readonly string[] = [];
    const remember = vi.fn((rule: string) => { allow = [...allow, rule]; return true; });
    const local = readyAdapter({ rememberAlwaysCommand: remember, commandRules: () => ({ allow, deny: [] }) });
    const { request } = withPendingPermission(local);

    const response = local.encodePermissionResponse({ requestId: request.requestId, toolUseId: request.toolUseId }, { behavior: 'allow', scope: 'always' });
    const again = local.normalize({ ...EXECUTE_PERMISSION, id: '2' });
    const other = local.normalize({ ...EXECUTE_PERMISSION, id: '3', params: otherCommand('echo distinto') });

    expect(response).toEqual({ jsonrpc: '2.0', id: '1', result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
    expect(remember).toHaveBeenCalledExactlyOnceWith('echo mage-acp-ok');
    expect(again).toEqual([]);
    expect(other[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-3' } });
  });

  // «Siempre» no es tambien «esta sesion»: borrar la regla en Ajustes › Hooks y permisos la revoca en el acto, tambien en la
  // pestaña que la creo (y tras relanzarla).
  it('encodePermissionResponse_alwaysThenRuleDeletedInSettings_asksAgainInTheSameTab', () => {
    let allow: readonly string[] = [];
    const local = readyAdapter({ rememberAlwaysCommand: (rule) => { allow = [...allow, rule]; return true; }, commandRules: () => ({ allow, deny: [] }) });
    const [card] = local.normalize(executePermission('1', { title: 'git push --force', args: { CommandLine: 'git push --force' } }));
    if (card?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(card)}`);
    local.encodePermissionResponse({ requestId: card.request.requestId, toolUseId: card.request.toolUseId }, { behavior: 'allow', scope: 'always' });
    expect(allow).toEqual(['git push --force']);

    allow = [];
    const again = local.normalize(executePermission('2', { title: 'git push --force', args: { CommandLine: 'git push --force' } }));
    local.buildSpawnPlan(launch);
    sent(local);
    const relaunched = local.normalize(executePermission('3', { title: 'git push --force', args: { CommandLine: 'git push --force' } }));

    expect(again[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-2', input: { command: 'git push --force' } } });
    expect(relaunched[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-3' } });
  });

  // Si no se pudo guardar, la pestaña no vuelve a preguntar (lo dice una vez) mientras la regla no aparezca ni desaparezca
  // de los guardados: en cuanto cambia, mandan los guardados.
  it('encodePermissionResponse_alwaysNotSaved_thisTabAllowsItUntilTheSavedRulesChange', () => {
    let allow: readonly string[] = [];
    const local = readyAdapter({ rememberAlwaysCommand: () => false, commandRules: () => ({ allow, deny: [] }) });
    const { request } = withPendingPermission(local);
    local.encodePermissionResponse({ requestId: request.requestId, toolUseId: request.toolUseId }, { behavior: 'allow', scope: 'always' });

    const again = local.normalize({ ...EXECUTE_PERMISSION, id: '2' });
    const third = local.normalize({ ...EXECUTE_PERMISSION, id: '3' });
    allow = ['echo mage-acp-ok'];
    local.normalize({ ...EXECUTE_PERMISSION, id: '4' });
    allow = [];
    const afterChange = local.normalize({ ...EXECUTE_PERMISSION, id: '5' });

    expect(again).toEqual([{ kind: 'notice', localized: { key: 'events.agy.alwaysNotSaved', values: { rule: 'echo mage-acp-ok' } } }]);
    expect(third).toEqual([]);
    expect(afterChange[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-5' } });
  });

  // Main decide los alcances: pedir «siempre» para una peticion que no lo ofrece lanza y no pierde la peticion.
  it('encodePermissionResponse_alwaysScopeNotOffered_throwsAndKeepsRequest', () => {
    const remember = vi.fn();
    const local = readyAdapter({ rememberAlwaysCommand: remember });
    const [event] = local.normalize(executePermission('5', { title: 'Run command' }));
    if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);
    const ref = { requestId: event.request.requestId, toolUseId: event.request.toolUseId };

    expect(() => local.encodePermissionResponse(ref, { behavior: 'allow', scope: 'always' })).toThrow(/siempre/i);
    expect(remember).not.toHaveBeenCalled();
    expect(local.encodePermissionResponse(ref, { behavior: 'allow' })).toMatchObject({ id: '5' });
  });

  // Lo guardado en las reglas de agy lo aplica Mage, tambien en un proceso nuevo (agy 1.5.25 por ACP no aplica las
  // reglas del settings.json del perfil, medido): permitido -> `allow_once`; denegado -> `reject_once`; sin tarjeta.
  it('normalize_commandInSavedRules_answersAloneAllowOrDeny', () => {
    const local = readyAdapter({ commandRules: () => ({ allow: ['echo mage-acp-ok'], deny: ['echo prohibido'] }) });

    const allowed = local.normalize({ ...EXECUTE_PERMISSION, id: '2' });
    const denied = local.normalize({ ...EXECUTE_PERMISSION, id: '3', params: otherCommand('echo prohibido') });
    const asked = local.normalize({ ...EXECUTE_PERMISSION, id: '4', params: otherCommand('echo mage-acp-ok --mas') });

    expect(allowed).toEqual([]);
    expect(denied).toEqual([]);
    expect(sent(local)).toEqual([
      { jsonrpc: '2.0', id: '2', result: { outcome: { outcome: 'selected', optionId: 'allow' } } },
      { jsonrpc: '2.0', id: '3', result: { outcome: { outcome: 'selected', optionId: 'deny' } } },
    ]);
    expect(asked[0]).toMatchObject({ kind: 'permission_request', request: { input: { command: 'echo mage-acp-ok --mas' } } });
  });

  // Las reglas se leen en cada peticion: una que se guardo desde otra pestaña vale ya en esta.
  it('normalize_savedRulesChange_appliesNewRulesWithoutRelaunch', () => {
    let rules = { allow: [] as string[], deny: [] as string[] };
    const local = readyAdapter({ commandRules: () => rules });
    const first = local.normalize({ ...EXECUTE_PERMISSION, id: '2' });
    rules = { allow: ['echo mage-acp-ok'], deny: [] };

    const second = local.normalize({ ...EXECUTE_PERMISSION, id: '3' });

    expect(first[0]).toMatchObject({ kind: 'permission_request' });
    expect(second).toEqual([]);
  });

  it('encodePermissionResponse_optionsWithApiKeyAndNoAllow_errorDoesNotContainKey', () => {
    const local = readyAdapter(apiAccount);
    const [event] = local.normalize(executePermission('7', { args: { CommandLine: 'ls' } }, [{ optionId: API_KEY, kind: 'reject_once' }]));
    if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);

    const error = thrownBy(() => local.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, { behavior: 'allow' }));

    expect(error.message).toContain('allow_once');
    expect(error.message).not.toContain(API_KEY);
  });

  // agy manda el comando en `rawInput` (el campo estandar de ACP) y no en `args`: la tarjeta y la clave son el comando.
  it('normalize_executeCommandOnlyInRawInput_cardWithCommandAndSessionScope', () => {
    const [event] = readyAdapter().normalize(executePermission('5', { rawInput: { command: 'echo hola' } }));

    expect(event).toMatchObject({ kind: 'permission_request', request: { toolName: 'Bash', input: { command: 'echo hola' }, allowScopes: ['session', 'always'] } });
  });

  it('normalize_executeCommandLineInRawInput_winsOverRawCommand', () => {
    const [event] = readyAdapter().normalize(executePermission('5', { rawInput: { CommandLine: 'echo uno', command: 'echo dos' } }));

    expect(event).toMatchObject({ kind: 'permission_request', request: { input: { command: 'echo uno' } } });
  });

  it('encodePermissionResponse_sessionScopeWithCommandInRawInput_onlySameCommandAutoAllowed', () => {
    const local = readyAdapter();
    const [event] = local.normalize(executePermission('5', { title: 'Run command', rawInput: { command: 'echo hola' } }));
    if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);
    local.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, { behavior: 'allow', scope: 'session' });

    const same = local.normalize(executePermission('6', { title: 'Run command', rawInput: { command: 'echo hola' } }));
    const other = local.normalize(executePermission('7', { title: 'Run command', rawInput: { command: 'rm -rf a' } }));

    expect(same).toEqual([]);
    expect(other[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-7', input: { command: 'rm -rf a' } } });
  });

  // Sin `allow_once` no hay forma de aprobar en silencio: aunque el comando ya este permitido, se enseña la tarjeta.
  it('normalize_sessionAllowedCommandWithoutAllowOnce_showsCardAndSendsNothing', () => {
    const local = readyAdapter();
    const [first] = local.normalize(executePermission('5', { title: 'Run command', rawInput: { command: 'echo hola' } }));
    if (first?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(first)}`);
    local.encodePermissionResponse({ requestId: first.request.requestId, toolUseId: first.request.toolUseId }, { behavior: 'allow', scope: 'session' });
    sent(local);

    const again = local.normalize(executePermission('6', { title: 'Run command', rawInput: { command: 'echo hola' } }, [{ optionId: 'deny', kind: 'reject_once' }]));

    expect(again[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-6', input: { command: 'echo hola' } } });
    expect(sent(local)).toEqual([]);
  });

  // Sin comando no hay clave exacta: «Esta sesion» no se ofrece ni se recuerda (abriria paso a cualquier comando).
  it('normalize_executeWithoutCommand_cardWithoutSessionScope', () => {
    const [event] = readyAdapter().normalize(executePermission('5', { title: 'Run command' }));

    expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: [] } });
  });

  it('encodePermissionResponse_sessionScopeWithoutCommand_remembersNothing', () => {
    const local = readyAdapter();
    const [event] = local.normalize(executePermission('5', { title: 'Run command' }));
    if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);
    local.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, { behavior: 'allow', scope: 'session' });

    const next = local.normalize(executePermission('6', { title: 'Run command' }));

    expect(next[0]).toMatchObject({ kind: 'permission_request', request: { requestId: 'agy-6' } });
  });

  // Una peticion que no se puede traducir se rechaza en el acto: sin respuesta, el turno de agy se quedaria esperando.
  it('normalize_untranslatablePermission_rejectsOnceAndWarns', () => {
    const local = readyAdapter();

    const events = local.normalize(executePermission('8', { toolCallId: '' }));

    expect(events).toEqual([{ kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'permission', detail: expect.stringContaining('toolCallId') } } }]);
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '8', result: { outcome: { outcome: 'selected', optionId: 'deny' } } }]);
  });

  it('normalize_untranslatablePermissionWithoutRejectOption_respondsInvalidParams', () => {
    const local = readyAdapter();
    local.normalize(executePermission('9', { toolCallId: '' }, [{ optionId: 'allow', kind: 'allow_once' }]));

    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '9', error: { code: -32602, message: expect.stringContaining('toolCallId') } }]);
  });

  it('encodePermissionResponse_unknownRequest_throwsUserFacing', () => {
    expect(() => readyAdapter().encodePermissionResponse({ requestId: 'agy-99', toolUseId: 't' }, { behavior: 'allow' })).toThrow(
      expect.objectContaining({ localized: { key: 'errors.engine.permissionUnknown', values: { requestId: 'agy-99' } } }),
    );
  });
});

describe('AgyAdapter: interrumpir', () => {
  it('encodeInterrupt_noTurn_returnsNull', () => {
    expect(readyAdapter().encodeInterrupt()).toBeNull();
  });

  it('encodeInterrupt_turnInFlight_sendsSessionCancel', () => {
    const local = readyAdapter();
    promptOf(local);

    expect(local.encodeInterrupt()).toEqual({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 'sess-1' } });
  });

  // Se contesta `cancelled` a lo pendiente y la tarjeta se cierra justo antes del `result`.
  it('encodeInterrupt_withPendingPermission_sendsCancelAndCancelledThenEmitsPermissionCancelledBeforeResult', () => {
    const local = readyAdapter();
    const { event, promptId } = pendingTurn(local, '4');
    const { request } = event;

    const cancel = local.encodeInterrupt();
    const outgoing = sent(local);
    const events = respond(local, promptId, { stopReason: 'cancelled' });

    expect(cancel).toMatchObject({ method: 'session/cancel' });
    expect(outgoing).toEqual([{ jsonrpc: '2.0', id: '4', result: { outcome: { outcome: 'cancelled' } } }]);
    expect(events).toEqual([
      { kind: 'permission_cancelled', requestId: request.requestId },
      { kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: null } },
    ]);
  });
});

// `session/fork`, medido en agy 1.5.25: `{sessionId, cwd, mcpServers}` crea una conversacion NUEVA con la historia de la
// original (la entera, sin punto de corte), conserva su `cwd` y arranca los servidores MCP recibidos; no reemite la
// historia y, con un id que no existe, responde `-32002`. La respuesta trae ademas modelos y modos que Mage no usa.
describe('AgyAdapter: bifurcar la conversacion', () => {
  const FORK_RESULT = { sessionId: 'sess-fork', ...SESSION_SETUP };

  it('encodeEngineRequest_sessionFork_mandaSessionForkConLaSesionElCwdYLosMcp', () => {
    const local = readyAdapter({}, withMcp([MAGE_SERVER]));

    const payload = local.encodeEngineRequest('req-1', { kind: 'session_fork' });

    expect(payload).toBeNull();
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: expect.any(Number), method: 'session/fork', params: { sessionId: 'sess-1', cwd: '/proj', mcpServers: [MAGE_ACP] } }]);
  });

  it('encodeEngineRequest_sessionForkSinMcp_mandaLaListaVacia', () => {
    const local = readyAdapter();

    local.encodeEngineRequest('req-1', { kind: 'session_fork' });

    expect(byMethod(sent(local), 'session/fork')?.params).toEqual({ sessionId: 'sess-1', cwd: '/proj', mcpServers: [] });
  });

  it('normalize_forkOk_emiteEngineResponseSoloConElIdNuevo', () => {
    const local = readyAdapter();
    local.encodeEngineRequest('req-1', { kind: 'session_fork' });
    const [fork] = sent(local);

    const events = respond(local, fork?.id, FORK_RESULT);

    expect(events).toEqual([{ kind: 'engine_response', requestId: 'req-1', ok: true, result: { sessionId: 'sess-fork' }, error: null }]);
  });

  it('normalize_forkNoEncontrada_emiteEngineResponseFallidaConElDetalle', () => {
    const local = readyAdapter();
    local.encodeEngineRequest('req-1', { kind: 'session_fork' });
    const [fork] = sent(local);

    const events = fail(local, fork?.id, -32002, 'Session not found: sess-1');

    expect(events).toEqual([{ kind: 'engine_response', requestId: 'req-1', ok: false, result: null, error: expect.stringContaining('Session not found: sess-1') }]);
  });

  it('normalize_forkSinSessionId_emiteEngineResponseFallida', () => {
    const local = readyAdapter();
    local.encodeEngineRequest('req-1', { kind: 'session_fork' });
    const [fork] = sent(local);

    const [event] = respond(local, fork?.id, SESSION_SETUP);

    expect(event).toMatchObject({ kind: 'engine_response', requestId: 'req-1', ok: false, result: null, error: expect.stringContaining('sessionId') });
  });

  it('normalize_forkOk_laSesionDelProcesoSigueSiendoLaOriginal', () => {
    const local = readyAdapter();
    local.encodeEngineRequest('req-1', { kind: 'session_fork' });
    const [fork] = sent(local);
    respond(local, fork?.id, FORK_RESULT);

    expect(promptOf(local).params).toMatchObject({ sessionId: 'sess-1' });
    expect(updateFor(local, 'sess-fork', { sessionUpdate: 'available_commands_update', availableCommands: [] })).toEqual([]);
  });

  it('encodeEngineRequest_sessionForkSinSesion_lanzaConElRequestId', () => {
    const local = new AgyAdapter(deps);
    initialized(local);

    expect(thrownBy(() => local.encodeEngineRequest('req-9', { kind: 'session_fork' })).message).toContain('req-9');
  });

  it('encodeEngineRequest_peticionDeOtroProveedor_lanzaConSuKind', () => {
    const local = readyAdapter();

    expect(thrownBy(() => local.encodeEngineRequest('req-1', { kind: 'thread_fork', lastTurnId: 't1' })).message).toContain('thread_fork');
  });

  it('normalize_forkConErrorQueEcoaUnSecreto_loEnmascara', () => {
    const local = readyAdapter({}, withMcp([MAGE_SERVER]));
    local.encodeEngineRequest('req-1', { kind: 'session_fork' });
    const [fork] = sent(local);

    const events = fail(local, fork?.id, -32602, `bad server: ${MAGE_CREDENTIAL}`);

    expect(JSON.stringify(events)).not.toContain(MAGE_CREDENTIAL);
  });
});

describe('AgyAdapter: ajustes en caliente', () => {
  it('encodeSetModel_suffixedId_sendsSetModelOnly', () => {
    const local = readyAdapter();

    expect(local.encodeSetModel('gemini-4-hydrogen-low')).toBeNull();

    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/set_model', params: { sessionId: 'sess-1', modelId: 'gemini-4-hydrogen-low' } })]);
  });

  it('encodeSetModel_sinSesion_loAplicaAlAbrirla', () => {
    const local = new AgyAdapter(deps);
    const open = initialized(local);

    local.encodeSetModel('claude-sonnet-4-6');
    expect(sent(local)).toEqual([]);
    respond(local, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });

    expect(byMethod(sent(local), 'session/set_model')?.params).toEqual({ sessionId: 'sess-1', modelId: 'claude-sonnet-4-6' });
  });

  it('encodeSetEffort_modelFixesEffort_sendsNothing', () => {
    const local = readyAdapter();

    expect(local.encodeSetEffort('high')).toBeNull();

    expect(sent(local)).toEqual([]);
  });

  it('encodeSetEffort_modelSinSufijo_sendsThoughtLevel', () => {
    const local = readyAdapter({}, { ...launch, model: 'claude-sonnet-4-6' });

    local.encodeSetEffort('xhigh');

    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/set_config_option', params: { sessionId: 'sess-1', configId: 'thought_level', value: 'xhigh' } })]);
  });

  // Con Flash, `thought_level` solo ofrece low|medium|high (medido): `xhigh` se rechaza con el valor.
  it('encodeSetEffort_levelNotOffered_throwsUserFacingWithValue', () => {
    const local = readyAdapter({}, { ...launch, model: 'claude-sonnet-4-6' });
    sessionUpdate(local, (fixture('set-model-config-update').params?.update ?? {}) as Record<string, unknown>);

    expect(() => local.encodeSetEffort('xhigh')).toThrow(
      expect.objectContaining({ localized: { key: 'events.agy.requestRejected', values: { kind: 'thought_level', detail: expect.stringContaining('"xhigh"') } } }),
    );
    expect(sent(local)).toEqual([]);
  });

  it('encodeSetPermissionMode_acceptEdits_sendsSetModeAcceptEdits', () => {
    const local = readyAdapter();

    local.encodeSetPermissionMode('acceptEdits');

    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/set_mode', params: { sessionId: 'sess-1', modeId: 'accept-edits' } })]);
  });

  it('encodeSetPermissionMode_bypass_throws', () => {
    expect(() => readyAdapter().encodeSetPermissionMode('bypassPermissions')).toThrow('"bypassPermissions"');
  });

  it('normalize_settingRejected_emitsRequestRejected', () => {
    const local = readyAdapter();
    local.encodeSetModel('gemini-4-hydrogen-low');
    const [setModel] = sent(local);

    const events = fail(local, setModel?.id, -32602, 'Unknown model: x');

    expect(events).toEqual([{ kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'setting', detail: '-32602 Unknown model: x' } } }]);
  });
});

// Puente de instrucciones, medido en agy 1.5.25: `session/new.additionalDirectories` carga el `GEMINI.md` de la carpeta como
// regla del usuario; agy guarda la RUTA en la conversacion y relee el fichero en cada turno, tambien tras `session/load`; una
// carpeta dada en un `load` solo se guarda si hay turno.
describe('AgyAdapter: puente de instrucciones', () => {
  // Absoluta en cualquier SO: `--gemini-dir` rechaza las relativas.
  const PROFILE = '/mage/agy-profile';
  const ACCOUNT_ARGS = ['--gemini-dir', join(PROFILE, '.gemini')];
  const BRIDGE_DIR = join('/datos', 'agy-instructions', 'clave-1');
  type Placement = { readonly key: string; readonly directory: string; readonly send: boolean };
  const NEW: Placement = { key: 'clave-1', directory: BRIDGE_DIR, send: true };

  function bridgeOf(placement: Placement = NEW) {
    return { place: vi.fn((): Placement => placement), refresh: vi.fn(), bind: vi.fn() };
  }
  const profiled = (bridge: ReturnType<typeof bridgeOf>): AgyAdapter =>
    new AgyAdapter({ resolveBinary: () => 'agy.exe', subscriptionProfileDir: () => PROFILE, instructionsBridge: bridge });

  // Sesion abierta (con el id que da agy o el de la conversacion reanudada) y con los ajustes de arranque contestados.
  function opened(bridge: ReturnType<typeof bridgeOf>, params: LaunchParams = launch): AgyAdapter {
    const target = profiled(bridge);
    const open = initialized(target, params);
    respond(target, open.id, { sessionId: 'sess-1', ...SESSION_SETUP });
    for (const setting of sent(target)) respond(target, setting.id, {});
    return target;
  }

  it('buildSpawnPlan_conPuente_noAnadeAddDirNiColocaLaCarpeta', () => {
    const bridge = bridgeOf();

    const plan = profiled(bridge).buildSpawnPlan(launch);

    expect(plan.args).toEqual(['acp', ...ACCOUNT_ARGS]);
    expect(bridge.place).not.toHaveBeenCalled();
  });

  it('normalize_initializeNewSession_laCarpetaNuevaViajaEnAdditionalDirectories', () => {
    const bridge = bridgeOf();

    const open = initialized(profiled(bridge));

    expect(bridge.place).toHaveBeenCalledWith(null, '/proj');
    expect(open).toMatchObject({ method: 'session/new', params: { cwd: '/proj', mcpServers: [], additionalDirectories: [BRIDGE_DIR] } });
  });

  // agy ya tiene la carpeta guardada: se reescribe (lo hace `place`) pero no se manda, que se acumularia.
  it('normalize_initializeWithConversation_carpetaQueAgyYaTiene_seColocaYNoSeManda', () => {
    const bridge = bridgeOf({ key: 'clave-1', directory: BRIDGE_DIR, send: false });

    const open = initialized(profiled(bridge), { ...launch, conversationId: 'conv-9' });

    expect(bridge.place).toHaveBeenCalledWith('conv-9', '/proj');
    expect(open.method).toBe('session/load');
    expect(open.params).not.toHaveProperty('additionalDirectories');
  });

  // Creada por una version anterior, con el puente en el temporal del sistema: al reabrirla se le da la carpeta nueva.
  it('normalize_initializeWithConversation_carpetaQueAgyNoTiene_viajaEnElLoad', () => {
    const bridge = bridgeOf({ key: 'conv-9', directory: BRIDGE_DIR, send: true });

    const open = initialized(profiled(bridge), { ...launch, conversationId: 'conv-9' });

    expect(open).toMatchObject({ method: 'session/load', params: { sessionId: 'conv-9', additionalDirectories: [BRIDGE_DIR] } });
  });

  it('normalize_loadNotFound_laConversacionNuevaEstrenaCarpeta', () => {
    const bridge = bridgeOf({ key: 'conv-9', directory: 'C:\\vieja', send: false });
    const local = profiled(bridge);
    const load = initialized(local, { ...launch, conversationId: 'conv-9' });
    bridge.place.mockReturnValue(NEW);

    fail(local, load.id, -32002, 'Session not found: conv-9');

    expect(bridge.place).toHaveBeenLastCalledWith(null, '/proj');
    expect(sent(local)).toEqual([expect.objectContaining({ method: 'session/new', params: expect.objectContaining({ additionalDirectories: [BRIDGE_DIR] }) })]);
  });

  it.each([null, 'conv-9'])('normalize_initialize_%s_puenteQueFalla_arranqueFallidoConElMotivo', (conversationId) => {
    const bridge = bridgeOf();
    bridge.place.mockImplementation(() => { throw new Error('no se pudo escribir el GEMINI.md: EACCES'); });
    const local = profiled(bridge);
    local.buildSpawnPlan(conversationId === null ? launch : { ...launch, conversationId });
    const [initialize] = sent(local);

    const events = respond(local, initialize?.id, PROTOCOL_V1);

    expect(events).toEqual([{ kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'bridge', detail: expect.stringContaining('EACCES') } } }]);
    expect(sent(local)).toEqual([]);
  });

  it('normalize_initializeNewSession_sinPerfilDeMage_noPuentea', () => {
    const bridge = bridgeOf();

    const open = initialized(new AgyAdapter({ resolveBinary: () => 'agy.exe', instructionsBridge: bridge }));

    expect(bridge.place).not.toHaveBeenCalled();
    expect(open.params).not.toHaveProperty('additionalDirectories');
  });

  // Dentro de un turno el agente puede editar el puente sin pedir permiso: antes de cada prompt Mage lo deja como toca.
  it('encodeUserMessage_cadaPrompt_reescribeElPuenteAntesDeMandarlo', () => {
    const bridge = bridgeOf();
    const local = opened(bridge);

    const first = promptOf(local, 'uno');
    expect(bridge.refresh).toHaveBeenCalledTimes(1);
    local.encodeUserMessage('dos');
    expect(sent(local)).toEqual([]);
    respond(local, first.id, { stopReason: 'end_turn' });

    expect(byMethod(sent(local), 'session/prompt')).toBeDefined();
    expect(bridge.refresh).toHaveBeenCalledTimes(2);
    expect(bridge.refresh).toHaveBeenLastCalledWith('clave-1', '/proj');
  });

  // agy no guarda la ruta de la carpeta hasta el primer turno (medido): la clave se apunta entonces, una vez.
  it('normalize_primerTurnoConCarpetaNueva_apuntaLaClaveDeLaConversacion', () => {
    const bridge = bridgeOf();
    const local = opened(bridge);

    respond(local, promptOf(local).id, { stopReason: 'end_turn' });
    respond(local, promptOf(local).id, { stopReason: 'end_turn' });

    expect(bridge.bind).toHaveBeenCalledTimes(1);
    expect(bridge.bind).toHaveBeenCalledWith('sess-1', 'clave-1');
  });

  it('normalize_turnoRechazado_noApuntaLaClave', () => {
    const bridge = bridgeOf();
    const local = opened(bridge);

    fail(local, promptOf(local).id, -32603, 'boom');

    expect(bridge.bind).not.toHaveBeenCalled();
  });

  it('normalize_turnoDeConversacionQueYaTeniaCarpeta_noApuntaNada', () => {
    const bridge = bridgeOf({ key: 'clave-1', directory: BRIDGE_DIR, send: false });
    const local = opened(bridge, { ...launch, conversationId: 'sess-1' });

    respond(local, promptOf(local).id, { stopReason: 'end_turn' });

    expect(bridge.bind).not.toHaveBeenCalled();
  });

  // Sin poder deshacer una edicion del agente, el prompt no sale: se dice y la pestaña no se queda «trabajando».
  it('encodeUserMessage_puenteQueNoSePuedeReescribir_lanzaYNoMandaElPrompt', () => {
    const bridge = bridgeOf();
    bridge.refresh.mockImplementation(() => { throw new Error('EACCES: GEMINI.md'); });
    const local = opened(bridge);

    const error = thrownBy(() => local.encodeUserMessage('hola'));

    expect(error).toMatchObject({ localized: { key: 'events.agy.requestRejected', values: { kind: 'bridge', detail: expect.stringContaining('EACCES') } } });
    expect(byMethod(sent(local), 'session/prompt')).toBeUndefined();
  });

  it('normalize_mensajeEnColaYPuenteQueFalla_errorYResultEnVezDelPrompt', () => {
    const bridge = bridgeOf();
    const local = opened(bridge);
    const first = promptOf(local);
    local.encodeUserMessage('en cola');
    bridge.refresh.mockImplementation(() => { throw new Error('EACCES: GEMINI.md'); });

    const events = respond(local, first.id, { stopReason: 'end_turn' });

    expect(events.slice(-2)).toEqual([
      { kind: 'error', localized: { key: 'events.agy.requestRejected', values: { kind: 'bridge', detail: expect.stringContaining('EACCES') } } },
      { kind: 'result', result: { isError: true, subtype: 'error', numTurns: null } },
    ]);
    expect(byMethod(sent(local), 'session/prompt')).toBeUndefined();
  });
});

// Nombre y argumentos nativos de agy (medidos en 1.5.29) de una lectura o de una escritura de `path`.
function nativeToolOf(kind: string, path: string): { readonly name: string; readonly args: Record<string, unknown> } {
  if (kind === 'edit') return { name: 'write_file', args: { Content: 'x', Overwrite: true, Path: path } };
  return { name: 'read_file', args: { Path: path } };
}

// Las skills que Mage copia en la carpeta de cuenta se leen sin preguntar. agy 1.5.25 por ACP no aplica la regla
// `read_file(<carpeta>)` del settings.json del perfil (medido: pide permiso para el SKILL.md y para cada auxiliar).
describe('AgyAdapter — lectura de las skills copiadas', () => {
  const PROFILE = join(process.cwd(), 'perfil-agy');
  const subscription: AgyAdapterDeps = { resolveSubscriptionAccount: () => ({ profileDir: PROFILE }), hasSubscriptionLogin: () => true };
  const READ = fixture('request-permission-read');

  function readPermission(id: string, path: string, kind = 'read'): Record<string, unknown> {
    const params = READ.params ?? {};
    const toolCall = params.toolCall as Record<string, unknown>;
    return { ...READ, id, params: { ...params, toolCall: { ...toolCall, ...nativeToolOf(kind, path), toolCallId: `call_${id}`, kind, rawInput: { Path: path }, locations: [{ path }] } } };
  }

  it('normalize_readInsideSkillCopies_autoAllowsOnceWithoutCard', () => {
    const local = readyAdapter(subscription);

    const events = local.normalize(readPermission('3', join(PROFILE, '.agents', 'skills', 'sonda', 'datos', 'palabra.txt')));

    expect(events).toEqual([]);
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '3', result: { outcome: { outcome: 'selected', optionId: 'allow' } } }]);
  });

  it('normalize_readOutsideSkillCopies_showsCard', () => {
    const local = readyAdapter(subscription);

    const [event] = local.normalize(readPermission('3', join(PROFILE, '.gemini', 'antigravity-cli', 'antigravity-oauth-token')));

    expect(event).toMatchObject({ kind: 'permission_request', request: { toolName: 'Read' } });
    expect(sent(local)).toEqual([]);
  });

  it('normalize_readEscapingSkillCopiesWithDotDot_showsCard', () => {
    const local = readyAdapter(subscription);

    const [event] = local.normalize(readPermission('3', `${join(PROFILE, '.agents', 'skills')}${'\\..'.repeat(2)}\\secreto.txt`));

    expect(event).toMatchObject({ kind: 'permission_request' });
  });

  it('normalize_editInsideSkillCopies_showsCard', () => {
    const local = readyAdapter(subscription);

    const [event] = local.normalize(readPermission('3', join(PROFILE, '.agents', 'skills', 'sonda', 'SKILL.md'), 'edit'));

    expect(event).toMatchObject({ kind: 'permission_request' });
  });

  it('normalize_readWithoutAccountFolder_showsCard', () => {
    const local = readyAdapter();

    const [event] = local.normalize(readPermission('3', join(PROFILE, '.agents', 'skills', 'sonda', 'SKILL.md')));

    expect(event).toMatchObject({ kind: 'permission_request' });
  });
});

// «Siempre» en una edición: la regla es la carpeta de trabajo de la conversación y casa solo si la ruta (con sus enlaces
// resueltos) está dentro. La forma de la petición es la medida (`request-permission-edit.json`, agy 1.5.19).
describe('AgyAdapter — Siempre en ediciones de la carpeta de trabajo', () => {
  const CWD = join(process.cwd(), 'repo-agy');
  const FOLDER_RULE = editFolderRuleOf(CWD) ?? '';
  const inCwd: LaunchParams = { ...launch, cwd: CWD };
  const EDIT = fixture('request-permission-edit');
  const allowed = (id: string) => [{ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: 'allow' } } }];

  function editPermission(id: string, path: string): Record<string, unknown> {
    const params = EDIT.params ?? {};
    const toolCall = params.toolCall as Record<string, unknown>;
    const args = { ...(toolCall.args as Record<string, unknown>), Path: path };
    return { ...EDIT, id, params: { ...params, toolCall: { ...toolCall, toolCallId: `call_${id}`, args, rawInput: args, locations: [{ path }], content: [{ type: 'diff', path, newText: 'dos' }] } } };
  }

  function ruled(allow: readonly string[], extra: AgyAdapterDeps = {}): AgyAdapter {
    return readyAdapter({ commandRules: () => ({ allow, deny: [] }), ...extra }, inCwd);
  }

  it('normalize_editInsideTheWorkingFolder_offersAlwaysWithTheFolderRule', () => {
    const [event] = ruled([]).normalize(editPermission('5', join(CWD, 'src', 'nota.txt')));

    expect(event).toMatchObject({ kind: 'permission_request', request: { toolName: 'Write', allowScopes: ['session', 'always'], rule: FOLDER_RULE } });
  });

  it('normalize_editOutsideTheWorkingFolder_offersOnlyThisSession', () => {
    const [event] = ruled([]).normalize(editPermission('5', join(process.cwd(), 'otro', 'nota.txt')));

    expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session'] } });
    expect(event?.kind === 'permission_request' ? event.request.rule : 'sin evento').toBeUndefined();
  });

  it('normalize_editInsideWithTheSavedFolderRule_allowsOnceWithoutCard', () => {
    const local = ruled([FOLDER_RULE]);

    const events = local.normalize(editPermission('5', join(CWD, 'nota.txt')));

    expect(events).toEqual([]);
    expect(sent(local)).toEqual(allowed('5'));
  });

  it('normalize_editOutsideWithTheSavedFolderRule_showsCard', () => {
    const local = ruled([FOLDER_RULE]);

    const [event] = local.normalize(editPermission('5', join(`${CWD}2`, 'nota.txt')));

    expect(event).toMatchObject({ kind: 'permission_request' });
    expect(sent(local)).toEqual([]);
  });

  it('normalize_editThroughALinkThatLeavesTheFolder_showsCardWithoutAlways', () => {
    const outside = join(process.cwd(), 'fuera');
    const link = join(CWD, 'enlace');
    const local = ruled([FOLDER_RULE], { realPathOf: (path) => (path.startsWith(link) ? outside + path.slice(link.length) : path) });

    const [event] = local.normalize(editPermission('5', join(link, 'nota.txt')));

    expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session'] } });
  });

  it('encodePermissionResponse_alwaysOnEditThenRuleDeleted_savesTheFolderRuleAndAsksAgain', () => {
    let saved: readonly string[] = [];
    const remember = vi.fn((rule: string) => {
      saved = [...saved, rule];
      return true;
    });
    const local = readyAdapter({ commandRules: () => ({ allow: saved, deny: [] }), rememberAlwaysCommand: remember }, inCwd);
    const [card] = local.normalize(editPermission('5', join(CWD, 'nota.txt')));
    if (card?.kind !== 'permission_request') throw new Error('sin tarjeta');

    const response = local.encodePermissionResponse({ requestId: card.request.requestId, toolUseId: card.request.toolUseId }, { behavior: 'allow', scope: 'always' });
    const second = local.normalize(editPermission('6', join(CWD, 'otra', 'nota.txt')));
    saved = [];
    const third = local.normalize(editPermission('7', join(CWD, 'nota.txt')));

    expect(response).toEqual(allowed('5')[0]);
    expect(remember).toHaveBeenCalledWith(FOLDER_RULE);
    expect(second).toEqual([]);
    expect(third).toMatchObject([{ kind: 'permission_request' }]);
  });
});

// Las herramientas de Mage que solo leen no piden permiso, como en Claude. agy 1.5.25 pide permiso para CADA herramienta
// MCP (medido: `name` = `mcp_<servidor>_<herramienta>`, `kind: other`, sin los argumentos).
describe('AgyAdapter — herramientas del MCP de Mage', () => {
  const MCP = fixture('request-permission-mcp');

  function mcpPermission(id: string, name: string): Record<string, unknown> {
    const params = MCP.params ?? {};
    const toolCall = params.toolCall as Record<string, unknown>;
    return { ...MCP, id, params: { ...params, toolCall: { ...toolCall, toolCallId: `call_${id}`, name, title: `Run ${name}` } } };
  }

  it.each(['mage_list_sessions', 'mage_get_status', 'mage_read_result', 'mage_get_usage', 'mage_browser_read_dom', 'mage_set_resume_on_reset'])(
    'normalize_mageReadOnlyTool_autoAllowsOnceWithoutCard (%s)',
    (tool) => {
      const local = readyAdapter();

      const events = local.normalize(mcpPermission('7', `mcp_mage_${tool}`));

      expect(events).toEqual([]);
      expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '7', result: { outcome: { outcome: 'selected', optionId: 'allow' } } }]);
    },
  );

  it.each(['mage_create_session', 'mage_send', 'mage_cancel', 'mage_close_session', 'mage_browser_click'])('normalize_mageToolThatChangesThings_showsCard (%s)', (tool) => {
    const local = readyAdapter();

    const [event] = local.normalize(mcpPermission('7', `mcp_mage_${tool}`));

    expect(event).toMatchObject({ kind: 'permission_request', request: { toolName: `mcp_mage_${tool}`, allowScopes: ['session'] } });
    expect(sent(local)).toEqual([]);
  });

  it('normalize_sameToolNameFromAnotherServer_showsCard', () => {
    const local = readyAdapter();

    const [event] = local.normalize(mcpPermission('7', 'mcp_otro_mage_list_sessions'));

    expect(event).toMatchObject({ kind: 'permission_request' });
  });

  // Las reglas MCP de agy (`mcp(<servidor>/<herramienta>)`) las aplica Mage, como las de comandos.
  describe('reglas MCP de agy', () => {
    const USER_SERVER: ResolvedStdioServer = { ...MAGE_SERVER, name: 'buscador', command: 'buscador.exe', args: [], env: {} };
    const ruled = (allow: readonly string[], deny: readonly string[] = []): AgyAdapter =>
      readyAdapter({ commandRules: () => ({ allow, deny }) }, withMcp([MAGE_SERVER, USER_SERVER]));
    const allowed = (id: string) => [{ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: 'allow' } } }];
    const denied = (id: string) => [{ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: 'deny' } } }];

    it('normalize_toolAllowedExactly_allowsWithoutCard', () => {
      const local = ruled(['mcp(mage/mage_create_session)']);

      const events = local.normalize(mcpPermission('8', 'mcp_mage_mage_create_session'));

      expect(events).toEqual([]);
      expect(sent(local)).toEqual(allowed('8'));
    });

    it('normalize_serverWildcardAllowed_allowsEveryToolOfThatServer', () => {
      const local = ruled(['mcp(buscador/*)']);

      expect(local.normalize(mcpPermission('8', 'mcp_buscador_buscar'))).toEqual([]);
      expect(sent(local)).toEqual(allowed('8'));
    });

    it('normalize_toolDenied_rejectsWithoutCardEvenIfMageReadOnly', () => {
      const local = ruled([], ['mcp(mage/mage_list_sessions)']);

      expect(local.normalize(mcpPermission('8', 'mcp_mage_mage_list_sessions'))).toEqual([]);
      expect(sent(local)).toEqual(denied('8'));
    });

    it('normalize_exactDenyBeatsWildcardAllow_rejects', () => {
      const local = ruled(['mcp(buscador/*)'], ['mcp(buscador/borrar)']);

      local.normalize(mcpPermission('8', 'mcp_buscador_borrar'));

      expect(sent(local)).toEqual(denied('8'));
    });

    it('normalize_ruleOfServerNotInSession_showsCard', () => {
      const local = ruled(['mcp(ajeno/*)']);

      const [event] = local.normalize(mcpPermission('8', 'mcp_ajeno_x'));

      expect(event).toMatchObject({ kind: 'permission_request' });
      expect(sent(local)).toEqual([]);
    });

    // «Siempre» para una herramienta MCP de la sesión: la regla es `mcp(<servidor>/<herramienta>)`, como las que ya aplica.
    it('normalize_toolOfSessionServer_offersAlwaysWithItsMcpRule', () => {
      const local = ruled([]);

      const [event] = local.normalize(mcpPermission('8', 'mcp_buscador_buscar'));

      expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session', 'always'], rule: 'mcp(buscador/buscar)' } });
    });

    it('normalize_mageToolThatChangesThings_offersAlwaysWithItsMcpRule', () => {
      const local = ruled([]);

      const [event] = local.normalize(mcpPermission('8', 'mcp_mage_mage_create_session'));

      expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session', 'always'], rule: 'mcp(mage/mage_create_session)' } });
    });

    it.each([
      ['servidor que no es de la sesión', 'mcp_ajeno_x', [MAGE_SERVER, USER_SERVER]],
      ['nombre ambiguo entre dos servidores', 'mcp_a_b_c', [{ ...USER_SERVER, name: 'a' }, { ...USER_SERVER, name: 'a_b' }]],
      ['servidor cuyo nombre no cabe en una regla', 'mcp_mi servidor_t', [{ ...USER_SERVER, name: 'mi servidor' }]],
    ] as const)('normalize_%s_offersOnlySession', (_case, name, servers) => {
      const local = readyAdapter({}, withMcp(servers));

      const [event] = local.normalize(mcpPermission('8', name));

      expect(event).toMatchObject({ kind: 'permission_request', request: { allowScopes: ['session'] } });
      expect(event?.kind === 'permission_request' ? event.request.rule : 'sin tarjeta').toBeUndefined();
    });

    it('encodePermissionResponse_alwaysOnMcpToolThenRuleDeleted_asksAgain', () => {
      let allow: readonly string[] = [];
      const local = readyAdapter({ rememberAlwaysCommand: (rule) => { allow = [...allow, rule]; return true; }, commandRules: () => ({ allow, deny: [] }) }, withMcp([MAGE_SERVER, USER_SERVER]));
      const [event] = local.normalize(mcpPermission('8', 'mcp_buscador_buscar'));
      if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);
      local.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, { behavior: 'allow', scope: 'always' });

      allow = [];
      const again = local.normalize(mcpPermission('9', 'mcp_buscador_buscar'));

      expect(again[0]).toMatchObject({ kind: 'permission_request', request: { rule: 'mcp(buscador/buscar)' } });
    });

    it('encodePermissionResponse_alwaysOnMcpTool_allowsOnceRemembersRuleAndAutoAllowsIt', () => {
      let allow: readonly string[] = [];
      const remember = vi.fn((rule: string) => { allow = [...allow, rule]; return true; });
      const local = readyAdapter({ rememberAlwaysCommand: remember, commandRules: () => ({ allow, deny: [] }) }, withMcp([MAGE_SERVER, USER_SERVER]));
      const [event] = local.normalize(mcpPermission('8', 'mcp_buscador_buscar'));
      if (event?.kind !== 'permission_request') throw new Error(`se esperaba permission_request, llego ${JSON.stringify(event)}`);

      const response = local.encodePermissionResponse({ requestId: event.request.requestId, toolUseId: event.request.toolUseId }, { behavior: 'allow', scope: 'always' });
      const again = local.normalize(mcpPermission('9', 'mcp_buscador_buscar'));
      const other = local.normalize(mcpPermission('10', 'mcp_buscador_borrar'));

      expect(response).toEqual({ jsonrpc: '2.0', id: '8', result: { outcome: { outcome: 'selected', optionId: 'allow' } } });
      expect(remember).toHaveBeenCalledExactlyOnceWith('mcp(buscador/buscar)');
      expect(again).toEqual([]);
      expect(other[0]).toMatchObject({ kind: 'permission_request', request: { rule: 'mcp(buscador/borrar)' } });
    });

    it('normalize_rulesReadOnEachRequest_ruleSavedLaterApplies', () => {
      let allow: readonly string[] = [];
      const local = readyAdapter({ commandRules: () => ({ allow, deny: [] }) }, withMcp([MAGE_SERVER, USER_SERVER]));
      const [first] = local.normalize(mcpPermission('8', 'mcp_buscador_buscar'));
      allow = ['mcp(buscador/buscar)'];

      const second = local.normalize(mcpPermission('9', 'mcp_buscador_buscar'));

      expect(first).toMatchObject({ kind: 'permission_request' });
      expect(second).toEqual([]);
      expect(sent(local)).toEqual(allowed('9'));
    });
  });
});

// La carpeta de esquemas MCP de la cuenta: la regla `read_file(<carpeta>)` del settings.json no la aplica agy por ACP
// (medido en 1.5.25); si la pidiera, Mage la permite.
describe('AgyAdapter — lectura de los esquemas MCP', () => {
  const PROFILE = join(process.cwd(), 'perfil-agy');
  const subscription: AgyAdapterDeps = { resolveSubscriptionAccount: () => ({ profileDir: PROFILE }), hasSubscriptionLogin: () => true };
  const READ = fixture('request-permission-read');
  const readOf = (path: string, kind = 'read'): Record<string, unknown> => {
    const toolCall = (READ.params ?? {}).toolCall as Record<string, unknown>;
    return { ...READ, id: '5', params: { ...READ.params, toolCall: { ...toolCall, ...nativeToolOf(kind, path), toolCallId: 'call_5', kind, rawInput: { Path: path }, locations: [{ path }] } } };
  };

  it('normalize_readInsideMcpSchemas_autoAllowsOnceWithoutCard', () => {
    const local = readyAdapter(subscription);

    const events = local.normalize(readOf(join(PROFILE, '.gemini', 'antigravity-cli', 'mcp', 'mage', 'mage_list_sessions.json')));

    expect(events).toEqual([]);
    expect(sent(local)).toEqual([{ jsonrpc: '2.0', id: '5', result: { outcome: { outcome: 'selected', optionId: 'allow' } } }]);
  });

  it('normalize_editInsideMcpSchemas_showsCard', () => {
    const local = readyAdapter(subscription);

    const [event] = local.normalize(readOf(join(PROFILE, '.gemini', 'antigravity-cli', 'mcp', 'mage', 'x.json'), 'edit'));

    expect(event).toMatchObject({ kind: 'permission_request' });
  });
});

// La peticion de permiso medida con otro comando.
function otherCommand(command: string): Record<string, unknown> {
  const params = EXECUTE_PERMISSION.params ?? {};
  const toolCall = params.toolCall as Record<string, unknown>;
  return { ...params, toolCall: { ...toolCall, title: command, args: { CommandLine: command } } };
}
