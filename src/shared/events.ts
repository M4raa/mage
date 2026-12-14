// Modelo de eventos COMÚN de Mage: toda la UI habla este modelo, nunca el dialecto de un proveedor. El adapter
// de cada proveedor normaliza su salida cruda a esta unión en la frontera (src/main/engine/normalize.ts).

import type { UsageWindowInfo } from './usage';
import type { MessageDelivery, QueuedMessage } from './coordination';
import type { ProviderModel } from './providers';
import type { ElicitationRequest } from './elicitation';
import type { SubagentRunInfo } from './subagentRun';
import type { LocalizedText } from './i18n/localizedText';

// Estado del worker de una sesion (espejo neutral de session_state_changed del CLI).
export type SessionState = 'idle' | 'running' | 'requires_action';

// Uso de tokens de UN turno, tal y como lo reporta el proveedor en su terminador. Enteros: los tokens nunca
// son float. `null` en un campo = el proveedor NO lo reporta (no es lo mismo que cero). Solo lo trae `agy`
// (su `result` publica input/output/thinking/cache_read/total); el CLI de Claude no da uso en su `result`
// (el suyo se lee del historial de la cuenta).
export interface TurnUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly totalTokens: number | null;
  readonly thinkingTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheCreationTokens?: number | null;
  // TTL de la caché que pidió el CLI en el turno (segundos); null si el `result` no lo dice.
  readonly cacheTtlSeconds?: number | null;
  // true = el proveedor no dio el uso y Mage lo ESTIMÓ (runtime propio).
  readonly estimated?: boolean;
}

// Resultado terminal de un turno (neutralizado desde el `result` del CLI).
export interface ResultInfo {
  readonly isError: boolean;
  readonly subtype: string; // 'success' | 'error_during_execution' | 'error_max_turns' | ...
  readonly numTurns: number | null;
  // Uso del turno cuando el proveedor lo reporta (`agy`). Ausente = no lo reporta.
  readonly usage?: TurnUsage;
  // Claude: `total_cost_usd`, que es el ACUMULADO de la conversación (medido en 2.1.319: crece turno a turno, sigue
  // tras `--resume`, vuelve a 0 tras `/clear` y un comando local lo repite con 0 tokens). El coste del turno lo
  // saca `ApiUsageStore` por diferencia.
  readonly costMicroUsd?: number;
  readonly conversationId?: string;
  // Quien abrio el turno (`origin.kind` del `result`). MEDIDO en 2.1.284: `'task-notification'` cuando
  // lo abrio el CLI solo, al terminar un subagente en segundo plano. Ausente en un turno del usuario.
  readonly origin?: string;
}

// Peticion de permiso normalizada (desde control_request{can_use_tool}).
export interface PermissionRequest {
  readonly requestId: string;
  readonly toolUseId: string;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly description: string | null;
  // MEDIDO en el control_request: marca las peticiones que esperan una RESPUESTA humana (p.ej.
  // AskUserQuestion) y no un permiso. Se modela porque decide COMO se pinta. false si el CLI no lo manda.
  readonly requiresUserInteraction: boolean;
  // Nombre para humanos que da el CLI (`display_name`); null si no viene. Se prefiere a `toolName`.
  readonly displayName: string | null;
  // Solo el runtime propio: la peticion es por algo FUERA del proyecto o por red (su motivo va en
  // `description`). «Permitir siempre» no se ofrece ni se aplica a estas.
  readonly outsideProject?: boolean;
  // Runtime propio: lo que queda fuera del proyecto (ruta o comando); el renderer pinta la frase en su idioma.
  readonly outsideTarget?: string;
  // Alcances que el motor sabe aplicar a ESTA petición, además de «esta vez» (ausente = ninguno). Lo decide main.
  readonly allowScopes?: readonly PermissionScope[];
  // La regla que se guardaría (p. ej. `Bash(npm test *)`), para el aviso de «Permitir siempre». Solo para mostrar.
  readonly rule?: string;
  // Solo Claude: por qué pregunta el CLI (`decision_reason_*`). Solo para mostrar; nunca decide nada.
  readonly reason?: PermissionReason;
}

export interface PermissionReason {
  readonly type: string;
  readonly ruleSource?: string;
  readonly text?: string;
}

// Uso de una llamada a tool ya emitida por el asistente (para render de tool calls).
export interface ToolUse {
  readonly toolUseId: string;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
  // `tool_use_id` del subagente (Task/Agent) que la lanzó; AUSENTE en el agente principal. Medido (CLI 2.1.283,
  // `engine-spike --subagent`): los pasos de un subagente llegan como `assistant`
  // completos con `parent_tool_use_id`, sin deltas; es lo que permite atribuirle cada paso.
  readonly parentToolUseId?: string;
}

// Info del archivo afectado por una tool de fichero (Write/Edit), extraida del `tool_use_result`
// estructurado del CLI. Para previsualizar el contenido/diff y ofrecer abrir/guardar el archivo.
export interface ToolFileInfo {
  readonly path: string; // ruta absoluta del archivo
  readonly content: string | null; // contenido completo (Write/create); null si no disponible
  // Hunks del `structuredPatch` TAL CUAL los manda el CLI (Edit). Viaja sin interpretar a propósito: aplanarlos
  // a `string[]` tira `oldStart`/`newStart`, que hacen falta para numerar el diff. Quien lo interpreta es el UNICO parser del renderer
  // (`diffLines.ts`), el mismo que usa la ruta de la transcripcion.
  readonly structuredPatch: unknown;
}

// Resultado de una tool ya ejecutada (desde el mensaje `user` con bloque tool_result del CLI).
// `output` es el contenido aplanado a texto; `durationMs` lo mide AgentSession emparejando por
// toolUseId (null si no se pudo medir). El CLI no reporta exit_code ni duracion por-tool.
// `file` viene del `tool_use_result` estructurado (solo tools de fichero).
export interface ToolResult {
  readonly toolUseId: string;
  readonly isError: boolean;
  readonly output: string;
  readonly durationMs: number | null;
  readonly file?: ToolFileInfo;
  // Lo que cuenta el `tool_use_result` de un `Agent`/`Task`. Ausente en el resto.
  readonly subagent?: SubagentRunInfo;
}

// Una categoria del desglose de la ventana de contexto que reporta el CLI (system prompt, tools,
// skills, memoria, mensajes, buffer de autocompactacion, espacio libre...). `isDeferred` marca lo que
// esta declarado pero aun no cargado (p.ej. tools MCP diferidas).
export interface ContextCategory {
  readonly name: string;
  readonly tokens: number;
  readonly isDeferred: boolean;
}

// Ocupación REAL de la ventana de contexto, tal y como la calcula el CLI. Más fiable que derivarla de la
// transcripción: incluye system prompt, tools, skills y memoria (decenas de miles de tokens antes del primer
// mensaje) y trae la ventana EFECTIVA del modelo, que no coincide con el 200k/1M que se adivina por el nombre.
// Una tarea viva en segundo plano del CLI. `type` es el `task_type` tal cual (`local_bash`, …): dato ajeno.
export interface BackgroundTaskInfo {
  readonly taskId: string;
  readonly type: string;
  readonly description: string;
}

export interface ContextUsage {
  readonly totalTokens: number;
  // En Claude, la ventana de COMPACTADO (puede ser menor que la del modelo); en el resto, la del modelo.
  readonly maxTokens: number;
  readonly percentage: number;
  readonly categories: readonly ContextCategory[];
  // Solo Claude: de dónde sale `maxTokens` (`model-default` = es la del modelo) y el modelo que la midió.
  readonly autocompactSource?: string;
  readonly model?: string;
}

// Comando "/" descubierto en el arranque, con su descripcion real cuando el CLI la da.
export interface SlashCommandInfo {
  readonly name: string;
  readonly description: string;
  // Pista de texto del argumento que espera el comando (medido: 21 de 159 la traen). Se PINTA en el
  // popover; NO se inserta al completar, porque no es un valor sino una descripcion.
  readonly argumentHint: string | null;
  // Nombres alternativos del comando. Campo NO documentado en el esquema del SDK pero presente en la
  // respuesta real al `initialize`, asi que se valida de forma tolerante. Vacio si no vienen.
  readonly aliases: readonly string[];
}

// Subagente que el CLI declara en la respuesta al `initialize`.
export interface SubagentInfo {
  readonly name: string;
  readonly description: string;
  readonly model: string | null;
}

// Servidor MCP tal y como lo reporta el arranque de la sesion: nombre + estado de conexion. El
// `status` se deja como string a proposito (lo define el CLI y puede crecer; no lo cerramos a un
// enum que se quedaria corto en la siguiente version).
export interface McpServerStatus {
  readonly name: string;
  readonly status: string;
}

// Plugin cargado por la sesion (`system/init.plugins`): `source` es `nombre@marketplace`.
export interface SessionPlugin {
  readonly name: string;
  readonly source: string | null;
}

// Destino real de un mensaje directo («Enviar ahora») según el CLI: entró en el turno en marcha, abrió un
// turno propio, no había turno al que entrar, el turno no admite directos (review/compact de codex) o falló. Evento INTERNO de main: lo consume la coordinacion.
export type SteerOutcome = 'active_turn' | 'new_turn' | 'no_active_turn' | 'not_steerable' | 'failed';

// Un modelo que ofrece la tarjeta «Lanzar» de una sesion delegada, con los esfuerzos que admite (vacio = sin catalogo).
export interface LaunchModelOption {
  readonly id: string;
  readonly label: string;
  readonly efforts: readonly string[];
}
export type LaunchOutcome =
  | { readonly launched: true; readonly model: string | null; readonly effort: string | null; readonly conversationId: string }
  | { readonly launched: false };

// Union discriminada por `kind`. Cada variante es inmutable.
export type MageEvent =
  // Delegación, en la conversación creadora: nace una hija por la petición `requestId`.
  | { readonly kind: 'delegation_created'; readonly childId: string; readonly requestId: string }
  // Delegación: un mensaje entre conversaciones. Su campo no se llama `kind` porque ya es el discriminante del evento.
  | {
      readonly kind: 'delegation_message';
      readonly fromId: string;
      readonly toId: string;
      readonly messageKind: 'instruction' | 'question' | 'answer' | 'result';
      readonly text: string;
    }
  // Delegacion: estado de la hija (los de `mage_get_status`, src/main/mcpServer/schemas.ts; shared no
  // importa de main, por eso la union se repite aqui).
  | {
      readonly kind: 'delegation_state';
      readonly childId: string;
      readonly state: 'awaiting_launch' | 'working' | 'waiting_answer' | 'permission_pending' | 'done' | 'interrupted';
    }
  // Delegación: en la propia DELEGADA, si espera la respuesta de su creadora tras `mage_ask_creator`.
  // `creatorId` es la conversacion creadora. Lo pinta el chip de su pestana; no se persiste.
  | { readonly kind: 'delegation_waiting'; readonly creatorId: string; readonly waiting: boolean }
  // Delegacion, en la CREADORA: una hija pedida sin modelo o sin esfuerzo espera a que el usuario la lance. Lleva lo
  // que pinta la tarjeta: lo heredado (null = el por defecto de la cuenta) y los modelos de la cuenta con sus esfuerzos.
  | {
      readonly kind: 'delegation_launch';
      readonly childId: string;
      readonly title: string;
      readonly provider: string;
      readonly accountId: string;
      readonly model: string | null;
      readonly effort: string | null;
      readonly models: readonly LaunchModelOption[];
      // Una conversación independiente: lanzada, la tarjeta enlaza a su pestaña.
      readonly detached: boolean;
    }
  // Delegacion: el usuario contesto la tarjeta. Lanzada lleva lo elegido y el id real de la conversacion.
  | { readonly kind: 'delegation_launch_settled'; readonly childId: string; readonly outcome: LaunchOutcome }
  // Arranque de sesion. `mcpServers` y `slashCommands` son lo que la sesion cargo DE VERDAD (unica
  // fuente fiable: ni el modelo ni `claude mcp list` lo saben). Vacios si el CLI no los reporta.
  | {
      readonly kind: 'session_init';
      readonly sessionId: string;
      readonly model: string;
      // Nombres de las herramientas que la sesión cargó DE VERDAD, tal cual las declara el CLI
      // (`Read`, `Bash`, ..., y las de MCP como `mcp__<servidor>__<tool>`).
      readonly tools: readonly string[];
      readonly mcpServers: readonly McpServerStatus[];
      readonly slashCommands: readonly string[];
      // Lo que la sesión cargó de verdad. Medido en 2.1.283 (`/rename`, sin coste): `skills` es
      // una lista de nombres y `plugins` de `{name, path, source}`; `plugin_errors` no llega si no hay.
      // Vacios si el CLI no los reporta (agy, versiones viejas).
      readonly skills: readonly string[];
      readonly plugins: readonly SessionPlugin[];
      readonly pluginErrors: readonly string[];
      // Los modos de permiso que ofrece el CLI en esta sesión, con los ids de Mage (solo agy, de su `session/new`:
      // `auto` falta donde no funciona su sandbox de terminal). Ausente = no los dice.
      readonly permissionModes?: readonly string[];
    }
  | { readonly kind: 'stream_delta'; readonly text: string }
  // Mensaje COMPLETO del asistente, una vez por mensaje (no por delta). El reducer del chat lo IGNORA a
  // proposito (los deltas ya lo pintaron; anadirlo lo duplicaria): existe para las reglas de
  // notificacion por regex del usuario, que necesitan el texto entero y no trozos sueltos.
  | { readonly kind: 'assistant_text'; readonly text: string }
  // Texto del pensamiento EN VIVO. Solo existe mientras el turno corre: el CLI persiste los
  // bloques `thinking` con texto VACIO (medido), asi que una conversacion reanudada no lo tiene.
  | { readonly kind: 'thinking_delta'; readonly text: string }
  // Subagentes declarados por el CLI al arrancar. Va en un evento propio y no ampliando
  // `commands_available` para no tocar su reducer ni sus tests, aunque los dos salgan del mismo
  // control_response.
  | { readonly kind: 'subagents_available'; readonly subagents: readonly SubagentInfo[] }
  // Catálogo de modelos de la CUENTA, del mismo control_response. Medido en 2.1.283: 11
  // entradas en las cuentas del usuario y 5 en el perfil privado, asi que es por config dir.
  | { readonly kind: 'models_available'; readonly models: readonly ProviderModel[] }
  | { readonly kind: 'tool_use'; readonly tool: ToolUse }
  | { readonly kind: 'tool_result'; readonly result: ToolResult }
  | { readonly kind: 'permission_request'; readonly request: PermissionRequest }
  | { readonly kind: 'permission_cancelled'; readonly requestId: string }
  | { readonly kind: 'elicitation_request'; readonly request: ElicitationRequest }
  | { readonly kind: 'elicitation_cancelled'; readonly requestId: string }
  | { readonly kind: 'elicitation_resolved'; readonly requestId: string; readonly action: 'accept' | 'decline' | 'cancel' }
  | { readonly kind: 'session_state'; readonly state: SessionState }
  // El proceso del agente murio sin que lo pidieramos y se va a relanzar reanudando la conversacion
  // `attempt` es 1-based y `delayMs` la espera antes del relanzado; sirve para que la UI diga
  // "reconectando" en vez de dejar la pestana muerta con un error.
  | { readonly kind: 'session_restarting'; readonly attempt: number; readonly delayMs: number }
  // Desglose de la ventana de contexto que reporta el propio CLI, pedido al cerrar cada turno.
  | { readonly kind: 'context_usage'; readonly usage: ContextUsage }
  // Un hook REGISTRADO por Mage ha disparado en el CLI: seguimiento fiable del ciclo de vida
  // (prompt enviado, turno cerrado, notificacion, compactacion...) sin adivinarlo del texto. `detail`
  // es el dato relevante del evento cuando lo hay (mensaje de la notificacion, nombre de la tool).
  // `requestId` lo consume AgentSession para contestarle al CLI; el CLI ESPERA esa respuesta.
  | {
      readonly kind: 'hook_fired';
      readonly requestId: string;
      readonly event: string;
      readonly detail: string | null;
    }
  // Comandos "/" con descripción real, de la respuesta al `initialize`.
  | { readonly kind: 'commands_available'; readonly commands: readonly SlashCommandInfo[] }
  // El CLI ha RECHAZADO un control_request. Lleva el `requestId` porque quien decide si esto le importa
  // al usuario es AgentSession: si la peticion la hizo el usuario (cambiar de modelo, interrumpir) se
  // convierte en un error visible; si era telemetria nuestra (registrar hooks, pedir el desglose de
  // contexto) se queda en el log, porque ensuciar la conversacion con un fallo que el usuario no ha
  // provocado —y que en un CLI de otra version pasaria en CADA arranque— seria peor que el fallo.
  // Dato/texto ajeno: no se traduce.
  | { readonly kind: 'control_error'; readonly requestId: string; readonly message: string }
  // Compactación de contexto completada: system/compact_boundary del CLI. trigger:
  // 'manual' (/compact) o 'auto' (umbral del CLI); string laxo por si aparecen valores nuevos.
  | { readonly kind: 'compacted'; readonly trigger: string }
  // Cambio de modo de permiso: system/status del CLI con `permissionMode`. Refleja el modo
  // actual venga de donde venga (nuestro set_permission_mode, ExitPlanMode, /plan, etc.).
  | { readonly kind: 'permission_mode'; readonly mode: string }
  // Limite de uso alcanzado. MEDIDO en una transcripcion real del usuario: el CLI lo manda como un
  // mensaje `assistant` con `error: "rate_limit"`, `isApiErrorMessage: true`, `apiErrorStatus: 429` y
  // un texto ya redactado para humanos ("You've hit your session limit · resets 3pm (Europe/Madrid)").
  // `summary` es ESE texto, tal cual: el CLI es el unico que sabe cuando se restablece y en que zona.
  // `resetsAtMs` queda en null mientras no se mida un campo con la marca de tiempo — deducirla del
  // texto seria inventarla.
  // Dato/texto ajeno: no se traduce.
  | { readonly kind: 'rate_limit'; readonly summary: string; readonly resetsAtMs: number | null }
  // Foto del consumo de la suscripcion que el CLI emite SOLO, sin que Mage pregunte a ningun
  // endpoint. Medido el 2026-09-14 contra el CLI 2.1.270: llega en un turno normal
  // con `status: "allowed"`, asi que NO es un aviso de limite — eso sigue siendo `rate_limit`.
  // Es lo que alimenta el panel de Uso sin gastar una peticion propia.
  //
  // Una ventana viene null cuando el CLI no la manda o su `utilization` no encaja con lo medido
  // (fraccion 0..1). Null = "no se sabe", que NUNCA debe machacar lo que el endpoint si sabia.
  | {
      readonly kind: 'usage_limits';
      readonly fiveHour: UsageWindowInfo | null;
      readonly sevenDay: UsageWindowInfo | null;
    }
  // Progreso o fin de un subagente EN SEGUNDO PLANO. Medido en 2.1.284: el CLI emite
  // `system/task_progress` (`status` 'running', con `usage` y `last_tool_name`) mientras trabaja y
  // `system/task_notification` (`status` 'completed' | 'stopped' | …) al parar, los dos con el
  // `tool_use_id` del Agent que lo lanzo. Un interrupt del turno los mata (`stopped`).
  | {
      readonly kind: 'subagent_update';
      readonly toolUseId: string;
      readonly status: string;
      readonly tokens: number | null;
      readonly toolUses: number | null;
      readonly durationMs: number | null;
    }
  // El CLI empieza una peticion al modelo (`system/status` con `status: 'requesting'`, medido en
  // 2.1.284). Con la pestaña parada es el CLI abriendo un turno solo (la notificacion de una tarea en
  // segundo plano): cuenta como turno en marcha y la cola de Mage espera.
  | { readonly kind: 'request_started' }
  // Tareas EN SEGUNDO PLANO que no son subagentes (Bash con `run_in_background`, monitores…). Medido
  // en 2.1.319: `system/background_tasks_changed` trae la lista ENTERA de las vivas cada vez que cambia (vacía al
  // acabar la última). Los subagentes (`task_type: 'local_agent'`) ya tienen su dock y aquí no entran.
  | { readonly kind: 'background_tasks'; readonly tasks: readonly BackgroundTaskInfo[] }
  // Salida de un comando LOCAL del CLI (`/context`, `/mcp`, `/rename x`...). Medido en
  // 2.1.284: no manda deltas, solo un `assistant` sintetico, asi que sin este evento el chat se quedaba
  // vacio. `command` es el nombre sin barra (`rename`), o null si el sintetico no es un comando (un
  // error de API redactado por el CLI). `text` es el texto del CLI TAL CUAL.
  | { readonly kind: 'local_command_output'; readonly command: string | null; readonly args: string; readonly text: string }
  // `/clear`: el CLI empieza una conversación NUEVA en el mismo proceso, con otro id y otro
  // `.jsonl`; la anterior sigue en disco. A partir de aqui main etiqueta la sesion con `newSessionId`.
  | { readonly kind: 'conversation_reset'; readonly newSessionId: string }
  // Aviso del runtime propio de Mage que va al hilo como linea de sistema: p.ej. «este modelo
  // no admite herramientas». Los CLI no lo emiten: sus avisos llegan por sus propios eventos.
  | { readonly kind: 'notice'; readonly localized: LocalizedText }
  // Un servidor MCP remoto del runtime propio pide iniciar sesión: el renderer avisa con un
  // boton que abre el login (`openMcpLogin(loginId)`). Mage no abre el navegador por su cuenta.
  | { readonly kind: 'mcp_login_required'; readonly server: string; readonly loginId: string }
  | { readonly kind: 'result'; readonly result: ResultInfo }
  | { readonly kind: 'error'; readonly localized: LocalizedText }
  // Cola de Mage: los emite la coordinación de main, no un proveedor. `queue_changed` lleva la cola
  // ENTERA tras cada cambio; `queued_message_sent`, el primero que acaba de salir como turno propio; y
  // `queued_message_failed`, el que no se pudo enviar (vuelve al usuario).
  | { readonly kind: 'queue_changed'; readonly queue: readonly QueuedMessage[] }
  | { readonly kind: 'queued_message_sent'; readonly message: QueuedMessage }
  | { readonly kind: 'queued_message_failed'; readonly message: QueuedMessage; readonly localized: LocalizedText }
  // Mage metió un mensaje en el turno de la conversación sin que lo escribiera su pestaña (la respuesta de una
  // subsesión a su creadora): sin este aviso el hilo en directo no lo enseñaría hasta reabrirlo.
  | { readonly kind: 'injected_message_sent'; readonly text: string }
  // Rewind: la cola vuelve a borradores SIN ejecutarse (acompaña al `queue_changed` vacío), y la
  // conversacion quedo rebobinada al mensaje `targetNativeId` (`retry`: reintento del mismo mensaje).
  | { readonly kind: 'queue_returned'; readonly messages: readonly QueuedMessage[] }
  | { readonly kind: 'conversation_rewound'; readonly targetNativeId: string; readonly action: 'rewind' | 'retry' }
  // Un permiso (o pregunta) se contestó: lo emite la coordinación de main al aceptar LA respuesta, para
  // que todo cliente cierre su tarjeta, también el que no contestó.
  // `answers`: las respuestas de una PREGUNTA (AskUserQuestion), para que otro cliente cierre su tarjeta con ellas.
  | { readonly kind: 'permission_resolved'; readonly requestId: string; readonly behavior: 'allow' | 'deny'; readonly answers?: Readonly<Record<string, string>> }
  // Un permiso que main contestó solo: lo permitió una regla «Permitir siempre». Ese permiso NO se anunció a los clientes.
  // Una sesión en segundo plano que nadie reclamó caduca: main la para justo después de este evento.
  | { readonly kind: 'background_expired' }
  // Main cierra una subsesion terminada (o a peticion de su creadora) y la para justo despues de este evento: la pestaña
  // que la tenga abierta suelta su estado de motor y queda lista para reabrirla con `--resume` al escribir.
  | { readonly kind: 'closed_by_mage' }
  // «Continuar al restablecerse» cambió desde main (la propia sesión lo pidió por el MCP): la pestaña pinta el interruptor.
  | { readonly kind: 'resume_on_reset_changed'; readonly enabled: boolean }
  // Título que el CLI generó para la conversación tras su primer turno (lo pide main, solo Claude). La transcripción
  // ya lo tiene como `ai-title`; la pestaña lo toma como su nombre.
  | { readonly kind: 'session_title'; readonly title: string }
  // Respuesta del motor a una petición de Mage con `requestId` (rewind/fork): la emite el adapter al
  // reconocer la respuesta del CLI. `result` es el cuerpo TAL CUAL (su forma depende de la peticion); `error`
  // lleva el motivo cuando `ok` es false (o `process_not_running`/`process_exited` si no hubo proceso).
  | { readonly kind: 'engine_response'; readonly requestId: string; readonly ok: boolean; readonly result: unknown; readonly error: string | null }
  // Como guarda Codex el historial del hilo que acaba de abrir (`thread.historyMode`); null = no lo dijo.
  // Solo un hilo `paginated` admite `thread/revert`.
  | { readonly kind: 'thread_history'; readonly mode: 'legacy' | 'paginated' | null }
  | { readonly kind: 'permission_auto_answered'; readonly requestId: string; readonly toolName: string; readonly behavior: 'allow' }
  // `inferred`: el adapter lo dedujo sin la señal del CLI (salvaguarda); `turnKind`: el tipo de turno que
  // rechazo el directo; `localized`: el detalle de un fallo.
  | {
      readonly kind: 'steer_result';
      readonly messageId: string;
      readonly outcome: SteerOutcome;
      readonly turnKind?: string;
      readonly inferred?: boolean;
      readonly localized?: LocalizedText;
    }
  // Destino real de un directo, para todos los clientes. Lo emite la coordinación al consumir el
  // `steer_result` del motor; `message` es el envio, para devolverlo al borrador si fallo.
  | ({ readonly kind: 'message_delivery'; readonly commandId: string; readonly message: QueuedMessage } & MessageDelivery);

// Alcance de un «Permitir». Sin él, solo esta vez. `session`: mientras viva la sesión de la pestaña (se pierde al
// cerrarla o relanzarla); `always`: regla general de la cuenta (Claude: `permissions.allow` de su settings.json).
export type PermissionScope = 'session' | 'always';

// Decision del usuario ante un permiso (viaja renderer -> main -> CLI).
//
// `updatedInput` REESCRIBE el input de la tool: es el canal por el que viajan las respuestas de
// AskUserQuestion (`answers`). AUSENTE => el adapter manda `{}`, que el CLI interpreta como "usa el
// input original" (comprobado en su fuente; los clientes moviles mandan eso). Un `{}` explicito y un
// campo ausente son, por tanto, lo mismo: no hay ambiguedad que resolver.
export type PermissionDecision =
  | { readonly behavior: 'allow'; readonly updatedInput?: Readonly<Record<string, unknown>>; readonly scope?: PermissionScope }
  | { readonly behavior: 'deny'; readonly message: string };
