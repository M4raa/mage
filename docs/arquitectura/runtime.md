# Runtime

El runtime propio de Mage ejecuta los modelos que **no tienen un CLI de fabricante**: los endpoints
OpenAI-compatibles que da de alta el usuario (Ollama, LM Studio, un gateway…), cuyos ids empiezan por
`custom:`. Es un bucle «petición → respuesta en streaming → llamadas a herramientas → permiso → ejecución
→ siguiente vuelta» que vive dentro del proceso `main`, habla Chat Completions y emite los mismos
`MageEvent` que un CLI, de modo que la interfaz no distingue una pestaña del runtime de una de Claude Code.
Nunca atiende a un fabricante con CLI (`claude`, `agy`, `codex`): quién va por dónde lo decide
`createSessionFor`, ver [motor.md](motor.md).

## Piezas

Bucle y sesión
- `src/main/runtime/agentLoop.ts` — `runTurn`: un turno completo (vueltas, validación, permiso, ejecución). No conoce `MageEvent` ni la sesión: emite `LoopEvent` y deja el historial al día.
- `src/main/runtime/runtimeSession.ts` — `RuntimeSession`, implementación de `ManagedSession`: historial, cola de mensajes, `AbortController` del turno, permisos pendientes, `/clear`, `/compact`, `/rename`, compactación y uso de contexto.
- `src/main/runtime/loopToMageEvents.ts` — traduce `LoopEvent` a `MageEvent` (puro).
- `src/main/runtime/runtimeFactory.ts` — `buildRuntimeSession`: monta una sesión a partir de `RuntimeEnv` (ajustes, bóveda, red, disco, procesos). `index.ts` solo cablea.

Red y modelo
- `src/main/runtime/chatClient.ts` — `HttpChatClient`: `fetch` en streaming, tiempo de inactividad, clasificación de errores HTTP, saneado de la clave y de la URL.
- `src/main/runtime/openAiStream.ts` — lectura pura del SSE: `SseDecoder`, `ChatStreamParser`, reensamblado de tool calls, `<think>…</think>`.
- `src/main/runtime/chatSchemas.ts` — esquemas Zod tolerantes de lo que devuelve el servidor (chunks y catálogos).
- `src/main/runtime/modelCatalog.ts` — ventana de contexto y soporte de herramientas de cada modelo, con caché.
- `src/main/runtime/runtimeProbe.ts` — «Probar conexión» del formulario de proveedor.
- `src/main/runtime/systemPrompt.ts` — prompt de sistema corto; recorte de las notas del proyecto.
- `src/main/runtime/textToolCalls.ts` — interpreta (y explica al modelo cómo escribir) llamadas a herramienta escritas en el texto.

Contexto
- `src/main/runtime/contextBudget.ts` — estimación de tokens, recalibrado, recorte de salidas antiguas, `context_usage`.
- `src/main/runtime/compaction.ts` — dónde cortar, cómo pedir el resumen y cómo queda el historial compactado.

Permisos
- `src/main/runtime/permissionGate.ts` — `decidePermission` / `createRuntimeGate`: permitir, preguntar o denegar según modo, ruta y comando.
- `src/main/runtime/shellPaths.ts` — palabras POSIX de un comando y expansión acotada de comodines.

Transcripción
- `src/main/runtime/transcriptWriter.ts` — escribe la conversación en JSONL con el formato del CLI de Claude.
- `src/main/runtime/transcriptToMessages.ts` — la reconstruye para reanudar.
- `src/main/runtime/__fixtures__/gateway-session.jsonl` — transcripción antigua de un gateway usada en los tests de reanudación.

Herramientas (`src/main/runtime/tools/`)
- `registry.ts` (`ToolRegistry`), `accessFilter.ts` (`AccessFilteredTools`), `types.ts` (contrato, truncado), `pathGuard.ts` (clasificación dentro/fuera), `readTools.ts` (`Read`, `Glob`, `Grep`), `editTools.ts` (`Write`, `Edit`, `ReadLedger`), `bashTool.ts` (`Bash`), `lineDiff.ts` (diff de líneas para el chat).

MCP (`src/main/runtime/mcp/`)
- `mcpPool.ts` (`McpPool`: los servidores de una sesión), `mcpTools.ts` (herramientas `mcp__servidor__herramienta`), `mcpSdk.ts` (conector real con el SDK oficial, OAuth con la bóveda, callback en loopback), `mcpLogins.ts` (logins OAuth pendientes de toda la app), `elicitationBroker.ts` (peticiones de datos de un servidor al usuario). La configuración de los servidores y la parte «host» están en [mcp-y-host.md](mcp-y-host.md).

## Cómo funciona

```
RuntimeSession.sendUserMessage → cola → drain → runOne
  prepare            espera a los MCP; catálogo del modelo → ContextBudget, ¿herramientas?
  runTurn (agentLoop), por vuelta:
    fit              ContextBudget.fit (recorta) → si no cabe, compactar con el propio modelo
    streamChat       HttpChatClient → SseDecoder → ChatStreamParser → StreamPart
    callsOf          llamadas nativas, o escritas en el texto si el modelo no tiene herramientas
    prepareCall      AccessFilteredTools → ToolRegistry.prepare (valida el JSON; el error vuelve al modelo)
    authorize        createRuntimeGate → allow / ask (tarjeta) / deny
    run              lecturas contiguas en paralelo; el resto, en orden
  LoopEvent → loopToMageEvents → MageEvent (interfaz)   y   TurnRecorder → TranscriptWriter (JSONL)
```

1. **Montaje.** `createSessionFor` llama a `buildRuntimeSession(providerId, base, env)`. Se relee el proveedor de los ajustes, se crean las seis herramientas propias (`Read`, `Glob`, `Grep`, `Write`, `Edit`, `Bash`) con un `ReadLedger` por sesión, el `McpPool` (si hay servidores comunes), el cliente HTTP (la clave se pide a la bóveda en cada petición), la puerta de permisos y el `TranscriptWriter`. Si la sesión se reanuda, el historial sale de la transcripción propia.
2. **Mensajes.** `sendUserMessage` encola; `drain` procesa de uno en uno. Los comandos `/clear` (conversación nueva con otro id, sin gastar nada), `/compact` y `/rename <título>` se atienden localmente y no llegan al modelo. Las imágenes se rechazan (el runtime no las admite; la interfaz las manda como ruta).
3. **Turno.** `runTurn` repite vueltas hasta que el modelo para sin llamadas (`success`), el servidor corta por longitud (`error`), se llega a `MAX_TOOL_ROUNDS` (25, `error`) o se aborta (`interrupted`). Cada vuelta emite `request_started`, deltas, `tool_use`, `tool_result` y, al cerrarse, `round_done` (contabilidad interna: transcripción y recalibrado del presupuesto, no va a la interfaz).
4. **Permiso.** Cada llamada pasa por `RuntimeSession.authorize`: si la puerta dice `ask`, se emite un `permission_request` y la promesa queda pendiente hasta `answerPermission`, `interrupt` o `stop`. «Permitir en esta sesión» se recuerda por herramienta, salvo `Bash`, que se recuerda por comando exacto.
5. **Cierre.** `finishTurn` emite el error si lo hay, el `result` (con uso real del servidor o, si no lo dio, una estimación marcada) y el `context_usage`; avisa una sola vez al cruzar el 80 % del límite útil.

Modos de permiso (`plan`, `default`, `acceptEdits`, `auto`, `bypassPermissions`), sobre lo que la puerta ya haya clasificado como dentro del proyecto:

| modo | lectura | edición | comando (`exec`, también MCP) |
| --- | --- | --- | --- |
| `plan` | permite | deniega | deniega |
| `default` | permite | pregunta | pregunta |
| `acceptEdits` | permite | permite | pregunta |
| `auto` | permite | permite | permite solo la lista blanca, si no pregunta |
| `bypassPermissions` | permite | permite | permite |

Encima de la tabla, una ruta o un comando que **nombran algo fuera del proyecto** preguntan en todos los modos (también en `bypassPermissions`); en `plan` solo se salva la lectura. Un comando de red pregunta marcado como «red» (no se recuerda) en `default`, `acceptEdits` y `auto`; en `bypassPermissions` se ejecuta.

Contexto: `ContextBudget` estima con 4 caracteres por token y se recalibra con el `usage` real de cada vuelta. Si no cabe, recorta las salidas de herramienta antiguas a una línea; si sigue sin caber lanza `ContextOverflowError`, y `RuntimeSession.fit` responde resumiendo lo antiguo con el propio modelo (`compact`) y reintentando. `/compact` hace lo mismo a demanda.

## Invariantes y trampas

**Bucle y sesión**
- Las llamadas de una vuelta se anuncian (`tool_use`) **antes** de emitir `round_done`: el escritor de la transcripción cierra la línea `assistant` en `round_done`, y esa línea tiene que llevar sus `tool_use` y preceder a sus resultados. Reordenarlo rompe la reanudación. (`agentLoop` › `runTurn`)
- El protocolo exige un mensaje `tool` por cada `tool_call`. Por eso, si el turno se aborta o falla, `closeInterrupted` y `closeFailedCalls` dan un resultado a toda llamada pendiente, incluidas las que no llegaron a ejecutarse; si no, la siguiente petición la rechaza el servidor. Como una compactación a mitad de turno acorta el historial en sitio, `closeFailedCalls` no puede guardar el inicio del turno como índice: lo marca con el último mensaje que había al entrar (por identidad) y, si la compactación ya no lo conserva, revisa todo el historial. (`agentLoop` › `runTurn`, `closeFailedCalls`)
- Las lecturas consecutivas van en paralelo con `Promise.allSettled`, y el bucle espera también a las hermanas: ninguna puede emitir su resultado después de cerrar el turno. Edición y comandos van siempre en orden. (`agentLoop` › `runCalls`, `readBatch`)
- Un 400 «el modelo no admite herramientas» (texto medido en Ollama) solo reintenta la vuelta sin `tools` si aún no llegó texto; apaga las herramientas para el resto de la sesión y avisa. Al cambiar a otro modelo que sí las anuncia, `prepare` las reactiva: la degradación no se hereda. (`agentLoop` › `streamRound`; `runtimeSession` › `prepare`)
- `updatedInput` ausente o vacío en una decisión de permiso significa «el input original» (mismo contrato que el CLI de Claude); uno no vacío se revalida entero. (`agentLoop` › `resolveUpdatedInput`)
- El historial se amplía **en sitio**, y una compactación a mitad de turno reescribe su principio. Por eso lo que añadió el turno se calcula buscando el mensaje del usuario **por identidad** (`lastIndexOf`) y no por posición. (`runtimeSession` › `runOne`)
- Un fallo inesperado de un turno (registro, escritor…) no mata la sesión: se loguea, se emite `error` + `result` de error y la sesión vuelve a `idle`. (`runtimeSession` › `runOne`)
- `interrupt` aborta el turno y retira los permisos pendientes (la tarjeta pasa a cancelada), pero **no** vacía la cola; `stop` es idempotente, sí la vacía y cierra los MCP. La espera inicial a los MCP también se corta con Escape. (`runtimeSession` › `interrupt`, `stop`, `untilReadyOrAborted`)
- Cada permiso se contesta una vez: `answerPermission` borra la entrada al leerla; rechaza «permitir siempre» (el runtime solo ofrece «esta sesión») y las peticiones marcadas como fuera del proyecto o de red nunca se recuerdan ni ofrecen alcance. (`runtimeSession` › `answerPermission`, `authorize`)
- El runtime corre en el hilo de `main`: todo es E/S asíncrona y los comandos son procesos hijo. Si alguna vez se mide un bloqueo (`Glob`/`Grep` sobre un árbol enorme), `runTurn` se puede mover a un `utilityProcess` sin cambiar los contratos. (`runtimeSession`)
- El id de modelo es una cadena opaca que da el proveedor (`kev`, `llama3:8b`): ninguna lista cerrada ni patrón de fabricante; solo se exige no vacío, de largo razonable y sin caracteres de control (`providers` › `isAcceptableModelId`, usado en el IPC, el host y el arranque). El modelo se cambia en caliente también en el runtime (`runtimeSession` › `setModel` aplica al turno siguiente y `prepare` recalcula la ventana y las herramientas del nuevo); el chip del prompt abre su menú en todos los proveedores. Medido con el servidor falso anunciando `kev` y `jev` (`scripts/fake-openai-server.test.mjs`, `verify:gui`).
- El modo `auto` no es el sandbox de Codex: es una lista blanca de texto. Se avisa al entrar en él, también al llegar por cambio de modo en caliente. (`runtimeSession` › `setPermissionMode`; `permissionGate`)
- Si el modelo escribe una llamada a herramienta en su texto final teniendo herramientas nativas, **no se ejecuta**; la sesión lo detecta (`<tool_call>`, `[TOOL_REQUEST]`, bloque ```json con `name`/`tool`) y avisa. (`runtimeSession` › `writesCallAsText`)

**Cliente HTTP y stream**
- 300 s sin datos cortan el turno: un modelo grande en CPU puede tardar minutos en dar el primer token. El vigilante encadena la señal del turno y **quita su oyente al terminar**, o la señal acumularía uno por petición. (`chatClient` › `STREAM_IDLE_TIMEOUT_MS`, `IdleWatchdog`)
- La clave nunca sale en un mensaje: se filtra por su **valor** (un 401 puede devolverla en el cuerpo) y la URL se muestra sin usuario, contraseña ni query (`?api-key=…`). (`chatClient` › `filterSecret`, `scrubError`, `redactUrl`)
- Un servidor sin `usage` es normal (Ollama); un `usage` ausente (`null`) no es lo mismo que un uso de cero. Los tokens son enteros: cualquier otra forma se descarta. (`openAiStream` › `parseOpenAiUsage`)
- El uso puede llegar en varios trozos (Gemini) o en uno final con `choices: []` (OpenAI): se toma el último. Las tool calls, el uso y el motivo de parada salen al cerrar la respuesta porque los argumentos llegan troceados. (`openAiStream` › `ChatStreamParser`)
- Haber recibido llamadas implica `tool_calls` aunque el servidor cierre con `stop` o sin motivo (versiones de Ollama): si no, el turno acabaría con la llamada sin ejecutar. (`ChatStreamParser` › `end`)
- Un mismo acumulador vale para OpenAI (argumentos troceados y entrelazados por `index`) y Ollama (cada llamada entera en un trozo); sin `index` se agrupa por `id`, y sin ninguno continúa la última llamada. Una llamada sin nombre se descarta. (`ToolCallAccumulator`)
- El razonamiento llega por `reasoning_content` (DeepSeek, LM Studio), `reasoning` (Ollama, OpenRouter) o **dentro** del contenido entre `<think>` y `</think>` (Qwen, DeepSeek). Solo se trata como pensamiento si la respuesta **empieza** por la etiqueta; las etiquetas pueden llegar partidas, así que se retiene la cola que podría serlo. (`ThinkTagSplitter`)
- Los esquemas son deliberadamente tolerantes (`.passthrough()` y `.catch()`): un campo con otra forma no tira el trozo entero. Se escribieron contra la documentación pública de OpenAI Chat Completions (2026-09), la forma de Ollama `/v1` y seis formas medidas en `spike/runtime-spike.mjs` (2026-09-30, con servidor falso). El campo `index` de las tool calls no se ha medido en Ollama. (`chatSchemas`)

**Llamadas escritas en el texto**
- Solo se interpretan con un modelo **sin** herramientas nativas y solo si nombran una herramienta registrada: un ```json con `name` (un `package.json` citado, un README envenenado) no es una llamada. Un bloque ```json cuenta únicamente si es lo último del mensaje y lo único que trae es la llamada. Formatos: `<tool_call>` (Qwen/Hermes, medido), `[TOOL_REQUEST]` (LM Studio cuando no la parsea) y el bloque ```json. (`textToolCalls`)
- Esos resultados vuelven como **un mensaje de usuario** `<tool_result name="…">`, lo único que su plantilla sabe leer, y los de una misma vuelta van juntos en uno. La transcripción marca la vuelta con `mageTextual` para rehacer lo mismo al reanudar. (`agentLoop` › `textualToolResult`; `transcriptWriter`; `transcriptToMessages`)

**Contexto, compactación y catálogo**
- Se estima sin tokenizador (4 caracteres por token más 4 por mensaje) y se recalibra con un factor por sesión acotado a 0,5–3, para que un `usage` raro no dispare la estimación. Se deja libre una reserva de 1 024 tokens y nunca se manda «a ciegas» para comerse un 400. (`contextBudget`)
- Al recortar, las dos últimas salidas de herramienta no se tocan (son las que el modelo está usando). (`contextBudget` › `trimOldToolOutputs`)
- La compactación corta **siempre justo antes de un mensaje de usuario**, así no separa una llamada de su resultado; conserva lo reciente hasta el 35 % del límite y, si ni el último intercambio cabe, corta en el último mensaje de usuario. Sin al menos dos mensajes de usuario no hay nada que resumir. (`compaction` › `splitForCompaction`)
- Lo antiguo se manda a resumir como **texto plano**, sin herramientas: unos `tool_calls` sueltos sin `tools` en la petición los rechazan algunos servidores. El resultado entra como un par usuario + asistente («Entendido…») para no romper plantillas que exigen alternar roles. (`compaction` › `summaryRequest`, `compactedHistory`)
- Fuentes de la ventana, por prioridad: lo que el usuario fijó en el proveedor; LM Studio (`GET /api/v1/models`: contexto **cargado**, si no el máximo, y `trained_for_tool_use`); Ollama (`POST /api/show`); 8 192 por defecto. Ollama carga menos de lo que declara si no se fija `num_ctx` (4 k con poca VRAM), así que se toma el mínimo entre lo declarado y 4 096 y se avisa. (`modelCatalog`)
- El sondeo es opcional por diseño: un 404, una red caída o un cuerpo que no es JSON significan «no es ese servidor» y se pasa a la fuente siguiente; cualquier otro error sube. La caché es por (proveedor, URL, modelo) con TTL de 5 minutos. (`modelCatalog` › `getJson`, `probe`)
- `supportsTools` desconocido (`null`) significa «mandar `tools` y, si el servidor las rechaza, bajar a solo chat». (`modelCatalog` › `ModelInfo`)

**Probar conexión**
- La clave **nunca** llega del renderer: el esquema es `.strict()` (una petición con un campo `apiKey` se rechaza entera) y la clave solo se lee de la bóveda si la URL que se prueba coincide con la guardada del proveedor; si no, el renderer elegiría adonde viaja la clave, que equivale a leerla. El mensaje de rechazo no cita valores. (`runtimeProbe`)
- Lo primero es si el servidor **ofrece chat**: un POST vacío a `/chat/completions` (`modelCatalog` › `offersChat`, con un tope de 10 s). Un servidor de chat lo rechaza validándolo (4xx con su error, o 200 con `error`) o contesta con `choices`; 404/405 u otra forma es que no lo ofrece, y la prueba lo dice claro («Este servidor no ofrece chat…») sin listar modelos. 5xx, red caída o tiempo agotado dan `null`: no se sabe, y no se concluye que no haya chat.
- Guardar un proveedor nuevo, o cambiar la URL de uno guardado, pregunta lo mismo (`chatOnly`, sin listar modelos). Si no ofrece chat no se guarda y se avisa; volver a guardar con la misma URL es insistir, y entonces se guarda (`settingsActions` › `saveCustomProvider`). El servidor falso de OpenAI contesta 400 a una petición sin `messages` sin contarla como turno, como uno real.

**Permisos**
- Es una heurística sobre el **texto** del comando, no una frontera: un comando puede salir del proyecto sin nombrarlo (un script del proyecto, una variable propia, un programa que escribe donde quiere), y en `bypassPermissions` eso se ejecuta sin preguntar. Por eso el aviso al activar «Omitir permisos» no promete nada fuera del proyecto. La lista de variables que apuntan fuera es la de las conocidas; una variable propia que apunte fuera pasa en `bypassPermissions`. (`permissionGate`)
- En `auto` solo se ejecuta sin preguntar lo que no tiene nada dinámico (variables, sustitución, subexpresiones, bloques, código codificado o evaluado), no nombra nada fuera, no es de red y **cada** trozo (`a && b | c`) empieza por un programa de la lista blanca (lectura, `git` sin red, test y build del proyecto). `pnpm test` o `make` ejecutan código del proyecto, que el propio modelo puede haber escrito en `auto`; se sube con un sandbox real. (`permissionGate` › `isContainedCommand`)
- Las opciones que convierten un programa de lectura en uno que ejecuta o borra (`-exec`, `-delete`, `--pre`…) quedan fuera de la lista blanca. Las opciones globales de git antes del subcomando (`git -C dir push`, `-c k=v pull`) y el programa entre comillas o con `.exe` se reconocen para detectar la red. (`permissionGate` › `FORBIDDEN_FLAGS`, `GIT_NETWORK`)
- Un patrón de `Glob`/`Grep` se clasifica por su **parte fija** (hasta el primer comodín): `../**/*.txt` cuenta como `..`. `~` y cualquier `..` son «fuera». (`permissionGate` › `classifyTarget`, `targetsOf`)
- La clasificación sigue enlaces simbólicos y junctions (`realpath`): `proyecto/h -> ~` deja de contar como dentro. Un destino que aún no existe (lo que va a crear `Write`) se clasifica por su ancestro existente más cercano. Solo «no existe» es `null` en `nodeRealpath`; un fallo de permisos sube y la herramienta lo devuelve al modelo. Un enlace colgante conserva su destino real. (`tools/pathGuard`)
- Las palabras del comando se parten como POSIX (las comillas delimitan segmentos de una palabra) sin evaluar variables ni llaves; `<` y `>` solo separan palabras, de modo que la ruta de una redirección se clasifica como cualquier otro argumento. Los comodines se enumeran de forma acotada: sin `realpath`, sin lectura de directorios, con otra plataforma de enumeración, un patrón no soportado (globstar, clases POSIX), un nombre no decodificable, más de 10 000 entradas leídas o 2 000 candidatos, o cualquier error del sistema de ficheros, el resultado es «desconocido» y **pregunta**: nunca autoriza por omisión. Los rangos de clase se sobreaproximan y los ocultos se incluyen (dotglob). (`shellPaths` › `expandShellWord`, `componentPattern`)
- En win32 se conservan las rutas absolutas y relativas con barra invertida del shell nativo; los nombres POSIX relativos siguen componiendo escapes (`lin\ked` se clasifica como `linked`). Una unidad suelta (`C:`, `C:algo`), `~` y un `cd` sin argumento (va a HOME) cuentan como fuera. (`permissionGate` › `wordReferencesOutside`)
- La clave de «esta sesión» es la herramienta, salvo `Bash`: se recuerda por comando exacto, porque una regla por herramienta le abriría paso a cualquier comando, también a `git push` o `git commit`. (`runtimeSession` › `sessionKeyOf`)
- Las herramientas MCP son de tipo `exec`: preguntan en `default`, `acceptEdits` y `auto` (no tienen comando que juzgar), y se deniegan en `plan`. (`tools/types`; `mcp/mcpTools`)
- El runtime **no admite directorios añadidos**: el cwd es el único dentro y todo lo demás pregunta. (`runtimeFactory` › `sessionTools`, `buildRuntimeSession`)

**Herramientas**
- Se llaman como las del CLI de Claude y aceptan sus campos (`file_path`, `old_string`…) para que la interfaz las pinte igual (iconos, diff, historial). Los modelos pequeños escriben `path` donde el CLI usa `file_path`: se acepta como alias en `Read`, `Write` y `Edit`. (`tools/types`, `readTools`, `editTools`)
- Un error de validación de argumentos vuelve **al modelo** como resultado para que se corrija; no rompe el turno. Tampoco lo rompe un fallo al ejecutar una herramienta. Un nombre MCP duplicado se descarta y nunca pisa a una herramienta propia. (`tools/registry`)
- La salida hacia el modelo se trunca a 8 000 caracteres (60 % cabeza, 40 % cola, con marca en medio): crítico con ventanas de 4 k. (`tools/types` › `truncateOutput`)
- `Write` sobre un fichero **existente** exige que la sesión lo haya leído y que su mtime no haya cambiado desde entonces (`ReadLedger`), como el CLI de Claude: no pisa lo que el usuario cambió tras la última lectura. Lo que escribe la propia sesión cuenta como leído. `Edit` no comprueba el libro: exige que `old_string` exista y sea única (o `replace_all`). En win32 las claves del libro no distinguen mayúsculas. (`tools/editTools`)
- `Edit` casa `old_string` con LF contra un fichero CRLF (lo normal en un modelo en Windows) convirtiendo a CRLF. Tras dos `Edit` fallidos seguidos, el error sugiere reescribir con `Write`. (`tools/editTools` › `matchLineEndings`, `EDIT_FAILS_BEFORE_HINT`)
- `Read` rechaza ficheros de más de 5 MB y binarios (un NUL en los primeros 8 000 bytes), devuelve como mucho 2 000 líneas numeradas y deja apuntado el mtime en el libro. `Glob` y `Grep` topan resultados (200), ficheros (5 000) y tamaño por fichero (1 MB), ignoran `.git` y `node_modules` y son asíncronos: un árbol enorme no bloquea el hilo. (`tools/readTools`)
- La expresión de `Grep` la escribe el modelo y corre en `main`: cada línea se recorta a 2 000 caracteres antes de probarla y cada fichero tiene un tope de 500 ms con `vm` + `timeout`, que corta una expresión catastrófica (`(a+)+$`) en vez de congelar la app (medido en Node 24.16 con un tope de 200 ms: cortó a los 210 ms). Como segunda línea de defensa, un resultado de `Glob`/`Grep` solo vale si cae dentro de la carpeta de búsqueda o del proyecto, aunque la puerta fallara con un patrón `../**` o absoluto. Recorre en Node con topes; si un repo grande lo notara, la alternativa es ripgrep. (`tools/readTools`)
- `Bash` usa la shell que resuelve el ajuste del usuario, con el entorno saneado con `scrubAgentEnv` (ninguna clave del usuario llega al comando, invariante de facturación, ver [sistema.md](sistema.md) y [cuentas.md](cuentas.md)), salida combinada capada a 200 000 caracteres, tiempo por defecto de 120 s (máximo 600 s) y muerte del **árbol** de procesos al abortar. Con la señal ya abortada no se lanza nada. Tras `exit` se esperan 2 s a `close`: un nieto que hereda los pipes (`npm run dev &`) los mantiene abiertos y `close` no llegaría nunca, colgando el turno; por eso se destruyen `stdout`/`stderr` al terminar. `setEncoding` reensambla un carácter UTF-8 partido entre dos trozos. (`tools/bashTool`)
- El diff de `Write`/`Edit` es un Myers sobre las líneas entre el prefijo y el sufijo comunes, con 3 de contexto; por encima de un tamaño límite se emite un único hunk de borrar/añadir. Basta para ficheros de código; para uno enorme se sustituiría por la dependencia `diff`. Un fichero nuevo va sin hunks: el chat pinta el contenido entero. (`tools/lineDiff`, `tools/editTools`)
- Un modelo con una regla de acceso por modelo (Ajustes › Proveedores y modelos) no ve anunciadas las herramientas que no le tocan y, si las llama igual, se le explica por qué. Reglas y modelo se leen **en cada uso**: cambiar de modelo o editar Ajustes aplica al siguiente turno. (`tools/accessFilter`)

**Prompt de sistema**
- Es corto a propósito (menos de 400 tokens sin las notas del proyecto): los modelos pequeños se pierden con prompts largos. Está en inglés porque es donde mejor siguen instrucciones; responden en el idioma del usuario. Nombra la shell de `Bash`, o un modelo escribe bash en PowerShell. (`systemPrompt`)
- Las notas del proyecto son el **primero** que exista de `AGENTS.md`/`CLAUDE.md`, leído una vez al crear la sesión y recortado a unos 1 000 tokens por caracteres (no por tokens: basta para no reventar una ventana de 4 k); la fecha se recalcula en cada turno. (`runtimeFactory` › `readProjectNotes`; `systemPrompt` › `trimProjectNotes`)

**Transcripción y reanudación**
- La conversación se escribe en el **mismo JSONL** que el CLI de Claude (una línea `user` por mensaje, una `assistant` por vuelta con texto, pensamiento y `tool_use`, y una `user` con **un** `tool_result` por llamada), para que el historial, los títulos y el inspector funcionen sin cambios. Vive en `<userData>/runtime/projects/<cwd codificado>/<id>.jsonl`: de Mage, fuera del `projects/` de las cuentas de Claude y de sus junctions. Quien busca una transcripción mira primero la de la cuenta y luego la del runtime. (`transcriptWriter`; `index.ts` › `conversationTranscriptPath`)
- `toolUseResult` lleva el diff de `Write`/`Edit` para pintarlo al reabrir. La compactación se marca con `system/compact_boundary` del CLI (que el renderer pinta) más `mageCompaction` (campo propio: resumen y cola conservada). (`transcriptWriter`)
- Si el disco falla, la conversación **sigue**, pero no podrá reabrirse: se avisa una sola vez por sesión, en el log y en el hilo. (`transcriptWriter` › `write`)
- Al reanudar, un mensaje del asistente que el CLI parte en varias líneas se **funde**; una llamada sin resultado (corte) recibe uno sintético; un `tool` suelto sobra; todo lo anterior a una compactación lo sustituye su resumen con la cola. Lo leído pasa por Zod tolerante: un campo de otra forma se ignora, nunca llega a la petición. La última línea cortada por un cierre a mitad de escritura es lo normal y se avisa, no se silencia. Sin fichero, la conversación empieza vacía con un aviso en el log. (`transcriptToMessages`; `runtimeFactory` › `resumeHistory`)

**MCP**
- Cada servidor se conecta por su cuenta y en paralelo: uno que falla o tarda (tope de conexión de 20 s) no tumba a los demás ni a la sesión. `start()` nunca lanza. El primer turno espera a que conecten, salvo los que piden login. Llamadas con tope de 120 s. (`mcp/mcpPool`)
- Si vence el tope o falla `listTools`, el cliente que llegue tarde se cierra; si no, su proceso viviría hasta salir de Mage. El cierre es idempotente (un `WeakMap` por cliente) y tras `close` no se anuncia ninguna conexión. (`mcp/mcpPool` › `connectOne`, `closeClient`)
- Los servidores son los **comunes** de la sesión (ya filtrados para la familia `local` y sin los desactivados) y sus herramientas se llaman `mcp__<servidor>__<herramienta>`, el mismo nombre que les da el CLI de Claude, truncado a 64 caracteres y con lo no admitido por Chat Completions sustituido por `_`. Un esquema sin `type: object` se completa. Los bloques que el runtime no muestra (imagen, audio) se describen en una línea. (`mcp/mcpTools`)
- El login OAuth de un remoto es de la **app**, no de la sesión: cerrar la pestaña no lo aborta (otra puede estar esperándolo), por eso la señal de la sesión no llega al conector. Mage **no abre el navegador solo**: la sesión avisa con un botón y es el usuario quien lo abre. Una segunda pestaña con el mismo servidor se une al login que ya hay, así que tampoco hay dos callbacks peleando por un puerto fijo. Un login que nadie abre sigue registrado, con su callback escuchando, hasta salir de Mage; si molestara, se caducaría por tiempo. (`mcp/mcpSdk`, `mcp/mcpLogins`)
- Los tokens y el registro del cliente OAuth viven en la **bóveda** de main, por servidor y destino (familia `local`, sin cuenta), nunca en un fichero; un JSON roto en la bóveda se trata como «no hay» y el SDK vuelve a pedir el login. (`mcp/mcpSdk` › `VaultOAuthProvider`)
- El callback escucha en `127.0.0.1` (loopback por IP) y solo cuenta el golpe con el `state` de **este** login: cualquier web puede pedir `http://127.0.0.1:<puerto>/callback`, y antes eso abortaba el login. Un puerto efímero puede caer en la lista de puertos bloqueados del navegador («bad port»; en Windows el rango dinámico empieza en 1024): se suelta y se pide otro, hasta 8 intentos. Un `callbackPort` explícito nunca se sustituye: error claro. Lista según la especificación Fetch, consultada el 2026-10-24. (`mcp/mcpSdk` › `LoopbackCallback`, `FETCH_BLOCKED_PORTS`)
- Los servidores stdio reciben el entorno base **ya saneado** más el suyo propio con los secretos materializados desde la bóveda; su stderr se ignora. (`mcp/mcpSdk` › `connectStdio`)
- Una elicitation que el runtime no sabe pintar se cancela con un aviso; las pendientes se cancelan al abortar su señal y al parar la sesión. (`mcp/elicitationBroker`)

## Cómo se prueba

- Bucle y sesión: `src/main/runtime/agentLoop.test.ts`, `agentLoop.audit.test.ts` (cierre de llamadas tras un error en lote o en el permiso), `runtimeSession.test.ts`, `runtimeSession.audit.test.ts` (reactivar herramientas nativas al cambiar de modelo), `runtimeFactory.test.ts`.
- Red y stream: `chatClient.test.ts`, `openAiStream.test.ts`.
- Contexto, compactación y llamadas escritas: `contextBudget.test.ts`, `modelCatalog.test.ts`, `r9.test.ts` (compactación y llamadas a herramienta escritas), `systemPrompt.test.ts`, `runtimeProbe.test.ts`.
- Permisos: `permissionGate.test.ts` y `permissionGate.audit.test.ts` (frontera de `auto`, argumentos con enlaces reales, palabras POSIX y comodines).
- Transcripción: `transcript.test.ts`, con `__fixtures__/gateway-session.jsonl`.
- Herramientas: `tools/registry.test.ts`, `readTools.test.ts`, `editTools.test.ts`, `bashTool.test.ts`, `lineDiff.test.ts`, `pathGuard.test.ts`. El control de acceso por modelo se prueba en `src/shared/toolAccess.test.ts`.
- MCP: `mcp/mcp.test.ts` (pool con el SDK real por stdio y con conector falso, herramientas, OAuth, registro de logins), `mcp/mcpPool.audit.test.ts` (cierre durante `listTools`), `mcp/mcpPorts.audit.test.ts` (puertos bloqueados). Servidor de prueba: `mcp/__fixtures__/fake-mcp-server.mjs`.
- Comprobaciones de `pnpm verify:gui` (`scripts/verify-gui.mjs`, contra el servidor falso `scripts/fake-openai-server.mjs`, sin CLI ni cuota): «Runtime propio: “Probar conexión” rellena los modelos, la ventana y las herramientas»; «Proveedores: un servidor que no ofrece chat se dice claro y no se guarda sin insistir» (contra un clasificador falso en loopback); «Runtime propio: sin ninguna cuenta, “Nuevo chat” abre y arranca una pestaña del proveedor del usuario»; «Runtime propio: una pestaña de un proveedor del usuario ofrece los 5 modos y Shift+Tab los rota»; la imagen en el runtime propio que va como solo ruta; un turno del runtime visto por un cliente externo del host local; el permiso contestado una sola vez aunque lleguen dos respuestas; y la regla guardada que se aplica en segundo plano con la pestaña cerrada.
