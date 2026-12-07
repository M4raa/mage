// Resumen de una conversación existente en disco, derivado de la transcripción persistida
// (`<configDir>/projects[/…]/<enc>/<sessionId>.jsonl`). NO incluye el contenido ni credenciales; solo metadatos
// para listar y reabrir.
import type { AccountProviderId } from './accounts';

export interface ConversationSummary {
  readonly sessionId: string;
  // Config dir de la cuenta donde vive la transcripcion. Se usa como accountDir al reanudar y al abrir
  // transcripcion/memoria.
  readonly configDir: string;
  readonly cwd: string; // cwd real leido de la transcripcion (o '' si no se pudo determinar)
  readonly title: string; // custom-title / ai-title / primer prompt / fallback
  readonly updatedAtMs: number; // mtime del fichero (para ordenar por reciente)
  // PESO de la conversación: bytes del .jsonl. Sale del MISMO `stat` que ya se hace para el mtime. Es el tamaño
  // del fichero, no un recuento de tokens: dice cuánto ocupa y cuánto tardará en reabrirse.
  readonly sizeBytes: number;
  // La empezó una TAREA PROGRAMADA (`<scheduled-task>`), no el usuario: el historial la marca con una insignia.
  readonly isScheduled: boolean;
  // CLI al que pertenece (Codex lee sus rollouts, medidos). Ausente = Claude, el historial de siempre.
  readonly providerId?: AccountProviderId;
  // Última cuenta con la que se usó la conversación, del índice de Mage; solo Claude.
  readonly lastAccountId?: string;
  // Cuenta dueña de una conversación creada fuera de la ventana (terminal o MCP), del índice de Mage; solo Claude.
  readonly hostOwnerAccountId?: string;
  // Del índice de Mage: la conversación que la creó con `mage_create_session` (el lateral la anida bajo ella).
  readonly createdByConversationId?: string;
  // Del índice de Mage: la tarea programada de Mage que la lanzó. Esas conversaciones no salen en la lista general; se
  // ven desde la pantalla de Tareas.
  readonly createdByTaskId?: string;
  // Del índice de Mage: es una copia ligera de otra conversación (el lateral y la información del chat la distinguen).
  readonly lightCopyOf?: LightCopyOrigin;
}

// «Completa»: la conversación entera pasa al destino y la original se retira. «Ligera»: el destino arranca con un
// resumen y la ruta de la transcripción entera, y la original se queda como estaba.
export type MigrationMode = 'full' | 'light';

// De dónde sale una copia ligera: la original (que sigue en su cuenta) y la transcripción entera que guarda Mage.
export interface LightCopyOrigin {
  readonly sessionId: string;
  readonly accountDir: string;
  readonly provider: AccountProviderId;
  readonly title: string;
  readonly transcriptPath: string;
}

// Coste estimado del primer turno tras migrar, en tokens aproximados (4 caracteres por token).
export interface MigrationEstimate {
  readonly fullTokens: number;
  readonly lightTokens: number;
  readonly turns: number;
}

// Borrado de una conversación en disco. accountDir es la cuenta que la guarda.
export interface DeleteConversationParams {
  readonly accountDir: string;
  readonly sessionId: string;
  readonly cwd: string;
}

// Movimiento de una conversación entre cuentas: reubica el .jsonl (y la carpeta de subagentes) al projects/ de
// la cuenta destino.
export interface MoveConversationParams {
  readonly accountDir: string;
  readonly sessionId: string;
  readonly cwd: string;
  readonly destAccountDir: string;
}

// Resultado del movimiento: el config dir donde ha quedado.
export interface MoveConversationResult {
  readonly configDir: string;
}

// Migración de una conversación a una cuenta de OTRO proveedor (o de otra cuenta de Codex/agy): se traduce a
// formato nativo del destino y SIGUE SIENDO LA MISMA conversación; la de origen se retira. Entre cuentas de
// Claude se usa `MoveConversationParams` (mover la transcripción).
export interface MigrateConversationParams {
  readonly sourceAccountDir: string;
  readonly sourceProvider: AccountProviderId;
  readonly sessionId: string;
  readonly cwd: string;
  readonly destAccountDir: string;
  readonly destProvider: AccountProviderId;
  // Título visible de la conversación en Mage: el destino lo conserva (Claude: línea `custom-title`). Sin él, el destino
  // titula por el primer mensaje.
  readonly title?: string;
  // Sin él, «completa».
  readonly mode?: MigrationMode;
  // Nombre visible de la cuenta de origen: lo cita el resumen de una copia ligera.
  readonly sourceAccountLabel?: string;
}

export interface MigrateConversationResult {
  // Id de la conversación en el destino (el de Claude, el hilo de Codex o la conversación de agy).
  readonly sessionId: string;
  // Config dir de la cuenta donde queda.
  readonly configDir: string;
  readonly provider: AccountProviderId;
}
