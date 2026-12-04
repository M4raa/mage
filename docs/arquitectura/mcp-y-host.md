# MCP de Mage, host local y coordinación de sesiones

Tres piezas de `main` que se apoyan una en otra. La **coordinación** (`src/main/coordination/`) es la dueña de las sesiones vivas: da a cada evento su conversación y su secuencia, lleva la cola de mensajes y las peticiones que esperan al usuario, y orquesta el rebobinado. El **host local** (`src/main/host/`) abre esa misma coordinación a clientes que no son la ventana (la terminal `mage`, el relevo `mage mcp`, el widget) por un socket privado con JSON-RPC. El **servidor MCP de Mage** (`src/main/mcpServer/`) viaja por un túnel de ese host y da al agente herramientas para crear y gobernar sesiones delegadas y, si hay navegador, para manejarlo.

Los motores de cada proveedor y el modelo común de eventos están en [motor.md](motor.md); el navegador integrado que usan las herramientas `mage_browser_*`, en [artifacts-y-navegador.md](artifacts-y-navegador.md); las tareas programadas, que también crean sesiones, en [tareas.md](tareas.md).

## Piezas

Coordinación:
- `src/main/coordination/sessionCoordinator.ts` — único propietario de las sesiones vivas: secuencia de eventos, instantánea, cola, peticiones pendientes, segundo plano, suscriptores.
- `src/main/coordination/sessionIpc.ts` y `sessionAccess.ts` — canales IPC de sesiones: validan la entrada con Zod y comprueban que quien manda es el dueño de la sesión o la ventana principal.
- `src/main/coordination/rewindCoordinator.ts`, `rewindPoints.ts`, `rewindInput.ts` — rebobinar, reintentar y divergir con las operaciones nativas de cada CLI.
- `src/main/coordination/keepAlivePolicy.ts` y `keepAliveRun.ts` — mantener caliente la caché de Claude (decisión pura y estado de un mantenimiento en vuelo).
- `src/main/coordination/resumeOnReset.ts` y `resumePlan.ts` — «Continuar al restablecerse».
- `src/main/coordination/sessionTitles.ts` — título generado tras el primer turno y renombrado de una conversación viva.
- `src/main/coordination/conversationPrefsIpc.ts` — preferencias por conversación (modelo, esfuerzo, modo, reglas) por IPC.

Host local:
- `src/main/host/hostServer.ts`, `hostEndpoint.ts`, `hostToken.ts`, `hostBootstrap.ts` — socket privado, ficheros de token/dirección/modo y arranque.
- `src/main/host/hostConnection.ts` — una conexión: `hello`, acceso, despacho de métodos, suscripciones, túnel MCP.
- `src/main/host/hostProtocol.ts` — protocolo (versión, códigos de error, esquemas Zod de cada método).
- `src/main/host/hostAccess.ts` — qué deja hacer cada credencial; `hostClients.ts` y `hostPairing.ts` — clientes emparejados y su diálogo.
- `src/main/host/hostControl.ts` — crear sesión con la frontera de confianza de main, cambiar opciones, listar proyectos y cuentas.
- `src/main/host/hostStop.ts`, `hostOwnership.ts`, `adoptableSessions.ts`, `windowAttachments.ts`, `mcpCallers.ts`, `cliRelay.ts`, `ndjsonFramer.ts`, `hostErrors.ts`.

Servidor MCP:
- `src/main/mcpServer/server.ts` — registra las herramientas y las instrucciones del servidor; `handlers.ts` — la lógica de cada herramienta; `schemas.ts` — esquemas estrictos de entrada y salida.
- `src/main/mcpServer/mcpConnector.ts` y `tunnelTransport.ts` — un servidor MCP por conexión `mcp` del host, sobre el túnel.
- `src/main/mcpServer/hostSessionsPort.ts` — el puerto real: ata cada operación a la sesión que llama; `sessionsPort.ts` — su contrato.
- `src/main/mcpServer/delegationLog.ts`, `pendingLaunches.ts`, `delegatedCloser.ts`, `delegatedSettings.ts`, `launchCard.ts`, `launchCardIpc.ts`, `sessionSettingsRegistry.ts`, `delegation.ts`, `scope.ts`, `idempotencyStore.ts`, `accountUsage.ts`, `resultPage.ts`, `errors.ts`.
- `src/main/mcpServer/browserTools.ts` y `browserSchemas.ts` — las siete herramientas `mage_browser_*`.
- `src/main/mcpServer/registration.ts`, `registrationService.ts`, `registrationStatus.ts` — cómo se lanza `mage mcp` y cómo se registra en la config de cada CLI.

## Cómo funciona

### Una sesión viva y sus clientes
1. Crear una sesión pasa por `SessionCoordinator.create`, que registra la sesión **antes** de arrancar el motor: un evento emitido durante el arranque ya lleva su secuencia.
2. Cada evento del motor sale con su identidad de conversación, su estado y un `seq` monótono (continúa el último guardado de esa conversación, también entre sesiones de la misma). Se entrega a todos los clientes suscritos: el renderer que la creó es uno más; el host suma los suyos con `subscribe`.
3. `subscribe` devuelve la instantánea y registra el sumidero en el mismo paso síncrono: todo lo posterior a `snapshot.lastSeq` llega como evento, sin huecos ni repeticiones.
4. Un envío (`send`) decide en un solo paso si va al motor o espera en la cola; al acabar el turno sale el primero de la cola. El mismo `commandId` devuelve el mismo recibo (se recuerdan los últimos 100 por sesión).
5. Una petición que espera al usuario (permiso, pregunta, elicitation) se contesta **una vez**: la respuesta aceptada sale de pendientes antes de llegar al motor, así que una segunda (otro cliente, doble clic) se rechaza sin tocarlo. Antes de anunciarla, main aplica las respuestas automáticas (fuera del proyecto, «Permitir siempre», preguntar).
6. Cerrar la pestaña de una sesión con trabajo en vuelo no la corta: pasa a segundo plano, descarta su cola y caduca a los 7 días si nadie la reclama. Sin trabajo, se para.

### El host local
```
cliente (mage, mage mcp, widget) ──socket/pipe──▶ HostConnection ──▶ SessionCoordinator
                                         │                         └▶ HostControl (crear, opciones, cuentas)
                                         └──túnel mcp.message──▶ servidor MCP de Mage (uno por conexión)
```
1. `startLocalHost` genera un token nuevo (32 bytes aleatorios), calcula el endpoint (named pipe en Windows; socket Unix en Linux y macOS) y escribe `host-token`, `host-endpoint` y `host-mode` en `<userData>/run/`.
2. Cada línea es un mensaje JSON-RPC (NDJSON). Lo primero debe ser `hello` con el token y la versión del protocolo; antes se admite como mucho un `host.challenge` (el cliente verifica al host sin enviarle el token). Todo se valida con Zod antes de tocar el coordinador.
3. El `hello` decide el **acceso** (`accessFor`): `full` si el cliente presenta el token de un cliente emparejado; `tunnel` si es un cliente `mcp` con la credencial `MAGE_MCP_CALLER` de una sesión viva; `read` en cualquier otro caso. Cada método tiene su clase (`read`, `tunnel`, `write`) y la conexión rechaza con «no emparejado» lo que su acceso no cubre.
4. Emparejar: `host.pair` abre un diálogo en la ventana; si el usuario autoriza, esa conexión pasa a `full` y recibe un token de cliente **una sola vez** (en disco solo queda su SHA-256, en `host-clients.json`). Revocar el cliente desde Ajustes corta sus conexiones abiertas.
5. `mage stop` pasa por `decideStop`: con ventana abierta siempre rechaza; sin ventana y con trabajo activo rechaza y lista las sesiones, salvo `force`.

### El servidor MCP de Mage
1. Un cliente `mcp` con acceso `tunnel` o `full` abre el túnel: `HostConnection` pide al `McpConnector` un servidor para esa conexión. Lo que el cliente manda por `mcp.message` entra en `TunnelTransport.receive`; lo que el servidor responde sale por la notificación `mcp.message`.
2. `bindingFor` resuelve la credencial `MAGE_MCP_CALLER` a una sesión viva y construye su puerto (`HostSessionsPort`) y su alcance (cadena de creadoras, cuentas conocidas). Sin sesión de Mage detrás se usa `ExternalSessionsPort`, que rechaza todo con `mage_external_caller`.
3. `startMageMcpServer` registra las diez herramientas de sesiones (`mage_list_sessions`, `mage_create_session`, `mage_get_status`, `mage_read_result`, `mage_send`, `mage_cancel`, `mage_ask_creator`, `mage_close_session`, `mage_get_usage`, `mage_set_resume_on_reset`) y, solo si hay navegador detrás, las siete `mage_browser_*`. La versión del contrato (`MAGE_MCP_CONTRACT_VERSION`, hoy 4) anota qué añadió cada versión.
4. Cada herramienta valida entrada con un esquema `.strict()`, comprueba el alcance, ejecuta por el puerto y valida la **salida** contra su esquema. `safeToolResult` solo deja pasar al agente el texto de un `MagePolicyError`; cualquier otro error se convierte en `invalid_result`.

### Crear una sesión delegada (`mage_create_session`)
1. `handlers` › `create` valida alcance y cuenta, resuelve el destino (`resolveCreationTarget`: proyecto por igualdad exacta de ruta, cuenta pedida o la de la creadora) y calcula la cadena de creadoras con `validateDelegation` (profundidad por defecto 3, máximo 5; los ciclos se rechazan).
2. La ejecución va envuelta en el almacén de idempotencia (clave: ámbito + herramienta + `requestId`; huella canónica del contenido). Repetir el `requestId` con el mismo contenido devuelve el mismo resultado; con otro contenido, `idempotency_conflict`.
3. `HostSessionsPort` › `createSession` resuelve modelo, esfuerzo y modo con `resolveDelegatedSettings` y decide con `needsLaunchCard` si el usuario debe confirmar: solo cuando faltan modelo o esfuerzo **y** la creadora trabaja con el usuario delante (no es una tarea programada, ni una delegada, ni Ultracode).
4. Sin tarjeta, `start` lanza por el camino de siempre (`resolveHostLaunchParams` con la frontera de confianza), espera el `conversationId` (hasta 15 s; Codex y agy lo dicen en su `session_init`), anota la delegación en el índice, empieza a seguirla en el `DelegationLog` y le manda el prompt.
5. Con tarjeta, `holdForLaunch` deja la sesión **pendiente, sin CLI**, en `PendingLaunches`, y anuncia `delegation_launch` a la creadora. El usuario elige modelo y esfuerzo (o descarta) por el IPC de `launchCardIpc`; al lanzar corre el mismo `start`; al descartar la creadora recibe un resultado «el usuario no lanzó la sesión».
6. Al acabar cada turno de la delegada, el `DelegationLog` entrega su respuesta a la creadora **como mensaje** (a la cola si está trabajando; si no, abre turno), de modo que continúa sola. `DelegatedCloser` la cierra 5 minutos después de entregar el resultado, salvo `onDone: "keepAlive"`; un `mage_send` posterior a una cerrada la reabre con `--resume`.
7. `mage_ask_creator` va en sentido contrario: la delegada pregunta a su creadora, resuelve al registrar y la respuesta llega como su siguiente mensaje.
8. `detached: true` crea una conversación normal: sin «Encargada por», sin resultado para la creadora, sin cierre programado. Solo conserva la cadena de creadoras para el tope de profundidad.

### Rebobinar, reintentar y divergir
`RewindCoordinator.plan` calcula lo que se descartaría y por qué no se puede (en este orden: proveedor no soportado, segundo plano, hilo «legacy» de Codex, turno en marcha al divergir, sin id nativo). `apply` ejecuta: devolver la cola a borradores, parar el turno y esperar reposo (10 s), restaurar ficheros (solo Claude, opcional), rebobinar la conversación con la operación nativa, anunciar `conversation_rewound` y, en «reintentar», reenviar el mensaje. `diverge` no toca la conversación original: Claude abre una sesión nueva desde la hoja del fork y Codex hace `thread/fork`.

## Invariantes y trampas

**Servidor MCP**
- `server` › `SESSIONS_INSTRUCTIONS`: las «instrucciones del servidor» entran siempre en el prompt del modelo aunque las herramientas MCP vayan diferidas tras `ToolSearch`. Medido con un spike contra el CLI real: sin ellas, «lanza dos sesiones nuevas» acababa en subagentes (`Agent`) o en `claude -p` desde la consola aun con el MCP de Mage cargado. No se quitan por parecer redundantes con las descripciones de las herramientas.
- `registration` › `MAGE_MCP_OFF_NOTICE`: con el MCP de Mage **apagado** el modelo sustituía en silencio las sesiones y el navegador de Mage por subagentes y Playwright; el aviso le dice que no puede y dónde se activa.
- `registration` › `mageMcpServer`: con el MCP activado, cada sesión de Claude o Codex lo recibe por el mismo camino que los MCP comunes (`--mcp-config` / `-c mcp_servers.*`), también las privadas y las de cuentas nuevas, sin editar el `.claude.json` ni el `config.toml` de nadie. La credencial de la sesión va en el `env` del servidor, nunca en un fichero ni en la línea de comandos.
- `registration` › `claudeAddArgs`: el nombre del servidor va **antes** de `-e`; `-e` admite varios valores y se tragaría el nombre (medido).
- `registration` › `mageMcpLaunch`: siempre `--user-data-dir`, para que `mage mcp` hable con el host de este perfil, también en desarrollo. En AppImage se registra el propio `.AppImage` con `--cli`, porque su ejecutable se monta en una ruta temporal distinta en cada arranque.
- `registration` › `MAGE_READ_ONLY_TOOLS`: las herramientas que solo leen (y `mage_set_resume_on_reset`, que solo actúa sobre la sesión que llama) no piden permiso; crear, mandar, cancelar, navegar, pulsar y escribir siguen preguntando.
- `registrationStatus` › `claudeConfigHasMageServer`: devuelve `false` ante un JSON inválido sin lanzar. Es una excepción deliberada a «nada de `catch` silencioso»: el fichero es del CLI y Mage solo informa.
- `errors` › `MagePolicyError`: **únicos** errores cuyo mensaje cruza la frontera hacia el agente. Cualquier otro (incluido un fallo de Zod de salida) se sustituye por un texto genérico para no filtrar valores internos. `MageValidationError` marca un rechazo previo a crear nada: el `requestId` no se gasta y se puede reintentar.
- `schemas` › `diagnostic`: en Zod 4 el `error` del tipo no cubre sus checks (`.min`, `.int`…); cada check recibe también el suyo. Solo hay diagnóstico con el valor recibido en campos escalares, nunca objetos, prompts ni textos.
- `schemas` › `createInputSchema`: `onDone` con `detached: true` se rechaza (no hay creadora a la que entregar resultado). El `requestId` es cualquier texto no vacío de hasta 128 caracteres, porque los modelos no siempre mandan un UUID.
- `schemas` › `setResumeOnResetInputSchema`: sin id de sesión a propósito. Actúa **siempre** sobre quien llama.
- `idempotencyStore` › `MemoryIdempotencyStore`: no expulsa nunca una operación todavía en vuelo; si todas lo están, lanza `idempotency_capacity`. Expulsar una entrada resuelta elimina su garantía de idempotencia. El efecto arranca en una microtarea posterior a insertar la promesa, así que un efecto que lance síncronamente tampoco deja pasar un duplicado.
- `delegation` › `delegateChainOf`: una sesión `detached` guarda su cadena solo para el tope de profundidad, pero no cuenta como delegada (`createdBy` nulo); por eso no recibe tarjeta «Lanzar» ni se considera sesión delegada.
- `launchCard` › `needsLaunchCard`: lo que se sabe de la creadora lo da main (índice, cadena, ajustes de arranque), nunca lo que diga el agente. Con creadora desconocida (host desde la terminal) no hay a quién enseñar la tarjeta.
- `delegatedSettings` › `resolveDelegatedSettings`: la delegada hereda modelo, esfuerzo y modo de la creadora **según lo que main sabe de ella**. Un modo pedido solo puede ser igual o más restrictivo (escala común 1 Plan … 5 Omitir permisos). Una creadora de modo desconocido cuenta como Manual; un perfil de Codex válido pero desconocido, si se **pide**, cuenta como el más permisivo. Entre proveedores, modelo y esfuerzo son los del destino y el modo se traduce al equivalente o a uno más restrictivo. Solo Claude y Codex delegan.
- `hostSessionsPort` › `send`: una pregunta de coordinación (`AskUserQuestion`) la puede contestar la creadora; una elicitation o un permiso **no**: se rechazan con `elicitation_requires_user` / `permission_requires_user`. Una pregunta de coordinación no da a la creadora poder para aprobar lo que es del usuario.
- `hostSessionsPort` › `descendant`: cada puerto solo ve a las descendientes de la llamante; lo creado por otra conversación responde `not_found`, igual que si no existiera.
- `hostSessionsPort` › `holdForLaunch`: la pendiente se apunta en el índice como delegada sin sesión nativa. Si Mage se reinicia antes de lanzarla, `parked`/`leftover` la contestan como `interrupted` y **nada la arranca**. La entrada del índice de una pendiente ya lanzada se queda (unos cien bytes).
- `hostSessionsPort` › `setCodexMode`: el modo de Codex no va en el arranque; se fija tras lanzar y antes del primer mensaje. El de Claude va como flag de arranque (`launchRequestOf`).
- `delegationLog` › `deliverResult`: si la creadora ya leyó el último mensaje con `mage_read_result`, no se le entrega además el aviso de fin de turno (le abría un turno de más). Una delegada que espera la respuesta de su creadora no cuenta como terminada y no se cierra.
- `delegationLog` › `closeFromWindow`/`watchCount`: el registro sigue a cada delegada con una suscripción más del coordinador; cerrar la ventana de la delegada descuenta esa suscripción para que el propio registro no la deje viva. Mismo patrón en `hostOwnership`.
- `delegationLog` › `evictOldest`: tope de 200 delegaciones y 500 mensajes por sesión; solo se expulsan cerradas, así que con todas abiertas el registro crece hasta que cierren.
- `delegatedCloser`: existe porque una delegada terminada se quedaba viva horas y, si su proceso moría, Mage lo relanzaba; con muchas seguidas se agotaba la memoria del equipo. Una sesión que se cierra sola se excluye del mantenimiento de caché.
- `sessionSettingsRegistry` › `observe`: `/clear` abre otra conversación en el mismo proceso con otro id; lo sabido de la sesión se copia al id nuevo. Las entradas no se borran al cerrar (decenas de bytes por sesión y arranque).
- `tunnelTransport` › `receive`: un mensaje MCP inválido se avisa **sin su contenido**, que puede traer secretos.
- `accountUsage`: una cuenta que falla al leerse sale con su error acotado y sin ventanas, sin tumbar a las demás; solo las suscripciones de Claude y Codex tienen ventanas.
- `browserTools` › `toPolicyError`: los mensajes del navegador son nuestros (castellano, con el valor) y pueden cruzar al agente; las herramientas solo se registran con una sesión de Mage detrás y el puerto ya viene atado a **su** navegador, así que el agente nunca elige la sesión.

**Host local**
- `hostServer` › cabecera: el transporte es privado (pipe; socket Unix 0600 en directorio 0700) pero la autenticación real es el token, rotado en cada arranque. **Límite declarado (Windows):** Node no deja fijar el DACL de un named pipe; el de libuv deja que otro usuario local pueda abrirlo, y sin el token no puede hacer nada. No se ha probado con un segundo usuario de Windows ni se añade una dependencia nativa para cerrarlo.
- `hostServer` › `closeServer`: los ficheros salen del disco **antes** de cerrar y de forma síncrona; si el proceso acaba sin esperar al callback, ni el token ni el socket sobreviven. Un host que no llega a escuchar tampoco deja nada en disco.
- `hostToken`: el token nunca va a `process.env` (así `scrubAgentEnv` y cualquier hijo no lo ven), ni al renderer, ni a un log. La comparación es en tiempo constante, también con longitudes distintas. El reto `host.challenge` (HMAC-SHA256 del token sobre el nonce del cliente, con prefijo de contexto) cubre a un impostor que ocupó el nombre del pipe y a un token que quedó en disco tras una caída.
- `hostAccess` › cabecera: el token de arranque solo da `read` porque cualquier proceso del usuario puede leer ese fichero. El túnel MCP aplica su propio alcance (cadena de creadoras, profundidad, cuentas); por eso `tunnel` **no** abre los métodos de escritura sueltos, que se lo saltarían. El criterio de `read` es «no cambia nada en Mage ni gasta uso»; la tabla `METHOD_CLASS` obliga a clasificar cada método nuevo (no compila sin su fila). `session.resume` es `read` solo porque busca una sesión viva; si algún día lanzara una cerrada pasaría a `write`.
- `hostAccess` › `findClientByToken`: recorre **todos** los clientes (no corta al encontrar) para que el tiempo no revele la posición.
- `hostErrors` › `BypassPermissionsBlockedError`: un cliente del host corre como el mismo usuario que el agente; si pudiera poner una sesión en «Omitir permisos», un agente que lea el token se saltaría la barrera. `hostControl` › `guardHostCreate`/`guardHostOption` lo impiden en cualquier proveedor (`grantsFullAccess`); solo la ventana activa ese modo. Además, el modo al crear solo vale en Claude. La frontera del MCP es otra: pasa por `resolveHostLaunchParams` con sus propias reglas de herencia.
- `hostErrors` › `PermissionAnswersDisabledError`: contestar permisos desde un cliente del host está apagado salvo que el usuario lo active en Ajustes (`hostPermissionAnswers`, leído en cada llamada). `session.answerPermission` pasa por esa guarda además de exigir acceso `full`; `session.answerElicitation` solo exige `full`.
- `hostControl` › `resolveHostLaunchParams`: la confianza en la carpeta la decide main, nunca `trust.acknowledged` (que solo dice que el cliente enseñó el aviso). La terminal debe indicar modelo; el MCP no (una delegada sin modelo conocido usa el del CLI).
- `hostControl` › `createOnce`: los recibos de `session.create` se recuerdan por `commandId` (los últimos 100) para que un reintento no abra otra sesión.
- `hostConnection` › `HELLO_DEADLINE_MS` y `MAX_BUFFERED_BYTES`: una conexión que no se identifica en 5 s se cierra; más de 8 MiB sin enviar al cliente es un consumidor lento y se corta. Ninguna de las dos puede crecer sin tope.
- `ndjsonFramer`: tope de 1 MiB por línea; al pasarlo avisa (`overflow`) y la conexión se cierra, porque tras un desbordamiento el flujo ya no es de fiar. Concatena todo lo pendiente en cada trozo: con trozos muy pequeños el coste es cuadrático, acotado por el tope.
- `hostConnection` › `decideAccess`: un token de cliente desconocido (revocado, de otro perfil) no es un error; el cliente queda en `read` y puede volver a emparejarse.
- `hostEndpoint` › `MAX_UNIX_SOCKET_PATH_BYTES`: `sun_path` mide 104 bytes en macOS y 108 en Linux e incluye el NUL; 103 cabe en los dos. Se valida con un error claro en vez de dejar que `listen` falle con `EINVAL`. El nombre del endpoint lleva un hash del perfil (en minúsculas en Windows) para que dos perfiles no compartan host y no se revele la ruta.
- `hostClients` › `parseClients` (lectura tolerante): una entrada inválida se descarta (ese cliente tendrá que reemparejarse) y un fichero ilegible cuenta como vacío; las dos cosas se trazan. Fallar hacia «sin clientes» es lo seguro.
- `hostOwnership`: las sesiones del host no tienen ventana que guarde en el índice con qué cuenta y modelo corren; lo hace main en cuanto hay conversación (y de nuevo tras un `/clear`), marcándola como de esa cuenta para que la ventana nunca la abra con otra (facturación). Un fallo de disco no corta la sesión: se traza y la conversación queda sin marca.
- `windowAttachments`: soltar una ventana **nunca** para la sesión, y cerrar en la ventana la pestaña de una sesión del host no la corta si otro cliente (terminal o MCP) la sigue usando.
- `mcpCallers` › `resolve`: las credenciales de sesiones muertas se borran al consultarlas; una por sesión lanzada en esta ejecución, sin más tope.
- `hostProtocol`: versión mayor distinta se rechaza, la menor se tolera en ambos sentidos; los eventos salen con `localized` (1.1) **y** el campo de siempre ya traducido para que un cliente 1.0 siga leyendo. El host no admite adjuntos (una imagen en base64 no cabe en una línea de tamaño razonable) y la terminal solo lanza los proveedores de CLI con cuenta (no agy ni el runtime propio).

**Coordinación**
- `sessionCoordinator` › `BACKGROUND_TTL_MS`: 7 días en segundo plano (decisión del usuario, 2026-09-15); cabe en un `setTimeout` (tope ~24,8 días).
- `sessionCoordinator` › `close`: con trabajo en vuelo la cola se descarta en el **mismo** paso, así que el `result` del turno ya no saca nada.
- `sessionCoordinator` › `answerPermission`: si el motor lanza, la petición no vuelve a pendientes (el CLI ya no la espera) y el error llega a quien contestó.
- `sessionCoordinator` › `interrupt`: un Stop no envía la cola; la vacía antes de interrumpir y devuelve sus mensajes al input.
- `sessionCoordinator` › deducción del estado: solo Claude y el runtime propio dicen su estado (`session_state`); en Codex y agy manda el turno. Marcar `running` tras el `result` del propio directo dejaba la sesión ocupada sin ningún evento por llegar (turno fantasma de 0 tokens).
- `sessionCoordinator` › directos («Enviar ahora»): el id con el que el motor conoce el mensaje es el `commandId` solo si es un UUID (en Claude es el `uuid` del mensaje, en Codex el `clientId`); el turno de tipo review/compact no admite directos. Un directo que no pudo entrar va por la lógica normal de envío.
- `sessionCoordinator` › `automaticAnswerFor`: unas reglas «Permitir siempre» que no se pueden leer no autorizan nada: se pregunta al usuario y queda trazado. La respuesta automática se aplaza una microtarea para que el motor termine de emitir la petición antes de recibirla.
- `sessionCoordinator` › observadores: un sumidero u observador que lanza no corta a los demás ni al motor; queda en el log. La difusión se hace sobre una copia de la lista porque un cliente puede soltarse mientras recibe.
- Keep-alive (`keepAlivePolicy`): un mantenimiento es un turno oculto sin herramientas que refresca la caché de Claude. Intervalo = TTL leído − 60 s (medido; 4 min sin TTL). Solo con pestaña abierta, sesión en reposo, sin cola ni pendientes, contexto grande y sin superar la pausa máxima. Se retira su par del historial con un rewind; si falla, se apaga el mantenimiento de esa sesión. No pasa por `notifyUserMessageSent`: no es un mensaje del usuario y no debe borrar el corte pendiente de un rewind. Viene apagado para cuentas por clave de API.
- `resumeOnReset`/`resumePlan`: solo se reanuda por la ventana de 5 h (con la semanal agotada seguir no serviría, y sin hora de reset no se sabe cuándo; nunca se deduce de un texto). Margen de 2 min sobre la hora del CLI; un reset ya pasado se reanuda a «ahora» + margen. Lo programado vive solo en memoria (se pierde al reiniciar); el booleano vive en la sesión coordinada. Cualquier envío que no sea el propio «continúa» (el usuario o su creadora) cancela lo programado, igual que un `/clear`. Dos `rate_limit` seguidos no duplican la consulta de uso (`evaluating`/`stale`).
- `rewindCoordinator`: nunca toca git, no copia ficheros ni borra burbujas, y no hay camino de vuelta a una rama abandonada. Los pensamientos de la rama descartada se olvidan desde el **final** del fichero de Mage; un fallo ahí, o al releer tras rebobinar, no deshace el rebobinado: se avisa. «Guardar una copia antes» (Codex) hace `thread/fork` del hilo entero y, si falla, no se rebobina. Si el turno no para en 10 s no se cambia nada. La paginación de turnos de Codex tiene tope de 1000 páginas para que un servidor que repita el cursor no deje a main en un bucle.
- `rewindPoints`: resolución pura de la burbuja del renderer al mensaje nativo. En Claude, mensajes reales de usuario de la rama activa (no resultados de herramienta, ni meta, ni sidechain); en Codex, por `nativeId` y, si no, por posición con el **mismo** texto; un mensaje que no abre su turno (un directo) no se puede rebobinar porque el corte es por turno.
- `sessionTitles`: una vez por conversación; si falla, se anota y no se reintenta. Un renombrado gana a un título en vuelo. Un comando local (0 turnos) no es el primer turno. Medido en el CLI 2.1.319: `generate_session_title` responde `{ title }`; el esquema es tolerante con lo que añada.
- `sessionIpc`/`sessionAccess`: toda orden sobre una sesión comprueba que quien la manda es su dueño (la ventana que la creó) o la principal; una sesión que la coordinación no sigue se deja pasar para que el coordinador conteste «sesión inexistente», la ausencia idempotente que ya esperan los clientes. Los adjuntos se validan también aquí: el renderer valida por cortesía, esta es la frontera.
- `conversationPrefsIpc`: una cuenta que main no conoce no puede quedar como dueña de una conversación (facturación).

## Cómo se prueba

- Servidor MCP: `src/main/mcpServer/*.test.ts` — esquemas y errores (`schemas`, `server`, `idempotencyStore`), herencia y escala de permisos (`delegatedSettings`, `delegation`, `launchCard`), registro de delegaciones y cierre (`delegationLog`, `delegatedCloser`, `pendingLaunches`), puerto real con dobles (`hostSessionsPort`), registro en los CLI (`registration*`), uso por cuenta y transporte.
- Host: `src/main/host/*.test.ts` — protocolo y conexión con transporte doble (`hostConnection`, `hostProtocol`), acceso y emparejado (`hostAccess`, `hostClients`, `hostPairing`), servidor con sistema de ficheros inyectado (`hostServer`, `hostEndpoint`, `hostToken`), parada, propiedad y adopción de sesiones.
- Coordinación: `src/main/coordination/*.test.ts` — coordinador (cola, pendientes, segundo plano, hooks, keep-alive y rewind en ficheros propios), políticas puras (`keepAlivePolicy`, `resumePlan`), rebobinado (`rewindCoordinator`, `rewindPoints`, `rewindInput`) e IPC.
- `pnpm verify:gui` (`scripts/verify-gui.mjs`): «host local: un cliente externo recibe la misma secuencia que el renderer y un token malo se rechaza», «Host: un cliente sin emparejar solo lee; emparejado y revocado», «Host: con el cliente en inglés, los errores de crear sesión salen en inglés», «host-tab…» (una sesión creada por el host entra como pestaña), «Subsesiones…» y «Delegación: sin modelo ni esfuerzo sale la tarjeta Lanzar y Cancelar la descarta», «Prompt: “Continuar al restablecerse”…», «la burbuja ofrece Reintentar, Divergir y Rebobinar…» y «Ajustes › Mantener la caché de Claude…».
