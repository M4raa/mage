// Contrato de la coordinación de sesiones: identidades separadas, eventos con secuencia y la instantánea
// consultable de una sesión. Solo tipos y constantes: cruza el IPC y el protocolo del host local.
import type { PermissionRequest, SessionState } from './events';
import type { ElicitationRequest } from './elicitation';
import type { ImageAttachment } from './ipc';
import type { LocalizedText } from './i18n/localizedText';

// Identificador de la conversación PARA MAGE. Estable: es la clave de su entrada en
// `conversation-index.json`. Al crearse coincide con el id nativo de la primera sesión que la escribió; a
// partir de ahí no cambia aunque cambie su sesión nativa (`nativeRef`), por ejemplo al bifurcar o mover la conversación de cuenta.
export type ConversationId = string;

// Sesión nativa del proveedor que respalda la conversación: Claude `session_id`, Codex `threadId`, agy
// `conversation_id`. La cuenta es el config dir EFECTIVO (el perfil privado, si lo es).
export interface NativeSessionRef {
  readonly provider: string;
  readonly accountDir: string;
  readonly nativeId: string;
}

// Estado de la sesión según la coordinación: `starting` hasta que el motor informa del suyo; `error` tras
// un error del motor (el turno ya no corre). En marcha = `running` o `requires_action`.
export type CoordinatedState = SessionState | 'starting' | 'restarting' | 'error';

// Mensaje en la cola de Mage (dueño: main). Con un turno en marcha el mensaje espera y sale como turno propio al acabar ese. `id` = el `commandId` de quien lo envió.
export interface QueuedMessage {
  readonly id: string;
  readonly text: string;
  readonly attachments: readonly ImageAttachment[];
}

// Respuesta a un envío: lo tomó el motor, espera en la cola o —un directo con turno en marcha—
// va al turno y su destino real llega después en `message_delivery`. `awaitsAnswer`: hay una petición
// esperando al usuario, y el directo llegará al modelo cuando la conteste. Un envío inválido se rechaza
// con error (como cualquier canal), no con un recibo.
export type SendReceipt =
  | { readonly status: 'accepted'; readonly commandId: string }
  | { readonly status: 'queued'; readonly commandId: string }
  | { readonly status: 'steering'; readonly commandId: string; readonly awaitsAnswer: boolean };

// Cómo se envía: a la cola o «Enviar ahora» dentro del turno en marcha.
export type SendMode = 'queue' | 'steer';

// Destino real de un directo: dentro del turno en marcha, como turno nuevo, a la cola (turno que no admite
// directos: `turnKind`) o fallido. `late`: el turno al que iba ya había terminado.
export type DeliveryTarget = 'active_turn' | 'new_turn' | 'queue' | 'failed';
// Alias y no interfaz a propósito: el evento que la lleva sale por el host como `Record<string, unknown>`, y
// una interfaz no tiene firma de índice implícita (TS2322 en el host).
export type MessageDelivery = {
  readonly into: DeliveryTarget;
  readonly late: boolean;
  readonly turnKind: string | null;
  // `new_turn` cuyo turno YA terminó: el motor lo dedujo después de su `result` (salvaguarda sin la señal del CLI).
  // No hay turno que esperar: quien lo reciba no abre ninguno.
  readonly turnClosed?: boolean;
  readonly localized?: LocalizedText;
};

// Respuesta a un permiso, una pregunta o una elicitation: se contesta UNA vez, gane quien gane. La
// segunda respuesta a la misma petición no llega al motor: `rejected` con `already_answered` (también si la
// petición ya no está pendiente porque el motor la canceló o el turno acabó).
export type AnswerReceipt =
  | { readonly status: 'accepted' }
  | { readonly status: 'rejected'; readonly reason: 'already_answered' };

// Petición que espera respuesta del usuario: un permiso (o pregunta, que es un permiso con otra forma) o una
// elicitation de un servidor MCP.
export type PendingRequest =
  | { readonly kind: 'permission'; readonly request: PermissionRequest }
  | { readonly kind: 'elicitation'; readonly request: ElicitationRequest };

// Proyección consultable de una sesión viva: lo que necesita un cliente que llega tarde o detecta un hueco
// en la secuencia. `conversationId`/`nativeRef` son null mientras el proveedor no ha dicho su id nativo (una
// conversación nueva de Codex o agy, hasta su `session_init`).
export interface ConversationSnapshot {
  readonly sessionId: string;
  readonly provider: string;
  readonly conversationId: ConversationId | null;
  readonly nativeRef: NativeSessionRef | null;
  readonly lastSeq: number;
  readonly state: CoordinatedState;
  readonly queue: readonly QueuedMessage[];
  readonly pending: readonly PendingRequest[];
  // Cerrada con trabajo en vuelo: sigue viva sin cliente que la muestre.
  readonly background: boolean;
  // Cuando empezó el turno en marcha (ms epoch, `nextTurnStart`): presente solo con turno en marcha. Un cliente que
  // llega a mitad de turno (pestaña adoptada, ventana recargada) cuenta el tiempo desde ahí.
  readonly turnStartedAtMs?: number;
  // «Continuar al restablecerse» encendido en main (presente solo si lo está): un cliente que llega tarde, como la
  // pestaña de una subsesión creada con `resumeOnReset`, pinta su interruptor igual.
  readonly resumeOnReset?: boolean;
}

// Resultado de cerrar una conversación: con trabajo en vuelo queda en segundo plano; si no, se para.
export interface CloseReceipt {
  readonly background: boolean;
}
