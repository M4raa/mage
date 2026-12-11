// Contrato del índice propio de Mage por conversación y del registro de artifacts. Vive en `shared` porque cruza
// el IPC: `main` lo persiste (conversationIndexStore) y el renderer lo lee al reabrir una conversación. Solo
// tipos y constantes: sin Zod, para no arrastrarlo al renderer.
import type { SavedProviderUsage } from './providerUsage';

// Preferencias de una conversacion, con el vocabulario de MAGE (el CLI usa otro para el modo de
// permiso: `auto`, etc.). Todos opcionales: una conversacion puede tener solo el modelo fijado.
export interface ConversationPrefs {
  readonly model?: string;
  readonly effort?: string;
  // Ultracode (solo Claude): ajuste de arranque como el esfuerzo. `false` BORRA el campo del índice.
  readonly ultracode?: boolean;
  readonly permissionMode?: 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions';
  // Tools con «Permitir siempre aquí». Es una LISTA, así que la fusión parcial del índice la reemplaza entera: la
  // que manda el renderer es siempre el estado completo de esa conversación (se concede en la tarjeta y se
  // revoca en el panel, nunca por parches sueltos).
  readonly alwaysAllowTools?: readonly string[];
  // Proveedor con el que se abrió: al reabrir del historial decide el runtime. Ausente = Claude.
  readonly provider?: string;
  // Última cuenta con la que se usó la conversación (id de cuenta de Mage). El lateral de todas las cuentas
  // la usa para decidir de quién es una conversación compartida de Claude.
  readonly accountId?: string;
  // Cuenta de la sesión que creó la conversación fuera de la ventana (terminal o MCP). Solo la escribe main
  // (`recordHostSession`, y `transferHostOwner` cuando el usuario la migra a otra cuenta) y `savePrefs` la ignora: la
  // ventana la abre siempre con esta cuenta (facturación).
  readonly hostOwnerAccountId?: string;
  // Tramos de una conversación migrada de proveedor: hasta qué instante (inclusive) respondió cada proveedor anterior,
  // en orden; lo posterior al último es del proveedor actual. Solo lo escribe main al migrar (`recordMigration`) y
  // `savePrefs` lo ignora. Ausente = toda la conversación es del proveedor actual (también las migradas antes).
  readonly answeredBy?: readonly ProviderSegment[];
  // Uso que Mage vio en vivo en una conversación de Codex o agy (sus CLI no lo guardan en su historial). Solo lo
  // escribe main al ver los eventos de uso (`recordProviderUsage`) y `savePrefs` lo ignora.
  readonly providerUsage?: SavedProviderUsage;
}

export interface ProviderSegment {
  readonly provider: string;
  readonly untilMs: number;
}

// Artifact publicado: pertenece a la cuenta que lo publicó y NO cambia de dueño al abrir la conversación con otra cuenta.
export interface ArtifactRecord {
  readonly accountDir: string;
  readonly title: string;
  readonly favicon: string;
  readonly publishedAtMs: number;
}

// Versión del fichero persistido (userData/conversation-index.json). La 2 añade a cada entrada su sesión nativa
// (`nativeRef`) y la última secuencia de eventos (`lastSeq`); la 1 se lee y se migra.
export const CONVERSATION_INDEX_VERSION = 2;

// Tope de artifacts recordados: al pasarse se desaloja el de `publishedAtMs` mas antiguo. Las
// conversaciones NO se acotan (una entrada son ~80 bytes; 10 000 conversaciones son 800 KB), pero se
// borran cuando se borra la conversacion — si no, el fichero crece para siempre con basura.
export const MAX_ARTIFACTS = 500;

// Cadena de creadoras de una conversación delegada: como mucho tantas como la profundidad
// maxima de delegacion (DELEGATION_DEPTH_MAX).
export const MAX_CREATOR_CHAIN = 5;

// Quien creo una conversacion por delegacion. `createdBy` null y cadena vacia = conversacion manual;
// `at` en ISO UTC.
export interface DelegationRecord {
  readonly createdBy: { readonly conversationId: string; readonly requestId: string; readonly at: string } | null;
  readonly creatorChain: readonly string[];
}
