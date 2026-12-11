import { isAbsolute } from 'node:path';
import { buildUpdatedInput, parseAskUserQuestion } from '@shared/askUserQuestion';
import type { AskQuestion } from '@shared/askUserQuestion';
import type { PendingRequest, SendReceipt } from '@shared/coordination';
import type { MageEvent } from '@shared/events';
import { isPermissionMode } from '@shared/ipc';
import type { ProviderModel } from '@shared/providers';
import type { SessionCoordinator } from '../coordination/sessionCoordinator';
import type { ConversationIndexStore } from '../state/conversationIndexStore';
import { TrustRequiredError, UnknownAccountError } from '../host/hostErrors';
import type { HostLaunchRequest } from '../host/hostProtocol';
import { resolveDelegatedSettings } from './delegatedSettings';
import type { DelegatedSettings, SessionSettings } from './delegatedSettings';
import { DEFAULT_ON_DONE } from './delegatedCloser';
import type { DelegatedCloser } from './delegatedCloser';
import type { DelegatedRelaunch, DelegationLog, DelegationView } from './delegationLog';
import { sessionResultMessage } from '@shared/systemWrappers';
import { supportsResumeOnReset } from '@shared/resumeOnReset';
import type { AgyUsageSnapshot, UsageInfo } from '@shared/usage';
import { agyUsageEntryOf, failedUsageEntry, usageEntryOf } from './accountUsage';
import type { UsageAccount } from './accountUsage';
import { MagePolicyError, MageValidationError } from './errors';
import { needsLaunchCard } from './launchCard';
import type { CreatorFacts } from './launchCard';
import type { LaunchChoice, PendingLaunches } from './pendingLaunches';
import { MAX_SESSION_TITLE_CHARS } from './schemas';
import { resolveCreationProject } from './creationProject';
import type { ProjectRef } from './creationProject';
import type { AskCreatorInput, AskCreatorOutput, CancelInput, CancelOutput, CloseOutput, CreatedBy, ListInput, PublicMessage, SendInput, SendOutput, SetResumeOnResetInput, SetResumeOnResetOutput, StatusOutput, UsageAccountEntry } from './types';
import type { CreatedSession, CreateSessionCommand, CreationRequest, CreationTarget, MageSessionsPort, SessionMetadata } from './sessionsPort';

// El puerto REAL del MCP en main: UNO por conexión, con la sesión que llama ya resuelta. Solo ve a sus
// descendientes: lo que otra conversación creó, o lo que creó un descendiente, es `not_found`.

export const CONVERSATION_ID_TIMEOUT_MS = 15_000;
export const NO_PROJECT_ID = 'none';
const CANCELLABLE_STATES: ReadonlySet<string> = new Set(['working', 'permission_pending', 'waiting_answer']);
const CASE_INSENSITIVE_PATHS = process.platform === 'win32';

// Lo que acompaña a un lanzamiento. `resumeSessionId` reanuda esa conversación (`--resume`) en vez de abrir una nueva;
// `projectId` y `focus` solo los lleva una `detached`: su pestaña entra en ese proyecto (con sus instrucciones) y, si la
// lanzó el usuario desde la tarjeta, queda enfocada.
export interface HostLaunchOptions {
  readonly resumeSessionId?: string;
  readonly projectId?: string;
  readonly focus?: true;
}

export interface HostSessionsPortDeps {
  readonly caller: { readonly sessionId: string; readonly conversationId: string; readonly accountId: string };
  readonly log: Pick<DelegationLog, 'watch' | 'get' | 'list' | 'messagesAfter' | 'readMessages' | 'recordInstruction' | 'recordQuestion' | 'settleQuestion' | 'reopen'>;
  readonly index: Pick<ConversationIndexStore, 'recordDelegation' | 'delegationOf' | 'nativeRefOf' | 'loadPrefs' | 'savePrefs'>;
  readonly coordinator: Pick<SessionCoordinator, 'subscribe' | 'snapshot' | 'send' | 'interrupt' | 'answerPermission' | 'announce' | 'ownerOf'>;
  // Cuentas de Mage de los proveedores en que se puede delegar (también las de API).
  readonly accounts: () => readonly { readonly id: string; readonly provider: string }[];
  // Los proyectos del usuario con las conversaciones que guarda cada uno (`chatProjects` de los ajustes).
  readonly projects: () => readonly (ProjectRef & { readonly sessionIds: readonly string[] })[];
  // Lanza por la frontera del host (`resolveHostLaunchParams` + `launchHostSession(…, 'mcp', createdBy)`); devuelve el sessionId.
  // `title` es el nombre de la subsesión (el que dio la creadora, o la primera línea del prompt).
  // `createdBy` null = una conversación independiente (`detached`): nace sin vínculo con su creadora.
  readonly launch: (request: HostLaunchRequest, createdBy: { readonly conversationId: string; readonly sessionId: string } | null, title: string, options?: HostLaunchOptions) => string;
  readonly setTimer: (fn: () => void, ms: number) => () => void;
  // Lo que main sabe de la creadora (`SessionSettingsRegistry`); null si no la tiene anotada.
  readonly creatorSettings: () => SessionSettings | null;
  // Catálogo de modelos cacheado de una cuenta (vacío si nunca se midió).
  readonly modelCatalog: (accountId: string) => readonly ProviderModel[];
  // Un aviso al log de main (un modelo pedido que el catálogo no anuncia).
  readonly logWarn: (message: string, data: Record<string, unknown>) => void;
  // El modo de Codex se fija tras lanzar y antes del primer mensaje (el adapter lo guarda para el siguiente turno).
  readonly setPermissionMode: (sessionId: string, mode: string) => void;
  // Lo que main sabe de la creadora para decidir si hace falta la tarjeta «Lanzar» (null = desconocida).
  readonly creatorFacts: () => CreatorFacts | null;
  // Las sesiones que esperan a que el usuario las lance (una para todas las conexiones).
  readonly pending: PendingLaunches;
  readonly newId: () => string;
  // Cuentas con su forma de pago y el uso de cada una (`usageOfAccount` de main: lanza si no se puede leer).
  readonly usage: UsageSource;
  // Enciende «Continuar al restablecerse» en la sesión recién lanzada.
  readonly setResumeOnReset: (sessionId: string, enabled: boolean) => void;
  // Una sola para todas las conexiones: cierra las delegadas al acabar (o al pedirlo) según su política.
  readonly closer: Pick<DelegatedCloser, 'register' | 'closeNow'>;
}

export interface UsageSource {
  readonly accounts: () => readonly UsageAccount[];
  readonly read: (accountId: string) => Promise<UsageInfo | null>;
  // El `/usage` de agy de una cuenta de suscripción (`readAgyUsageCached` de main): nunca lanza, un fallo es un `unavailable`.
  readonly readAgy: (accountId: string) => Promise<AgyUsageSnapshot>;
}

// Lo que recibe la creadora cuando el usuario descarta la tarjeta (lo lee el modelo: castellano, como el resto).
export const NOT_LAUNCHED_TEXT = 'El usuario no lanzó la sesión.';

type Delegation = CreateSessionCommand & { readonly createdBy: CreatedBy };

export class HostSessionsPort implements MageSessionsPort {
  constructor(private readonly deps: HostSessionsPortDeps) {}

  // El proyecto, en el orden de `resolveCreationProject`: lo pedido, la carpeta (solo una `detached`) y el de la creadora.
  async resolveCreationTarget(input: CreationRequest): Promise<CreationTarget> {
    const { provider, accountId, cwd } = input;
    if (!isAbsolute(cwd)) throw new MagePolicyError(`invalid_cwd: ${cwd}`);
    const projects = this.deps.projects();
    const project = resolveCreationProject({
      ...(input.project === undefined ? {} : { requested: input.project }), detached: input.detached === true, cwd, projects,
      creatorProjectId: this.creatorProjectId(projects), caseInsensitivePaths: CASE_INSENSITIVE_PATHS,
    });
    const placed = project === null ? { projectId: NO_PROJECT_ID } : { projectId: project.id, projectName: project.name };
    return { ...placed, accountId: this.pickAccount(provider, accountId), provider, cwd };
  }

  // Una subsesión es del proyecto de su creadora, no del de su carpeta. La creadora está en un proyecto si este guarda
  // su conversación (en Codex y agy, el id del hilo) o su sesión viva, por si el proyecto aún guarda ese id; si es a su
  // vez una subsesión, se queda con el que heredó, mientras ese proyecto exista.
  private creatorProjectId(projects: ReturnType<HostSessionsPortDeps['projects']>): string | null {
    const { caller, log } = this.deps;
    const own = projects.find((project) => project.sessionIds.includes(caller.conversationId) || project.sessionIds.includes(caller.sessionId));
    if (own !== undefined) return own.id;
    const inherited = log.get(caller.conversationId)?.child.projectId;
    const stillExists = inherited !== undefined && projects.some((project) => project.id === inherited);
    return stillExists ? inherited : null;
  }

  // Sin modelo o sin esfuerzo, y con el usuario delante, la sesión no arranca: espera a su tarjeta «Lanzar».
  async createSession(cmd: CreateSessionCommand): Promise<CreatedSession> {
    const { caller } = this.deps;
    if (cmd.createdBy === undefined) throw new Error(`createdBy es obligatorio para delegar desde ${caller.conversationId}`);
    if (cmd.resumeOnReset === true) this.assertResumeSupported(cmd.target);
    const delegation: Delegation = { ...cmd, createdBy: cmd.createdBy };
    const requested = { model: cmd.model, effort: cmd.effort };
    const settings = this.settingsFor(delegation, requested);
    if (needsLaunchCard({ requested, creator: this.deps.creatorFacts() })) return this.holdForLaunch(delegation, settings);
    return { conversationId: await this.start(delegation, settings), state: 'running' };
  }

  async listSessions(_input: ListInput): Promise<readonly SessionMetadata[]> {
    const live = this.deps.log.list().filter((view) => this.isDescendant(view)).map(metadataOf);
    const parked = this.deps.pending.list().map(({ launch }) => this.parked(launch.id)?.metadata ?? null);
    return [...live, ...parked.filter((metadata): metadata is SessionMetadata => metadata !== null)];
  }

  async getSession(conversationId: string): Promise<SessionMetadata> {
    return this.parked(conversationId)?.metadata ?? metadataOf(this.descendant(conversationId));
  }

  async getStatus(conversationId: string): Promise<StatusOutput> {
    const parked = this.parked(conversationId);
    if (parked !== null) return { state: parked.metadata.state, turnCount: 0, lastEventAt: parked.since };
    const { state, turnCount, lastEventAt } = this.descendant(conversationId);
    return { state, turnCount, lastEventAt };
  }

  async readResult(input: { conversationId: string; afterSeq: number }): Promise<readonly PublicMessage[]> {
    if (this.parked(input.conversationId) !== null) return [];
    this.descendant(input.conversationId);
    return this.deps.log.readMessages(input.conversationId, input.afterSeq);
  }

  async send(input: SendInput): Promise<SendOutput> {
    const parked = this.parked(input.conversationId);
    if (parked !== null) return { receipt: 'rejected', reason: parked.metadata.state === 'awaiting_launch' ? 'awaiting_launch' : 'session_closed' };
    const found = this.descendant(input.conversationId);
    const view = found.closed ? await this.reopen(found) : found;
    if (view === null || view.closed) return { receipt: 'rejected', reason: 'session_closed' };
    const { sessionId } = view.child;
    const pending = this.deps.coordinator.snapshot(sessionId).pending;
    const question = pending.find(isQuestionPermission);
    if (question !== undefined) return this.answerQuestion(view, question, input);
    // Una pregunta de coordinación no da a la creadora poder para aprobar lo que es del usuario.
    if (pending.some((item) => item.kind === 'elicitation')) return { receipt: 'rejected', reason: 'elicitation_requires_user' };
    if (pending.length > 0) return { receipt: 'rejected', reason: 'permission_requires_user' };
    return this.deliver(view, input);
  }

  // Una que espera a lanzarse no tiene turno que parar (la descarta el usuario desde su tarjeta).
  async cancel(input: CancelInput): Promise<CancelOutput> {
    if (this.parked(input.conversationId) !== null) return { cancelled: false };
    const view = this.descendant(input.conversationId);
    if (!CANCELLABLE_STATES.has(view.state)) return { cancelled: false };
    this.deps.coordinator.interrupt(view.child.sessionId);
    return { cancelled: true };
  }

  // Una que espera a lanzarse no tiene proceso que parar, y una ya cerrada tampoco: `closed: false`, sin error.
  async closeSession(input: { readonly conversationId: string }): Promise<CloseOutput> {
    if (this.parked(input.conversationId) !== null) return { closed: false };
    const view = this.descendant(input.conversationId);
    if (view.closed) return { closed: false };
    this.deps.closer.closeNow(view.child.sessionId);
    return { closed: true };
  }

  // Solo una delegada (está en el registro) pregunta a su creadora; cualquier otra sesión, `not_delegated`. Sin creadora
  // la pregunta pasa al usuario (`to_user`), que la ve en la pestaña de la delegada.
  async askCreator(input: AskCreatorInput): Promise<AskCreatorOutput> {
    const { caller, log } = this.deps;
    const view = log.get(caller.conversationId);
    if (view === null) throw new MagePolicyError(`not_delegated: ${caller.conversationId}`);
    return { receipt: log.recordQuestion(view.child.sessionId, input.text) === 'to_user' ? 'to_user' : 'accepted' };
  }

  // Lo que se le pide a una sesión recién lanzada (o reabierta): «Continuar al restablecerse» y su política al acabar.
  private prepareLaunched(sessionId: string, policy: Pick<DelegatedRelaunch, 'onDone' | 'resumeOnReset'>): void {
    if (policy.resumeOnReset) this.deps.setResumeOnReset(sessionId, true);
    this.deps.closer.register(sessionId, policy.onDone);
  }

  // Una cerrada a propósito vuelve a vivir con `--resume` por el camino de siempre; null si no se puede (no la cerramos
  // nosotros, o no se sabe con qué se lanzó).
  private async reopen(view: DelegationView): Promise<DelegationView | null> {
    const { child } = view;
    const { relaunch } = child;
    const nativeId = this.deps.index.nativeRefOf(child.conversationId)?.nativeId;
    if (view.retired !== true || relaunch === undefined || nativeId === undefined) return null;
    const request = { ...relaunch.request, commandId: this.deps.newId() };
    const sessionId = this.launchTranslated(request, { conversationId: child.creatorConversationId, sessionId: child.creatorSessionId }, child.title, { resumeSessionId: nativeId });
    if (child.provider === 'codex') this.setCodexMode(sessionId, relaunch.permissionMode);
    this.prepareLaunched(sessionId, relaunch);
    await this.waitForConversationId(sessionId);
    this.deps.log.reopen(child.sessionId, sessionId);
    return this.deps.log.get(child.conversationId);
  }

  // «Continuar al restablecerse» de la sesión que llama: el mismo interruptor del menú «+» de su pestaña. Rechaza lo que
  // no es Claude por suscripción (el error lleva lo recibido) y avisa a la pestaña, que pinta el interruptor.
  async setResumeOnReset(input: SetResumeOnResetInput): Promise<SetResumeOnResetOutput> {
    const { caller, coordinator } = this.deps;
    const provider = this.deps.usage.accounts().find((account) => account.id === caller.accountId)?.provider;
    this.assertResumeSupported({ provider: provider ?? 'unknown', accountId: caller.accountId });
    this.deps.setResumeOnReset(caller.sessionId, input.enabled);
    coordinator.announce(caller.sessionId, { kind: 'resume_on_reset_changed', enabled: input.enabled });
    return { enabled: input.enabled };
  }

  // Rechazo ANTES de crear nada: la opción solo existe en Claude por suscripción (el error lleva lo recibido).
  private assertResumeSupported(target: { readonly provider: string; readonly accountId: string }): void {
    const billing = this.deps.usage.accounts().find((account) => account.id === target.accountId)?.billing;
    if (!supportsResumeOnReset(target.provider, billing)) {
      throw new MageValidationError(`resume_on_reset_unsupported: ${target.provider}/${billing ?? 'unknown'}`);
    }
  }

  // Una cuenta que falla al leerse sale con su error y sin ventanas; las demás no se enteran. Orden: el pedido.
  async getUsage(input: { readonly accountIds: readonly string[] }): Promise<readonly UsageAccountEntry[]> {
    const known = new Map(this.deps.usage.accounts().map((account) => [account.id, account]));
    const wanted = input.accountIds.flatMap((accountId) => known.get(accountId) ?? []);
    return Promise.all(wanted.map((account) => this.usageOf(account)));
  }

  private async usageOf(account: UsageAccount): Promise<UsageAccountEntry> {
    try {
      if (account.provider === 'agy' && account.billing === 'subscription') return agyUsageEntryOf(account, await this.deps.usage.readAgy(account.id));
      return usageEntryOf(account, await this.deps.usage.read(account.id));
    } catch (error) {
      return failedUsageEntry(account, error);
    }
  }

  // Modelo, esfuerzo y modo con que nacería: lo pedido (o lo elegido en la tarjeta). Un modelo que el catálogo de la cuenta
  // no anuncia se acepta y se anota en el log; solo se rechaza un id que no puede serlo.
  private settingsFor(cmd: Delegation, choice: LaunchChoice): DelegatedSettings {
    const settings = resolveDelegatedSettings({
      creator: this.deps.creatorSettings(), targetProvider: cmd.target.provider,
      requested: { model: choice.model, effort: choice.effort, permissionMode: cmd.permissionMode }, catalog: this.deps.modelCatalog(cmd.target.accountId),
    });
    if (settings.modelNotInCatalog === true) {
      this.deps.logWarn('Sesión delegada con un modelo que el catálogo de la cuenta no anuncia', { model: settings.model, accountId: cmd.target.accountId, provider: cmd.target.provider });
    }
    return settings;
  }

  // El camino de creación de siempre; devuelve el id real de la conversación. `launchId`: el que ya tiene la creadora.
  private async start(cmd: Delegation, settings: DelegatedSettings, launchId?: string): Promise<string> {
    if (cmd.detached === true) return this.startDetached(cmd, settings, launchId !== undefined);
    const { caller, coordinator, index, log } = this.deps;
    const { target, prompt, requestId } = cmd;
    const title = cmd.title ?? titleOf(prompt);
    const request = launchRequestOf(cmd, settings);
    const relaunch: DelegatedRelaunch = { request, permissionMode: settings.permissionMode, onDone: cmd.onDone ?? DEFAULT_ON_DONE, resumeOnReset: cmd.resumeOnReset === true };
    const sessionId = this.launchTranslated(request, { conversationId: caller.conversationId, sessionId: caller.sessionId }, title);
    if (target.provider === 'codex') this.setCodexMode(sessionId, settings.permissionMode);
    this.prepareLaunched(sessionId, relaunch);
    const conversationId = await this.waitForConversationId(sessionId);
    index.recordDelegation(conversationId, { createdBy: cmd.createdBy, creatorChain: cmd.creatorChain });
    log.watch({
      sessionId, conversationId, creatorSessionId: caller.sessionId, creatorConversationId: caller.conversationId, title,
      provider: target.provider, accountId: target.accountId, projectId: target.projectId, createdBy: cmd.createdBy, creatorChain: cmd.creatorChain,
      relaunch, ...(launchId === undefined ? {} : { launchId }),
    });
    coordinator.send({ sessionId, text: prompt, commandId: requestId });
    log.recordInstruction(sessionId, prompt);
    coordinator.announce(caller.sessionId, { kind: 'delegation_created', childId: conversationId, requestId });
    this.announceMessage(sessionId, conversationId, 'instruction', prompt);
    return conversationId;
  }

  // `detached`: una conversación normal. Sin vínculo con quien la pidió: no sale «Encargada por» (`createdBy` null), no
  // entra en el registro (ni resultado para la creadora ni lista suya) y no se programa su cierre. Lo único que se anota
  // es su cadena de creadoras, para el TOPE de profundidad: cuenta como hija de su creadora (la suya + 1) y lo que ella
  // cree parte de ahí. Lo demás es lo de siempre: modo de Codex, «Continuar al restablecerse» y el primer mensaje.
  // Su pestaña entra en su proyecto y, si la lanzó el usuario desde la tarjeta (`fromCard`), se enfoca.
  private async startDetached(cmd: Delegation, settings: DelegatedSettings, fromCard: boolean): Promise<string> {
    const { target, prompt, requestId } = cmd;
    const options: HostLaunchOptions = {
      ...(target.projectId === NO_PROJECT_ID ? {} : { projectId: target.projectId }),
      ...(fromCard ? { focus: true } : {}),
    };
    const sessionId = this.launchTranslated(launchRequestOf(cmd, settings), null, cmd.title ?? titleOf(prompt), options);
    if (target.provider === 'codex') this.setCodexMode(sessionId, settings.permissionMode);
    if (cmd.resumeOnReset === true) this.deps.setResumeOnReset(sessionId, true);
    const conversationId = await this.waitForConversationId(sessionId);
    this.deps.index.recordDelegation(conversationId, { createdBy: null, creatorChain: cmd.creatorChain });
    this.deps.coordinator.send({ sessionId, text: prompt, commandId: requestId });
    return conversationId;
  }

  // Deja la sesión pendiente (sin CLI) y pinta la tarjeta en la creadora. El índice la apunta como delegada sin sesión
  // nativa: si Mage se reinicia antes de lanzarla, `parked` la contesta como interrumpida y nada la arranca.
  private holdForLaunch(cmd: Delegation, settings: DelegatedSettings): CreatedSession {
    const { caller, pending, coordinator, index } = this.deps;
    const existing = pending.byRequest(caller.conversationId, cmd.requestId);
    if (existing !== null) return { conversationId: existing.id, state: 'awaiting_launch' };
    const id = this.deps.newId();
    const title = cmd.title ?? titleOf(cmd.prompt);
    const detached = cmd.detached === true;
    if (!detached) {
      index.recordDelegation(id, { createdBy: cmd.createdBy, creatorChain: cmd.creatorChain });
      index.savePrefs(id, { provider: cmd.target.provider, accountId: cmd.target.accountId });
    }
    pending.add({
      id, creatorSessionId: caller.sessionId, requestId: cmd.requestId, since: cmd.createdBy.at, metadata: pendingMetadata(id, cmd, title),
      start: (choice) => this.launchPending(id, cmd, choice), discard: () => this.discardPending(id, title, detached), detached,
    });
    const models = this.deps.modelCatalog(cmd.target.accountId).map((model) => ({ id: model.id, label: model.label, efforts: model.supportedEfforts ?? [] }));
    coordinator.announce(caller.sessionId, {
      kind: 'delegation_launch', childId: id, title, provider: cmd.target.provider, accountId: cmd.target.accountId,
      model: settings.model ?? null, effort: settings.effort ?? null, models, detached,
    });
    return { conversationId: id, state: 'awaiting_launch' };
  }

  // La entrada del índice de una pendiente ya lanzada se queda (unos cien bytes); tras reiniciar contesta
  // `interrupted`, que es lo que es.
  private async launchPending(id: string, cmd: Delegation, choice: LaunchChoice): Promise<void> {
    const settings = this.settingsFor(cmd, choice);
    const conversationId = await this.start(cmd, settings, id);
    this.deps.coordinator.announce(this.deps.caller.sessionId, {
      kind: 'delegation_launch_settled', childId: id,
      outcome: { launched: true, model: settings.model ?? null, effort: settings.effort ?? null, conversationId },
    });
  }

  // La creadora recibe el resultado como el de cualquier otra sesión, con el texto de que no se lanzó. Una independiente
  // (`detached`) no entrega resultados: solo cierra su tarjeta.
  private discardPending(id: string, title: string, detached: boolean): void {
    const { coordinator, caller } = this.deps;
    if (coordinator.ownerOf(caller.sessionId) === undefined) return;
    coordinator.announce(caller.sessionId, { kind: 'delegation_launch_settled', childId: id, outcome: { launched: false } });
    if (detached) return;
    coordinator.send({ sessionId: caller.sessionId, text: sessionResultMessage({ title, conversationId: id, text: NOT_LAUNCHED_TEXT }), announce: true });
  }

  // Una descendiente sin sesión viva: esperando a lanzarse, descartada, o pendiente de antes de reiniciar Mage.
  private parked(conversationId: string): { readonly metadata: SessionMetadata; readonly since: string } | null {
    if (this.deps.log.get(conversationId) !== null) return null;
    const found = this.deps.pending.find(conversationId);
    if (found === null) return this.leftover(conversationId);
    if (found.launch.detached === true) return null;
    if (!found.launch.metadata.creatorChain.includes(this.deps.caller.conversationId)) return null;
    const state = found.status === 'cancelled' ? 'interrupted' : 'awaiting_launch';
    return { metadata: { ...found.launch.metadata, state }, since: found.launch.since };
  }

  private leftover(conversationId: string): { readonly metadata: SessionMetadata; readonly since: string } | null {
    const { index, caller } = this.deps;
    if (index.nativeRefOf(conversationId) !== null) return null;
    const { createdBy, creatorChain } = index.delegationOf(conversationId);
    if (createdBy === null || !creatorChain.includes(caller.conversationId)) return null;
    const prefs = index.loadPrefs(conversationId);
    const metadata: SessionMetadata = {
      conversationId, title: '', provider: prefs?.provider ?? 'claude', state: 'interrupted', projectId: NO_PROJECT_ID,
      accountId: prefs?.accountId ?? caller.accountId, isPrivate: false, createdBy, creatorChain,
    };
    return { metadata, since: createdBy.at };
  }

  private pickAccount(provider: string, accountId: string | undefined): string {
    const accounts = this.deps.accounts();
    if (accountId !== undefined) {
      if (!accounts.some((account) => account.id === accountId && account.provider === provider)) throw new MagePolicyError(`unknown_account: ${accountId}`);
      return accountId;
    }
    const { caller } = this.deps;
    if (accounts.some((account) => account.id === caller.accountId && account.provider === provider)) return caller.accountId;
    const first = accounts.find((account) => account.provider === provider);
    if (first === undefined) throw new MagePolicyError(`no_account: ${provider}`);
    return first.id;
  }

  private setCodexMode(sessionId: string, mode: string): void {
    try {
      this.deps.setPermissionMode(sessionId, mode);
    } catch (error) {
      throw launchFailed(error);
    }
  }

  // `creator`: la sesión que la creó (al reabrir una cerrada no es la llamante, que puede ser una antepasada).
  private launchTranslated(request: HostLaunchRequest, creator: { readonly conversationId: string; readonly sessionId: string } | null, title: string, options?: HostLaunchOptions): string {
    try {
      return options === undefined ? this.deps.launch(request, creator, title) : this.deps.launch(request, creator, title, options);
    } catch (error) {
      if (error instanceof TrustRequiredError) throw new MageValidationError(`trust_required: ${error.cwd}`, { cause: error });
      if (error instanceof UnknownAccountError) throw new MageValidationError(`unknown_account: ${error.accountId}`, { cause: error });
      throw launchFailed(error);
    }
  }

  // El conversationId puede llegar después (Codex y agy lo dicen en su `session_init`): se espera con plazo.
  private waitForConversationId(sessionId: string): Promise<string> {
    const { coordinator, setTimer } = this.deps;
    return new Promise((resolveId, reject) => {
      const holder: { cancelTimer: () => void } = { cancelTimer: () => undefined };
      const finish = (settle: () => void) => { holder.cancelTimer(); subscription.unsubscribe(); settle(); };
      const subscription = coordinator.subscribe(sessionId, {
        sink: (payload) => { if (payload.conversationId != null) finish(() => resolveId(payload.conversationId as string)); },
        onClosed: () => finish(() => reject(new MagePolicyError(`conversation_id_timeout: ${sessionId}`))),
      });
      const known = subscription.snapshot.conversationId;
      if (known !== null) return finish(() => resolveId(known));
      holder.cancelTimer = setTimer(() => finish(() => reject(new MagePolicyError(`conversation_id_timeout: ${sessionId}`))), CONVERSATION_ID_TIMEOUT_MS);
    });
  }

  private answerQuestion(view: DelegationView, pending: PendingRequest & { kind: 'permission' }, input: SendInput): SendOutput {
    const questions = parseAskUserQuestion(pending.request.input) as readonly AskQuestion[];
    const answers = Object.fromEntries(questions.map((question) => [question.question, input.text]));
    const receipt = this.deps.coordinator.answerPermission(view.child.sessionId, pending.request.requestId, {
      behavior: 'allow', updatedInput: buildUpdatedInput(pending.request.input, answers),
    });
    if (receipt.status !== 'accepted') return { receipt: 'rejected', reason: receipt.reason };
    this.deps.log.recordInstruction(view.child.sessionId, input.text);
    this.announceMessage(view.child.sessionId, view.child.conversationId, 'answer', input.text);
    return { receipt: 'accepted' };
  }

  private deliver(view: DelegationView, input: SendInput): SendOutput {
    const { coordinator, log } = this.deps;
    const { sessionId, conversationId } = view.child;
    const sent: SendReceipt = coordinator.send({
      sessionId, text: input.text, commandId: input.requestId, ...(input.mode === 'direct' ? { mode: 'steer' as const } : {}),
    });
    const answered = log.settleQuestion(sessionId);
    log.recordInstruction(sessionId, input.text);
    this.announceMessage(sessionId, conversationId, answered ? 'answer' : 'instruction', input.text);
    return { receipt: sent.status === 'queued' ? 'queued' : 'accepted' };
  }

  private announceMessage(sessionId: string, toId: string, messageKind: 'instruction' | 'answer', text: string): void {
    const event: MageEvent = { kind: 'delegation_message', fromId: this.deps.caller.conversationId, toId, messageKind, text };
    this.deps.coordinator.announce(sessionId, event);
  }

  // Solo las descendientes de la llamante; para las demás, la misma respuesta que si no existieran.
  private descendant(conversationId: string): DelegationView {
    const view = this.deps.log.get(conversationId);
    if (view === null || !this.isDescendant(view)) throw new MagePolicyError(`not_found: ${conversationId}`);
    return view;
  }

  private isDescendant(view: DelegationView): boolean {
    return view.child.creatorChain.includes(this.deps.caller.conversationId);
  }
}

// Un cliente que no es una sesión lanzada por Mage no tiene herramientas de Mage.
export class ExternalSessionsPort implements MageSessionsPort {
  listSessions(): Promise<never> { return reject(); }
  resolveCreationTarget(): Promise<never> { return reject(); }
  createSession(): Promise<never> { return reject(); }
  getSession(): Promise<never> { return reject(); }
  getStatus(): Promise<never> { return reject(); }
  readResult(): Promise<never> { return reject(); }
  send(): Promise<never> { return reject(); }
  cancel(): Promise<never> { return reject(); }
  askCreator(): Promise<never> { return reject(); }
  getUsage(): Promise<never> { return reject(); }
  closeSession(): Promise<never> { return reject(); }
  setResumeOnReset(): Promise<never> { return reject(); }
}
function reject(): Promise<never> {
  return Promise.reject(new MagePolicyError('mage_external_caller: las herramientas de Mage solo funcionan desde una sesión lanzada por Mage'));
}

// Claude y agy reciben el modo en el arranque; Codex no (se fija con `setPermissionMode` tras lanzar).
function launchRequestOf(cmd: CreateSessionCommand, settings: DelegatedSettings): HostLaunchRequest {
  const { target, requestId } = cmd;
  const mode = settings.permissionMode;
  return {
    commandId: requestId, provider: target.provider, accountId: target.accountId, cwd: target.cwd, trust: { acknowledged: false },
    ...(settings.model === undefined ? {} : { model: settings.model }),
    ...(settings.effort === undefined ? {} : { effort: settings.effort }),
    ...(target.provider !== 'codex' && isPermissionMode(mode) ? { permissionMode: mode } : {}),
  };
}

// Un fallo al crear llega al agente con su motivo (el texto de `Error` de main, sin credenciales por construcción).
function launchFailed(error: unknown): MagePolicyError {
  return new MagePolicyError(`launch_failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

const titleOf = (prompt: string): string => (prompt.split('\n')[0] ?? '').trim().slice(0, MAX_SESSION_TITLE_CHARS);
function isQuestionPermission(pending: PendingRequest): pending is PendingRequest & { kind: 'permission' } {
  return pending.kind === 'permission' && parseAskUserQuestion(pending.request.input) !== null;
}
function pendingMetadata(id: string, cmd: Delegation, title: string): SessionMetadata {
  const { target } = cmd;
  return {
    conversationId: id, title, provider: target.provider, state: 'awaiting_launch', projectId: target.projectId, accountId: target.accountId,
    isPrivate: false, createdBy: cmd.createdBy, creatorChain: cmd.creatorChain,
  };
}
// La creadora ve a cada una con el id que recibió (el de su tarjeta, si esperó a lanzarse).
function metadataOf(view: DelegationView): SessionMetadata {
  const { child } = view;
  return {
    conversationId: child.launchId ?? child.conversationId, title: child.title, provider: child.provider, state: view.state, projectId: child.projectId,
    accountId: child.accountId, isPrivate: false, createdBy: child.createdBy, creatorChain: child.creatorChain,
  };
}
