// Tipos de dominio de la UI del workbench (cuentas, pestañas, bloques). Son de PRESENTACIÓN: el modelo de eventos del
// motor (MageEvent) vive en @shared/events y el de cuentas (AccountInfo) en @shared/accounts; ambos se mapean a estos
// tipos en la frontera (accountView.ts / engineBlocks.ts).

import type { AskQuestion } from '@shared/askUserQuestion';
import type { ProviderSegment } from '@shared/conversationIndex';
import type { PermissionReason, PermissionScope, SessionPlugin } from '@shared/events';
import type { ArtifactDraft, ArtifactPublication } from '@shared/artifacts';
import type { DelegationCard, DelegationDraft } from '@shared/delegationCards';
import type { MentionCandidate } from '@shared/mentions';
import type { DocumentRef } from '@shared/ipc';
import type { DocumentKind } from '@shared/mentionDelivery';
import type { DiffLine } from './diffLines';
import type { ToolClass } from './toolClassify';
import type { SubagentStatus } from './engineBlocks';
import type { FileTouch } from '@shared/fileTouches';
import type { LoginStatus } from '@shared/accounts';

// Paleta de acento de una cuenta. El acento tiñe avatar, borde de pestaña, chips, punto del agente y relleno de sus
// barras de uso, y nada más.
export interface Accent {
  readonly base: string; // color principal del acento
  readonly tint: string; // texto tenido
  readonly bgActive: string; // fondo del avatar activo
  readonly borderInactive: string; // borde del avatar inactivo
  readonly solid: string; // fondo macizo del monograma (con `text-mg-monogram-ink` por encima)
}

export type WorkerActivity = 'working' | 'idle';

export interface UsageWindow {
  readonly pct: number; // 0..100
  readonly label: string; // ej. "1 h 24 m" (reset) o "lun 09:00"
}

export interface Account {
  readonly id: string; // configDir de la cuenta (identificador estable y unico)
  readonly monogram: string; // letra del avatar
  readonly alias: string; // "claude-p" (nombre del dir sin el punto inicial) o el elegido a mano
  readonly baseAlias?: string; // el de la carpeta, para volver a él al quitar el elegido
  readonly provider: string; // "Claude" | "Codex" | "agy": el CLI de la cuenta
  // Proveedor de la cuenta: una conversación nueva en ella usa este proveedor.
  readonly providerId: string;
  // La cuenta factura la API (clave propia): sus pestañas llevan la marca «Factura API».
  readonly apiBilled: boolean;
  readonly defaultModel: string; // id de modelo por defecto (settings.json -> model, o "sonnet")
  readonly accent: Accent;
  readonly activity: WorkerActivity; // punto del rail
  readonly usage: { readonly fiveHour: UsageWindow; readonly weekly: UsageWindow };
  readonly email: string | null; // para la cabecera del sidebar
  readonly loginStatus: LoginStatus; // para insignia de login en el rail (onboarding)
  readonly isMain: boolean; // ~/.claude (no se puede eliminar)
}

export type ChatStatus = 'idle' | 'streaming' | 'needs_permission' | 'error';

// Una pestaña ES una conversación real ligada a {cuenta, proyecto, modelo}, con su AgentSession aislada. El id es
// interno (contador); `accountId` es el configDir de la cuenta (fija su acento).
export interface Tab {
  readonly id: string;
  readonly accountId: string;
  readonly accountAlias: string;
  readonly cwd: string; // carpeta del proyecto (cwd real de la sesion)
  readonly model: string; // id de modelo (--model)
  readonly provider: string; // 'claude' | 'openai' | 'gemini' | 'ollama' | 'lmstudio'
  readonly title: string;
  // La sesión que la encargó por el MCP. No se persiste: tras reiniciar, la creadora ya no está viva.
  readonly createdBy?: { readonly conversationId: string; readonly sessionId: string };
  // Conversación creada fuera de la ventana (terminal o MCP): su cuenta es la de su sesión y no cambia al abrirla
  // del historial ni al cambiar de cuenta (facturación). Se persiste.
  readonly accountPinned?: boolean;
  // La delegada preguntó a su creadora con `mage_ask_creator` y espera respuesta. No se persiste.
  readonly awaitingCreator?: boolean;
  readonly projectId?: string;
  // Config dir con el que se lanzó o reanudó la sesión (el de la cuenta). Lo fija `ensureSession` al crearla; se usa
  // como accountDir al abrir transcripciones y memoria.
  readonly resolvedConfigDir?: string;
  // sessionId de una conversación previa a reanudar, fijado al restaurar el espacio de trabajo. Se usa en
  // `ensureSession` (con `claude --resume`) y se limpia al crear o reanudar la sesión viva.
  readonly resumeSessionId?: string;
  // Nivel de esfuerzo (`--effort`). undefined = el del CLI. Fijado al crear la pestaña.
  readonly effort?: string;
  // Ultracode (solo Claude): ajuste de ARRANQUE, como el esfuerzo. undefined -> apagado.
  readonly ultracode?: boolean;
  // «Continuar al restablecerse» (solo Claude por suscripción): si la sesión choca con la ventana de 5 h, main le manda
  // «continúa» al restablecerse. Sin sesión aún, es el borrador que se pasa al crearla. No se persiste: tras reiniciar
  // Mage, main ya no lo recuerda.
  readonly resumeOnReset?: boolean;
  // Tope de gasto (`--max-budget-usd`) en CENTAVOS ENTEROS. undefined = sin tope.
  readonly maxBudgetUsdCents?: number;
  // Modo de permiso. undefined = 'default'. Cambia con el ciclo shift+tab / chip del PromptBar. Un modo que Mage no
  // ofrece (`dontAsk`) también se guarda aquí: la pestaña enseña el que reporte el CLI. En las fronteras (arranque,
  // persistencia) solo viajan los de PERMISSION_MODES.
  readonly permissionMode?: string;
  // Marcas de tiempo (ms epoch) que ORDENAN el lateral por recencia: creación de la conversación y último mensaje
  // enviado. Abrir una conversación NO las toca (no salta de sitio); escribir en ella sí (pasa al principio de su sección).
  readonly createdAtMs?: number;
  readonly lastMessageAtMs?: number;
  // Anclada: va primero en la barra y la respetan los cierres en masa.
  readonly pinned?: boolean;
  // Color MANUAL de la pestaña (índice de acento del tema, 0..5). undefined = hereda el acento de su cuenta. Se
  // guarda el índice y no un hex: así conmuta con el tema claro u oscuro como todo lo demás.
  readonly colorIndex?: number;
  // Tools con «Permitir siempre aquí» concedido EN ESTA conversación: sus can_use_tool se auto-aprueban sin tarjeta
  // ni pregunta. Persiste en el índice propio de Mage (conversationIndex): sobrevive al cierre de la pestaña y a
  // reabrir la conversación desde el historial. Se ve y se revoca en el panel de Permisos.
  readonly alwaysAllowTools?: readonly string[];
  // Nombre puesto en Mage que aún no llegó al CLI. Claude: la pestaña no tenía sesión viva (o el control falló) y
  // sale con `-n` en el siguiente arranque. Runtime propio: no tenía sesión o estaba en mitad de un turno, y sale como
  // `/rename` al acabar el siguiente. Mientras exista, el título de la transcripción (el viejo) no pisa el de la pestaña.
  readonly pendingCliTitle?: string;
  // PR vinculado: lo vincula el `gh pr create` del agente, su
  // `<pr-created>` o la rama con un PR abierto; la ✕ lo quita y lo deja en `prDismissed`. Main lo vigila.
  readonly prNumber?: number;
  readonly prDismissed?: number;
  readonly prAutoFix?: boolean;
  // Conversación migrada de proveedor: hasta cuándo respondió cada proveedor anterior (lo escribe main al migrar). El
  // icono de cada mensaje del modelo sale de aquí; ausente, todos llevan el de la pestaña.
  readonly answeredBy?: readonly ProviderSegment[];
  // Casilla «Worktree» desmarcada antes del primer mensaje (marcada por defecto en un repo git). No se persiste: solo
  // decide al arrancar la primera sesión.
  readonly worktreeOff?: boolean;
}

// Diálogo de «¿migrar la conversación?» al cambiar de cuenta.
export interface AccountSwitchPrompt {
  readonly tabId: string;
  readonly destAccountId: string;
  // Cuenta de la conversación al abrir el diálogo: el texto no puede depender de que la pestaña siga abierta.
  readonly sourceAccountId: string;
}

// Skills y plugins cargados por una sesión, tal como los reporta su `system/init`.
export interface SessionExtensions {
  readonly skills: readonly string[];
  readonly plugins: readonly SessionPlugin[];
  readonly pluginErrors: readonly string[];
}

// --- Bloques del chat -------------------------------------------------------------------------

// Un fragmento de texto del agente: normal o codigo inline.
export interface TextRun {
  readonly code: boolean;
  readonly text: string;
}

// Adjunto de imagen de un mensaje del usuario. `data` es base64 SIN el prefijo `data:`; se compone al pintar. La CSP
// de Mage permite `img-src 'self' data:` en desarrollo y en producción (ver src/main/index.ts). Se RE-EXPORTA del
// contrato IPC en vez de declararse otra vez: también viaja a `main` en el envío.
export type { ImageAttachment } from '@shared/ipc';
import type { ImageAttachment } from '@shared/ipc';

// Tipos de imagen que Mage pinta. Cualquier otro media_type del CLI se descarta como adjunto (el texto del mensaje se
// conserva): mejor sin miniatura que con un `data:` que el navegador no decodifica.
export const SUPPORTED_IMAGE_MEDIA_TYPES: readonly ImageAttachment['mediaType'][] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

export type Block =
  | {
      readonly kind: 'user';
      readonly id: string;
      readonly text: string;
      readonly time: string;
      // Epoch UTC del mensaje (el de la transcripción, o el del envío); ausente si no se sabe. Es lo que se pinta.
      readonly atMs?: number;
      // OBLIGATORIO y posiblemente vacío: los bloques no se persisten, así que no hay estado viejo que tolerar, y un
      // array obligatorio convierte en error de compilación cualquier constructor que se lo olvide.
      readonly attachments: readonly ImageAttachment[];
      // Ruta de cada adjunto, alineada por índice con `attachments` (null = sin ruta), para copiar el mensaje con
      // `[Imagen N](ruta)`. Ausente en los bloques hidratados de la transcripción.
      readonly attachmentPaths?: readonly (string | null)[];
      // Documentos que viajaron por ruta (fichas, menciones de PDF u Office): la burbuja los pinta con su nombre y
      // `documentRefs` guarda sus rutas para que Reintentar los vuelva a mandar. Ausentes en los bloques de la transcripción:
      // alli el texto de Office ya va dentro del mensaje y los PDF vuelven como adjuntos.
      readonly documents?: readonly BlockDocument[];
      readonly documentRefs?: readonly DocumentRef[];
      // Id del mensaje ante su CLI (Claude: el `uuid` que Mage mandó o el de la transcripción; Codex: el
      // id del item o el `clientUserMessageId`); null si no se conoce, y entonces la burbuja no ofrece
      // rebobinar.
      readonly nativeId: string | null;
    }
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly toolUseId: string; // para emparejar el tool_result que rellena meta/output
      readonly tool: string; // "Bash"
      // Clase de la tool, decidida UNA vez al crear el bloque: es lo que elige el glifo y lo
      // que decide si puede esconderse dentro de una racha-resumen.
      readonly toolClass: ToolClass;
      readonly command: string; // "npm test"
      readonly meta: string; // "exit 1 · 2.4 s" (vacio mientras se ejecuta)
      // Explícito (no se adivina leyendo el texto de `meta`): de eso depende que una tool con error no se esconda
      // nunca en una racha.
      readonly isError: boolean;
      readonly output: readonly TextRun[]; // lineas de salida (code=true en resaltados)
      readonly filePath: string | null; // archivo afectado (tools de fichero) para abrir/guardar
      readonly diff: readonly DiffLine[] | null; // diff con numeros de linea (Edit)
      readonly writtenContent: readonly string[] | null; // Write que CREA fichero: no hay diff
      // Publicación de artifact, cuando esta tool lo es. Se guarda YA VALIDADA (nunca el input crudo de la tool, que
      // puede traer cualquier cosa y ser enorme): sin `url` mientras no se ha publicado, y entonces se pinta la caja
      // de tool normal en vez de una tarjeta a medias.
      readonly artifact: ArtifactPublication | null;
      readonly artifactDraft: ArtifactDraft | null;
      // Subsesión creada con `mage_create_session`, cuando esta tool lo es: igual que el artifact, YA VALIDADA (nunca
      // el input crudo) y sin `conversationId` mientras no hay resultado; entonces se pinta la caja de tool normal.
      // Opcionales: un bloque anterior a esto (o sembrado por el harness) no la lleva.
      readonly delegation?: DelegationCard | null;
      readonly delegationDraft?: DelegationDraft | null;
      // Subagente que la lanzó (`tool_use_id` de su Task/Agent); null en el agente principal.
      readonly parentToolUseId: string | null;
      // Texto del plan de un ExitPlanMode (input.plan). Ausente en cualquier otra herramienta.
      readonly planText?: string;
      // Ficheros que toca (creado/editado/leído), calculados al crear el bloque (panel de Ficheros). Ausente si no toca ninguno.
      readonly fileTouches?: readonly FileTouch[];
    }
  // Subagente (Task/Agent). `agentId` llega con el tool_result; hasta entonces no se puede abrir su transcripción. La
  // anidación no se modela (nivel 1), como en subagentView.ts.
  | {
      readonly kind: 'subagent';
      readonly id: string;
      readonly toolUseId: string;
      readonly agentType: string | null;
      readonly description: string | null;
      readonly agentId: string | null;
      // null = lanzandose; `SUBAGENT_STATUS` (engineBlocks.ts) para el resto. Un Agent en segundo plano
      // sigue en marcha con 'background' hasta que llega su notificación.
      readonly status: SubagentStatus | null;
      // Cuanto tardo, cuando termina (del CLI o de AgentSession). null en curso o si no se sabe.
      readonly elapsedMs: number | null;
      // Lo que cuenta el CLI del subagente: tokens y herramientas (en vivo con
      // `task_progress`, o al terminar) y el modelo resuelto. null si no llega.
      readonly tokens: number | null;
      readonly toolUses: number | null;
      readonly model: string | null;
    }
  // Pensamiento del agente. `runs` está VACÍO en una conversación reanudada: el CLI persiste los bloques `thinking`
  // con texto "" (medido), así que como mucho se puede decir «pensó».
  | {
      readonly kind: 'thinking';
      readonly id: string;
      readonly runs: readonly TextRun[];
      readonly streaming: boolean;
      readonly elapsedMs: number | null;
    }
  // `atMs`: epoch UTC en el que empezó el mensaje (el de la transcripción, o el de la llegada del primer delta en
  // directo); ausente si no se sabe, y entonces no se pinta hora.
  | { readonly kind: 'agent'; readonly id: string; readonly runs: readonly TextRun[]; readonly streaming: boolean; readonly atMs?: number }
  // Pregunta del agente (AskUserQuestion). Es el MISMO can_use_tool que el panel de permiso: se contesta EXACTAMENTE
  // UNA VEZ, y por eso mientras `state === 'pending'` el panel de permiso no ofrece Permitir/Denegar para este
  // requestId (contestar dos veces hace que `AgentSession.answerPermission` lance y la pestaña pase a error).
  | {
      readonly kind: 'question';
      readonly id: string;
      readonly requestId: string;
      readonly questions: readonly AskQuestion[];
      readonly state: 'pending' | 'answered' | 'cancelled';
      readonly answers: Readonly<Record<string, string>> | null; // relleno solo si state === 'answered'
    }
  // Petición de PERMISO en el chat, con la acción que se quiere realizar y las acciones de permitir y denegar. Mismo
  // contrato que la tarjeta de pregunta: es el MISMO can_use_tool que ve el panel de Permisos y se contesta
  // EXACTAMENTE UNA VEZ (el panel y la tarjeta comparten `pendingByChat`: en cuanto una contesta, la otra se queda
  // sin petición pendiente). El diff completo NO se guarda aquí: la tarjeta enseña la acción y el resumen, y «Más
  // información» abre el panel, que pinta el diff. Tras contestar se conserva el relato: qué se pidió y qué se decidió.
  | {
      readonly kind: 'permission';
      readonly id: string;
      readonly requestId: string;
      readonly toolName: string;
      readonly prompt: string;
      readonly target: string;
      readonly summary: string;
      // Ver PermissionView.allowScopes y .rule; ausentes = ninguno.
      readonly allowScopes?: readonly PermissionScope[];
      readonly rule?: string | null;
      // Por qué pregunta el CLI (solo Claude lo dice); ausente = no lo dijo.
      readonly reason?: PermissionReason;
      readonly state: 'pending' | 'allowed' | 'denied' | 'cancelled';
    }
  | { readonly kind: 'error'; readonly id: string; readonly message: string }
  // Marcador de sistema: eventos de la sesión que no son conversación (p. ej. «contexto compactado»). Se renderiza
  // como una línea tenue centrada. `tip`: texto secundario en el tooltip (el aviso del CLI en inglés tras la línea de Mage).
  | { readonly kind: 'system'; readonly id: string; readonly text: string; readonly tip?: string }
  // Salida de un comando local del CLI (`/context`, `/mcp`…). `command` sin barra, o null si no se sabe (un sintético
  // que no es comando, o una salida reabierta sin su comando delante).
  // El texto es el del CLI tal cual; `BlockChat` decide si es una linea, markdown o `<pre>`.
  | { readonly kind: 'command-output'; readonly id: string; readonly command: string | null; readonly text: string };

// --- Inspector: permiso -----------------------------------------------------------------------

export interface PermissionView {
  readonly prompt: string; // "El agente quiere escribir en el proyecto:"
  readonly target: string; // "Write src/services/TokenService.ts"
  readonly toolLabel: string; // "Write"
  // Alcances que se ofrecen además de «esta vez» (los decide main por motor; fuera del proyecto, ninguno) y la regla que
  // guardaría «Permitir siempre», para su aviso.
  readonly allowScopes: readonly PermissionScope[];
  readonly rule: string | null;
  readonly diff: readonly DiffLine[];
  readonly summary: string; // "+14 −3 · 2 tests actualizados"
}

export interface ContextInfo {
  readonly usedTokens: string; // "128,4k"
  readonly maxTokens: string; // "200k"
  readonly usedPct: number; // 64
  readonly tokensOut: string; // "22,1k"
  // Ventana a la que compacta el CLI cuando es menor que la del modelo ("400k"); ausente si compacta al llenarla.
  readonly compactWindow?: string;
}

// Límite de uso alcanzado en una conversación. `summary` es el texto TAL CUAL del CLI («You've hit your session limit ·
// resets 3pm»): es el único que sabe cuándo se restablece y en qué zona horaria, así que no se reescribe. `resetsAtMs`
// lo trae el `rate_limit_event` del stream cuando el CLI rechaza el turno (en segundos; se convierte en normalize) y
// es null en el otro camino, el `assistant` con `error: "rate_limit"`, que solo trae texto.
export interface RateLimitNotice {
  readonly summary: string;
  readonly resetsAtMs: number | null;
  // Continuar automático al restablecerse: opt-in por límite desde el banner. No se persiste: no sobrevive a reiniciar Mage.
  readonly autoContinue?: boolean;
}

// Un adjunto ya validado y leído a base64, listo para enviar. Se guarda también su tamaño en bytes para validar el
// CONJUNTO (número y peso total) al añadir más. Vive aquí y no en PromptBar porque el BORRADOR lo guarda el store por pestaña.
export interface PendingAttachment {
  readonly attachment: ImageAttachment;
  readonly byteLength: number;
  // Ruta del fichero si se añadió con el botón o soltándolo; null si se pegó o se recuperó sin ella. Solo
  // sirve para copiar el mensaje: nunca sale del renderer.
  readonly sourcePath: string | null;
}

// Lo que el usuario lleva escrito en UNA conversación y aún no ha enviado. Vive en el store y no en el `PromptBar`
// porque éste NO se remonta al cambiar de pestaña: el texto y las imágenes de A acabarían enviados a B.
export interface PromptDraft {
  readonly text: string;
  readonly attachments: readonly PendingAttachment[];
  // Ficheros mencionados con @: viven en el texto como `@ruta` y aqui como ficha.
  readonly mentions: readonly MentionCandidate[];
  // Documentos de fuera de la carpeta (PDF, Office, texto): solo su ruta; main los lee al enviar. OBLIGATORIO y
  // posiblemente vacio, para que el compilador encuentre cada constructor de borrador.
  readonly documents: readonly DraftDocument[];
  // Citas de mensajes de la conversación, apiladas encima del campo: viajan detrás del texto (ver `quotedMessage.ts`). OBLIGATORIO
  // y posiblemente vacio, por el mismo motivo que `documents`.
  readonly quotes: readonly DraftQuote[];
}

// Una cita del borrador: el texto citado, de quién era y, si el usuario la comenta, su respuesta (vacia = sin respuesta).
export interface DraftQuote {
  readonly id: string;
  readonly text: string;
  readonly reply: string;
  readonly from: 'assistant' | 'user';
}

// Ficha de un documento del borrador. `bytes` solo sirve para el tooltip y el prechequeo de tamaño (0 = no se sabe, p. ej.
// al devolver al borrador un envio fallido); `kind` sale de la extension, porque main decide la clase por los bytes.
export interface DraftDocument extends DocumentRef {
  readonly bytes: number;
  readonly kind: DocumentKind;
}

// Lo que la burbuja del usuario pinta de un documento enviado por ruta: su nombre y su clase (el icono).
export interface BlockDocument {
  readonly name: string;
  readonly kind: DocumentKind;
}
