# Sistema

La capa que ata el proceso `main` de Electron al sistema operativo y a lo que hay alrededor de la app: cómo se localiza
y se lanza cada CLI de agente, cómo se sanea el entorno de los hijos, cómo se escriben ficheros sin perder datos, cómo se
decide si una carpeta es de confianza, el bloqueo de conversaciones entre instancias, la configuración compartida
(MCP y ajustes comunes), el auto-update, el idioma, las notificaciones, el estado de Claude y, por encima de todo, el
orden de arranque de `src/main/index.ts`. Los comentarios del código solo remiten aquí cuando el porqué es largo; el
detalle de motor, cuentas o IPC está en [motor.md](motor.md), [cuentas.md](cuentas.md) e [ipc-y-compartido.md](ipc-y-compartido.md).

## Piezas

**`src/main/os/`**
- `src/main/os/agentEnv.ts` — `scrubAgentEnv` (lista negra de credenciales) y las decisiones de las variables de prueba.
- `src/main/os/agentBinaryResolver.ts` — núcleo común de los resolutores: `firstExistingPath` y `spawnWithScriptOverride`.
- `src/main/os/claudeBinaryResolver.ts`, `src/main/os/agyBinaryResolver.ts`, `src/main/os/codexBinaryResolver.ts`,
  `src/main/os/ghBinaryResolver.ts`, `src/main/os/gitBinaryResolver.ts` — localizan cada binario por SO.
- `src/main/os/commandOnPath.ts` — «¿está este comando en el PATH?» para todo `main`.
- `src/main/os/shellResolver.ts` — qué shell ejecuta la herramienta `Bash` del runtime propio (ver [runtime.md](runtime.md)).
- `src/main/os/claudeVersion.ts` — versión real de `claude` y su `User-Agent`.
- `src/main/os/processTree.ts` — terminar un hijo y sus descendientes en cualquier SO.
- `src/main/os/childStdin.ts`, `src/main/os/execCapture.ts` — escucha de `error` en el stdin de un hijo y captura de stdout sin shell.
- `src/main/os/atomicFile.ts`, `src/main/os/renameRetry.ts` — escritura atómica (con y sin compare-and-swap) y reintento del `rename`.
- `src/main/os/pathUtils.ts`, `src/main/os/resolvedPath.ts` — comparación robusta de rutas y canonización de rutas aún inexistentes.
- `src/main/os/linkService.ts` — enlaces de directorio (junction en Windows, symlink en POSIX).
- `src/main/os/openWithService.ts`, `src/main/os/openTargets.ts`, `src/main/os/openableExtensions.ts` — revelar, abrir y navegador privado.
- `src/main/os/workspaceTrust.ts`, `src/main/os/scratchWorkspace.ts` — confianza por carpeta y carpetas de borrador.
- `src/main/os/testHome.ts`, `src/main/os/developmentProfile.ts` — HOME de pruebas y perfil de desarrollo.
- `src/main/os/jumpList.ts` — lista de salto de Windows (pura).
- `src/main/os/mediaPermissions.ts`, `src/main/os/microphoneAccess.ts` — permisos de micrófono y dictado: ver [voz.md](voz.md).

**Otros**
- `src/main/locks/conversationLocks.ts` (núcleo puro), `src/main/locks/conversationLockEnv.ts` (disco y pid reales),
  `src/main/locks/conversationLockHeartbeat.ts` (un tick del latido), `src/main/locks/conversationLockIpc.ts` (IPC).
- `src/main/config/` — configuración compartida: `sharedConfigService.ts` (`mcp-common.json` y `settings-common.json`),
  `effectiveSettingsService.ts` (hooks y permisos efectivos), y la familia `mcp*` (inventario, secretos, extensiones,
  traducción por CLI, estado y OAuth), `agyExportCleanup.ts` (quitar lo que exportó «Sincronizar con agy») y `codexMcp.ts`.
- `src/main/update/updatePolicy.ts` (decisiones puras) y `src/main/update/autoUpdate.ts` (Electron, red y temporizadores).
- `src/main/i18n/uiLanguageService.ts` e `src/main/i18n/installerLanguage.ts`.
- `src/main/notifications/notificationCenter.ts` y `src/main/notifications/notifyParams.ts`.
- `src/main/status/statusService.ts`, `src/main/status/schemas.ts`.
- `src/main/startupMode.ts` — modo sin pantalla, mensajes de instancia duplicada y avisos de inicio.
- `src/main/index.ts` — composición: instancia los servicios, registra los IPC y decide el orden de arranque.

## Cómo funciona

**Lanzar un CLI.** Cada adapter pide su binario a un resolutor. El orden es siempre: override explícito por variable
(`MAGE_CLAUDE_BIN`, `MAGE_AGY_BIN`, `MAGE_CODEX_BIN`, `MAGE_GH_BIN`, `MAGE_GIT_BIN`) → candidatos por SO → PATH. Claude
termina en un fallback ciego (`claude`/`claude.exe`); el resto devuelve `null` y su variante `resolve*` lanza un
`UserFacingError` que dice qué instalar. Las cinco variables son de prueba y solo valen sin empaquetar: la guarda vive
una vez en `testOnlyEnv` (`src/main/os/testOnlyEnv.ts`) y la aplica el `<cli>ResolverDeps(isPackaged)` de cada resolutor,
que es obligatorio (los `find*`/`resolve*` no tienen dependencias por defecto). Main lo construye siempre con
`app.isPackaged` en todas las vías: lanzar, sondeos de instalado y de Proveedores, versión de Claude (User-Agent del uso,
dictado y artifacts), login, uso, borrar conversaciones, plugins de Claude, git y gh. Con la app instalada se
ignoran, sea un binario o un script; el adapter de Claude sin `resolveBinary` toma su `isPackaged` (por defecto,
empaquetada) y los de Codex y agy sin lanzador inyectado (solo tests) nunca las miran. Antes de spawnear, el entorno del hijo pasa por `scrubAgentEnv`, y es el adapter
quien añade después lo que sí debe llegar (la clave de una cuenta de API, la credencial MCP de la sesión).

**Falsos de prueba en proceso.** Los que verify:gui activa por variable (`MAGE_GH_FAKE`, `MAGE_MCP_FAKE_CLI`,
`MAGE_MCP_FAKE_SOURCES`, `MAGE_AGY_USAGE_FAKE`, `MAGE_SKIP_MODEL_PROBE` y `MAGE_TEST_PRODUCTION_BRAND`) pasan por la
misma guarda `testOnlyEnv`: `testFakesFrom(isPackaged, env)` (`src/main/os/testFakes.ts`) los decide una vez al arrancar
main, con `app.isPackaged`, y con la app instalada devuelve «ninguno», así que una variable de entorno nunca cambia lo
que hace el producto (ni `gh`, ni el estado de MCP, ni el uso de agy, ni el sondeo de modelos).
`MAGE_TEST_PRODUCTION_BRAND=1` quita sin empaquetar la marca de desarrollo («Mage (dev)» en el título y
`isDevelopment` en el renderer) para las capturas de la documentación; el resto del modo desarrollo (HMR, CSP relajada,
puente `__mageDev`) sigue igual. Los falsos de los CLI de prueba
(`MAGE_FAKE_AGY_LOG`, `MAGE_FAKE_AGY_STATE`, `MAGE_FAKE_CODEX_SCENARIO`) los lee solo el script falso de `scripts/`, no
el producto; y las `MAGE_TEST_*` de `agentEnv.ts`, `voiceEndpoint.ts`, `testHome.ts`, `conversationLockEnv.ts`,
`testLibraryAccount.ts` y `backgroundTestWindow.ts` ya traen su propia guarda de empaquetado.

**Escribir un fichero de estado.** `writeAtomic` escribe un temporal con sufijo único y lo publica con `rename` (con
reintentos). `writeAtomicIfUnchanged` añade un compare-and-swap: lee antes, escribe el temporal, vuelve a leer justo antes
de publicar y devuelve `stale` (con lo que hay ahora) si el contenido cambió. Los ficheros que también edita el usuario o
puede tocar otra instancia (`mcp-common.json`, `settings-common.json`, el `mcp_config.json` de agy) usan la condicional.

**Configuración compartida y MCP.**
```
mcp-common.json ─┐                      ┌→ Claude: fichero --mcp-config generado por cuenta (0600) + --settings
extensiones .mcpb ┴→ formato neutro ────┼→ Codex: `-c mcp_servers.<n>.<campo>=…` + variables de entorno
 + MCP de Mage        (valores de la     └→ agy: `session/new.mcpServers` por ACP, por su stdin
settings-common.json ─→ fragmento --settings (solo Claude)       bóveda ya resueltos)
```
Solo lo del usuario (comunes y extensiones) y el MCP de Mage: Mage no añade ningún MCP de terceros por su cuenta.
`SharedConfigService` lee los dos ficheros de `<userData>/shared-config/` frescos en cada lanzamiento; las referencias
`{"$secret": …}` de los comunes se resuelven contra la bóveda (`src/main/secrets/`, ver [cuentas.md](cuentas.md)) al
lanzar, nunca antes. `mcpResolved.ts` fija el formato neutro, `mcpProviderTranslate.ts` lo traduce a cada CLI y
`mcpServices.ts` pone el FS real. El inventario (`mcpInventory.ts`) lee solo para mostrar: filas sin valores, y las
declaraciones crudas no salen de `main`.

**Bloqueo de conversación.** Un fichero por conversación en `<raíz local de Mage>/locks`, nombrado por el hash de
(proveedor, cuenta canonizada, id nativo). `acquire` lo crea en exclusiva; si existe y su dueña parece viva, devuelve
solo lectura; si está huérfano, lo toma. Un `setInterval` de `index.ts` llama cada 30 s a `runLockHeartbeatTick`, que
renueva los propios y avisa a las ventanas de los perdidos.

**Auto-update.** `startAutoUpdate` (solo empaquetada) cablea `electron-updater` en diferido, comprueba a los 20 s del
arranque y cada 6 h; `nextUpdateState` calcula el estado que se difunde a todas las ventanas, y al quedar una versión
`ready` se pide el diálogo a la ventana enfocada (o se espera a que alguna recupere el foco).

**Orden de arranque de `src/main/index.ts`.**
1. Antes de construir nada: `developmentUserData` fija `userData` a `<appData>/mage-dev` en desarrollo (salvo empaquetada
   o `--user-data-dir`), para no abrir nunca el perfil de la instalada.
2. A nivel de módulo: el `WindowManager`, los singletons perezosos (`getSettingsStore`, `getSecretStore`,
   `getUiLanguageService`, `getConversationLocks`…) y los servicios que no necesitan `userData` al construirse.
   `protocol.registerSchemesAsPrivileged` del esquema de medios también va aquí, antes de `ready`.
3. Relevo de terminal: con `--cli` no se pide el lock ni se arranca nada más (`runCliRelay`).
4. `app.requestSingleInstanceLock()` **antes** de `whenReady`; se calcula `runsHeadless`; en Linux sin pantalla se fija
   `--password-store`; en pruebas de fondo, los switches de `backgroundTestWindow`. Sin lock: mensaje por stderr
   (`lockFailureMessage`) y `app.quit()`; con lock: manejador de `second-instance`.
5. `whenReady`, rama sin pantalla: `assessVaultOnce` → `prepareSessionServices` → `startHost('headless')` (si falla,
   `app.exit(1)`). Sin ventanas, tray, widget, actualizador ni IPC del renderer.
6. `whenReady`, rama con pantalla: identidad de Windows, CSP, protocolo de medios, permisos de medios, manejador de enlaces
   externos, menú, `assessVaultOnce`, `prepareSessionServices`, `registerIpcHandlers`, ventana principal, tray,
   planificador de tareas, sondeo de modelos (aplazado), `startHost('gui')`, widget si estaba activo, barridos
   periódicos, `startAutoUpdate`, lista de salto y `activate` de macOS.
7. `prepareSessionServices` agrupa lo que las sesiones necesitan con o sin ventana: mover conversaciones privadas,
   latido de locks, claves antiguas a la bóveda, caché antigua de artifacts, importación de MCP compartidos y migración de
   sus secretos.
8. `registerIpcHandlers`: primero el IPC de locks, luego `registerEngineIpc` (sesiones, runtime, cuentas, diálogos,
   ventanas, transcripciones) y `registerApplicationIpc` (conversaciones, ajustes, artifacts, voz, proyectos, prompts, temas, MCP).
   El detalle de cada canal está en [ipc-y-compartido.md](ipc-y-compartido.md).
9. `before-quit`: ver el último punto de las trampas de arranque.

## Invariantes y trampas

### Entorno de los hijos (`agentEnv`)
- **Lista negra, no blanca.** Una lista blanca cerraría el agujero para siempre, pero cualquier cosa que el entorno
  necesite (proxy corporativo, `NODE_OPTIONS`, locale, certificados) dejaría de llegar al CLI, y eso se descubre cuando algo
  se rompe. El precio: si un CLI añade otra variable de credencial hay que añadirla en `agentEnv` › `BLOCKED_ENV_VARS`,
  y ese es el único sitio. Los nombres se contrastaron con claude 2.1.319, codex-cli 0.164.0 y agy 1.5.3.
- **Por qué se borra más que `ANTHROPIC_API_KEY`.** Con `ANTHROPIC_AUTH_TOKEN` exportado (LiteLLM, proxy corporativo) el
  CLI lo prefiere, desactiva OAuth y todos los turnos se facturan a la API. Con `ANTHROPIC_BASE_URL` hacia un host ajeno
  el CLI mantiene OAuth y le manda el Bearer de la suscripción. También caen los backends alternativos (Bedrock, Vertex,
  Foundry), `ANTHROPIC_CUSTOM_HEADERS` (puede llevar la credencial de un proxy), las de Gemini/Google y OpenAI
  (`codex` lee `OPENAI_API_KEY` y `CODEX_API_KEY`), las redirecciones de endpoint y `MAGE_MCP_CALLER`: un Mage lanzado
  desde una sesión no le hereda su credencial MCP a sus hijos.
- **`scrubAgentEnv` no muta la entrada** (suele recibir `process.env`, y mutarlo afectaría a todo `main`) y se aplica
  antes de que el llamante ponga lo suyo. Pasa por él TODO hijo: los CLI, `claude --version`, las sondas, el runner de
  capacidades y los comandos `Bash` del runtime propio.
- **Excepción de producto:** una cuenta por clave de API recibe SU clave, leída de la bóveda y puesta por el adapter
  de su CLI después del saneado (`ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `MAGE_CODEX_API_KEY` para un proveedor propio de
  Codex con `env_key`: el app-server no lee `CODEX_API_KEY`, medido en 0.144.4).
- **Variables de prueba, ambas solo las lee `main` y ningún hijo las hereda:**
  `MAGE_TEST_ANTHROPIC_BASE_URL` redirige a un servidor Messages falso local el hijo de una cuenta de Claude POR CLAVE DE
  API; `MAGE_TEST_VOICE_URL` apunta el WebSocket del dictado a un servidor falso de loopback (se decide en
  `src/main/voice/voiceEndpoint.ts`, ver [voz.md](voz.md)).
- **`decideTestAnthropicBaseUrl` evalúa sus guardas en este orden a propósito:** vacía → empaquetada (se ignora con aviso)
  → no es `http` de loopback → no es cuenta de API. La última es la que impide que un token OAuth de suscripción salga
  hacia el servidor falso. Ni la variable ni `ANTHROPIC_BASE_URL` del entorno del usuario llegan a una cuenta de suscripción.
- **`parseLoopbackHttpUrl` devuelve `null` al fallar el parseo** y no es un error tragado: la decisión lo informa como
  `not_loopback`. Esta misma función es la que deja a `openAuthorizationUrl` abrir un `http` solo hacia esta máquina.
- **`buildVersionEnv`** fija el config dir de la cuenta principal para `claude --version`: el `CLAUDE_CONFIG_DIR`
  heredado podría apuntar a cualquier cuenta o a un perfil privado. El endpoint de uso exige un `User-Agent`
  `claude-code/<versión>` o responde 429; si no se resuelve la versión real se usa `DEFAULT_CLI_VERSION`.
  `claudeUserAgent()` se consulta con un getter en `index.ts` porque lanza el binario (27–39 ms medidos) y no debe
  pagarse al construir el servicio, antes de `whenReady`.

### Resolutores de binario
- **Claude confía en el PATH sin comprobarlo; `agy`, `codex`, `gh` y `git` devuelven `null`.** La UI necesita poder decir
  «no está instalado» (la sección de Proveedores solo lista lo que se puede usar); `claudeBinaryResolver` nunca devuelve
  cadena vacía ni `null`, así que la detección de «instalado» de Claude vive aparte (`providerProbe`).
- **Solo se listan binarios que se pueden spawnear directamente** (`.exe` o binario nativo): un shim `.cmd` exigiría
  `shell: true`. Rutas medidas en Windows: `%LOCALAPPDATA%\agy\bin\agy.exe` (2026-08-11),
  `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe` (2026-09-18, codex-cli 0.144.4) y `<ProgramFiles>\GitHub CLI\gh.exe`
  (2026-09-30, gh 2.102.0). En POSIX no se inventa ningún candidato: el instalador deja el comando en el PATH.
- **La ruta de Program Files de `gh` va antes que el PATH** porque un proceso ya abierto (Electron hereda el PATH del
  arranque) no ve un `gh` instalado con Mage en marcha; sin esa ruta habría que reiniciar.
- **`spawnWithScriptOverride`:** con la app sin empaquetar, un override `.mjs`/`.js` se lanza con el Node de Electron
  (`ELECTRON_RUN_AS_NODE=1`): así `verify:gui` y los tests ponen un servidor falso (ACP de agy, app-server de Codex) en lugar
  del CLI. Empaquetada, se ignora con aviso: una variable de entorno nunca hace que el Mage instalado ejecute un script.
  Lo usan agy y codex; el override de Claude se devuelve tal cual.
- **`commandOnPath`:** en POSIX se recorre el PATH a mano porque `which` no viene en todas las distribuciones (Arch no lo
  trae, medido) y sin él todo salía «no está». En Windows se usa `where`, que resuelve PATHEXT. Un nombre con `/` se trata
  como ruta. Solo «no existe» o «sin permiso» significan que no; cualquier otro error se propaga.
- **`shellResolver`:** por defecto Git Bash si existe (los modelos escriben bash mucho mejor que PowerShell) y si no
  PowerShell; el prompt del runtime dice qué shell es para que no se mezclen. `bash.exe` se busca junto al `git.exe` ya
  resuelto (`<Git>\cmd\git.exe` → `<Git>\bin`) o en su sitio por defecto.
- **`execCapture`** usa `execFile`, no `exec`: sin shell, los argumentos viajan en array y ninguno se interpreta.
  `logStdinErrors` existe porque un EPIPE al escribir justo cuando el hijo muere es una excepción no capturada en `main`;
  solo anota el `code`, nunca el mensaje ni lo escrito (puede llevar un código de login).

### Terminar procesos (`processTree`)
- En Windows `ChildProcess.kill()` solo mata el hijo directo y no recorre el árbol. El CLI de Claude lanza nietos de forma
  habitual (cada servidor MCP stdio, cada `Bash`, cada hook): sin `taskkill /PID <pid> /T /F` sobreviven al cierre de la
  pestaña y de la app, mantienen abierta la transcripción y bloquean el ejecutable (lo que rompe la actualización
  in-place). En POSIX la señal se propaga al grupo de procesos.
- Un `pid` ausente significa que el proceso no arrancó o ya murió; uno `<= 0` es peligroso en POSIX (`kill(0, sig)`
  señaliza a todo el grupo del llamante, Mage incluido). `planKillProcessTree` lo convierte en `none`.
- `killProcessTree` nunca lanza (se llama desde rutas de cierre donde un throw dejaría la limpieza a medias). El fallo de
  `taskkill` llega asíncrono por `error`, por eso el `try/catch` solo no basta y hay un segundo camino a la señal directa.
- **No quedan huérfanos en Windows** (medido con `spike/process-tree-spike.mjs`, Claude Code 2.1.337): con un MCP que
  ignora el cierre de su stdin y lanza un nieto que no termina nunca, no sobrevive nada a los 3 s en ningún caso: cierre
  de sesión (`taskkill` asíncrono), salida de Mage a los 0, 100 y 300 ms del `taskkill`, Mage muerto de golpe, CLI
  muerto de golpe y solo cerrar el stdin. Los hijos directos de Mage están en el Job Object de libuv y, por lo medido,
  el CLI y el MCP de Node atan a los suyos igual. Por eso `before-quit` puede lanzar los `taskkill` sin esperarlos.
- **Lo que se ve en el Administrador de tareas no son huérfanos:** el CLI se describe como «Claude Code» y Windows lo
  agrupa como aplicación propia, aparte de «Mage», aunque sea hijo directo de `Mage.exe`. Ojo también con Claude
  Desktop, otra aplicación cuyo ejecutable se llama igual (`claude.exe`). Un barrido de huérfanos por nombre al arrancar
  queda descartado: mataría procesos de otras aplicaciones.

### Consumo de una conversación
- **Qué se mide.** La conversación es el hijo de su sesión (`AgentSession`, el CLI) y **todos** sus descendientes
  (servidores MCP, `Bash`, hooks). CPU = tiempo de CPU (usuario + sistema) consumido entre dos muestras ÷ reloj ÷
  núcleos lógicos (`os.availableParallelism()`): % del equipo entero, como el Administrador de tareas, en [0, 100]. La
  primera muestra no tiene CPU. RAM = suma del conjunto de trabajo de cada proceso (Windows `WorkingSetSize`, Linux
  `VmRSS`, macOS `rss`): lo compartido entre procesos cuenta dos veces. Un proceso que nace y muere entre dos muestras
  no cuenta. Los proveedores del runtime propio corren dentro de `main` (`RuntimeSession` no implementa `processId`):
  su consumo es el de la app y el panel lo dice.
- **Dónde.** Lógica pura en `src/main/os/processUsage.ts` (árbol por padre con un índice padre → hijos, CPU, sumas y los
  parseadores de frontera); lectores por SO tras `ProcessSource` en `src/main/os/processSnapshot.ts`; el canal
  `processUsage:get` pide el PID a `SessionManager.processIdOf`. Un hijo que empezó **antes** que su padre se descarta: en
  Windows un PID se reutiliza y un huérfano conserva el PID de un padre muerto que ya es otro proceso. Un tiempo de CPU
  que baja, o un inicio distinto para el mismo PID, es otro proceso: sin dato.
- **Linux:** `readdir('/proc')` + `stat` de cada PID (el nombre va entre paréntesis y puede llevar paréntesis: se corta
  en el último `)`), `status` solo de los del árbol; un PID que desaparece entre lecturas se ignora. Los tiempos van en
  ticks de `USER_HZ` = 100, fijo en el ABI de `/proc`. **macOS:** un `ps -A -o pid=,ppid=,rss=,time=,comm=` por muestra,
  sin shell. Ninguno de los dos se ha medido en un equipo real: los fixtures de Linux salen de una línea real de WSL y
  los de macOS de `man ps`.
- **Windows: un PowerShell auxiliar VIVO.** Lanzar PowerShell cuesta segundos, así que no se lanza uno por muestra: se
  arranca con la primera petición (`-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand`, sin ventana),
  compila una vez con `Add-Type` una clase que solo usa APIs documentadas (Toolhelp32 para pid, padre y nombre de todos;
  `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` + `GetProcessTimes` + `K32GetProcessMemoryInfo` por PID) y contesta una
  línea JSON por petición (`snap` o `stat pid,…`). Se para tras 30 s sin peticiones y en `before-quit`
  (`killProcessTree`); si se cae, la siguiente petición lo relanza y tras 3 fallos seguidos queda «no disponible» hasta
  reiniciar Mage, con el motivo en el log de `main`. Toda la lógica queda en TypeScript.
- **Coste medido** (Windows 11, 16 núcleos, ~450 procesos): `Add-Type` 0,23–0,36 s una vez; `snap` + `stat` de 5 PID
  118–136 ms de reloj y 120–137 ms de CPU de media. Descartados: CIM/WMI (`Win32_Process`, 3–5 s por consulta),
  `tasklist` (3,3 s y sin padre), los contadores de rendimiento (sus nombres se traducen con el idioma de Windows: 0
  muestras en uno en castellano), `NtQuerySystemInformation` (más rápido, pero su estructura no está documentada) y un
  ejecutable propio (otro binario que firmar y empaquetar).
- **Cuándo.** El renderer pide una muestra cada 5 s solo mientras la sección está montada (el panel de Contexto se ve:
  `ZonePane` solo monta el panel activo), la ventana está visible y la pestaña activa tiene sesión viva
  (`shouldSampleProcessUsage`). La siguiente se pide al llegar la anterior. `main` reutiliza una instantánea de hace
  menos de 1 s, así que dos ventanas a la vez cuestan como mucho una por segundo. No va en la barra de estado: eso
  obligaría a medir siempre.

### Ficheros y rutas
- **Antes había cuatro copias de `tmp + rename`** y ninguna comprobaba si el fichero había cambiado: «el último que escribe
  gana» pierde en silencio lo que escribió el CLI, otra instancia o el usuario a mano. `atomicFile` las unifica.
- **El temporal lleva sufijo único** por escritura: con nombre fijo, dos escrituras concurrentes se pisarían y el
  `rename` de una publicaría el fichero a medias de la otra. Si la escritura o el `rename` fallan (disco lleno dejaba un
  `.tmp` de 0 bytes) o el CAS rechaza, se intenta borrar el temporal sin tapar el error real. `removeFile` es obligatorio
  en `AtomicWriteDeps` porque, siendo opcional, casi nadie lo pasaba.
- **El CAS comprueba dos veces**: antes de escribir (para no escribir en vano) y justo antes de publicar, que es la que
  cuenta. Queda una ventana de microsegundos que Node no puede cerrar de forma portable: el CAS la reduce desde «todo el
  rato que el editor estuvo abierto», no la elimina. `null` (ausente) y vacío son estados distintos.
- **`describeStaleWrite` no incluye el contenido** (puede ser largo o sensible): solo ruta y longitudes.
- **`rename` reemplaza la entrada de directorio** y desengancha cualquier hard link ajeno. Por eso `AccountService.seedSettings`
  escribe PLANO a propósito (el `settings.json` de la cuenta principal está enlazado entre instalaciones del CLI) y no
  debe migrarse a este módulo «por consistencia» (ver [cuentas.md](cuentas.md)).
- **`renameWithRetry`:** en Windows sustituir un fichero con `rename` falla con `EPERM`/`EBUSY` si otro proceso lo tiene
  abierto en ese instante; medido con dos procesos Node, el escritor falló en ~45 % de los intentos y el lector nunca.
  El lector lo tiene abierto microsegundos, así que bastan 5 intentos separados 10 ms (espera máxima 40 ms). Es síncrono
  porque lo son sus llamantes (`writeAtomic` y el latido de los locks). Cualquier otro error se propaga tal cual.
- **`pathEquals`:** normaliza separadores y `..`, ignora la barra final y distingue mayúsculas solo en Windows. En POSIX
  `.claude/Projects` y `.claude/projects` son directorios distintos: bajarlo todo a minúsculas hacía que
  `LinkService.warnIfWrongTarget` se callara justo cuando debía avisar. De ella cuelgan las guardas de cuenta y la
  detección de junctions, donde un falso negativo se traduce en «ruta de cuenta no válida» o en un enlace tomado por
  directorio real. `stripTrailingSeparator` no toca las raíces (`/`, `C:\`): quitarles la barra daría `""` y `C:`, que es una
  ruta relativa a la unidad.
- **`resolvedPath`:** canoniza también destinos que no existen, subiendo hasta el ancestro existente. Un enlace roto no es
  un directorio ausente: hay que seguir su destino antes de clasificarlo o se permitiría crear un fichero donde no se debe.
  Tope de 40 enlaces anidados.
- **`LinkService.createDirLink` clasifica con `classifyLink`, no con `exists`.** `existsSync` sigue el enlace y devuelve
  `true` tanto para un junction vivo como para el directorio real que lo reemplazó, y una sesión del CLI en marcha
  convierte estos enlaces en directorios reales (observado y reproducible): con `exists`, la carpeta dejaba de compartirse en
  silencio para siempre. Ante un directorio real NO se converge solo (mover contenido bajo una sesión viva es peor que la
  divergencia): se avisa con las dos rutas y se devuelve `private`. Un enlace vivo que apunta al sitio equivocado también avisa.
- **`removeDirLink` nunca recursa al destino:** symlink → `unlink`; junction → `rmdir`. Si la carpeta es un directorio
  privado real no se toca (un `rmdir` sobre un directorio poblado da `ENOTEMPTY`): lo borrará el borrado recursivo de la cuenta.
  Un fichero donde debería ir la carpeta lanza con la ruta en vez de dejar que `symlink` falle con un `EEXIST` sin contexto.
- **Confianza por carpeta (`workspaceTrust`).** El CLI arranca con la carpeta como cwd y ejecuta lo que traiga (hooks,
  `.claude/settings.json`, MCP del repo): abrir un repositorio ajeno es ejecutar código ajeno. Su diálogo de confianza solo
  se consulta en la TUI interactiva (medido: en headless sale por `isNonInteractiveSession` antes de mirarlo), así que nadie
  pregunta si no pregunta Mage. `trustKey` usa la misma forma canónica que el CLI para poder leer lo que el usuario ya
  autorizó allí; las entradas guardadas se normalizan al comparar (vienen de los ajustes, con barras invertidas, y del config
  del CLI). `ancestorKeys` sube por la ruta NATIVA: subir por la clave normalizada fallaba porque `resolve` interpreta
  `C:` como «el directorio actual de la unidad C:» y el ascenso saltaba al cwd del proceso, dando por confiada cualquier
  carpeta bajo el padre del cwd. Tope de 64 niveles para que un ciclo de enlaces no cuelgue `main`.
  `readCliTrustedFolders` solo LEE el `.claude.json` de la cuenta (lo reescribe el CLI con tmp+rename y guarda
  credenciales) y traga el JSON roto a propósito: un fichero a medias es normal y el coste es preguntar una vez más.
  El orden en `isFolderTrusted` (`index.ts`) es: carpeta de borrador → no confiada → confiada → la del CLI.
- **Borradores.** `localScratchRoot` cuelga de la raíz local de Mage (`%LOCALAPPDATA%\mage` o `XDG_DATA_HOME/mage`), compartida
  por todos los perfiles, con un hash de `userData` por perfil. Con HOME de prueba se calcula como si el HOME fuera el de
  prueba y sin las variables que llevarían a la raíz real. `scratchRoots()` en `index.ts` devuelve cada raíz tal cual y
  canonizada (el temporal de Windows puede venir en forma 8.3 y las conversaciones guardan la ruta con la que se lanzaron).
  `ensureWorkingDirectory` solo recrea una carpeta desaparecida si su nombre es un UUID bajo una raíz de borradores.
- **`sweepScratchDirs` nunca lanza** (un antivirus reteniendo un handle en Windows no puede impedir arrancar ni cerrar), solo
  borra si el usuario eligió una retención distinta de `never`, conserva las carpetas con `mtime` ilegible y se ejecuta
  también al salir para que la política «sesión» se cumpla.
- **`MAGE_TEST_HOME`** (solo sin empaquetar y solo ruta absoluta) desvía el HOME con el que se descubren cuentas, historial y
  MCP: sin él, el lateral de `verify:gui` enseñaba las conversaciones reales. Con él, las cuentas son de prueba y su token
  nunca sale a la red (`accountsFetchFor` rechaza sin conectar).
- **Abrir y revelar.** `openExternal` solo admite `https`: es una frontera pública que cruza desde el renderer y
  `shell.openExternal` ejecuta el manejador de protocolo del SO (`file://`, `javascript:` y `ms-msdt:` han sido vectores
  reales). Que hoy solo se llame con una constante no es garantía: la garantía es la comprobación. `openOutside` abre con la
  aplicación asociada solo los documentos de una lista blanca; lo demás se muestra en su carpeta porque abrirlo podría
  ejecutarlo. `html` y `svg` están fuera a propósito (en el navegador del sistema ejecutan script). Antes de mirar la extensión
  se quitan puntos y espacios finales (Windows los ignora: `a.url.` se abre como `a.url`), solo cuenta la última extensión
  (`informe.pdf.url` es un `.url`) y cualquier `:` tras la letra de unidad se rechaza (flujos alternativos NTFS: `b.url:x.pdf`).
- **Navegador privado** (alta de cuenta). Sin ventana privada, un navegador con otra cuenta ya iniciada autoriza ESA y la
  cuenta nueva acaba siendo la vieja sin que nadie se entere. `openPrivate` devuelve `private` o `normal` y ese valor
  importa: `normal` significa que se cayó al navegador por defecto y la UI avisa; nunca se falla el login por esto. Límite
  conocido sin arreglo por flags: Chrome y Edge reutilizan un único perfil de incógnito (y Firefox una sola sesión privada), así
  que añadir la cuenta #3 con la ventana privada de la #2 abierta aterriza en la sesión de la #2. Safari queda fuera (no tiene
  bandera). En Windows los navegadores no están en el PATH (medido 2026-09-14): se buscan en `ProgramFiles`,
  `ProgramFiles(x86)` y `LOCALAPPDATA`, nunca en un `C:\Program Files` escrito a mano. La URL va como argumento suelto: se
  lanza sin shell y sus `&` no se reparsean.
- **Lista de salto.** Las banderas `--mage-account=` y `--mage-session=` relanzan Mage; la instancia única hace que ese
  segundo proceso se rinda y mande su argv a la viva. Como el argv viene de fuera, `handleJumpListArgv` valida la cuenta con
  `isManagedAccountConfigDir` antes de escanear nada. Los valores van entrecomillados (los `configDir` y títulos llevan
  espacios). Sin datos se devuelve `[]`, que borra la lista entera. «Cuenta más usada» = nº de pestañas que la referencian.
  El refresco se limita a una vez por minuto porque lo dispara el foco y un alt-tab llamaría varias veces por segundo a un
  escaneo de disco de cientos de ms.

### Bloqueo de conversación entre instancias
- Vive en una carpeta compartida por todos los perfiles y fuera de cualquier config dir de cuenta (esos son del CLI). La
  creación es exclusiva (`wx`): de dos instancias, solo una crea el fichero.
- **Huérfano** = pid muerto o sin latido en 90 s (reinicio sin cerrar Mage). El latido es cada 30 s. Un fichero ilegible
  (otra instancia escribiéndolo, o roto) no es huérfano hasta que pasa el plazo por `mtime`. `EPERM` en `kill(pid, 0)` cuenta
  como vivo (es de otro usuario); solo `ESRCH` es muerto.
- **Carrera residual conocida** (`takeOrphan`): dos instancias que toman el mismo huérfano en el mismo milisegundo podrían quedar
  las dos dueñas (borrar + crear no es atómico). Mejora prevista: renombrar a una lápida y comprobarla antes de crear.
- **El latido nunca lanza**: lo llama un `setInterval` y en `main` no hay manejador global. Un fallo de E/S al renovar una
  conversación se registra y esa conversación sigue siendo de esta instancia (se reintenta en el siguiente latido); un fallo en
  una no impide renovar las demás. Si el equipo se suspendió y otra instancia tomó el control, la conversación se pierde y las
  ventanas pasan a solo lectura.
- `drop` solo borra el fichero si sigue siendo de esta instancia (`instanceId` distinto en cada arranque). El renombrado de
  `replace` reintenta como el resto (la otra instancia lee el lock) y no deja el temporal si se agota.
- `MAGE_TEST_CONVERSATION_LOCKS_DIR` solo la usa el harness (ruta absoluta): evita escribir en la carpeta real compartida con el
  Mage instalado. La app empaquetada la ignora siempre.
- Además, `assertConversationNotLockedElsewhere` rechaza reanudar una conversación que tiene otra instancia aunque el renderer se
  salte el paso. El nombre del fichero canoniza la cuenta (ruta real y mayúsculas de Windows); cuenta vacía = runtime propio.

### Configuración compartida y MCP
- **Los dos ficheros comunes son de Mage**, fuera de cualquier `CLAUDE_CONFIG_DIR`; el CLI nunca los toca ni los conoce y no se
  enlaza ni escribe nada dentro del config dir de una cuenta. Se leen frescos en cada lanzamiento. Los loaders son tolerantes
  (ausente, JSON inválido o forma equivocada → `null`, nunca lanzan: un fichero común mal escrito no puede tirar el arranque de
  una sesión), pero el guardado rechaza lo inservible porque ese fichero lo lee CUALQUIER lanzamiento de CUALQUIER cuenta.
- **`settings-common.json` se restringe por FORMA a `hooks` y `permissions.allow/deny`.** Esas claves se CONCATENAN entre
  fuentes en vez de sustituirse (medido 2026-08-02); cualquier otra (`model`, `statusLine`, `permissions.defaultMode`…) se
  comportaría como override sobre lo propio de la cuenta. Cada descarte lleva su aviso.
- **Hooks y permisos efectivos:** se leen de cuatro fuentes (`settings.json` de la cuenta, `.claude/settings.json` y
  `.claude/settings.local.json` del proyecto, `settings-common.json`). La local existe porque es donde el CLI escribe lo que el
  usuario acepta con «always allow»; sin ella el panel enseñaba una lista vacía mientras el agente dejaba de preguntar. Las
  reglas no se deduplican (el CLI las concatena y enseñar una escondería que está declarada en dos sitios) y `deny` va primero
  (es el que manda). Solo `settings-common.json` es editable desde Mage.
- **El texto de un fichero común nunca viaja en un mensaje de error:** lleva `env` de servidores MCP (tokens), el mensaje sale
  por stdout de `main` y cruza el IPC hasta pintarse, y la redacción de logs enmascara por nombre de campo dentro de `data`, no
  dentro de `message`. Se reporta la FORMA y el tamaño; tampoco se cita el mensaje de `JSON.parse` de V8, que incluye un trozo del fichero.
- **`readBaseline` devuelve los bytes exactos** (`null` = ausente) y no se puede sustituir por `readMcpCommonText`, que
  devuelve un JSON de arranque cuando el fichero no existe y haría creer al CAS que contenía ese texto. Si no se puede leer, devuelve
  `null` con aviso y el guardado posterior se rechaza (fail-closed). El texto de arranque de `mcp-common.json` es `{"mcpServers": {}}`
  porque `{}` a secas dispararía el aviso de forma inválida antes de que el usuario toque nada. Tras un rechazo por cambio ajeno el
  editor recarga la base, así que un segundo «Guardar» sí sobrescribiría: el aviso se da una vez y decide el usuario.
- **Importación inicial** (solo si no existe `mcp-common.json`): se parte de `mcp-shared.json` y de los `mcpServers` de ámbito
  usuario de cada cuenta; en colisión gana el primero (la principal va delante) y deja nota. Un script antiguo de PowerShell
  escribía `mcp-shared.json` con BOM y `JSON.parse` no lo acepta. De un `.claude.json` se lee SOLO `mcpServers`.
- **Comunes desactivados** viven en la clave propia `mageDisabledServers` y el «Solo en…» en `mageOnlyIn`: medido en 2.1.284
  que `--mcp-config` acepta una clave de nivel superior desconocida y carga el resto. Con el mismo nombre, el común gana a la
  extensión (se omite con aviso). Los valores de `env`/`headers` de los comunes viven en la bóveda y en el fichero queda
  `{"$secret": "<id>"}`; TODO valor cuenta como secreto (no se adivina por el nombre).
- **Escrituras de comunes con bóveda:** los valores nuevos van a la bóveda ANTES de escribir; si no se escribe (cambió el fichero o
  falla), se borran los recién creados, y si deshacer también falla el error lleva las dos causas. Los ids que dejan de usarse se
  apuntan como borrados pendientes en la MISMA escritura (así no se pierden si la bóveda no está disponible o Mage se cierra) y se
  borran al arrancar; solo se aceptan ids de comunes, nunca la clave de una cuenta. Sin bóveda usable, los valores se quedan en
  claro en el fichero y la sección MCP lo avisa. El compare-and-swap va en dos niveles: la huella que tenía el renderer y los bytes
  leídos justo antes de escribir. El renderer solo manda ids y nombres: `main` relee las fuentes.
- **Valores de la bóveda hacia cada CLI.** Claude: el fichero `--mcp-config` lleva escritos los valores y NO se ponen en el entorno
  del CLI (medido en 2.1.319: el CLI hereda su entorno entero a los comandos `Bash` del agente, mientras que el `env` de un servidor
  del fichero solo llega a ese servidor); por eso el fichero vive en `<userData>/shared-config/generated`, es por cuenta, se crea
  `0600` en POSIX (aplicado al temporal antes del `rename`) y en Windows el dato del perfil ya es del usuario. Las referencias
  `${HOME}` o `Bearer ${TOKEN}` del usuario se dejan tal cual (el CLI las expande, medido en 2.1.286). La credencial de la sesión ante
  `mage mcp` no va a disco (es de cada sesión y el fichero es de la cuenta): la pone el adapter en el entorno del hijo.
  `ENABLE_CLAUDEAI_MCP_SERVERS=false` deja la sesión sin conectores de claude.ai (medido en 2.1.285).
- **Codex:** los secretos nunca van en `args`. Stdio usa `env_vars=["KEY"]` (misma variable con el mismo nombre; si dos
  servidores piden la misma con valores distintos, el segundo se omite con aviso) y http `env_http_headers`. La ruta de `-c` se
  parte por puntos y no admite claves entre comillas (`mcp_servers."a.b"` da «invalid transport», medido), así que un nombre fuera
  del patrón no se puede inyectar. Codex pasa su entorno entero a los comandos del agente (medido en 0.164.0): se excluyen las
  claves con `shell_environment_policy.exclude`, que lee como globs (una clave `*` dejaría al shell sin ninguna variable). Un `-c`
  sustituye al `exclude` del `config.toml` de la cuenta (medido), así que se une con el del usuario; como no hay parser TOML, se
  lee por líneas (un `[` dentro de una cadena multilínea se tomaría por cabecera) y, si no se entiende, se avisa y se aplica solo el
  de Mage. La salida de `codex mcp list --json` trae los VALORES de `env`, así que no sale de `main`.
- **agy** no tiene flag de línea de comandos para MCP (medido en 1.2.14: ni `--mcp-config` ni `--settings`), pero por ACP
  `session/new` y `session/load` aceptan `mcpServers` (stdio, http y sse, medido en 1.5.24). Mage le pasa ahí lo mismo que a Claude
  y Codex (el fichero compartido, las extensiones y el MCP de Mage), traducido con `toAcpMcpServers`: stdio
  `{name, command, args, env: [{name, value}]}` y remotos `{type, name, url, headers: [{name, value}]}`, con los valores de la bóveda
  ya resueltos en `main`. Viaja por el stdin de agy, así que ningún valor queda en un fichero de agy ni en su línea de comandos. Un
  stdio con `cwd` se omite (ACP no tiene carpeta de trabajo para el servidor) y la pestaña lo dice.
- **Lo que exportó «Sincronizar con agy»** (versiones anteriores copiaban los comunes, en claro, al `~/.gemini/config/mcp_config.json`
  real) se ofrece quitar UNA vez desde Servidores (`agyExportCleanup.ts`): solo los nombres que Mage anotó como exportados en su
  `shared-config/agy-sync.json` y que siguen en el fichero; lo demás nunca se ofrece ni se toca. Sin la respuesta del usuario el
  fichero no se toca; con «Quitarlos» se guarda antes una copia en `agy-backups/` y se escribe con CAS contra lo leído al ofrecerlo
  (si cambió, no se toca y se vuelve a ofrecer con la lista nueva). Contestada (quitar o dejar), la lista se vacía y no vuelve. Un
  estado ilegible cuenta como «sin lista» (el lado que no borra nada de agy) y se avisa en el log; un `mcp_config.json` que no es JSON
  lanza sin citar su contenido (lleva valores en claro). El inventario sigue leyendo ese fichero (lo que usa agy fuera de Mage) y uno
  vacío cuenta como «sin servidores», sin aviso.
- **Extensiones `.mcpb`/`.dxt`** (zips de código ajeno): se rechaza ANTES de escribir nada. Límites: 256 MiB de archivo, 10 000 entradas
  y 1 GiB descomprimido (bomba de zip: `fflate` descomprime cada entrada en un buffer del tamaño DECLARADO, así que una que mienta
  no crece más allá de lo sumado). Se rechazan rutas absolutas, con unidad, con `..`, con `:` o con NUL (zip-slip) y se vuelven a
  comprobar contra la carpeta de destino al escribir (`resolveInside`); los enlaces simbólicos del zip se escriben como ficheros normales y no
  pueden apuntar fuera. La instalación relee el archivo y exige el mismo hash que en la vista previa (se instala lo que el
  usuario vio), escribe en una carpeta temporal y solo al final sustituye la instalada, conservando los ajustes. El manifest se
  valida con esquema propio y tolerante; uno ilegible no se instala, y un ajuste de extensión ilegible lanza (reescribirlo vacío
  borraría la configuración del usuario). El formato se midió en la extensión HuginnDB de Claude Desktop 2.16120.0 (`manifest_version` 0.3).
- **Estado de MCP sin gastar turno:** `mcp_status` tras `initialize` contesta en ~2,3 s (medido en 2.1.284); los recién arrancados salen
  `pending`, así que se vuelve a preguntar hasta que ninguno lo esté o venza el plazo (se devuelve la última respuesta). Solo se
  guardan nombre, estado y scope: `config` lleva `env` y `headers`. Las cuentas se sondean EN SERIE (cada sondeo es un CLI entero
  con todos sus MCP arrancando). La caché de estado solo guarda cuentas que Mage conoce, y una caché ilegible se trata como vacía
  (perderla solo obliga a volver a comprobar).
- **Autenticar un MCP con OAuth** (medido en 2.1.285): `mcp_authenticate` contesta en ~6 s con una `authUrl`; el CLI no abre el
  navegador en headless (la abre quien pide), escucha el callback en `localhost:<callbackPort>` mientras el proceso siga vivo y
  guarda el token en el `.credentials.json` de SU config dir. Por eso el plazo es de minutos y no de segundos. Los conectores de
  claude.ai se completan en su web (`callbackExpected: false`). Nunca se emite la `authUrl` cruda ni la respuesta; la URL solo la
  abre `openAuthorizationUrl` (https o http de loopback).
- **Migración de «Solo en…»:** el diálogo antiguo ofrecía las cuentas de Codex bajo Claude y guardaba `claude|<carpeta>`, que no
  cargaba nada; se corrige al destino de Codex de esa cuenta.

### Auto-update
- `electron-updater` se carga en diferido: el import estático metía el paquete y su cierre transitivo en el bundle de `main`
  (945 kB → 373 kB medidos, el 60 %), y se parseaba siempre, incluso en desarrollo, donde la política sale por `!isPackaged`. No se
  instancia sin empaquetar porque sin `app-update.yml` lanza al primer acceso.
- Los mensajes internos del updater bajan a `debug` pero no se tiran, porque si un update no llega es lo único que lo explica; todos
  pasan por `summarizeUpdaterMessage` (primera línea, 200 caracteres) porque un 404 de GitHub trae la respuesta HTTP entera
  (~2 KB con cabeceras y `Set-Cookie`, medido). Sin consola, la app empaquetada no tendría suscriptor del LogBus: se refleja también en la consola.
- Un fallo del updater es `warn`, no `error`: no poder mirar si hay versión nueva no rompe nada, pero nunca se calla. Una vez
  `ready`, solo la cambia OTRA versión: las comprobaciones periódicas no pueden esconder una actualización ya en disco, ni cortar
  una descarga en curso. Las notas de versión se aceptan como Markdown; el HTML del feed se descarta a propósito (pintar HTML de la
  red en el renderer abre la puerta a lo que traiga). `installUpdate` solo actúa con una versión descargada y `quitAndInstall`
  pasa por `before-quit` (por eso el cierre no pregunta).
- Techo asumido: sin opt-out del usuario, sin canal beta ni barra de progreso. Si una descarga se cuelga sin emitir nada,
  `checkInFlight` queda en `true` hasta reiniciar (mejora: plazo máximo al «en vuelo»).
- Contrato con las versiones instaladas, que no se puede romper: el updater lee `latest.yml` del canal (`publish: github`),
  descarga el `.exe` NSIS que nombra (`mage-${version}.exe`) y lo lanza con `--updated` (más `--force-run`, y `/S` si la
  instalación es silenciosa). Lo decide el código de la versión INSTALADA: hasta la 0.1.9, `quitAndInstall(false, true)` (se ve la
  ventanita del instalador); desde la 0.1.10, `quitAndInstall(true, true)` (ninguna ventana, Mage vuelve sola).

### Instalador de Windows
- El `.exe` es un NSIS **de un clic y por usuario** (`electron-builder.yml` › `nsis`): sin páginas ni cuadro de idioma, solo la
  ventanita de extracción, y al acabar abre Mage, que enseña su bienvenida y aplica él las opciones (ver
  [interfaz.md › Bienvenida](interfaz.md#bienvenida)). El `.msi` sigue asistido, para `msiexec /qn` y directivas.
- `resources/brand/installer.nsh` solo hace lo que no puede hacer Mage: escribe el idioma del instalador (el del sistema, `es` o
  `en`) en `installer-language` en una instalación nueva, y al desinstalar de verdad (no en `--updated`) saca del PATH la carpeta
  del lanzador, la pusiera Mage o un instalador asistido anterior.
- Pasar de asistido a un clic sobre instalaciones existentes: la plantilla lee `InstallLocation` de `HKCU\Software\<GUID del
  appId>` y reinstala AHÍ, también una carpeta no estándar elegida con el asistido. El asistido usa el `productName` para la
  carpeta por defecto y el de un clic el `name` del paquete; en Mage son `Mage` y `mage`, la misma carpeta en Windows.
- **Prueba de punta a punta** (`scripts/update-test.mjs`, solo Windows, sin publicar nada): `build` construye la versión del
  paquete y la siguiente (parche + 1) como otra app (`MageUpdateTest`: otro appId, carpeta, userData y accesos, así que la Mage
  instalada no se toca), `build-from <árbol>` el instalador de otro árbol (un `git worktree` de un tag, en una ruta corta: makensis
  no abre rutas de más de 260 caracteres), `serve` sirve la siguiente en 127.0.0.1:8765, `launch` abre la app instalada con un
  perfil de usuario temporal y `drive <acción>` la maneja por CDP (puerto 9275): `state`, `complete-onboarding`, `wait-ready`,
  `install-update`, `accounts`, `welcome path=1 desktopShortcut=0 openAtLogin=1 --shots=<carpeta>` y `login-off`.
- **La app de prueba arranca con un perfil temporal.** `launch` crea una carpeta temporal y abre la app con `USERPROFILE`, `HOME`, `APPDATA`
  y `LOCALAPPDATA` dentro de ella (`scripts/lib/updateTestProfile.mjs`): antes comprueba que `os.homedir()` del ejecutable
  empaquetado (como node, con `ELECTRON_RUN_AS_NODE`) da esa carpeta y, ya abierta, que todas las cuentas que lista cuelgan de
  ella. Cuando no queda ningún proceso de la prueba (ni de la carpeta de instalación ni del perfil) durante 15 s, borra la carpeta.
- **La app de prueba no vuelve sola tras actualizar.** La plantilla NSIS de un clic relanza la app con `explorer.exe` y el
  entorno REAL (medido: volvía con el `userData` y las cuentas reales), y `runAfterFinish: false` no basta: Mage llama a
  `quitAndInstall(…, true)`, electron-updater pasa `--force-run` y la plantilla lo respeta siempre. Así que la build `to`
  de la prueba (solo ella; la Mage real sigue volviendo sola) lleva un `installer.nsh` derivado del de Mage que termina tras
  `customInstall` sin abrir la app (`installerWithoutRelaunch`). `launch` ve la versión nueva instalada, reabre la app con
  el mismo perfil temporal y comprueba por CDP que dice esa versión. Al acabar comprueba que en el perfil real no queda
  nada de la prueba (`realProfileLeftovers`): solo admite, y borra, lo que deja el instalador `from`, que se ejecuta fuera
  de `launch` con el entorno real (medido): `installer-language` en `%APPDATA%\MageUpdateTest` y la copia de sí mismo
  (`installer.exe`) que la plantilla NSIS guarda en `%LOCALAPPDATA%\mage-update-test-updater`.
- **AppUserModelID.** Las notificaciones y el inicio con sesión van a nombre del AppUserModelID, que es el `appId` con el que se
  empaquetó: el hook `afterPack` (`scripts/after-pack.mjs`) lo escribe en `resources/app-id` y main lo lee al arrancar
  (`src/main/os/appUserModelId.ts`; sin empaquetar, el ejecutable). Mage es `com.m4raa.mage` y no puede cambiar (rompería lo ya
  registrado); la app de prueba lleva el suyo (`com.m4raa.mage.updatetest`) y no pisa el inicio con sesión de Mage.

### Idioma, notificaciones, estado y avisos
- El instalador de Windows deja `es` o `en` en `installer-language` (userData) como preferencia inicial mientras no haya otra en
  Ajustes; un contenido que no se entiende se avisa y se sigue al sistema. `UiLanguageService` resuelve el idioma una vez y solo
  difunde cuando cambia el idioma, el formato o el idioma del sistema; al cambiar, `main` rehace el menú del tray y la lista de salto.
  `app.getPreferredSystemLanguages()` respeta `LANGUAGE` en Linux (medido).
- **Notificaciones con clic:** la `Notification` se guarda hasta `click` o `close`, porque sin referencia viva el recolector se la
  lleva y su evento nunca se emite. Se mira el foco de la ventana que la pidió, no solo el de la principal. Mejora pendiente: si la
  ventana hubo que recrearla, su renderer aún no escucha y el destino se pierde (queda solo el foco). `parseNotifyParams` es
  estricto y no vuelca el payload en el error (puede traer texto del usuario).
- **Estado de Claude:** una sola entrada en caché de 60 s (es global, no por cuenta) y un plazo de 15 s por consulta (sin él, una
  conexión colgada deja el panel girando para siempre). La respuesta se valida laxamente y cualquier indicador desconocido se
  normaliza a `none`.
- **Sin pantalla:** `--headless`, o Linux sin `DISPLAY`/`WAYLAND_DISPLAY`. En Linux sin pantalla se pide `--password-store=gnome-libsecret`
  antes de `ready` porque, sin él, Chromium elige `basic_text` aunque haya llavero desbloqueado (medido) y la bóveda no se podría
  usar nunca; con pantalla no se fuerza, porque dejaría ilegibles las bóvedas ya existentes (kwallet en KDE). La instancia que
  pierde el lock dice la verdad si la que lo tiene es un host sin pantalla (no promete enfocar una ventana que no existe) y una
  petición de GUI a un host sin pantalla nunca crea ventana, reinicia ni mata sesiones.

### Arranque y cierre de `index.ts`
- **El lock se pide antes de `ready`:** cuanto menos haya arrancado la segunda instancia, mejor. Sin él, dos instancias escriben a
  la vez `workspace-state.json` y `app-settings.json` (gana el último `rename`) y el usuario pierde pestañas o ajustes sin ver un
  error. La instancia que no obtiene el lock lo dice por stderr (si no, el usuario concluía «el dev no aplica mis cambios»,
  y pasó de verdad) y `whenReady` sale pronto sin registrar IPC ni ventanas. El perfil de desarrollo por defecto es propio; dos
  arranques con el MISMO perfil siguen compartiendo lock.
- **Singletons perezosos:** `app.getPath('userData')` solo es válido tras `whenReady` y `safeStorage` no cifra antes de `ready`, así
  que los almacenes se construyen en el primer uso. Los que se construyen a nivel de módulo no deben llamar a nada que dependa de
  `userData` ni de `safeStorage`.
- **La bóveda se evalúa una vez** (`assessVaultOnce`), tras `ready` y antes de admitir sesiones, IPC y host, y también en la rama sin
  pantalla; no cambia mientras el proceso viva (habilitarla exige reiniciar). `currentVaultStatus` lanza si se usa antes de comprobarla.
- **Antes de la primera ventana** se ejecuta `prepareSessionServices`: la primera sesión ya debe recibir los MCP importados y los
  secretos en la bóveda. Las migraciones son idempotentes y, si fallan, dejan el fichero como estaba para reintentar en el siguiente arranque.
- **El host local falla sin tumbar la interfaz** (ruta de socket demasiado larga, dirección ocupada): el motivo queda en el log y el
  renderer lo muestra como aviso persistente; `StartupWarningsGet` espera al arranque del host para no depender de quién llega antes.
  En modo sin pantalla un fallo del host sí cierra el proceso, porque no tiene otra razón de existir.
- **Sondeo de modelos aplazado y apagable** con `MAGE_SKIP_MODEL_PROBE=1` (el contrato de `verify:gui` es no lanzar nunca el CLI).
- **`before-quit`**, por orden: `isQuitting = true` (desde aquí ninguna ventana pregunta al cerrarse; un `quitAndInstall` se quedaría
  sin instalar si una ventana cancelara la salida), cerrar el host (token, dirección y socket salen del disco ya porque `before-quit`
  no espera a nada asíncrono), parar las sesiones, cerrar los navegadores, y DESPUÉS liberar los locks de conversación; por último el
  barrido de borradores, abortar las lecturas de transcripción y liberar ventanas auxiliares.
- `window-all-closed` no sale: el tray mantiene Mage residente (el menú del tray ofrece «Salir»). En macOS se sigue vivo sin ventanas y
  `activate` solo trae la principal si no queda ninguna a la vista.
- En desarrollo no se pasa `refreshSession` al servicio de uso ni a los artifacts: dev no añade otro renovador de tokens sobre los
  tokens de HOME compartidos con la instalada.
- **Una instancia, N ventanas:** lo que vive en `main` (ajustes, temas, permisos, cuentas, sesiones) es común; por ventana solo cambian
  el workspace del renderer (`workspace-state.json` en la principal y `workspace-state-<windowId>.json` en las demás) y la disposición
  de paneles (`panels-layout*.json`). El id es estable (se reasigna el hueco libre más bajo) y cada ventana recupera lo suyo sin dejar
  ficheros huérfanos. `main` identifica a quien habla por su `webContents`, nunca por un id que mande el renderer. `createWorkbenchWindow` es la
  única fábrica de ventanas del workbench, así que todas comparten las mismas `webPreferences`.
- **Jump list de Windows:** se refresca al arrancar y al recuperar el foco, nunca al guardar el estado del workspace (ese guardado se
  dispara en cada cambio de pestaña, modelo o carpeta y el escaneo del disco es síncrono: 319 ms de `main` bloqueado por cambio de
  pestaña, medido). Las cuentas comparten `projects/` por junction, así que se resuelve la ruta real y no se escanea dos veces la misma
  (con 4 cuentas se repetía 3/4 del trabajo). El argv del clic viene de fuera: la cuenta se valida antes de escanear su carpeta.
- **Rutas fuera del cwd sin pregunta:** solo `plans/`, la memoria (`projects/<slug>/memory/`) y el scratchpad del CLI, ancladas por
  estructura y nunca por prefijo ni el config dir entero (ahí vive `.credentials.json`); el resto de rutas fuera de la carpeta exige
  la aprobación del usuario por fichero y por ejecución.
- **Opacidad de fondo:** en Windows 11 se activa el acrílico del sistema y el fondo de la ventana pasa a transparente; sin material detrás
  el alfa del renderer sería alfa sobre negro. `setBackgroundMaterial` no existe en macOS/Linux (el equivalente, `vibrancy`, no se ha verificado).
- **Frontera de confianza en el lanzamiento:** `launchSession` valida carpeta de confianza y cuenta en el único punto por el que pasan todos
  los arranques (pestaña nueva, `--resume`, restaurar el workspace, dividir el panel); el renderer pregunta antes solo para enseñar un diálogo.
  Sin esa validación de la cuenta, un `accountDir` arbitrario correría un CLI contra un config dir ajeno, con sus credenciales y hooks.

## Cómo se prueba

- **`src/main/os/*.test.ts`** — un test por módulo con dependencias inyectadas (SO, FS, PATH, reloj): resolutores
  (`claudeBinaryResolver`, `agyBinaryResolver`, `codexBinaryResolver`, `ghBinaryResolver`, `gitBinaryResolver`,
  `agentBinaryResolver`, `commandOnPath`, `shellResolver`), `agentEnv` (incluida la lista negra, que el test compara contra
  `BLOCKED_AGENT_ENV_VARS`), `atomicFile`, `renameRetry`, `pathUtils`, `resolvedPath`, `linkService`, `processTree`,
  `workspaceTrust`, `scratchWorkspace`, `openWithService`, `jumpList`, `testHome`, `developmentProfile`, `claudeVersion` y `childStdin`.
  Los de `mediaPermissions` y `microphoneAccess` se describen en [voz.md](voz.md).
- **`src/main/locks/*.test.ts`** — núcleo con FS y reloj falsos (adquisición, huérfanos, latido, pérdida), el tick del latido
  y el IPC; `sharedConfigCas.integration.test.ts` (en `config/`) prueba el CAS contra disco real.
- **`src/main/config/*.test.ts`** — una prueba por módulo puro (`mcpInventory`, `mcpImport`, `mcpCommonEdit`, `mcpCommonSecrets`,
  `mcpProviderTranslate`, `mcpExtensions`, `mcpbArchive`, `agyExportCleanup`, `mcpStatusProbe`, `mcpStatusCache`, `mcpAuthFlow`, `mcpIpc`,
  `codexMcp`, `sharedConfigService`, `effectiveSettingsService`).
- **`src/main/update/updatePolicy.test.ts`**, **`src/main/startupMode.test.ts`**, **`src/main/i18n/*.test.ts`**,
  **`src/main/notifications/*.test.ts`** y **`src/main/status/*.test.ts`** — lógica pura con reloj, `fetch` y `Notification` falsos.
- **`pnpm verify:gui`** (`scripts/verify-gui.mjs`), comprobaciones que tocan esta área: «F2.8: una conversación abierta en otra
  instancia se ve en solo lectura y, muerta esa, pasa sola a esta» (dos perfiles aislados y la carpeta de locks del harness);
  la tanda «MCP y conectores: …» (inventario sin valores de `env` en el DOM, edición de un común, importar, «Autenticar» con
  el CLI falso `MAGE_MCP_FAKE_CLI`, extensiones con el secreto en la bóveda, la oferta de quitar lo que exportó «Sincronizar con
  agy» con `MAGE_MCP_FAKE_SOURCES`);
  «F3.1: cambiar el idioma repinta sin reiniciar y persiste tras recargar»; «F1.3 #15: Buscar actualizaciones responde con su estado
  y una versión lista abre su diálogo»; «F1.10: confianza persistida entre reinicios completos», «Seguridad: la carpeta sin
  autorizar pide confianza y el dialogo no se descarta solo» y «Ajustes › Carpetas de confianza: una carpeta scratch autorizada
  no sale en la lista y sigue sin preguntar»; y «2.9.b: la seccion Hooks y permisos carga». El harness arranca con `MAGE_TEST_HOME`,
  `MAGE_TEST_CONVERSATION_LOCKS_DIR` y `MAGE_SKIP_MODEL_PROBE`.
