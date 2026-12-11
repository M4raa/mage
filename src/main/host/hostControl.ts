import { isAbsolute } from 'node:path';
import type { AccountCreateParams, AccountInfo } from '@shared/accounts';
import type { ConversationId } from '@shared/coordination';
import type { CreateSessionParams } from '@shared/ipc';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { ChatProject } from '@shared/settings';
import { grantsFullAccess } from '../mcpServer/delegatedSettings';
import { BypassPermissionsBlockedError, PermissionAnswersDisabledError, TrustRequiredError, UnknownAccountError } from './hostErrors';
import type { HostAccountCreateRequest, HostCreateRequest, HostLaunchRequest, HostOptionKey } from './hostProtocol';

// Lo que el host 1.2 hace fuera del coordinador: crear una sesión con la frontera de confianza de main,
// cambiar sus opciones y listar proyectos y cuentas. Toda la E/S llega inyectada desde index.ts; aquí no se lanza
// nada directamente.

export interface HostProject { readonly id: string; readonly name: string; readonly cwd: string | null }
export interface HostAccount { readonly id: string; readonly name: string; readonly provider: AccountInfo['providerId']; readonly billing: AccountInfo['authKind'] }
export interface HostCreateResult { readonly sessionId: string; readonly conversationId: ConversationId | null }

export interface HostControl {
  createSession(request: HostCreateRequest): HostCreateResult;
  setOption(sessionId: string, key: HostOptionKey, value: string): void;
  listProjects(): readonly HostProject[];
  listAccounts(): readonly HostAccount[];
  createApiAccount(request: HostAccountCreateRequest): HostAccount;
  requestQuit(): void;
  guardPermissionAnswer(): void;
}

export interface HostOptionSetters {
  setModel(sessionId: string, model: string): void;
  setEffort(sessionId: string, effort: string): void;
  setPermissionMode(sessionId: string, mode: string): void;
}

export interface HostControlDeps {
  readonly listAccounts: () => readonly AccountInfo[];
  readonly listProjects: () => readonly ChatProject[];
  // `defaultModelByProvider` de los ajustes (el esfuerzo va bajo `<proveedor>#effort`).
  readonly defaultModels: () => Readonly<Record<string, string>>;
  // La misma decisión que una pestaña (`isFolderTrusted` de index.ts).
  readonly isTrusted: (cwd: string, accountDir: string) => boolean;
  // Ruta canónica (8.3 resuelto, enlaces seguidos; admite rutas que no existen): la de index.ts.
  readonly canonicalPath: (path: string) => string;
  // El núcleo de `createSessionFromIpc` sin ventana: vuelve a pasar por `assertLaunchable`. Devuelve el sessionId.
  readonly launch: (params: CreateSessionParams) => string;
  readonly conversationIdOf: (sessionId: string) => ConversationId | null;
  readonly options: HostOptionSetters;
  // `ProviderAccounts.create` de main: guarda la clave en la bóveda y nunca la devuelve.
  readonly createAccount: (params: AccountCreateParams) => AccountInfo;
  // Cierra main un poco después de contestar (`HOST_STOP_DELAY_MS`).
  readonly requestQuit: () => void;
  // `AppSettings.hostPermissionAnswers`, leído en cada llamada.
  readonly permissionAnswersAllowed: () => boolean;
}

// Recibos de `session.create` recordados para deduplicar reintentos: los últimos, no todos.
export const MAX_CREATE_RECEIPTS = 100;
export const EFFORT_KEY_SUFFIX = '#effort';

const toHostAccount = (account: AccountInfo): HostAccount => ({ id: account.configDir, name: account.name, provider: account.providerId, billing: account.authKind });
const nonEmpty = (value: string | undefined): string | undefined => (value === undefined || value.length === 0 ? undefined : value);

export function createHostControl(deps: HostControlDeps): HostControl {
  const receipts = new Map<string, HostCreateResult>();
  return {
    createSession: (request) => createOnce(deps, receipts, guardHostCreate(request)),
    setOption: (sessionId, key, value) => applyOption(deps.options, sessionId, key, guardHostOption(key, value)),
    listProjects: () => deps.listProjects().map(({ id, name, cwd }) => ({ id, name, cwd })),
    listAccounts: () => deps.listAccounts().map(toHostAccount),
    createApiAccount: (request) => toHostAccount(deps.createAccount({ providerId: request.provider, authKind: 'api-key', name: request.name, apiKey: request.apiKey })),
    requestQuit: () => deps.requestQuit(),
    guardPermissionAnswer: () => { if (!deps.permissionAnswersAllowed()) throw new PermissionAnswersDisabledError(); },
  };
}

function createOnce(deps: HostControlDeps, receipts: Map<string, HostCreateResult>, request: HostCreateRequest): HostCreateResult {
  const previous = receipts.get(request.commandId);
  if (previous !== undefined) return previous;
  const sessionId = deps.launch(resolveHostLaunchParams(deps, request));
  const result = { sessionId, conversationId: deps.conversationIdOf(sessionId) };
  receipts.set(request.commandId, result);
  if (receipts.size > MAX_CREATE_RECEIPTS) receipts.delete(receipts.keys().next().value as string);
  return result;
}

// Frontera de la terminal (no del MCP, que pasa por `resolveHostLaunchParams` sin esto): sin acceso total sin
// aprobación, en ningún proveedor, y al crear, el modo solo en Claude.
function guardHostCreate(request: HostCreateRequest): HostCreateRequest {
  if (request.permissionMode !== undefined && grantsFullAccess(request.permissionMode)) throw new BypassPermissionsBlockedError();
  if (request.permissionMode !== undefined && request.provider !== 'claude') {
    throw new UserFacingError(localized('errors.host.permissionModeClaudeOnly', { provider: request.provider }));
  }
  return request;
}

function guardHostOption(key: HostOptionKey, value: string): string {
  if (key === 'permissionMode' && grantsFullAccess(value)) throw new BypassPermissionsBlockedError();
  return value;
}

// Valida la petición y resuelve cuenta, modelo y esfuerzo. La confianza la decide main, nunca `trust.acknowledged`.
// La frontera de `session.create` (cuenta, modelo por defecto y confianza decidida por main), también para el MCP.
// `projectId` (solo el MCP): el proyecto en que queda la conversación; `launchSession` le añade sus instrucciones.
export function resolveHostLaunchParams(deps: HostControlDeps, request: HostLaunchRequest, options: { readonly cliDefaultModel?: boolean; readonly projectId?: string } = {}): CreateSessionParams {
  if (!isAbsolute(request.cwd)) throw new UserFacingError(localized('errors.host.cwdNotAbsolute', { cwd: request.cwd }));
  const wanted = deps.canonicalPath(request.accountId);
  const account = deps.listAccounts().find((a) => a.providerId === request.provider && deps.canonicalPath(a.configDir) === wanted);
  if (account === undefined) throw new UnknownAccountError(request.accountId, request.provider);
  const defaults = deps.defaultModels();
  const requested = request.model ?? nonEmpty(defaults[request.provider]) ?? nonEmpty(account.defaultModel ?? undefined);
  // La terminal tiene que indicar modelo; el MCP no: una delegada sin modelo conocido usa el del CLI.
  if (requested === undefined && options.cliDefaultModel !== true) throw new UserFacingError(localized('errors.host.noDefaultModel', { provider: request.provider }));
  const model = requested ?? '';
  const effort = request.effort ?? nonEmpty(defaults[`${request.provider}${EFFORT_KEY_SUFFIX}`]);
  if (!deps.isTrusted(request.cwd, account.configDir)) throw new TrustRequiredError(request.cwd);
  return {
    accountDir: account.configDir,
    provider: request.provider,
    cwd: request.cwd,
    model,
    ...(effort === undefined ? {} : { effort }),
    ...(request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode }),
    ...(options.projectId === undefined ? {} : { projectId: options.projectId }),
  };
}

function applyOption(options: HostOptionSetters, sessionId: string, key: HostOptionKey, value: string): void {
  switch (key) {
    case 'model': return options.setModel(sessionId, value);
    case 'effort': return options.setEffort(sessionId, value);
    case 'permissionMode': return options.setPermissionMode(sessionId, value);
  }
}
