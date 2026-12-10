# Capacidades, instrucciones, memoria y menciones

Esta área reúne lo que el usuario ve en las secciones de Ajustes «Skills», «Plugins» y «MCP y conectores» (la
biblioteca, `src/main/capabilities/`, es el módulo que hay detrás de su «Añadir desde el catálogo»), y en el
Inspector (Instrucciones, Memoria) y el popover `@`: las **capacidades** que se instalan en una cuenta (skills,
plugins, MCP), las **instrucciones** (`CLAUDE.md`) que aplica el CLI y cómo Mage se las pasa a Codex y agy,
la **memoria** del proyecto y las **menciones** de ficheros en un mensaje. Casi todo es lectura de disco con
el sistema de ficheros inyectado; lo único que escribe es el instalador de la biblioteca.

Los MCP que el usuario da de alta a mano (servidores, conectores, extensiones) no viven aquí sino en
`src/main/config/`; de esta área solo salen los MCP de la biblioteca (ver «Fuente MCP de la biblioteca»).
El servidor MCP del propio Mage está en [mcp-y-host.md](mcp-y-host.md).

## Piezas

Biblioteca y paquetes (`src/main/capabilities/`):
- `capabilityPackage.ts` — esquema Zod de un paquete de capacidad (frontera de todo lo que llega de fuera).
- `installRoute.ts` — a qué ruta de instalación va un paquete (`native`, `ownedFiles`, `mageMcp`) y dónde cae una skill.
- `nativeCommands.ts` — los comandos exactos de `claude`/`codex` para instalar, quitar y listar MCP y plugins.
- `nativeRunner.ts` y `commandRunner.ts` — ejecutan esos comandos con el entorno saneado y sin shell.
- `ownedFilesInstaller.ts`, `ownershipRegistry.ts`, `capabilityFs.ts` — instalador transaccional de ficheros propios y su registro de propiedad.
- `catalog/libraryCatalog.ts`, `catalog/libraryPreview.ts`, `catalog/catalog.json` — el catálogo incluido en la app y la vista previa sin efectos.
- `library/libraryService.ts` — el ciclo instalar / activar / desactivar / actualizar / quitar, por cuenta y motor.
- `library/libraryState.ts`, `library/librarySecrets.ts`, `library/libraryMcpSource.ts`, `library/libraryIpc.ts`, `library/testLibraryAccount.ts` — estado en disco, claves en la bóveda, fuente MCP, frontera IPC y cuentas de prueba.
- `overview/capabilitiesOverview.ts`, `pluginFiles.ts`, `policyFiles.ts`, `skillsOnDisk.ts`, `skillFiles.ts`, `capabilitiesIpc.ts` — lectura de lo que una cuenta de Claude tiene en disco (políticas, plugins, skills) y su frontera IPC.
- `memoryCapabilityFs.ts` — sistema de ficheros en memoria, solo para tests.

Plugins y hooks de Codex y agy (`src/main/capabilities/provider/`, solo lectura):
- `providerPlugins.ts` — lee la salida de `agy plugin list --json` y `codex plugin list --json` (Zod tolerante).
- `providerHooks.ts` — lee un `hooks.json` de un proveedor (tres formas, ver abajo).
- `providerSkills.ts` — lee las skills de una cuenta de Codex (`<CODEX_HOME>/skills`).
- `providerPluginsCache.ts` — la última lista de plugins buena de cada cuenta de Codex, en `<userData>/provider-plugins-cache.json`.
- `providerCapabilitiesService.ts` — resuelve la cuenta, lanza el CLI y lee el fichero, con las dependencias inyectadas.
- `providerCapabilitiesIpc.ts` — frontera IPC (`capabilities:providerPlugins` y `capabilities:providerHooks`); los tipos compartidos están en `src/shared/providerCapabilities.ts` y el cableado de `main`, en `registerProviderCapabilitiesIpcFromMain` (`src/main/index.ts`).

Instrucciones, memoria y menciones:
- `src/main/instructions/instructionsService.ts` — lee el `CLAUDE.md` de usuario y de proyecto para el Inspector, en el orden en que los carga el CLI (y, en una cuenta alternativa de Claude, antes el global de la principal).
- `src/main/instructions/instructionsBridge.ts` — decide qué `CLAUDE.md` se «puentea» a Codex (AGENTS.md) y agy (GEMINI.md), y qué global se añade a Claude con una cuenta alternativa.
- `src/main/instructions/claudeImports.ts` — resuelve los `@imports` de ese `CLAUDE.md` global como los resuelve el CLI.
- `src/main/memory/memoryService.ts` — lee los `.md` de la memoria de un proyecto.
- `src/main/mentions/fileIndex.ts`, `walkFiles.ts` — índice de ficheros para el popover `@`.
- `src/main/mentions/mentionGuard.ts`, `mentionKind.ts`, `mentionResolver.ts`, `mentionDelivery.ts`, `mentionPreview.ts`, `mentionsIpc.ts` — resolución de menciones al enviar y vista previa.

## Cómo funciona

**Biblioteca.** El renderer pide `LibraryView` y recibe el catálogo, las cuentas y lo instalado
(`libraryService` › `view`). Para una acción llega `LibraryApply` con `{ packageId, engine, accountDir, action }`;
`libraryIpc` › `registerLibraryIpc` lo valida con Zod y llama a `LibraryService.apply`. Cada acción pasa por
una cola (`enqueue`) y, según `installRoute` › `installRouteFor`, sigue una de tres rutas:

```
skill            → ownedFiles → installOwnedFiles  (ficheros bajo <configDir>/skills/<id>/, registro de propiedad)
plugin, MCP      → native     → claude|codex plugin|mcp add …  (gestor del propio CLI, entorno saneado)
MCP con clave    → mageMcp    → clave a la bóveda + registro en library.json; Mage lo añade en cada lanzamiento
```

Tras una acción `done`, `libraryIpc` llama a `afterApply` y main refresca el catálogo «/» de la skill. El
estado (`library.json`) y el registro de propiedad (`ownership.json`) viven en `<userData>/capabilities/`.

**Vista previa.** `libraryPreview` › `previewInstall` recibe solo datos (sin FS ni ejecutor) y devuelve los
ficheros con su hash, los comandos tal como se verían en una terminal, los componentes y el bloqueo si lo hay.
Los bloqueos se evalúan en orden: motor no declarado, plataforma no soportada, necesita claves (y no es un
MCP stdio), tipo no instalable (agentes y hooks sueltos).

**Lectura de una cuenta de Claude.** `capabilitiesOverview` › `readCapabilitiesOverview` junta políticas
(`policy-limits.json`, `remote-settings.json`), ajustes gestionados del equipo, plugins (`installed_plugins.json` +
la clave `enabledPlugins` de `settings.json`) y las skills del disco (`skillsOnDisk`). `readPluginCatalog` arma
«Descubrir» con los marketplaces que la cuenta ya conoce. `skillFiles` › `readSkillFile` lee el `SKILL.md` de
una skill desde las raíces conocidas y `uninstallSkill` borra las propias o las del proyecto.

**Skills de Codex.** `providerSkills` › `readCodexSkills` lista, en solo lectura, `<CODEX_HOME>/skills/<carpeta>/SKILL.md` (la forma que ya usa la biblioteca al instalar) y las que trae el propio CLI en `skills/.system/<carpeta>/SKILL.md`, marcadas como «Del CLI» (`system`). El nombre es el `name` del frontmatter o, sin él, la carpeta; una carpeta sin `SKILL.md` o una carpeta oculta que no es `.system` no cuenta; con dos del mismo nombre gana la propia. Sale por `capabilities:providerSkills` (`ProviderCapabilitiesService.skills`, solo Codex: agy trae sus skills dentro de sus plugins y pedirlas lanza). No se lanza ningún CLI y nada se copia entre proveedores.

**Skills comunes entre proveedores.** La carpeta común es `~/.claude/skills` (la que comparten las cuentas de Claude, `SHARED_FOLDERS` de `accountService.ts`) y a **agy** llega por copias y a **Codex** por enlaces de directorio, sincronizados al lanzar (un enlace se quita sin seguir su destino): a **agy**, una copia de cada skill dentro de `<carpeta de cuenta>\.agents\skills` (`agySkillCopies.ts`, ver `motor.md#invariantes-y-trampas`); a **Codex**, un enlace por skill dentro de `<CODEX_HOME>/skills` (`codexHomeSkills.ts`) y solo en las cuentas de Codex de Mage, no en el `~/.codex` por defecto. Por skill y no con la carpeta entera porque Codex escribe su carpeta `.system` en `skills` (medido en 0.164 con `spike/codex-skills-spike.mjs`: con `skills` enlazada a otra carpeta, la escribe en el destino, y ensuciaría la de Claude). Los enlaces propios se anotan en `<CODEX_HOME>/.mage-skill-links.json`; una skill que ya es una carpeta real en la cuenta (la instaló el usuario) se deja, y el enlace de una skill que ya no está en la común se quita. Codex sigue los enlaces (`scope: user`), también los que son a su vez un enlace del usuario; agy solo ve carpetas reales dentro de `.agents\skills`, por eso las copia: no sigue ningún enlace que sea una entrada de esa carpeta (medido en 1.5.25, ver `motor.md#invariantes-y-trampas`).

**Caché de los plugins de Codex.** `codex plugin list --json` tarda ≈91 s la primera vez con marketplaces remotos, así que `ProviderCapabilitiesService.plugins` guarda cada lista buena en `<userData>/provider-plugins-cache.json` (`providerPluginsCache`), por cuenta (clave `codex|<CODEX_HOME>`) y con la fecha en que se leyó, y `cachedPlugins` (canal `capabilities:providerPluginsCached`) la devuelve al instante, sin lanzar nada. Una lista que falla o que no tiene la forma esperada no toca la caché. La caché es un detalle de comodidad: ausente, ilegible o con otra forma se trata como vacía y se avisa al log, sin el contenido; un fallo al escribirla se avisa y no impide enseñar la lista recién leída. agy no se cachea (su lista es rápida) y `cachedPlugins` le devuelve `null`. En Ajustes el grupo pide las dos cosas a la vez (`providerCapabilitiesModel` › `pluginsView`): sin lista guardada dice «Leyendo…»; con ella la enseña al momento con la marca «Actualizando…» y su fecha, y la recién leída la reemplaza al llegar (llegue antes o después de la guardada); si la lectura falla, se queda la guardada con su fecha y el motivo. No hay caducidad: una lista vieja se ve hasta que una nueva la sustituya.

**Plugins y hooks por proveedor.** Los formatos de Claude, Codex y agy no son compatibles, así que cada proveedor enseña SOLO lo suyo, en su formato, y Mage no copia ni traduce nada entre ellos ni instala, activa o quita nada de Codex o agy (la sección dice con qué comando se gestionan). Claude sigue como siempre (`capabilitiesOverview`, `installed_plugins.json`, `settings.json`). Para una cuenta de Codex o agy, `ProviderCapabilitiesService` hace dos cosas: `plugins` lanza `plugin list --json` con el entorno saneado y SIN ninguna clave (`plugin list` no habla con un modelo) y `hooks` lee el `hooks.json` del proveedor. Cada proveedor se lanza con SU carpeta: Codex con el `CODEX_HOME` de la cuenta (`runNativeCommand`, el mismo que los comandos nativos) y agy con el perfil de la cuenta como `USERPROFILE`, que es como agy resuelve su casa, y el `HOME` real para que git encuentre su configuración. En Ajustes, Plugins y la pestaña Hooks de «Hooks y permisos» pintan un grupo por proveedor (`ProviderCapabilityGroups.tsx`): con «Todos» salen uno debajo de otro, con el filtro por proveedor ([interfaz-paneles.md](interfaz-paneles.md)) sale solo el elegido y con «Otros», el aviso de que no hay nada.

**«Siempre» en los permisos, por proveedor.** Claude tiene «permitir siempre» nativo (la regla va al `settings.json` de la cuenta y la aplica su CLI). Codex y agy no: Codex app-server solo tiene «esta vez» y «esta sesión», y agy por ACP solo «esta vez» y no aplica las reglas de su `settings.json`. En los dos lo implementa Mage en el adapter, con un único modelo de reglas compartido (`src/shared/alwaysRules.ts`: la línea exacta de un comando y `edit(<carpeta>)` para editar dentro de la carpeta de trabajo; agy añade sus reglas MCP). Las reglas son de Mage, no del CLI: las de Codex van por cuenta en `codexAlwaysRules` y las de agy en `agyCommandRules`, ambas en los ajustes de Mage y nunca en la carpeta del CLI, y se editan en Ajustes › Hooks y permisos › Reglas, cada una en su grupo. Codex contesta `accept` (nunca `acceptForSession`) y no usa su enmienda de execpolicy, para que borrar una regla la revoque en el acto. El detalle y lo medido, en [motor.md](motor.md) («Siempre» en cada proveedor).

**Instrucciones y puente.** `InstructionsService` › `read` devuelve siempre dos ficheros, en el orden en que llegan
al agente. Para Claude es el orden en que los carga el CLI (medido en 2.1.333 con `spike/claude-instructions-order-spike.mjs`,
contra el servidor Messages falso y una cuenta por clave de prueba): primero el `--append-system-prompt` de Mage, que va
en el prompt de sistema; después, ya en los mensajes, el `CLAUDE.md` de la carpeta de cuenta, los de las carpetas padre
del proyecto, el del proyecto, el de `<proyecto>/.claude/` y el `CLAUDE.local.md`. El Inspector enseña de esos el global
de la principal (solo en una cuenta alternativa, ver abajo), el de la cuenta y el del proyecto, en ese orden; los demás
no los lee. Para una pestaña de Codex o agy delega en `instructionsBridge` › `inspectBridge`, el mismo
cálculo que usa el lanzamiento, para que el Inspector diga lo que el agente recibe de verdad, y ahí el orden es
también **el global primero y el del proyecto después**. El CLI aplica lo último ante un conflicto, y entre una
instrucción global y otra del proyecto debe ganar la del proyecto (más específica), como en Claude. En el
lanzamiento, `src/main/instructions/agyBridgeFolder.ts` escribe un `GEMINI.md` por conversación en una carpeta de
`userData` que el adapter pasa a agy en `additionalDirectories` cuando agy aún no la tiene (agy guarda la ruta en la
conversación y relee el fichero en cada turno, así que Mage la reescribe al abrirla y antes de cada prompt y la borra con
ella; ver [motor.md](motor.md#invariantes-y-trampas)); su texto lo compone `agyBridgeText`: los `GEMINI.md`/`AGENTS.md` globales
de la casa real del usuario, que `--gemini-dir` hace que agy no lea solo, y los `CLAUDE.md` puenteados, en ese orden: solo
lo del usuario, que agy aplica con la prioridad de sus propias reglas). Las instrucciones propias de Mage (las del proyecto
de Mage, las de una tarea y el contexto importado) NO van ahí: viajan en el `append` del prompt de sistema de la conversación
nueva (`session/new._meta.antigravity.systemPrompt.append`), que queda por debajo de las reglas del usuario y no compite con
ellas; nunca el mismo texto por las dos vías. agy guarda ese `append` en la conversación (medido en 1.5.25): al reanudarla
(`session/load`) o bifurcarla (`session/fork`) no se vuelve a mandar, porque se duplicaría. El `CLAUDE.md` global llega a agy ADEMÁS de su `GEMINI.md` global (las instrucciones globales
del usuario se aplican todas), y si dicen lo mismo, una sola vez; solo el `GEMINI.md`/`AGENTS.md` del proyecto, si
existe, hace que no se puentee el `CLAUDE.md` del proyecto. `codexAdapter` mete el `CLAUDE.md` global en
`developerInstructions` y el de proyecto por el fallback de nombres de Codex. Ver [motor.md](motor.md).

**Instrucciones globales en las cuentas alternativas de Claude.** El CLI lee el `CLAUDE.md` de SU carpeta de
cuenta (`CLAUDE_CONFIG_DIR`): en una cuenta alternativa, el global de la principal (`~/.claude/CLAUDE.md`) no
llega. `instructionsBridge` › `claudeGlobalInstructions` lo calcula (principal → nada; alternativa, con o sin
`CLAUDE.md` propio → el global; sin global o vacío → nada) y `claudeAdapter` lo antepone al
`--append-system-prompt`. El Inspector lo enseña como primer fichero (`scope: 'global'`) con la misma decisión
(`claudeGlobalSource`). Mage no escribe en ninguna carpeta de cuenta.

**Menciones.** `fileIndex` › `search` lista los ficheros de la carpeta (git, o recorrido si no hay repo), los
ordena con `rankPaths` y mide clase y tamaño solo de los pocos resultados. Al enviar, `mentionResolver` ›
`resolveMentions` rehace todo leyendo el disco: `guardMention` comprueba confianza y ruta real, `classifyMention`
decide la clase y `planDelivery` (`src/shared/mentionDelivery.ts`) decide cómo viaja (imagen adjunta,
documento cargado por main, texto en línea o solo la ruta). El resultado de cada mención queda en `outcomes`.

## Invariantes y trampas

**Paquetes y catálogo**
- `capabilityPackage` › `isSafeRelPath`: un `relPath` acaba convertido en ruta de disco, así que se rechazan
  `..`, rutas absolutas, `\` y `:` (unidad de Windows). Es la comprobación que impide escribir fuera del
  directorio de la capacidad.
- `capabilityPackage` › `PACKAGE_ID`: el id va en minúsculas a propósito, porque acaba en el nombre de un
  directorio y Windows no distingue mayúsculas. `reportDuplicatedRelPaths` compara también sin distinguirlas.
- `capabilityPackage` › `NATIVE_NAME` y `MARKETPLACE_REF`: nombres y referencias van como argumento a un CLI,
  por eso nunca pueden empezar por `-`; `source` del marketplace tampoco.
- `libraryCatalog` › `parseLibraryCatalog`: el catálogo viaja dentro de la app pero se valida como si viniera
  de fuera; uno inválido lanza al cargarlo y lo atrapa un test, nunca un usuario. Comprueba que la licencia de
  la ficha coincida con la del paquete y que lo «copiado» lleve contenido y lo «enlazado» solo `native`.
- `libraryCatalog` › `noBundledContents`: el catálogo incluido solo trae entradas enlazadas (tres MCP) y no lleva
  contenido copiado; el instalador de ficheros propios sigue ahí para entradas copiadas, que en los tests salen de
  `catalog/copiedSkillFixture.ts`.
- `libraryPreview` › `previewInstall`: por construcción no tiene efectos (no recibe FS ni ejecutor).
  `formatCommand` es solo para mostrar y nunca se ejecuta.

**Rutas de instalación**
- `installRoute` › `installRouteFor`: los agentes sueltos no se instalan (comparten `agents/` y el registro
  de propiedad trabaja con un directorio por paquete) y un hook suelto no tiene gestor: va dentro de un plugin.
  Un MCP con clave solo se admite como stdio.
- `installRoute` › `skillRoot`: exige el config dir absoluto de la cuenta y **nunca** cae al del usuario por
  defecto. Claude lee `<CLAUDE_CONFIG_DIR>/skills/<nombre>/SKILL.md`; Codex, la misma forma bajo
  `<CODEX_HOME>/skills/` (medido con la 0.1.8 de Mage). Ningún CLI se lanza para instalar una skill.

**Comandos nativos**
- `nativeCommands` (cabecera): Mage nunca edita `.claude.json` ni `config.toml`; llama a los comandos del CLI.
  `mcp add|remove|list` y `plugin list` se midieron con Claude Code 2.1.311 y Codex 0.164.0;
  `plugin install|uninstall|enable|disable <p>@<m> --scope user` se midieron de punta a punta con Claude Code
  2.1.319 en un config dir desechable. El `--scope` de install/uninstall y los `plugin add|remove` y
  `marketplace add` de Codex salen del `--help` (2.1.314 / 0.164.0) y **no se midieron de punta a punta**; la
  referencia fijada de un marketplace en Claude (`#<ref>` al final de la URL) tampoco.
- Instalar/desinstalar un plugin de Claude escribe en `plugins/`, que comparten todas las cuentas
  (`accountService` › `SHARED_FOLDERS`); activar y desactivar escriben `enabledPlugins` en el `settings.json`
  de LA cuenta (desactivar deja `false`).
- `nativeCommands` › `pluginActionCommand`: sin `-y`. Un plugin que se instala ejecutando un comando declarado
  por su marketplace **falla** y el error se enseña; Mage no acepta comandos ajenos en nombre del usuario.
- El `--` de `mcp add` separa el comando del servidor del resto: ningún argumento suyo se lee como opción del CLI.
- El marketplace no se quita al desinstalar un plugin: puede servir a otros.
- `nativeCommands` › `withPlatformLauncher`: en Windows `npx` es `npx.cmd` y ni Claude ni Codex lanzan un
  `.cmd` por su nombre; el servidor se envuelve en `cmd /c`, solo para los comandos de esa lista.
- `nativeRunner` › `buildNativeEnv`: el saneado (`scrubAgentEnv`) va primero y estos comandos no reciben ninguna
  clave, ni siquiera la de una cuenta de API: `mcp` y `plugin` no hablan con ningún modelo.
  `assertRunnable` exige config dir absoluto y que el comando sea del motor del contexto.
- `nativeRunner` › `runNativeCommands`: se ejecutan en serie; un plugin a medias (marketplace añadido,
  instalación fallida) se queda así y el error lleva la salida del CLI. El techo es de dos minutos
  (`NATIVE_COMMAND_TIMEOUT_MS`) porque `marketplace add` clona un repositorio.
- `commandRunner` › `toCommandResult`: un código numérico es la salida del CLI; un código de texto (`ENOENT`,
  `EACCES`, `maxBuffer`…) es que no arrancó o se cortó su salida, y eso lanza en vez de devolver un resultado.
  Se usa `execFile` sin shell (argumentos en array) y no `execCapture`, que descarta stderr y el código de salida.

**Instalador de ficheros propios**
- `ownershipRegistry` / `libraryState`: el esquema es **estricto** y un fichero corrupto lanza, nunca se
  sustituye por uno vacío; un registro mal leído acabaría borrando ficheros ajenos o quitando algo que Mage no
  instaló. Solo «no existe» equivale a vacío (`loadOwnershipRegistry`, `loadLibraryState`).
- `capabilityFs` › `CapabilityFs`: síncrono a propósito, para que una instalación entera corra sin ceder el
  bucle de eventos y dos operaciones de main no se intercalen.
- `ownedFilesInstaller` › `installOwnedFiles`: una colisión (ruta de otro paquete o fichero ajeno) se detecta
  **antes** de escribir nada. Si el usuario tocó un fichero propio, el estado es `modifiedByUser` y no se
  borra ni se pisa nada; `findModified` ignora un fichero propio ya ausente (el usuario lo borró).
- `ownedFilesInstaller` › `isOwnEntry` / `isInsideRoot`: una entrada es de esta instalación solo si su fichero
  cuelga de la raíz de ESTA cuenta; la misma skill instalada en dos cuentas comparte `packageId`, motor y ámbito.
- Instalar y actualizar son la misma operación, transaccional: `.stage-<id>` → se renombra conservando la versión
  anterior en `.prev-<id>` hasta verificar y guardar el registro (`commit`, `publish`, `rollback`).
  `rollback` usa `hadTarget` para no borrar un destino que sigue siendo la versión instalada si el fallo llegó
  antes de moverla. Borrar `.prev` va fuera del `try` a propósito: la versión nueva ya está publicada y
  registrada, y `recoverInterruptedUpdate` lo limpia si el proceso cae justo ahí.
- Límite conocido de `publish`: en una instalación **nueva**, una caída entre publicar y guardar el registro
  deja ficheros sin registrar que la siguiente instalación verá como ajenos. Mejora posible: un marcador en el stage.
- `ownedFilesInstaller` › `uninstallOwnedFiles`: borra solo lo propio con el hash intacto; lo que el usuario
  añadió se queda y los directorios vacíos no se borran. `discardChanges` solo lo pone la UI tras una segunda confirmación.
- `ownedFilesInstaller` › `verifyContents` y `verifyTree`: los bytes recibidos deben ser exactamente los declarados
  y se verifican de nuevo tras escribir.

**Servicio de la biblioteca**
- `libraryService` › `resolveTarget`: desde aquí manda el `configDir` de la lista de cuentas de main, nunca el que
  envió el renderer; una cuenta desconocida es un error de usuario.
- `libraryService` › `apply` / `enqueue`: las acciones van en cola. El `catch` de la cola no silencia nada (el
  error sigue en la promesa que recibe quien llama); solo evita que una acción fallida deje rechazada la cola.
- `libraryService` › `replaceNative`: lo nativo no tiene transacción; se quita la versión vieja y se instala la
  nueva, y si la nueva falla se reinstala la vieja (`rolledBack`, que no cambia el estado). Si tampoco se puede
  restaurar, el estado dice instalada una versión que no lo está; se arregla quitándola y reinstalando.
- `libraryService` › `foreignCodexServer`: `codex mcp add` con un nombre ocupado puede sobrescribirlo. A
  `install` y `enable` solo se llega sin un registro activo de Mage para esa clave, así que un nombre que ya
  exista es ajeno y se devuelve `collision`.
- `libraryService` › `settle`: el estado se guarda solo si la acción terminó `done`; `collision` y
  `modifiedByUser` lo dejan como estaba. Toda acción hecha devuelve `appliesOnNextSession`: las sesiones vivas no cambian.
- `libraryService` › `removeDiscardingChanges`: quitar una skill del catálogo que el usuario editó a mano pierde
  sus cambios; solo lo pide Ajustes › Skills tras una segunda confirmación, y `apply('remove')` sigue negándose.
- `libraryState` › `LibraryInstallRecord.package`: guarda una **copia** del paquete instalado para poder quitarlo
  o restaurarlo aunque una versión nueva del catálogo ya no lo tenga; `parseLibraryState` rechaza un registro cuyo
  paquete no coincide con su id y versión.
- `libraryService` › `LIBRARY_BLOCKS`: los bloqueos del renderer y los del catálogo son la misma lista; si
  divergen, no compila.

**Claves de los MCP con clave**
- `librarySecrets` › `librarySecretId`: una clave por (motor, huella de la cuenta, paquete, nombre); la huella
  es un hash de la ruta de la cuenta, normalizada a minúsculas en Windows y macOS.
- Ningún mensaje de error lleva el valor de una clave: `redactSecrets` oculta los `secrets` del payload antes de
  citarlo, y `assertSecretsAllowed` solo admite claves al instalar un MCP con clave.
- `libraryService` › `installKeyed`: la clave va a la bóveda y el registro al estado; si el estado no se guarda,
  la bóveda vuelve atrás. `enable` y `update` no piden la clave otra vez: tiene que seguir en la bóveda.
- `libraryMcpSource` › `resolveLibraryMcp`: tercera fuente de MCP de Mage. Los añade en cada lanzamiento de la
  cuenta y el motor donde se instalaron; la clave sale de la bóveda y viaja por `secrets` (nunca en un fichero ni
  en los argumentos de un comando). Un registro raro no tumba el lanzamiento: se omite con aviso.
- `testLibraryAccount` › `decideTestDir`: las cuentas de prueba de verify:gui solo existen sin empaquetar y
  estrictamente dentro del `userData`; el harness aísla el `userData` pero no el HOME, y la biblioteca no puede
  escribir en las cuentas reales de la máquina.

**Lectura de cuentas de Claude**
- `capabilitiesIpc` › `parseClaudeAccountDir`: solo se tocan cuentas de Claude que Mage conoce; el renderer no
  puede pedir que se lea ni se ejecute nada en una ruta cualquiera. `runPluginAction`: instalar solo desde un
  marketplace que la cuenta ya conoce (no se añade ninguno); quitar, activar o desactivar solo lo instalado en
  el ámbito de usuario.
- `capabilitiesOverview` › `managedSettingsDir`: la carpeta de ajustes gestionados se midió en las cadenas del
  binario de Claude Code 2.1.319 (el CLI la fija, sin variables de entorno): `C:\Program Files\ClaudeCode`,
  `/Library/Application Support/ClaudeCode`, `/etc/claude-code`. Con el HOME de prueba de verify:gui es una
  carpeta dentro de él, para no escribir nunca en la del sistema.
- `policyFiles` (cabecera): las formas de `policy-limits.json` y `remote-settings.json` se midieron con
  Claude Code 2.1.319 (2026-11-13) en seis cuentas; los nombres de las restricciones cambian por cuenta. El
  lector es tolerante a propósito: lo que no encaja se enseña como dato crudo y seguro, nunca se tira en silencio.
- `policyFiles` › `safeValueText` y `SENSITIVE_KEY`: un valor ajeno nunca sale tal cual: las claves sensibles
  (token, secret, key, auth, cookie, uuid…) se ocultan, los objetos se resumen por sus claves y los textos se recortan.
- `pluginFiles` › `parseEnabledPlugins`: de `settings.json` solo se lee `enabledPlugins`; el resto (env,
  permisos…) nunca sale de aquí. Un `settings.json` ilegible equivale a ningún plugin activo, como lo carga el CLI.
  Mage hereda esa clave entre cuentas al crearlas (`accountService` › `INHERITED_SETTINGS_KEYS`).
- `pluginFiles` (formas medidas, Claude Code 2.1.319): `installed_plugins.json` (versión 2, instalaciones por
  `<nombre>@<marketplace>`), `known_marketplaces.json`, `.claude-plugin/marketplace.json` y
  `plugin-catalog-cache.json`. Lo que «trae» un plugin se midió el 2026-11-29 en plugins reales: manifiesto
  `.claude-plugin/plugin.json` (`hooks` puede ser una ruta; `mcpServers`, una ruta o los servidores) y carpetas
  por defecto `skills/<n>/SKILL.md`, `commands/*.md`, `agents/*.md`, `hooks/hooks.json`, `.mcp.json`. Los `.toml`
  de `commands/` son de otros clientes y no cuentan. El directorio web de plugins no se lee.
- `pluginFiles` › `splitPluginId`: parte por el último `@`; sin `@` (o en la posición 0) no hay marketplace.
  `homepage` solo se acepta con `https://`.
- `skillFiles` (cabecera): `SKILL.md` solo se lee bajo las raíces medidas con Claude Code 2.1.319 (2026-11-14):
  `<cuenta>/skills/<base>` (a menudo un enlace del usuario a su repositorio, que se sigue),
  `<carpeta>/.claude/skills/<base>` del proyecto de la última sesión, `<cuenta>/skills/synced/<org>_<usuario>/<base>`
  de la organización y `<installPath>/skills/<s>` de un plugin `p:s`. La ruta la arma main con nombres validados;
  el renderer nunca la manda. `SKILL_MAX_BYTES` (256 KiB) deja margen sobre el mayor `SKILL.md` medido (134 680 bytes).
- `skillFiles` › `splitSkillName`: `prefijo:base`; cada parte debe ser un nombre válido, sin barras ni `..`.
  Con varias copias sincronizadas de la misma skill gana la primera por ruta (mejora posible: por fecha).
  `readSkillFile` lee entero antes de mirar el tope (mejora posible: un `stat`).
- `skillFiles` › `uninstallSkill` / `removeFolder`: solo se desinstalan las propias y las del proyecto; las de la
  organización se sincronizan desde claude.ai y las de un plugin se van con el plugin. Un enlace se quita como
  enlace (`unlink`, sin tocar lo que hay en su destino, también las junctions de Windows); una carpeta real solo
  si su ruta real cuelga de la raíz. Si la carpeta la dejó la biblioteca, se quita por ella (`removeThroughLibrary`)
  para que su registro no quede colgando.
- `skillsOnDisk` (cabecera): antes la lista salía de la caché del catálogo «/», que solo reescribe una sesión
  viva, y una skill añadida no salía hasta reiniciar Mage. Ahora se lee del disco. Una carpeta cuenta si tiene
  `SKILL.md`; el nombre es el `name` del frontmatter (el CLI lo usa como comando y pone la carpeta de alias,
  medido) o la carpeta. Las raíces van en orden de precedencia (propias, proyecto, organización, plugins
  **activados**) y con dos del mismo nombre gana la primera. `userSkillCommand` añade el sufijo ` (user)` que el
  CLI pone a la descripción de una skill propia (medido con 2.1.319).
- `capabilityFs` › `nodeSkillDiskFs`: `listFiles` no entra en los enlaces y las skills propias son a menudo
  enlaces del usuario; `listDirs` los devuelve y `exists` los sigue.

**Plugins y hooks de Codex y agy**
- `providerPlugins` (agy 1.5.24, 2026-12-05, plugins locales instalados en un HOME desechable con `agy plugin install <carpeta>`; las instalaciones de prueba no tocaron la configuración real): `agy plugin list --json` es una lista `[{ name, enabled, version, source, path, skills?, agents?, mcpServers?, hooks? }]` y `[]` si no hay ninguno (salida 0; sin `--json` dice «No plugins installed.»). Solo salen los componentes que el plugin trae. `source` es `claude-code` cuando agy convirtió un plugin de Claude. Los `hooks` de la lista son el nombre del plugin, no sus eventos. `agy plugin list` crea `.gemini/config/` en el perfil si no existía (el perfil es de Mage), y no necesita sesión iniciada.
- `providerPlugins` (Codex 0.164.0, 2026-12-05): `codex plugin list --json` es `{ installed: [...], available: [...] }`; cada instalado trae `pluginId` (`nombre@marketplace`), `name`, `marketplaceName`, `version`, `installed`, `enabled`, `source` (`{ source: "local", path }` o `{ source: "remote", id }`), `marketplaceSource`, `installPolicy` y `authPolicy`. Solo se leen los instalados (lo disponible en los marketplaces no es del usuario). La primera ejecución con una cuenta con marketplaces remotos tardó 91 s y las siguientes 1 s: por eso la última lista buena se guarda en disco (`providerPluginsCache`, abajo) y la pantalla dice «Leyendo…» solo si aún no hay ninguna; el techo es el de los comandos nativos (dos minutos). Con un `CODEX_HOME` vacío devuelve `{"installed":[],"available":[]}` al instante.
- Sin medir: los plugins de Codex no traen la lista de sus componentes (el CLI no la da), y el `enabled` ausente se enseña como «sin estado», nunca como activado.
- `providerHooks`: la forma MEDIDA es la del `hooks.json` que agy escribe dentro de un plugin al convertirlo, agrupada por plugin: `{ "<plugin>": { "<Evento>": [ { matcher, hooks: [ { type: "command", command, timeout } ] } ] } }` (agy traduce el matcher `Bash` a `run_command`: se enseña el que escribió agy). Las cadenas del binario de agy dicen que su propio fichero de usuario es `~/.gemini/config/hooks.json` (donde `~` es el perfil de la cuenta) y el de un proyecto, `<proyecto>/.agents/hooks.json`; Codex 0.164.0 lee un `hooks.json` por capa (la `[hooks]` de `config.toml` es la otra forma) y avisa si están las dos. **Ni el fichero de usuario de agy ni el de Codex se midieron con datos reales**: en la máquina de medida no había hooks propios en ninguno y escribir uno desde el CLI exige la interfaz interactiva de agy o un turno. Por eso el lector admite las tres formas plausibles (agrupada por plugin, eventos sueltos y envoltura `hooks` como la de Claude) y todo lo que no es un hook de comando o no encaja se cuenta en `unrecognized` y se enseña, nunca se tira en silencio. Solo se lee el fichero de la cuenta: ni el de proyecto de agy ni la `[hooks]` de `config.toml` de Codex.
- `providerCapabilitiesService` › `hooks`: un fichero que no existe es «el proveedor no tiene hooks propios»; uno que existe pero no es JSON se enseña con su motivo (`error`); cualquier otro fallo de lectura (permisos) lanza.
- `providerCapabilitiesService` › `homeOf`: una cuenta que Mage no conoce lanza con su valor y no lanza ningún CLI; el renderer nunca manda una ruta que se ejecute.

**Instrucciones y memoria**
- `instructionsBridge` (cabecera): qué lee cada CLI, medido. Codex (0.144.4): `AGENTS.override.md` / `AGENTS.md`
  del proyecto (de la raíz del repo al cwd) y del `CODEX_HOME`; **no** lee `CLAUDE.md`, salvo con
  `-c project_doc_fallback_filenames=["CLAUDE.md"]` y entonces solo en la carpeta sin `AGENTS.md`. agy (1.2.16,
  2026-10-05): `GEMINI.md` **y** `AGENTS.md` del proyecto y los globales `~/.gemini/{GEMINI,AGENTS}.md` y
  `~/.gemini/config/…`, donde `~` es el perfil de Mage; no lee `CLAUDE.md`. En 1.5.24 (por ACP) se re-midió que
  llegan al modelo el `~/.gemini/GEMINI.md` del perfil, el `GEMINI.md` de una carpeta de `--add-dir` y el
  `systemPrompt.append` de `session/new`, en ese orden, y que ante un conflicto el modelo aplica los `GEMINI.md`. En 1.5.25
  se midió que `session/new.additionalDirectories` carga el `GEMINI.md` igual que `--add-dir`, que agy guarda el `append`
  en la conversación y, de la carpeta, la RUTA: relee su `GEMINI.md` en cada turno, también tras `load` (sin la carpeta,
  contesta sin reglas). Mandar otra carpeta en `load` la suma a la guardada, solo si hay turno.
- `instructionsBridge` › `bridgedFiles`: se puentea solo si el fichero existe, no está vacío y el CLI no tiene el
  suyo en ese ámbito; si lo tiene, manda el suyo y no se añade nada (en agy esto vale solo para el del proyecto: el
  `CLAUDE.md` global llega además de su `GEMINI.md` global). Es deliberadamente corto: solo
  `<cwd>/CLAUDE.md`, sin subir por carpetas padre y sin resolver `@imports` (con la convención recomendada el
  `AGENTS.md` ya existe y no hay puente). Nunca se escribe en el repo ni en la config real.
- `instructionsBridge` › `claudeGlobalInstructions` y `claudeImports` › `resolveImports` (medido con
  `spike/claude-instructions-spike.mjs`, claude 2.1.333): el CLAUDE.md de la cuenta va en el primer mensaje de usuario
  y lo que Mage añade, en el prompt de sistema. El CLI resuelve los `@imports` relativos, absolutos, `~/…` y en
  cadena; no los de código en línea o en bloque ni una arroba pegada a una palabra; uno inexistente queda como
  texto. Por eso, y solo aquí, Mage los resuelve: el global de la principal debe llegar como lo recibiría ella. El
  tope de cinco saltos es el documentado del CLI, no medido; cada fichero se lee una vez (un ciclo se corta). El
  texto se recorta a `MAX_CLAUDE_GLOBAL_CHARS` (16 000) con un aviso dentro: la línea de comandos de Windows admite
  ~32 000 caracteres y las demás instrucciones viajan en el mismo argumento.
- `instructionsService` (cabecera): también es deliberadamente corto. Reimplementar la recursión por
  directorios, los globs y los `@imports` del CLI enseñaría algo que no coincide con lo que el agente recibe.
- `instructionsService` › `read` y `instructionsBridge` › `candidate`: sin `catch`; un fallo de lectura que no
  es «no existe» (permisos, disco) tiene que llegar al usuario. `content: null` es «no existe» (normal);
  `''` es «existe y está vacío», una distinción que ya paga el compare-and-swap de la edición.
- `memoryService` › `resolveMemoryDir`: la memoria vive en `<cuenta>/projects/<cwd codificado>/memory`, bajo la
  carpeta `projects/` que comparten las cuentas. Un proyecto sin memoria no es un error (`read` devuelve `[]`).
  El parseo de frontmatter y wikilinks vive en `src/renderer/src/workbench/memoryView.ts`, puro; este servicio
  solo lee ficheros.

**Menciones**
- `mentionGuard` › `guardMention`: un fichero solo se menciona si la carpeta es de confianza y su ruta REAL
  (tras seguir enlaces y junctions) cae dentro de la ruta real de la carpeta. Lo comparten el resolver y la vista previa.
- `mentionResolver` › `resolveMentions`: se resuelve **en el momento de enviar** y se rehace todo leyendo el
  disco; del renderer solo se usan las rutas. Un fichero concreto nunca lanza: su resultado va en `outcomes`.
  Va en orden y de uno en uno para conservar el orden de texto y adjuntos.
- `mentionResolver` › `deliver`: un PDF u Office (plan `document`) no se lee aquí; main lo cargará por su ruta
  real al enviar (`loadDocuments`), sin base64 por IPC. Un adjunto que no pasa `validateAttachment` (tamaño o
  tipo) se degrada a «solo la ruta»: es lo decidido y queda en `outcomes`; es un `catch` que devuelve un
  valor a propósito, y por eso lo cuenta el resultado.
- `shared/mentionDelivery` › `planDelivery`: imagen adjunta en Claude, Codex y agy (el runtime propio no admite
  imágenes); PDF como documento solo en Claude y hasta el tope de la API; Office como texto en todos; texto en
  línea hasta 100 KiB; el resto, solo la ruta.
- `mentionKind` › `classifyMention`: clasifica por extensión y, si no la conoce, por si los primeros
  `SNIFF_BYTES` tienen un byte 0. Un Office es `office` aunque su `mime` sea binario: no viaja como adjunto,
  main extrae su texto (ver [ficheros-y-adjuntos.md](ficheros-y-adjuntos.md)).
- `mentionDelivery` › `inlineBlock`: la valla de código crece por encima de la más larga del contenido para
  que un fichero con ``` dentro no rompa el bloque. El texto para el modelo va en castellano.
- `fileIndex` › `listFiles`: la lista se cachea por carpeta 30 s (listar un repo grande no es gratis) y un fallo
  no se cachea. `loadList`: git devuelve una lista **vacía** (no `null`) en una carpeta ignorada por un
  repositorio superior o en un repositorio sin ficheros; entonces se recorre la carpeta como fuera de git.
  Tope de 50 000 ficheros (`truncated`).
- `walkFiles` › `walkFiles`: recorrido en anchura que no entra en enlaces simbólicos ni en carpetas ignoradas
  (`node_modules`, `.git`, `dist`…) y no lista ficheros que sean enlaces. Una carpeta ilegible se salta y quien llama decide si lo deja escrito (`onUnreadable`).
- `mentionPreview`: 2 MiB para imágenes, 20 líneas / 2000 caracteres para texto; mismas comprobaciones que la resolución.
- `mentionsIpc`: el renderer es la frontera; cada campo se comprueba antes de usarlo.

## Cómo se prueba

Tests (`*.test.ts`) junto a cada módulo:
- Paquetes y catálogo: `capabilityPackage.test.ts`, `catalog/libraryCatalog.test.ts`, `catalog/libraryPreview.test.ts`, `installRoute.test.ts`.
- Comandos y ejecución: `nativeCommands.test.ts`, `nativeRunner.test.ts`, `commandRunner.test.ts`.
- Instalador (con `memoryCapabilityFs.ts`, que simula fallos de `writeFile` y `rename`): `ownedFilesInstaller.test.ts`, `ownershipRegistry.test.ts`.
- Servicio y estado: `library/libraryService.test.ts`, `libraryServiceKeyed.test.ts`, `libraryState.test.ts`, `librarySecrets.test.ts`, `libraryMcpSource.test.ts`, `libraryIpc.test.ts`, `testLibraryAccount.test.ts`.
- Lectura de cuentas: `overview/capabilitiesOverview.test.ts`, `capabilitiesIpc.test.ts`, `pluginFiles.test.ts` (con fixtures de Claude Code 2.1.319), `policyFiles.test.ts`, `skillFiles.test.ts`, `skillsOnDisk.test.ts`.
- Plugins y hooks por proveedor: `provider/providerPlugins.test.ts` (con las salidas medidas), `provider/providerHooks.test.ts`, `provider/providerCapabilitiesService.test.ts` y `provider/providerCapabilitiesIpc.test.ts`; en el renderer, `components/settings/providerCapabilitiesModel.test.ts`.
- `src/main/instructions/*.test.ts`, `src/main/memory/memoryService.test.ts`, `src/main/mentions/*.test.ts` y `src/shared/mentionDelivery.test.ts`.

Comprobaciones de `scripts/verify-gui.mjs` (por nombre): «Skills: …» (catálogo con vista previa sin efectos,
instalación y desinstalación en una cuenta de Claude de prueba y otra de Codex bajo `CODEX_HOME\skills`,
desinstalar una skill propia, detalle con su `SKILL.md`, una skill añadida sale sin reiniciar), «Skills y
Organización» (origen y políticas sin secretos en el DOM), «Plugins, MCP y conectores» (instalados y descubrir sin instalar
nada), «Ajustes › Plugins: plugins y hooks por proveedor» (grupos por proveedor con los CLI reales y `hooks.json` sembrados, sin turnos), «Ajustes › Skills: las de Codex» (dos skills sembradas, la propia y la del CLI, y cada filtro dejando solo lo suyo), «Ajustes › Plugins: los de Codex» (una lista guardada sembrada que se ve al instante, la reemplaza la del CLI real y se guarda), «R: Biblioteca: …» (un MCP con clave deja la clave solo en la bóveda), «Instrucciones: dice que Codex y agy
reciben el CLAUDE.md del proyecto» y las de `@` («adjuntar un fichero…»).
