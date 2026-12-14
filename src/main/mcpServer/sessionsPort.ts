import type { OnDone } from './delegatedCloser';
import type { AskCreatorInput, AskCreatorOutput, CancelInput, CancelOutput, CloseOutput, CreatedBy, CreateInput, CreateOutput, ListInput, PublicMessage, SendInput, SendOutput, SessionState, SetResumeOnResetInput, SetResumeOnResetOutput, StatusOutput, UsageAccountEntry } from './types';

export type CreationRequest = Pick<CreateInput, 'provider' | 'accountId' | 'cwd' | 'project' | 'detached'>;
export interface CreationTarget {
  readonly projectId: string;
  // El nombre del proyecto en que queda; ausente = en ninguno.
  readonly projectName?: string;
  readonly accountId: string;
  readonly provider: CreateInput['provider'];
  readonly cwd: string;
}
// Lo que contesta el puerto al crear; el proyecto de la respuesta lo pone quien llama, desde el `CreationTarget`.
export type CreatedSession = Pick<CreateOutput, 'conversationId' | 'state'>;
export interface SessionMetadata {
  readonly conversationId: string;
  readonly title: string;
  readonly provider: string;
  readonly state: SessionState;
  readonly projectId: string;
  readonly accountId: string;
  readonly isPrivate: boolean;
  readonly createdBy?: CreatedBy;
  readonly creatorChain: readonly string[];
}
export interface CreateSessionCommand {
  readonly target: CreationTarget;
  readonly prompt: string;
  readonly model?: string;
  readonly effort?: string;
  readonly permissionMode?: string;
  // Nombre de la subsesión; ausente = la primera línea del prompt.
  readonly title?: string;
  // «Continuar al restablecerse»: solo Claude por suscripción (el puerto rechaza el resto antes de crear nada).
  readonly resumeOnReset?: boolean;
  // Qué hacer al acabar: `close` (por defecto) la cierra unos minutos después de entregar su resultado.
  readonly onDone?: OnDone;
  // Una conversación NORMAL: sin vínculo de subsesión (ni «Encargada por», ni resultado para la creadora, ni cierre al acabar).
  readonly detached?: boolean;
  readonly requestId: string;
  readonly createdBy?: CreatedBy;
  readonly creatorChain: readonly string[];
}
// Todas las mutaciones resuelven al aceptar, nunca esperan la finalización del turno.
export interface MageSessionsPort {
  listSessions(input: ListInput): Promise<readonly SessionMetadata[]>;
  // Sin efectos: autoridad de proyecto canónico, cuenta y defaults. La carpeta solo decide el proyecto de una `detached`
  // que no lo pide.
  resolveCreationTarget(input: CreationRequest): Promise<CreationTarget>;
  createSession(input: CreateSessionCommand): Promise<CreatedSession>;
  getSession(conversationId: string): Promise<SessionMetadata>;
  getStatus(conversationId: string): Promise<StatusOutput>;
  // Mensajes públicos, ordenados por seq, sin razonamiento interno. El servidor impone el presupuesto.
  readResult(input: { conversationId: string; afterSeq: number }): Promise<readonly PublicMessage[]>;
  send(input: SendInput): Promise<SendOutput>;
  cancel(input: CancelInput): Promise<CancelOutput>;
  // La sesión que llama (una delegada) pregunta a su creadora; resuelve al registrar, no espera la respuesta.
  askCreator(input: AskCreatorInput): Promise<AskCreatorOutput>;
  // Solo lectura: el uso de cada cuenta pedida que el puerto conoce (las desconocidas no salen), con el error de una
  // que falle dentro de su entrada. El alcance (`scope`) ya lo aplicó quien llama.
  getUsage(input: { readonly accountIds: readonly string[] }): Promise<readonly UsageAccountEntry[]>;
  // Cierra ya la sesión (para su proceso; la conversación queda en el historial y un `send` posterior la reabre).
  // `closed: false` = ya estaba cerrada o no tenía proceso que parar: no es un error.
  closeSession(input: { readonly conversationId: string }): Promise<CloseOutput>;
  // «Continuar al restablecerse» de la sesión que LLAMA (no recibe id: nunca actúa sobre otra). Solo Claude por suscripción.
  setResumeOnReset(input: SetResumeOnResetInput): Promise<SetResumeOnResetOutput>;
}
