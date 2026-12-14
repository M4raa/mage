import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { registerBrowserTools, type BrowserToolsPort } from './browserTools';
import { MageToolHandlers, safeToolResult } from './handlers';
import type { HandlerContext } from './handlers';
import { snapshotScope } from './scope';
import type { ConnectionScope } from './scope';
import * as schemas from './schemas';
import type { MageSessionsPort } from './sessionsPort';

// Lo lee el modelo: castellano, como el resto de lo que le llega de Mage.
export const ASK_CREATOR_DESCRIPTION = 'Pregunta a la sesión que te encargó este trabajo (tu creadora). Devuelve en el acto: no esperes la respuesta ni la consultes; termina tu turno ahora. La respuesta te llegará como tu siguiente mensaje. Si tu creadora ya no está abierta, la pregunta pasa al usuario (receipt to_user) y su respuesta te llega igual. Solo funciona en una sesión creada con mage_create_session.';

export const CREATE_SESSION_DESCRIPTION = 'Crea una sesión delegada que trabaja en paralelo y devuelve su conversationId. Por defecto hereda tu modelo, tu esfuerzo y tu modo de permisos. Si eliges otro proveedor (provider), usa el modelo y el esfuerzo por defecto de ese proveedor y el modo equivalente al tuyo o uno más restrictivo. Puedes indicar model, effort y permissionMode; el modo solo puede ser igual o más restrictivo que el tuyo (de más a menos permisivo: bypassPermissions, auto, acceptEdits, default, plan; en Codex :danger-full-access, :workspace, :read-only). Uno más permisivo se rechaza con permission_mode_exceeds_creator. Los permisos de la sesión delegada los aprueba el usuario, no tú. Pon en title un nombre corto y distinto para cada sesión (lo ve el usuario en la barra lateral). Si no pasas model y effort y trabajas con el usuario delante, la sesión no arranca todavía: devuelve state awaiting_launch y el usuario confirma modelo y esfuerzo en una tarjeta de tu conversación; al lanzarla te llegará su resultado como siempre, y si la descarta te llegará que no se lanzó. Con resumeOnReset: true (solo Claude por suscripción) la sesión sigue sola si choca con la ventana de 5 h: cuando se restablece le llega «continúa»; si el límite es el semanal, no se reanuda. Por defecto una sesión creada se cierra 5 minutos después de entregar su resultado; pasa onDone: "keepAlive" si vas a seguir trabajando con ella, y usa mage_close_session para cerrarla antes. Un mage_send posterior reabre una cerrada. Con detached: true abre en cambio una conversación normal e independiente, no una subsesión: el usuario la ve como una pestaña más, sin «Encargada por»; no te llega su resultado, no se cierra sola, no sale en mage_list_sessions y no la puedes leer, escribir ni cerrar después. Devuelve su conversationId y no admite onDone; al lanzarse, su pestaña se abre en Mage. Con project (el id o el nombre exacto del proyecto, sin distinguir mayúsculas) la sesión queda en ese proyecto; un nombre que no existe o que comparten varios se rechaza con unknown_project. Sin project, una sesión normal queda en el proyecto de tu conversación, y una detached en el proyecto cuya carpeta contiene su cwd o, si no hay, en el tuyo. La respuesta dice en qué proyecto quedó (project: { id, name } o null).';

// Lo que el modelo lee SIEMPRE (las «instrucciones del servidor» entran en el prompt aunque las herramientas MCP
// vayan diferidas tras ToolSearch). Medido con spike/mage-sessions-e2e.mjs: sin esto, «lanza dos sesiones nuevas» acababa
// en subagentes (Agent) o en `claude -p` desde la consola, aun con el MCP de Mage cargado.
export const SESSIONS_INSTRUCTIONS = [
  'Esta conversación corre dentro de Mage.',
  'Cuando el usuario pida sesiones, conversaciones o chats NUEVOS (o «subsesiones»), créalos con mage_create_session: cada uno es una conversación independiente que el usuario ve como pestaña en Mage. Dale a cada una un title corto y distinto. Para eso no uses subagentes (Agent/Task) ni lances el CLI desde la consola (claude -p, codex exec).',
  'Una sesión creada trabaja sola. Cuando acaba un turno, Mage te entrega su respuesta como un mensaje <mage-session-result name="…" id="…">: no consultes en bucle; termina tu turno y sigue cuando llegue (si lanzaste varias, espera a tener todas las que necesitas). Si te pregunta algo con mage_ask_creator, contesta con mage_send. mage_get_status y mage_read_result sirven para mirar una en cualquier momento; mage_cancel para su turno y mage_list_sessions lista las que hay.',
  'Si trabajas sin el usuario (tarea programada, sesión delegada o Ultracode), pasa siempre model y effort en mage_create_session; si no, el usuario verá una tarjeta para confirmarlos antes de que la sesión arranque.',
  'Antes de lanzar trabajo largo mira el uso con mage_get_usage; si una sesión puede chocar con la ventana de 5 h, créala con resumeOnReset: true para que siga sola al restablecerse.',
  'Por defecto una sesión creada se cierra 5 minutos después de entregar su resultado; pasa onDone: "keepAlive" si vas a seguir trabajando con ella, y usa mage_close_session para cerrarla antes.',
  'Si el usuario pide una conversación independiente (que no dependa de ti ni te devuelva un resultado), créala con mage_create_session y detached: true: se abre como una conversación normal, sin vínculo contigo.',
  'Si el usuario nombra un proyecto de Mage, pásalo en project de mage_create_session (su nombre basta); la respuesta dice en qué proyecto quedó la sesión.',
  'Para activar o quitar «Continuar al restablecerse» en tu propia sesión usa mage_set_resume_on_reset (solo Claude por suscripción).',
].join('\n');

export const BROWSER_INSTRUCTIONS = 'Cuando el usuario hable del navegador de Mage (el navegador integrado o el panel Navegador), usa las herramientas mage_browser_* (navigate, read_dom, click, type, screenshot, back, close): la página se ve en el panel Navegador de esta conversación. No uses otros navegadores (Playwright, Chrome) para eso. Un .html de la carpeta de trabajo de la conversación, del scratchpad o de una carpeta de confianza de Mage se abre directamente con su ruta absoluta: no hace falta servirlo.';

export const LIST_SESSIONS_DESCRIPTION = 'Lista las sesiones de Mage que puedes ver (por defecto, las que siguen activas; includeFinished: true añade las terminadas) con su conversationId, título, proveedor y estado.';
export const GET_STATUS_DESCRIPTION = 'Estado de una sesión creada con mage_create_session: awaiting_launch (espera a que el usuario la lance desde su tarjeta), working, waiting_answer (te ha preguntado algo con mage_ask_creator), permission_pending (espera un permiso del usuario), done o interrupted.';
export const READ_RESULT_DESCRIPTION = 'Lee los mensajes de una sesión (su respuesta incluida). Para leer solo lo nuevo, pasa en afterSeq el nextSeq de la lectura anterior.';
export const SEND_DESCRIPTION = 'Manda otro mensaje a una sesión creada: mode direct entra en el turno en marcha; queue espera a que acabe. Sin turno en marcha los dos abren turno ya (una sesión que Mage cerró se reabre). receipt: queued = en cola, accepted = entregado.';
export const CANCEL_DESCRIPTION = 'Para el turno en marcha de una sesión creada (scope: turn). La sesión sigue existiendo.';
export const CLOSE_SESSION_DESCRIPTION = 'Cierra ya una sesión creada con mage_create_session: para su proceso y la conversación queda en el historial; un mage_send posterior la reabre. Cerrar una ya cerrada no es un error (closed: false).';
export const SET_RESUME_ON_RESET_DESCRIPTION = 'Activa (enabled: true) o quita (enabled: false) «Continuar al restablecerse» en TU propia sesión: es el mismo interruptor del menú «+» de su pestaña. Con él activo, si chocas con la ventana de 5 h, cuando se restablece te llega «continúa»; si el límite es el semanal, no se reanuda. Solo funciona en Claude por suscripción: en otra sesión devuelve un error con el proveedor y la facturación. Actúa siempre sobre la sesión que llama, nunca sobre otra. Devuelve { enabled }.';
export const GET_USAGE_DESCRIPTION = 'Uso de tus cuentas: % de la ventana de 5 h y de la semanal y cuándo se restablece cada una. Úsalo antes de lanzar trabajo largo.';

// El puerto y el alcance de la sesión que llama.
export interface SessionBinding {
  readonly port: MageSessionsPort;
  readonly scope: ConnectionScope;
}

export interface MageMcpServerOptions extends Omit<HandlerContext, 'scope'> {
  readonly scope: ConnectionScope;
  readonly transport: Transport;
  readonly browser?: BrowserToolsPort;
  // La sesión que llama cuando todavía no se podía atar al abrir: se intenta en cada llamada hasta que da un valor y
  // entonces sustituye a `port` y `scope`. agy arranca los MCP de la sesión DURANTE `session/new`, antes de que Mage
  // sepa su conversación.
  readonly binding?: () => SessionBinding | null;
}
export async function startMageMcpServer(options: MageMcpServerOptions): Promise<McpServer> {
  const { browser, binding, ...context } = options;
  const instructions = browser === undefined ? SESSIONS_INSTRUCTIONS : `${SESSIONS_INSTRUCTIONS}\n${BROWSER_INSTRUCTIONS}`;
  const server = new McpServer({ name: 'mage', version: String(schemas.MAGE_MCP_CONTRACT_VERSION) }, { instructions });
  const unbound = new MageToolHandlers({ ...context, scope: snapshotScope(options.scope) });
  let bound: MageToolHandlers | null = null;
  const handlers = (): MageToolHandlers => {
    if (bound !== null || binding === undefined) return bound ?? unbound;
    const session = binding();
    if (session === null) return unbound;
    bound = new MageToolHandlers({ ...context, port: session.port, scope: snapshotScope(session.scope) });
    return bound;
  };
  registerTools(server, handlers);
  // Solo con una sesión de Mage detrás; las demás herramientas no cambian.
  if (browser !== undefined) registerBrowserTools(server, browser);
  await server.connect(options.transport);
  return server;
}
function registerTools(server: McpServer, handlers: () => MageToolHandlers): void {
  server.registerTool('mage_list_sessions', { description: LIST_SESSIONS_DESCRIPTION, inputSchema: schemas.listInputSchema, outputSchema: schemas.listOutputSchema }, (input) => safeToolResult(() => handlers().list(input)));
  server.registerTool('mage_create_session', { description: CREATE_SESSION_DESCRIPTION, inputSchema: schemas.createInputSchema, outputSchema: schemas.createOutputSchema }, (input) => safeToolResult(() => handlers().create(input)));
  server.registerTool('mage_get_status', { description: GET_STATUS_DESCRIPTION, inputSchema: schemas.statusInputSchema, outputSchema: schemas.statusOutputSchema }, (input) => safeToolResult(() => handlers().status(input)));
  server.registerTool('mage_read_result', { description: READ_RESULT_DESCRIPTION, inputSchema: schemas.readInputSchema, outputSchema: schemas.readOutputSchema }, (input) => safeToolResult(() => handlers().read(input)));
  server.registerTool('mage_send', { description: SEND_DESCRIPTION, inputSchema: schemas.sendInputSchema, outputSchema: schemas.sendOutputSchema }, (input) => safeToolResult(() => handlers().send(input)));
  server.registerTool('mage_cancel', { description: CANCEL_DESCRIPTION, inputSchema: schemas.cancelInputSchema, outputSchema: schemas.cancelOutputSchema }, (input) => safeToolResult(() => handlers().cancel(input)));
  server.registerTool('mage_ask_creator', { description: ASK_CREATOR_DESCRIPTION, inputSchema: schemas.askCreatorInputSchema, outputSchema: schemas.askCreatorOutputSchema }, (input) => safeToolResult(() => handlers().askCreator(input)));
  server.registerTool('mage_close_session', { description: CLOSE_SESSION_DESCRIPTION, inputSchema: schemas.closeInputSchema, outputSchema: schemas.closeOutputSchema }, (input) => safeToolResult(() => handlers().close(input)));
  server.registerTool('mage_get_usage', { description: GET_USAGE_DESCRIPTION, inputSchema: schemas.usageInputSchema, outputSchema: schemas.usageOutputSchema }, (input) => safeToolResult(() => handlers().usage(input)));
  server.registerTool('mage_set_resume_on_reset', { description: SET_RESUME_ON_RESET_DESCRIPTION, inputSchema: schemas.setResumeOnResetInputSchema, outputSchema: schemas.setResumeOnResetOutputSchema }, (input) => safeToolResult(() => handlers().setResumeOnReset(input)));
}
