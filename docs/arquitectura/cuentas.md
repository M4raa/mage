# Cuentas

Cómo Mage sabe qué cuentas hay, con qué factura cada una (suscripción del CLI o clave de API), dónde
viven sus ficheros, cómo se inicia o se adopta una sesión y dónde se guardan las claves. Cubre
`src/main/accounts/` y `src/main/secrets/`. Mage no comparte credenciales entre cuentas: cada una tiene
su propia carpeta de estado y sus tokens los escribe siempre el CLI de su fabricante (con una única
excepción, la renovación de sesión de Claude, descrita abajo). Quién lanza el CLI de cada cuenta y con
qué entorno se explica en [motor.md](motor.md) y [sistema.md](sistema.md); el uso por cuenta, en
[uso.md](uso.md).

## Piezas

**Cuentas de Claude (config dir):**
- `src/main/accounts/accountService.ts` — `AccountService`: descubre los dirs `~/.claude`, `~/.claude-<nombre>`
  y `~/.claude<dígitos>`, los describe (email, organización, estado de login, modelo por defecto), crea una
  cuenta (dir + enlaces a las carpetas comunes + `settings.json` semilla), la borra y adopta el login de otra.
- `src/main/accounts/credentialsConvergence.ts` — lector puro del bloque OAuth de `.credentials.json`
  (`parseCredentialsSide`): existe, caducidad válida, ambos tokens presentes. Nunca devuelve el token.
- `src/main/accounts/credentialsStore.ts` — `writeCredentials`: escribe el bloque OAuth fusionándolo con el resto del fichero.
- `src/main/accounts/oauthFlow.ts` — núcleo puro de la renovación (cuerpo del refresh grant, esquemas Zod de la
  respuesta y del bloque guardado, `toRefreshedOauth`).
- `src/main/accounts/tokenRefreshService.ts` — `TokenRefreshService`: el POST de renovación, una petición por cuenta a la vez.
- `src/main/accounts/claudeOauthAccounts.ts` — qué cuentas tienen el OAuth de la suscripción (las que usan la lista de artifacts y el dictado; las de clave de API no).

**Login y estado de sesión:**
- `src/main/accounts/cliLoginService.ts` — `CliLoginService`: orquesta `claude auth login` (URL, *code*, verificación con `auth status --json`).
- `src/main/accounts/loginRenewal.ts` — `LoginRenewal`: único camino con el que Mage renueva una sesión caducada, al
  detectarla y con «Refrescar sesión»; recuerda las rechazadas por el servidor.
- `src/main/accounts/loginStatusTracker.ts` — `LoginStatusTracker`: describe solo los cambios de estado de login para `auth.log`.

**Otros proveedores (Codex y agy) y el registro de cuentas no-Claude:**
- `src/main/accounts/providerAccounts.ts` — `ProviderAccountService`: registro `provider-accounts.json` (qué cuentas de
  API y de Codex/agy existen), alta/baja, y la clave de cada cuenta de API leída de la bóveda.
- `src/main/accounts/codexLoginService.ts`, `codexAccountProbe.ts`, `codexAccountCatalog.ts`, `codexAccountBoundary.ts` —
  login de Codex por `codex app-server`, sondeo `account/read`, caché de 60 s del estado confirmado y validación de la frontera IPC.
- `src/main/accounts/agyLoginService.ts` y `agyConsoleInput.ts` — login de agy por `agy --print /usage` y entrega del código a su consola (Windows).

**Bóveda de secretos:**
- `src/main/secrets/secretStore.ts` — `SecretStore`: JSON en `userData` con cada valor cifrado por el SO (`safeStorage`).
- `src/main/secrets/vaultGate.ts` — `assessVault`: decide una vez, al arrancar, si la bóveda se puede usar; construye los mensajes.
- `src/main/secrets/vaultBootstrap.ts` — ensambla `assessVault` con lo que da el sistema (lo usan `index.ts` y la sonda de `spike/`).
- `src/main/secrets/linuxKeyring.ts` y `dbusSend.ts` — diagnóstico acotado del Secret Service de Linux por D-Bus (`dbus-send`).
- `src/main/secrets/providerSecrets.ts` — costura entre los proveedores del usuario y la bóveda (id de cada clave, `hasApiKey`, migración de claves en claro).

**Barra de cuentas (renderer):**
- `src/renderer/src/workbench/accountLayout.ts` — orden y carpetas de la barra (`AppSettings.accountLayout`): qué se
  pinta y las operaciones que lo cambian. Ver [Orden de la barra de cuentas](#orden-de-la-barra-de-cuentas).
- `src/renderer/src/workbench/components/AccountSwitcher.tsx` — la barra (cabecera o raíl), con el arrastre de avatares;
  `AccountFolder.tsx` — las carpetas (el botón y la carpeta abierta); `accountBarParts.tsx` — lo que comparten los dos
  (mime y store del arrastre, línea de inserción, punto de login); `AccountMenu.tsx` — los menús contextuales de una
  cuenta (mover, carpeta, ocultar del inicio, gestionar) y de una carpeta (renombrar, deshacer, mover). Ver
  [Carpetas del inicio](#carpetas-del-inicio).

## Cómo funciona

**Descubrir.** El adapter de cada CLI declara su `AccountLayout` (`configDirEnvVar`, `mainDirName`, `stateFileName`;
ver `src/main/engine/providerAdapter.ts`) y `AccountService` lo recibe inyectado, sin conocer ningún proveedor.
`listAccounts` lista `HOME`, filtra por el patrón derivado de `mainDirName` y describe cada dir: email y
organización salen del fichero de estado, el modelo por defecto de `settings.json`, y el login de
`.credentials.json`. La cuenta principal va primero; el resto, por nombre.

**Dos orígenes de cuentas.** Las de Claude por suscripción se descubren en disco. Todo lo demás vive en el
registro `provider-accounts.json` de `userData` (`ProviderAccountService`): Claude por clave de API (que
además es un config dir de Claude), Codex (`~/.codex-<nombre>`, por suscripción de ChatGPT o por clave) y agy
(perfil propio en `userData/agy-accounts/<nombre>`). `index.ts` › `listAllAccounts` junta ambos y marca las de API.

```
alta de cuenta de API ─► vault.assertUsable() ─► crear carpeta ─► vault.set(clave) ─► escribir registro
login de suscripción  ─► CLI del fabricante (Mage solo orquesta) ─► el CLI escribe su fichero de credenciales
lectura del estado    ─► solo metadatos (existe / caducidad / tokens presentes), nunca el token
```

**Login de Claude por el CLI** (`CliLoginService`). Mage lanza `claude auth login` con el config dir de la
cuenta en el entorno, saneado con `scrubAgentEnv` y con `BROWSER` apuntando a una ruta inexistente para que el
CLI no abra el navegador por su cuenta. Espera la URL de authorize en su salida, la abre en ventana privada
(`OpenWithService`), relaya por stdin el *code* que pega el usuario, espera a que el CLI salga y verifica con
`auth status --json`. Mage nunca ve el token: el `code_verifier` del PKCE vive en el proceso del CLI, así que
ni siquiera podría canjear el *code*. Solo hay un login a la vez.

**Adoptar sesión.** `adoptLogin` copia el `.credentials.json` de una cuenta origen sobre el de la cuenta
destino con `copyCredentialsFile` (`index.ts`: fichero temporal de nombre único, `chmod 600` antes de publicar,
`rename`). Es el camino de quien ya usa Claude Code y no quiere un login nuevo. Origen y destino se validan
(deben ser la principal o una cuenta gestionada bajo `HOME`) y el origen debe tener sesión utilizable.

**Renovar sesión.** El panel de uso y los artifacts consultan endpoints con el token de la cuenta, y la cuenta
que interesa consultar suele ser la inactiva, con el token caducado. `TokenRefreshService.refresh` hace el
refresh grant, valida la respuesta con Zod, fusiona el bloque nuevo con `toRefreshedOauth` y lo escribe con
`writeCredentials` (temporal con permisos 0600 y `rename`). La misma renovación la usa `LoginRenewal` cuando Mage lee
una cuenta caducada y cuando se pulsa «Refrescar sesión»; cada renovación avisa a todas las ventanas. Los detalles,
en [Renovar sesión](#renovar-sesión).

**Codex y agy.** Codex: `codex app-server` con `CODEX_HOME` propio, `account/login/start` de tipo `chatgpt`,
abrir la `authUrl` y esperar `account/login/completed`. El estado de login se confirma con `account/read`
(`probeCodexAccount`) y `CodexAccountCatalog` lo cachea 60 s; `list` es síncrono y usa la caché, `confirm`
sondea en serie las cuentas sin confirmar. agy: lanza `agy --print /usage` en su perfil, abre la URL de Google,
recibe el código del usuario y se lo entrega a la consola de agy; el login acaba cuando aparece el fichero de
token en el perfil.

**La bóveda.** `index.ts` llama a `assessVaultForProcess` una vez tras `ready` y antes de admitir sesiones;
`SecretStore` consulta ese veredicto antes de tocar `safeStorage`. El renderer puede guardar un secreto, borrarlo
y preguntar si existe (`has`); leerlo (`get`) es solo de main, que lo usa al reenviar una petición o al
lanzar un hijo. Las ids se construyen con `accountApiKeySecretId` (`account-api-key:<proveedor>:<home>`) y
`providerApiKeySecretId` (`provider-api-key:<id>`, proveedores del usuario del [runtime propio](runtime.md)).

## Invariantes y trampas

### Las dos decisiones que parecen inconsistentes y no lo son

1. **`settings.json` se siembra con escritura plana; todo lo demás, con `tmp` + `rename`.**
   `AccountService` › `seedSettings` escribe con `writeFileSync` (trunca en el sitio) a propósito: en la
   máquina de quien lo usa, el `settings.json` de `~/.claude` puede estar enlazado por *hard link* entre
   varias instalaciones de Claude Code, y `rename` sustituye la entrada de directorio y rompe esos enlaces sin
   avisar. Lo hace seguro el guard «solo escribe si no existe». La excepción, también acotada: la semilla mínima
   antigua de Mage (`{model}` y nada más) se completa con lo heredado, porque nadie más la tocó. Pasarlo a
   `os/atomicFile.ts` «por consistencia» está mal; ese módulo lleva el mismo aviso, y `AccountDeps.writeFile`
   en `index.ts` es deliberadamente una escritura plana.
2. **El estado de la cuenta principal está en `HOME`, el de las demás dentro de su dir.**
   `AccountService` › `describeAccount` lee `~/.claude.json` para la principal y `<dir>/.claude.json` para el
   resto. Es el comportamiento real del CLI (la principal guarda su fichero de estado junto a su carpeta, no
   dentro), no una incoherencia de Mage; por eso `stateFileName` es parte del layout y la resolución del
   fichero depende de `isMain`. Lo mismo hace `index.ts` al leer los servidores MCP de cada cuenta.

Una consecuencia relacionada: las **credenciales no se comparten por enlace ni por fichero**. Las carpetas
comunes (`paste-cache`, `plugins`, `projects`, `sessions`, `skills`, `todos`, `commands`, `agents`) sí se enlazan
hacia `~/.claude/<nombre>` (`SHARED_FOLDERS`, y son directorios, así que el enlace sobrevive al `rename` del CLI),
pero `.credentials.json` nunca: una cuenta puede *adoptar* la sesión de otra copiándola, no compartirla.

### Credenciales: por qué se copia y por qué no se decide por fecha

- **El hard link entre credenciales no funciona.** Se comprobó en disco (2026-07-31): el CLI persiste su
  `.credentials.json` con `tmp` + `rename`, que cambia el inodo y mata el enlace sin error. Los dos lados
  quedaron con contenidos distintos y uno arrastró un token caducado tres días. Por eso las credenciales se
  copian de forma atómica (`copyCredentialsFile`: temporal único, permisos 0600 antes de publicar, `rename`) y
  nunca se enlazan.
- **Cuál es el lado bueno no se decide por fecha de modificación.** Cuando el CLI no puede renovar (refresh
  token caducado) reescribe el fichero vaciando el bloque OAuth (tokens `""` y `expiresAt: 0`) y conservando la
  metadata; ese fichero inservible es el más reciente. Se decide por vigencia del token y solo entre lados
  utilizables, y la fecha no participa. Por eso `CredentialsSide` no lleva `mtime` a propósito.
- **Sin tokens es sin login aunque el fichero exista.** `resolveLoginStatus` marca `logged_out` si falta alguno de
  los dos tokens: dar por bueno el fichero vaciado ocultaba el botón de iniciar sesión, único camino para
  recuperar la cuenta. Y adoptar exige los dos tokens y un `expiresAt` válido: copiar un fichero vaciado dejaría
  una cuenta con un login que parece existir y no vale, peor que ninguno. `readPositiveInteger` descarta el `0`
  que escribe el CLI y cualquier basura no numérica.
- **La copia ya no se hace en dos sentidos.** Antes se convergía cada cuenta con su perfil privado en cada
  arranque, sin dirección fija. Las conversaciones privadas se retiraron (2026-11-12) y hoy la única copia es
  `adoptLogin`, dirigida por el usuario (el origen lo elige él). Lo que queda de la convergencia es el
  lector de metadatos, que `AccountService` reutiliza porque es el único sitio que conoce el formato del fichero.
- **El login por el CLI es un invariante de seguridad.** Mage nunca ve un token nuevo. Hasta entonces existió un
  flujo OAuth propio (PKCE, intercambio del código, perfil y roles) y se borró: no hay que recuperarlo. Si algún
  día hace falta el email de una cuenta y el CLI no lo escribió, la respuesta es `auth status --json`, que trae
  `email` y `orgName`, no un writer propio del bloque de identidad.
- **Se conserva una única excepción: el refresh grant.** Es decisión explícita del 2026-09-14 por el panel de uso
  (la cuenta sin usar es justo la que sale en blanco), y el CLI no ofrece ningún comando barato que fuerce el
  refresco (`claude auth status` no lo hace; medido el 2026-09-14). `writeCredentials` es su único llamante y
  fusiona con el resto de claves del fichero en vez de reemplazarlo; si el existente es ilegible parte de `{}`
  porque es el fichero de credenciales propio.
- **Una renovación no empeora el fichero que encontró.** `toRefreshedOauth` conserva `subscriptionType` y
  `rateLimitTier` (recalcularlos sin perfil los dejaría en `null` y borraría metadata que el CLI usa) y rota el
  refresh token solo si el servidor manda uno. Los dos campos de la respuesta (`refresh_token`, `expires_in`)
  son obligatorios: antes se rellenaban con `""` y `0`, y un refresh token vacío hace que `hasTokens` sea falso y
  una caducidad ausente deja la cuenta `expired` nada más renovarse. Si el servidor deja de mandarlos,
  conviene enterarse en el momento.
- **Una renovación en vuelo por cuenta.** `TokenRefreshService.inFlight` evita que dos paneles lancen dos grants
  contra el mismo refresh token (el servidor puede rotarlo y el segundo llegaría con uno gastado). Si el token nuevo
  es válido pero no se puede persistir, no se devuelve: usarlo dejaría el fichero con el viejo.
- **Los scopes de `oauthFlow` son solo relleno** al leer un fichero que no los traiga; el `client_id` es el
  público del CLI.

### Login por el CLI de Claude

- **No se mata el CLI antes de su `exit`.** El fallo de la alpha: se verificaba en el acto y se mataba el CLI en
  mitad del canje, así que `auth status` corría sin credenciales y el *code* (de un solo uso) quedaba gastado.
  `submitCode` espera la salida del CLI, el aviso de *code* inválido o el plazo (60 s).
- **Medido contra el CLI 2.1.270 (2026-09-14) y 2.1.283.** Sin TTY, `auth login` imprime la URL y espera el *code*
  por stdin; la URL viaja envuelta en un hyperlink OSC-8 y aparece **dos veces seguidas**, así que
  `parseAuthorizeUrl` limpia los escapes antes de buscar (un `indexOf` ingenuo concatena las dos). `auth status
  --json` responde sin TTY contra cualquier config dir; el CLI puede escupir avisos antes del JSON, de ahí que se
  busque el primer `{`. Un *code* mal formado («Invalid code») no hace salir al CLI, que espera otro; uno rechazado
  por el servidor lo hace salir con código 1 en ~0,3 s. Las frases reconocidas son una lista blanca y la salida
  cruda nunca se loguea; las razones de fallo son claves fijas.
- **El *code* se rechaza en la frontera si tiene espacios o saltos de línea** (partiría el relay en dos líneas y
  el CLI leería basura). La URL de authorize lleva el email: los errores del navegador se loguean solo con
  su nombre y código (`describeErrorForAuthLog`), no con su texto.
- **La ventana privada importa.** `openPrivate` devuelve cómo abrió; si fue normal se avisa en la UI, porque una
  sesión ya abierta en el navegador daría de alta la cuenta equivocada. Un login a la vez para no confundir sobre
  en qué cuenta se pega el código.
- **`readLoginStatus` solo lee disco**: no renueva ni habla con endpoints, y así recoge una sesión que otra
  instalación escribió después de la última lectura.
- `LoginStatusTracker` registra en `auth.log` solo cambios de estado, la primera observación incluida.

### Renovar sesión

`expired` no es «sin sesión»: solo ha caducado el token de acceso (dura unas 8 horas) y el de renovación sigue en el
fichero. Por eso el aviso rojo de Chats sale solo con `logged_out` y lleva a la ficha de la cuenta en Ajustes › Cuentas.

- **Un único camino.** `LoginRenewal` renueva sobre `TokenRefreshService`, el mismo refresh grant del uso, la voz y
  los artifacts, con una sola renovación en vuelo por cuenta la pida quien la pida. Lo usan dos disparadores: la
  **detección** (`listAllAccounts` y la relectura de una cuenta pasan cada cuenta de Claude por suscripción por
  `observe`; si está caducada, se renueva en segundo plano, como mucho una vez cada 5 minutos) y el **botón**
  «Refrescar sesión», que dice siempre cómo acabó: renovada, ya vigente, rechazada, sin conexión o desactivada. Cada
  intento deja una línea «Renovar sesión de …» en `auth.log` con el disparador y el resultado, nunca un token.
- **Aviso a la interfaz.** Tras renovar, main publica el estado releído por `accounts:login-changed` a todas las
  ventanas (también cuando renueva el uso, la voz o los artifacts, por `onRenewed`): la ficha deja de estar en rojo
  sin esperar al foco ni al fin de turno. Una cuenta que vuelve con sesión sondea entonces sus modelos.
- **El arranque de una sesión no renueva desde Mage.** El CLI renueva al arrancar (medido con el CLI 2.1.319,
  `spike/token-refresh-spike.mjs`) y el servidor rota el refresh token en cada renovación: dos renovadores a la vez
  sobre el mismo token pueden dejar a uno con un token gastado y el fichero vaciado. El arranque comparte la regla y la
  relectura de fin de turno, no un segundo renovador.
- **Al arrancar Mage**, el sondeo de modelos solo incluye las cuentas con sesión: una caducada la renueva la
  detección, y sondearla a la vez pondría su CLI a renovar en paralelo.
- **Rechazada es «sin sesión».** Si el servidor rechaza el refresh token (400 o 401), `LoginRenewal` recuerda en
  memoria el `expiresAt` de ese fichero y, mientras no cambie, informa la cuenta como `logged_out` y no reintenta sola.
  Cualquier otro fallo (red, 5xx, 429, 403, esquema, escritura) es «no disponible»: la cuenta sigue `expired` y se
  reintenta en la siguiente detección pasado el plazo.
- **Margen de 5 minutos.** Con el token a punto de caducar se renueva igual: saltarlo dejaría la cuenta caducada al
  soltar el botón.
- **En desarrollo sin HOME de prueba la renovación está desactivada** (el botón lo dice) para no añadir un renovador
  sobre los tokens del `HOME` compartido con la instalada; el uso, la voz y los artifacts tampoco renuevan en
  desarrollo. Con el HOME de prueba de verify:gui corre contra la red cerrada y acaba en «no disponible».

### Cuentas de API, Codex y agy

- **Una cuenta de API no inicia sesión nunca**, tiene su propio dir y recibe solo su clave, en el hijo de esa
  cuenta ([motor.md](motor.md), [sistema.md](sistema.md)). Una cuenta de API sin clave en la bóveda hace que
  `apiKeyFor` lance: lanzar sin credencial caería en otra o fallaría lejos del origen.
- **Un registro corrupto lanza** (`ProviderAccountService.read` y `SecretStore.read`), no se lee como vacío: la
  siguiente alta lo sobrescribiría y Mage olvidaría qué cuentas son de API (la de Claude pasaría a parecer de
  suscripción) o se perderían secretos legibles. `create` lee el registro antes de crear nada para no dejar carpetas huérfanas, y
  comprueba la bóveda antes (`assertUsable`) para no dejar una cuenta de API a medias.
- **Los mensajes no citan valores**: `requireApiKey`, `parseApiKeySetParams` y `SecretStore.get` evitan citar el
  valor recibido porque podría ser la propia clave.
- **Borrar una cuenta**: se desenlazan las carpetas comunes antes de `rmrf` (también las del antiguo perfil
  privado, que Mage ya no crea pero puede seguir en disco con enlaces al común), y se aborta si queda un enlace
  o si una carpeta común es un dir real con datos. Si no, el borrado recursivo cruzaría el enlace y se llevaría
  datos comunes.
- **agy guarda el token en un fichero de la carpeta de cuenta solo si se le fuerza.** Medido en agy 1.5.24: con
  `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` usa almacenamiento en fichero (`.gemini/antigravity-cli/antigravity-oauth-token`)
  en vez del Administrador de credenciales de Windows; sin la variable (o con `=0`) el login sería global y no por
  cuenta. Con una carpeta sin fichero de token, agy pide iniciar sesión en vez de caer a la cuenta global. Antes Mage
  fingía una sesión SSH (`SSH_CONNECTION`), que produce lo mismo pero llega a todo lo que lanza agy y hace creer a
  git, ssh o las terminales del agente que están en una sesión remota; la variable de agy solo la lee agy.
- **`agy acp` corre con la casa real del usuario** y la carpeta de cuenta por `--gemini-dir <carpeta>\.gemini` (como
  `CLAUDE_CONFIG_DIR`): medido en 1.5.24, autentica con el token de esa carpeta y no escribe en la casa. Los demás
  subcomandos (`agy usage`, el login) no aceptan la bandera y siguen con la carpeta como `USERPROFILE`
  (`agyProfileLaunch`, `src/main/engine/agyProfile.ts`).
  Esa fe de vida (`AGY_TOKEN_PARTS`) es también la prueba de login de la cuenta.
- **El código de agy va a la consola, no a stdin** (agy 1.3.1): en modo `--print` agy lee de `CONIN$`; con
  pipes y proceso oculto escribir en stdin no llega y agy muere a los 60 s con «authentication timed out».
  `agyConsoleInput.ts` lanza un PowerShell auxiliar que hace `AttachConsole` + `WriteConsoleInput`; el código
  viaja por la entrada estándar del auxiliar, nunca por su línea de comandos (se vería en la lista de procesos).
  Tras el token se deja un margen (`settleMs`) antes de cortar agy para no truncar la escritura, y `cancel` espera
  a que agy salga porque Windows no deja borrar los ficheros abiertos de un perfil.
- **Codex**: `account/read` confirma el login sin leer `auth.json` (medido en 0.160.0) y `app/list` puede fallar
  aun estando autenticado; los errores llevan solo método y código, nunca la respuesta cruda de OAuth. El stderr
  del sondeo se descarta porque puede llevar detalles OAuth. Solo se acepta la `authUrl` si es https de
  `auth.openai.com` sin usuario ni contraseña. Un cursor de paginación repetido corta el sondeo para no ciclar.
- **Primera foto y confirmación**: la lista inmediata de una cuenta de Codex sale del disco; la confirma
  `account/read` antes de responder al renderer. La caché es por `home` y se invalida al completarse un login.

### La bóveda

- **Sin cifrado, se niega a guardar.** Un secreto en claro «de momento» es justo el fallo que la bóveda viene a
  quitar. `requireEncryption` rechaza también los backends `basic_text` y `unknown` de Linux.
- **El veredicto se decide una vez, al arrancar**, y no cambia mientras el proceso viva: un Mage sin bóveda no
  la inicializa en segundo plano; hay que cerrarlo y volver a abrirlo. `currentVaultStatus` lanza si se usa
  antes de comprobarla.
- **Orden en Linux** (`assessVault`): primero el diagnóstico D-Bus (barato y con plazo); solo si el llavero está
  desbloqueado se toca `safeStorage`, que es síncrono y no se puede interrumpir. Después, en todas las
  plataformas, disponibilidad y un *round trip* con texto sintético: que el backend tenga nombre no demuestra que
  cifre. KWallet no habla con el Secret Service, así que el diagnóstico D-Bus se salta.
- **Diagnóstico D-Bus sin activación implícita** (medido en Electron 44): `dbus-send` intentaría autolanzar un
  bus si falta `DBUS_SESSION_BUS_ADDRESS`; Chromium la pone a `disabled:` cuando no hay bus, y eso no es un bus
  (`hasSessionBus`). Solo se habla con el servicio si `NameHasOwner` dice que ya tiene dueño. 500 ms por consulta
  dentro de un plazo total de 3 s. Se distinguen ausente, sin arrancar, bloqueado, sin colección y error, y un
  error no se lee como «no instalado». Nada de módulos nativos de Node: se usa `dbus-send`.
- **Los ejecutables se buscan en el `PATH` sin `which`**, que Arch no trae (`isExecutableFile`).
- **Los secretos cifrados por otro usuario del SO no se descifran** (fichero copiado): `get` lo dice sin incluir
  el valor cifrado. La guía para el usuario está en `docs/linux-keyring.md`.
- **Migración de la 0.1.1** (`migrateLegacyProviderKeys`): las claves que `app-settings.json` guardaba en claro
  pasan a la bóveda antes de reescribir nada; si la bóveda lanza, el fichero sigue teniendo las claves.

### Orden de la barra de cuentas

La barra de cuentas (`AccountSwitcher`, en la cabecera o en el raíl según Ajustes › Apariencia) es el único sitio
donde los avatares eligen la cuenta activa. Su orden y sus carpetas son preferencias de interfaz y viven en
`AppSettings.accountLayout`, no en `provider-accounts.json` (que es el registro de cuentas y lo escribe otro
servicio). Una sola lista: cada elemento es una cuenta suelta (`{ kind: 'account', accountId }`) o una carpeta
(`{ kind: 'folder', folderId, name, accountIds }`), así que una cuenta no puede estar a la vez suelta y en una
carpeta. Lo lee y lo escribe solo el renderer, con el módulo puro `src/renderer/src/workbench/accountLayout.ts`.

- **Lectura tolerante** (`settingsStore.ts`): un elemento con forma rota se descarta y se avisa; una carpeta con el
  nombre vacío o de más de `ACCOUNT_FOLDER_NAME_MAX` caracteres se descarta entera (sus cuentas vuelven al final).
- **Al pintar** (`resolveAccountLayout`): un id que no es de ninguna cuenta conocida se ignora pero **no se borra**
  (una cuenta puede faltar un arranque, p. ej. una carpeta en una unidad que no está); una cuenta repetida sale en
  su primer sitio; una cuenta nueva, que no está en la lista, va al final en el orden de descubrimiento; una oculta
  no sale, tampoco dentro de una carpeta, salvo la activa; una carpeta sin ninguna visible no se pinta.
- **Al cambiar el orden**, primero `materializeLayout` (las cuentas que faltan, al final) y después la operación:
  si no, reordenar con una cuenta nueva la perdería. Las operaciones (`moveLayoutItem`, `createFolder`,
  `mergeIntoFolder`, `removeFromFolder`, `renameFolder`, `dissolveFolder`) nombran los elementos por clave
  (`a:<accountId>`, `f:<folderId>`), lanzan con la clave si no existe y devuelven un layout normalizado: cada
  cuenta en un solo sitio y sin carpetas vacías (una carpeta se deshace al vaciarse; con una sola cuenta sigue).
  Los ids de carpeta los da quien llama, para que las funciones sigan siendo puras.
- **«Visible en el inicio»** (Ajustes › Cuentas y «Ocultar del inicio» en el menú del avatar) es `hiddenAccounts`
  con el sentido al revés: no hay un segundo ajuste. Oculta, la cuenta no sale en la barra ni en «Cambiar a» del
  menú del avatar (`quickMenuEntries`), pero sigue en Ajustes, en Uso y en sus conversaciones. La activa no se puede
  ocultar: la cabecera se quedaría sin la píldora que abre el menú del avatar.
- **«Cambiar a», Uso y Ajustes** siguen ordenando como antes: el orden propio es solo de la barra.

El arrastre de los avatares es el de los iconos laterales: ver
[interfaz.md › Invariantes y trampas](interfaz.md#invariantes-y-trampas).

### Carpetas del inicio

Una carpeta de la barra se pinta como las de iOS: un cuadrado del tamaño de un avatar, translúcido, con las cuatro
primeras cuentas en miniatura (solo su color: a 9 px una letra no se lee). Su nombre va en el tooltip y como título de
la carpeta abierta, porque la cabecera mide 32 px y no cabe debajo. No lleva `aria-pressed`: no es una cuenta que se
elija.

- **Se crea** soltando una cuenta en el **centro** de otra (`dropZoneOf`, `dragGeometry.ts`: la mitad central del
  icono; el 25 % de cada borde sigue siendo reordenar) o con clic derecho › «Crear carpeta», que la abre con el nombre
  en edición. Una cuenta soltada en el centro de una carpeta entra en ella; una carpeta soltada en un centro reordena
  por la mitad, porque una carpeta nunca entra en otra. Qué hace cada suelta lo deciden `dropActionFor` y
  `layoutAfterDrop` (`accountLayout.ts`), puros y probados. El nombre por defecto es el del proveedor si todas sus
  cuentas son del mismo (`defaultFolderName`).
- **Se deshace** sola al quedarse vacía (lo garantizan las operaciones de `accountLayout.ts`) o con «Deshacer carpeta»,
  que deja sus cuentas sueltas en su sitio y en su orden. Con una sola cuenta sigue siendo carpeta, como en iOS. Una
  cuenta sale arrastrando su mosaico a la barra o con «Sacar de la carpeta», que la deja justo detrás de la carpeta.
- **La píldora de la activa sigue fuera.** En la cabecera la cuenta en uso es la píldora que abre el menú del avatar;
  si la activa está en una carpeta, la píldora se pinta justo delante de ella y la carpeta lleva el aro de la activa.
  Esconderla dentro dejaría la cabecera sin acceso al menú del avatar. En el raíl no hay píldora: basta con el aro.
- **La carpeta abierta no se desmonta durante un arrastre.** Arrastrar un mosaico fuera de la carpeta abierta es
  arrastrar desde una capa flotante; quitar o mover el origen del arrastre mientras dura mata el gesto en Chromium
  (la misma trampa de los iconos laterales). Mientras se arrastra, la capa se vuelve transparente a los clics y baja su
  opacidad para dejar ver la barra; se cierra al acabar el arrastre, se suelte donde se suelte.
- **Renombrar**: el campo guarda con Enter o al perder el foco y deja el nombre de antes con Escape o con el texto
  vacío o igual. Perder el foco se confirma en el tick siguiente: en desarrollo (`StrictMode`) los efectos se montan
  dos veces y `useDialogA11y` devuelve el foco a quien abrió la carpeta y lo recupera en el mismo tick; sin esa espera,
  ese ir y volver cerraba la edición recién abierta (medido con `verify:gui`).

## Cómo se prueba

- **Descubrimiento, alta, baja, semilla y adopción:** `src/main/accounts/accountService.test.ts` (mocks de FS) y
  `src/main/accounts/stateSharing.integration.test.ts`, que usa el FS real sobre un `HOME` falso (el fallo
  que cubre es justo del FS real: `rename` destruyendo enlaces y *junctions* convertidos en directorios).
- **Credenciales:** `credentialsConvergence.test.ts`, `credentialsStore.test.ts`, `oauthFlow.test.ts`,
  `tokenRefreshService.test.ts`, `claudeOauthAccounts.test.ts`.
- **Login y estado:** `cliLoginService.test.ts`, `loginRenewal.test.ts`, `loginStatusTracker.test.ts`,
  `agyLoginService.test.ts`, `agyConsoleInput.test.ts`, `codexAccountProbe.test.ts`, `codexAccountCatalog.test.ts`,
  `codexAccountBoundary.test.ts` y `src/main/accounts/codexLoginService.test.ts`.
- **Registro de cuentas no-Claude:** `src/main/accounts/providerAccounts.test.ts`.
- **Bóveda:** `src/main/secrets/secretStore.test.ts`, `secretStore.audit.test.ts`, `vaultGate.test.ts`,
  `linuxKeyring.test.ts`, `dbusSend.test.ts` y `providerSecrets.test.ts`.
- **El invariante de que la clave de API solo llega al hijo de su cuenta:** `src/main/engine/apiKeyInvariant.test.ts`.
- **Orden de la barra de cuentas:** `src/renderer/src/workbench/accountLayout.test.ts` y, para la lectura tolerante,
  `src/main/state/settingsStore.test.ts`; la zona central de las sueltas, `src/renderer/src/workbench/dragGeometry.test.ts`.
  En `verify:gui`, «Cuentas: los avatares se reordenan arrastrando…», «Ajustes › Cuentas: «Visible en el inicio»
  quita la cuenta…», «Cuentas: soltar una cuenta sobre otra crea una carpeta de iOS…» (deja las capturas
  `cuentas-carpeta-cerrada.png` y `cuentas-carpeta-abierta.png`) y «Cuentas: clic derecho › Crear carpeta y Deshacer
  carpeta…».
- **`pnpm verify:gui`** (`scripts/verify-gui.mjs`): el alta de cuenta («el alta de cuenta pide nombre y email, y
  ya no ofrece ventana embebida» y la matriz fabricante × forma de pago), la pestaña «Factura API», eliminar
  cuentas con confirmación, «Volver a comprobar» y «Refrescar sesión» (contra la red cerrada) una cuenta sin sesión
  o caducada, el aviso de Chats que lleva a Cuentas, y que los secretos de MCP
  van a `secrets.json` y no vuelven al DOM.
