import { z } from 'zod';

// Esquemas Zod del protocolo stream-json del CLI: la frontera de confianza, reimplementada desde el protocolo. Solo se
// valida con rigor lo de lo que depende Mage (permisos, result, cancelacion); los stream_event, muy variables, se
// extraen a la defensiva en normalize.ts. ver docs/arquitectura/motor.md#frontera-del-protocolo

// system/init: banner de arranque de sesion.
export const InitSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  session_id: z.string(),
  model: z.string(),
  tools: z.array(z.unknown()).optional(),
  // Servidores MCP que la sesion realmente cargo, con su estado (`[{ name, status }]`, medido en 2.1.220): es el
  // unico sitio donde se observa de verdad (preguntar al modelo o `claude mcp list` dan respuestas falsas).
  // Informativo: con forma rara se descarta a [] en vez de tumbar el arranque.
  mcp_servers: z
    .array(z.object({ name: z.string(), status: z.string() }))
    .catch([])
    .optional(),
  // Comandos «/» reales de la sesion (nombres), incluidos los del proyecto, plugins y skills. Misma tolerancia.
  slash_commands: z.array(z.string()).catch([]).optional(),
  // Modo de permiso con el que arranco la sesion. Informativo: con forma rara se ignora.
  permissionMode: z.string().optional().catch(undefined),
  // Skills y plugins cargados (medidos en 2.1.283). Informativos y tolerantes: una forma nueva degrada el panel del
  // Inspector, nunca el arranque. `plugin_errors` no esta medido (no llego sin errores): se acepta cualquier elemento.
  skills: z.array(z.string()).catch([]).optional(),
  plugins: z
    .array(z.object({ name: z.string(), source: z.string().optional() }).passthrough())
    .catch([])
    .optional(),
  plugin_errors: z.array(z.unknown()).catch([]).optional(),
});

// system/session_state_changed: estado del worker (idle/running/requires_action).
export const SessionStateSchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('session_state_changed'),
  state: z.enum(['idle', 'running', 'requires_action']),
});

// system/compact_boundary: marca de compactacion del contexto, tras `/compact` o automatica. Laxo: compact_metadata y trigger opcionales.
export const CompactBoundarySchema = z.object({
  type: z.literal('system'),
  subtype: z.literal('compact_boundary'),
  compact_metadata: z
    .object({ trigger: z.string().optional() })
    .passthrough()
    .optional(),
});

// control_request{can_use_tool}: peticion de permiso (CLI -> Mage).
export const CanUseToolSchema = z.object({
  type: z.literal('control_request'),
  request_id: z.string(),
  request: z
    .object({
      subtype: z.literal('can_use_tool'),
      tool_name: z.string(),
      input: z.record(z.string(), z.unknown()),
      tool_use_id: z.string(),
      description: z.string().nullish(),
      // Marca las peticiones que esperan una respuesta humana y no un permiso (medido en AskUserQuestion). Opcional.
      requires_user_interaction: z.boolean().optional(),
      // Nombre para humanos que da el CLI; ausente o null segun la tool.
      display_name: z.string().nullish(),
      // Por qué pregunta el CLI (medido en 2.1.337): tipo (`rule`, `mode`, `hook`, `classifier`, `safetyCheck`,
      // `workingDir`, `subcommandResults`…), fuente de la regla (`flagSettings`, `userSettings`…) y texto libre.
      // Solo se ENSEÑA: el contrato del CLI prohíbe a un host contestar nada por estos campos. Un valor de otra forma
      // se ignora sin tumbar la petición.
      decision_reason_type: z.string().optional().catch(undefined),
      decision_reason_rule_source: z.string().optional().catch(undefined),
      decision_reason: z.string().optional().catch(undefined),
    })
    .passthrough(),
});

// control_cancel_request: cancela un permiso aun abierto.
export const CancelSchema = z.object({
  type: z.literal('control_cancel_request'),
  request_id: z.string(),
});

// Bloque tool_result dentro del content de un mensaje `user` (resultado de ejecutar una tool).
// `content` puede ser string (la mayoria de tools de texto) o array de bloques (imagenes/MCP).
export const ToolResultBlockSchema = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: z.union([z.string(), z.array(z.unknown())]),
  is_error: z.boolean().optional(),
});

// Mensaje `user` de STDOUT: puede ser eco de tool_result(s) o un user normal. Validamos flojo (el
// content es variable) y filtramos los bloques tool_result en normalize.ts de forma defensiva.
export const ToolResultUserSchema = z.object({
  type: z.literal('user'),
  message: z
    .object({
      role: z.literal('user'),
      content: z.union([z.string(), z.array(z.unknown())]),
    })
    .passthrough(),
});

// control_response del control_request `get_context_usage`, medido en vivo contra el CLI 2.1.220 (la respuesta real
// trae ademas `autocompactSource`). Se validan solo los campos que Mage usa; el resto (`gridRows`, colores de la TUI,
// `memoryFiles`, `mcpTools`) se ignora. `passthrough` en las categorias: un campo nuevo no debe invalidar la respuesta.
export const ContextUsageSchema = z.object({
  totalTokens: z.number(),
  // La ventana de COMPACTADO, no la del modelo: con `CLAUDE_CODE_AUTO_COMPACT_WINDOW=400000` baja a 400k (medido, 2.1.337).
  maxTokens: z.number(),
  percentage: z.number(),
  // De dónde sale `maxTokens`: `model-default`, `env`, `settings`, `server`… (medido, 2.1.337; no documentado).
  autocompactSource: z.string().optional().catch(undefined),
  model: z.string().optional().catch(undefined),
  categories: z.array(
    z
      .object({
        name: z.string(),
        tokens: z.number(),
        isDeferred: z.boolean().optional(),
      })
      .passthrough(),
  ),
});

// `rate_limit_event` del stream. Laxo como el resto de la frontera: solo se exige el tipo de lo que se consume y un
// campo con otra forma deja su ventana fuera sin tumbar el turno. `unifiedWindows` no esta en la documentacion
// publicada del protocolo: se descubrio midiendo y ahi vive el `utilization` (ver normalize.ts).
const RateLimitWindowSchema = z
  .object({
    utilization: z.number().nullish(),
    resetsAt: z.number().nullish(),
  })
  .passthrough();

export const RateLimitEventSchema = z
  .object({
    rate_limit_info: z
      .object({
        status: z.string().nullish(),
        rateLimitType: z.string().nullish(),
        resetsAt: z.number().nullish(),
        unifiedWindows: z
          .object({
            five_hour: RateLimitWindowSchema.nullish(),
            seven_day: RateLimitWindowSchema.nullish(),
          })
          .passthrough()
          .nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

// control_request `hook_callback`: el CLI avisa de que un hook registrado por Mage ha disparado (medido en 2.1.220).
// `input` varia por evento (session_id, cwd, prompt, last_assistant_message, message…): solo se exige
// `hook_event_name`. El CLI espera una respuesta; si no llega, la sesion se bloquea hasta el timeout declarado.
export const HookCallbackSchema = z.object({
  type: z.literal('control_request'),
  request_id: z.string(),
  request: z.object({
    subtype: z.literal('hook_callback'),
    callback_id: z.string(),
    input: z
      .object({
        hook_event_name: z.string(),
        message: z.string().optional(),
        tool_name: z.string().optional(),
      })
      .passthrough(),
  }),
});

// Respuesta del control_request `initialize`: trae los comandos «/» reales con descripcion (el `system/init` solo da
// los nombres) y los subagentes declarados; el resto (output_style…) se ignora. `.catch([])` en los dos arrays evita
// que un campo nuevo o con forma rara tumbe el catalogo entero.
export const InitializeResponseSchema = z.object({
  commands: z
    .array(
      z
        .object({
          name: z.string(),
          description: z.string().optional(),
          argumentHint: z.string().optional(),
          // No documentado en el esquema del SDK pero presente en la respuesta real: validacion laxa.
          aliases: z.array(z.string()).optional(),
        })
        .passthrough(),
    )
    .catch([]),
  agents: z
    .array(
      z
        .object({
          name: z.string(),
          description: z.string().optional(),
          model: z.string().nullish(),
        })
        .passthrough(),
    )
    .catch([]),
  // Modo de permiso en el que esta la sesion (`default` sin `--permission-mode`, o el de la cuenta; medido en 2.1.283).
  // Llega antes de cualquier turno: es lo que adopta una pestaña nueva.
  current_permission_mode: z.string().optional().catch(undefined),
  // Catalogo de modelos de la cuenta (medido en 2.1.283: `value`, `displayName`, `description`, `resolvedModel`,
  // `supportsEffort`…, sin `disabled`). Tolerante como los demas.
  models: z
    .array(z.object({ value: z.string().min(1), displayName: z.string().optional() }).passthrough())
    .catch([]),
});

// result: terminador autoritativo del turno.
export const ResultSchema = z.object({
  type: z.literal('result'),
  subtype: z.string(),
  is_error: z.boolean().optional(),
  // Por qué acabó el turno (medido en 2.1.333: `completed`, y `aborted_streaming` cuando el usuario lo paró). Un valor
  // ausente, no textual o que no se conoce se lee como «sin dato»: no rompe el `result`.
  terminal_reason: z.string().optional().catch(undefined),
  num_turns: z.number().nullish(),
  // Id de la conversación del `result`; tras `/clear` ya es el nuevo (medido en 2.1.319).
  session_id: z.string().min(1).optional().catch(undefined),
  // Medido con claude 2.1.292 y ANTHROPIC_API_KEY contra el servidor local del spike de uso API.
  usage: z.object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    cache_creation_input_tokens: z.number().int().nonnegative().optional(),
    cache_read_input_tokens: z.number().int().nonnegative().optional(),
    output_tokens_details: z.object({ thinking_tokens: z.number().int().nonnegative().optional() }).passthrough().optional(),
    // Desglose por TTL de la caché que pidió el CLI (medido en 2.1.314, sin cambios en 2.1.318).
    cache_creation: z.object({
      ephemeral_1h_input_tokens: z.number().int().nonnegative().optional(),
      ephemeral_5m_input_tokens: z.number().int().nonnegative().optional(),
    }).passthrough().optional(),
  }).passthrough().optional(),
  total_cost_usd: z.union([z.number().nonnegative(), z.string()]).optional(),
});

// Comando local del CLI (`/rename`, `/context`, `/mcp`…, medido en 2.1.284): no hay deltas; llega un `assistant` con
// `message.model: "<synthetic>"`, el texto en `content` y `local_command_run: {command, args}`. Tolerante: es render.
export const LocalCommandRunSchema = z
  .object({ command: z.string().catch(''), args: z.string().catch('') })
  .passthrough()
  .catch({ command: '', args: '' });

// `conversation_reset` (`/clear`, medido en 2.1.284 con `spike/engine-spike.mjs --clear`): `{type, new_conversation_id,
// trigger: "clear", user_message_uuid, timestamp, uuid, session_id}` con `session_id` aun el viejo; despues llegan un
// `system/init` y un `result` con el id nuevo y el CLI escribe otro `.jsonl`. Estricto en el id: sin el, Mage seguiria
// leyendo la transcripcion vieja.
export const ConversationResetSchema = z
  .object({ type: z.literal('conversation_reset'), new_conversation_id: z.string().min(1) })
  .passthrough();

// `command_lifecycle` (medido en 2.1.311 con servidor falso): un mensaje de usuario con `uuid` escrito durante un turno
// produce `queued`, luego `started` (antes del `result` si se absorbio, despues si abrio turno propio) y `completed`;
// `cancelled` si se retiro. Un `state` nuevo se ignora.
export const CommandLifecycleSchema = z
  .object({ type: z.literal('command_lifecycle'), command_uuid: z.string().min(1), state: z.string() })
  .passthrough();

export type InitEvent = z.infer<typeof InitSchema>;
export type CanUseToolEvent = z.infer<typeof CanUseToolSchema>;
export type ResultEvent = z.infer<typeof ResultSchema>;

// system/background_tasks_changed: la lista entera de tareas vivas en segundo plano cada vez que cambia (medido en
// 2.1.319). Una entrada sin `task_id` se descarta y no tumba la lista.
const BackgroundTaskEntrySchema = z
  .object({
    task_id: z.string().min(1),
    task_type: z.string().catch(''),
    subagent_type: z.string().optional().catch(undefined),
    description: z.string().catch(''),
  })
  .passthrough()
  .nullable()
  .catch(null);

export const BackgroundTasksChangedSchema = z
  .object({ tasks: z.array(BackgroundTaskEntrySchema).catch([]) })
  .passthrough();
