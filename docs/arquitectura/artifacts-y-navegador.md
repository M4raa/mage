# Artifacts y navegador integrado

Dos áreas que comparten una pieza. El **navegador integrado** es una vista web aislada, una por sesión viva, que el agente maneja con las herramientas `mage_browser_*` (ver [mcp-y-host.md](mcp-y-host.md)) y el usuario con el panel Navegador. Los **artifacts** son las páginas que Claude publica en claude.ai: Mage lista los de cada cuenta de suscripción (galería con miniaturas), y los abre en un visor que **es el mismo navegador aislado** cargando la URL real del artifact con la sesión web de esa cuenta, o en una ventana propia desde la tarjeta del chat.

## Piezas

Navegador (`src/main/browser/`):
- `src/main/browser/isolatedBrowser.ts` — `IsolatedBrowser`: una `WebContentsView` con su sesión, navegar, leer el DOM, clic, teclear, capturar, zoom y cerrar. Todo el CDP (protocolo de depuración) lo usa solo main.
- `src/main/browser/isolationConfig.ts` — preferencias web (sin preload, sin Node, sandbox, aislamiento de contexto) y nombres de partición.
- `src/main/browser/browserHardening.ts` — `hardenSession` (permisos, descargas, protocolo `file:`) y `hardenContents` (ventanas nuevas, navegaciones).
- `src/main/browser/navigationPolicy.ts` y `src/main/browser/fileAccess.ts` — qué URL se puede cargar y qué ficheros locales se pueden abrir.
- `src/main/browser/browserRegistry.ts` — un navegador por sesión viva, quién lo controla (agente, usuario o nadie) y el barrido de los huérfanos.
- `src/main/browser/browserAgent.ts` — el puerto que usan las herramientas MCP: fija la sesión al crearlo.
- `src/main/browser/browserIpc.ts` — frontera IPC del panel (Zod); `src/main/browser/electronBrowserDeps.ts` — el único fichero que carga Electron de verdad.
- `src/main/browser/viewPlacement.ts` y `src/main/browser/browserPopout.ts` — dónde vive la vista (hueco del panel, ventana de aparcamiento o ventana propia).
- `src/main/browser/domReadScript.ts`, `domSnapshot.ts`, `elementRegistry.ts` — lectura del DOM y ids efímeros de elemento.
- `src/main/browser/penSession.ts`, `annotatedCapture.ts`, `captureAnnotation.ts`, `deviceScale.ts` — la pluma: captura limpia, trazos del usuario y composición de la imagen anotada.
- `src/main/browser/zoomSteps.ts` — la tabla de pasos de zoom.

Artifacts (`src/main/artifacts/`):
- `src/main/artifacts/frameClient.ts` — cliente de la «frame API» de claude.ai (lista y lectura), con el token de la cuenta.
- `src/main/artifacts/artifactsService.ts` — listas de lo creado por la cuenta (`rel=mine`, «Tuyos» en la interfaz) y de lo compartido con ella («Compartido contigo»), caché de 60 s, saneado de filas, miniaturas y visibilidad.
- `src/main/artifacts/artifactThumbnails.ts` — descarga de miniaturas en main, entregadas como `data:`.
- `src/main/artifacts/artifactsIpc.ts` — frontera IPC (Zod) de la galería y el visor.
- `src/main/artifacts/artifactViewer.ts` — el visor (una entrada del registro del navegador) y el inicio de sesión web.
- `src/main/artifacts/artifactWindow.ts` — la ventana de la tarjeta del chat, una partición por cuenta.
- `src/main/artifacts/claudeWeb.ts` — políticas puras y endurecimiento de la partición de claude.ai.

Cableado en `src/main/index.ts`: `browserRegistry`, `artifactViewer`, `viewPlacement`, `browserPopouts`, `penSessions`, `artifactsService`, `artifactThumbnails`.

## Cómo funciona

### Un navegador por sesión
1. El agente llama a `mage_browser_navigate`; el panel puede abrirlo con `BrowserOpen`. Ambos pasan por `BrowserRegistry.open(sessionId)`: si la sesión no está viva lanza `session_not_live`; si ya hay entrada, la reutiliza; si no, `createBrowser` construye un `IsolatedBrowser` con la carpeta de trabajo de esa conversación como raíz de ficheros locales (más el scratchpad y las carpetas de confianza de su cuenta: ver «Ficheros locales»), y `onOpened` lo aloja con `ViewPlacement`.
2. Cada acción del agente entra por `createBrowserAgent` y `beginAgentAction`, que marca el control como `agent`. Si el usuario usa la barra del panel (`beginUserAction`), el control pasa a `user`, se suelta el CDP y el agente recibe `browser_user_in_control` hasta que se lo devuelvan (`returnControl`). El siguiente comando del agente vuelve a adjuntar el CDP si el control lo permite.
3. Leer el DOM ejecuta **un único script fijo** (`buildDomReadScript`); su salida se valida con Zod (`parseDomSnapshot`) y se numera en `ElementRegistry`. Clic y teclear aceptan un `elementId` de la última lectura o coordenadas.
4. Una captura anotada (`screenshot(annotate)`) lee primero el DOM y luego captura, de modo que los números dibujados en la imagen son los de esa lectura; `composeCapture` reduce a 1568 px de lado mayor y dibuja bordes y etiquetas.
5. El registro avisa de cada cambio (`onChange` → difusión de estados al panel). Cada 30 s (`BROWSER_SWEEP_INTERVAL_MS`) y en cada acceso se barren las entradas cuya sesión ya no está viva o cuya vista Electron destruyó por fuera.

### Dónde está la vista
`ViewPlacement` es el único que sabe dónde está cada vista: en el hueco que informa un panel, en una ventana de aparcamiento (si ningún panel la enseña) o en una ventana propia (`BrowserPopouts.popOut`/`popIn`, que mueven la **misma** vista, sin recargar ni perder el historial). Las ventanas propias son ventanas de Mage reconocidas por `browserIpcWindowOf` en `index.ts`.

### Captura
`IsolatedBrowser.captureRaw` (la usan `mage_browser_screenshot`, la pluma y la imagen que congela la página bajo un menú) captura por CDP: adjunta el CDP si no lo estaba, arranca el screencast mínimo (`ensureKeepPainting`, el mismo de clic y escritura) y pide `Page.captureScreenshot` en PNG; la imagen la crea `imageFromPng` (`nativeImage.createFromBuffer`). Si la respuesta no llega en 5 s (`CAPTURE_TIMEOUT_MS`) lanza con la URL y avisa de que la vista no está pintando. Lo midió `spike/browser-capture-spike.cjs` con Electron 44.11.6 en Windows 11:

| Anfitriona | `capturePage` | `capturePage` con screencast | `Page.captureScreenshot` |
|---|---|---|---|
| Visible y encima | bien | — | bien |
| Minimizada | «Current display surface not available for capture» | el mismo error | sin screencast no contesta; con él, bien |
| Tapada entera por otra ventana | el mismo error | el mismo error | bien |
| Aparcamiento (`createParkingWindow`), solo o tapado | el mismo error | el mismo error | bien |

La ventana de aparcamiento está en la esquina de la pantalla principal, casi siempre debajo de otra ventana: por eso `capturePage` fallaba justo después de `navigate` (vista aparcada, sin panel) y acertaba cuando nada tapaba esa esquina. Windows tampoco trae al frente las ventanas que un proceso crea después de la primera: en el spike, una ventana «visible» sin `alwaysOnTop` quedaba tapada por la del usuario.

### Ficheros locales
Lo que el navegador sirve por `file:` es lo que el JS de una página local puede leer y luego mandar fuera por http: el radio de daño de una página que abre (o manipula) un agente. Por eso las raíces son pocas:
- La carpeta de trabajo de la conversación y el scratchpad del CLI: páginas y subrecursos.
- Una carpeta de confianza (la de `trustedFolders` de Mage o la que la cuenta aceptó en el CLI, subiendo por los padres: `isFolderTrusted`): solo sus `.html`/`.htm` como página. Al admitir una (`FileAccess.admitPage`, desde `normalizeNavigationUrl` o `isAllowedNavigationUrl`), su carpeta y lo de debajo pasan a servir subrecursos para ESE navegador; el resto de la carpeta de confianza, no.

Lo que no cabe en ninguna da un error que nombra las tres vías.

### La pluma
`PenSessions.capture` hace una captura limpia y lee el DOM; el usuario dibuja en el renderer (pluma, caja, flecha) y `compose` recibe los trazos, los valida con `parseStrokes` y entrega un PNG anotado más el texto de elementos y trazos. La captura guardada es de un solo uso.

### Artifacts: lista y miniaturas
1. `listArtifacts`/`moreArtifacts` (IPC) → `ArtifactsService.page`: pide `GET /api/frame/artifacts?rel=mine|shared` por `FrameClient.getJson`, que relee el token de la cuenta en cada petición. Solo la primera página usa la caché de 60 s; «Actualizar» la salta y «Cargar más» nunca la usa.
2. `toArtifactPage` sanea cada fila (`toArtifactSummary`) y separa la referencia de miniatura (`ThumbnailRef`), que se queda en main.
3. El renderer pide una miniatura por cuenta + id. `ArtifactThumbnails.get` busca la referencia en una página ya pedida, descarga la imagen sin OAuth y la devuelve como `data:`.

### Artifacts: abrir
- **Visor**: `openArtifactInViewer` → `ArtifactViewer.open(accountDir, url, skipSessionCheck)`. Comprueba si la partición de la cuenta tiene la cookie de sesión; sin ella no navega y devuelve `webSession: false` (la pantalla explica cómo iniciarla). `login` lleva la vista a `https://claude.ai/login` y, cuando aparece la cookie, navega solo al artifact pendiente. `logout` cierra la vista, las ventanas de tarjeta de esa cuenta y vacía la partición.
- **Ventana de tarjeta**: `openArtifactWindow(url, accountDir, …)` valida la URL, enfoca la ventana si ya existe esa pareja cuenta + URL y, si no, abre una `BrowserWindow` con la partición de la cuenta.

## Invariantes y trampas

Navegador:
- `isolationConfig` › `ISOLATED_WEB_PREFERENCES`: **sin preload, sin Node**, en sandbox y con aislamiento: la página no ve nada de Mage. Además `backgroundThrottling: false`, porque una vista aparcada (oculta) deja de pintarse y sin pintar no llegan ni la captura ni la entrada sintética (clic, escritura).
- `isolationConfig` › `partitionNameFor`: la partición del navegador normal es **en memoria** (sin `persist:`), una por instancia y con nombre que no se reutiliza. `IsolatedBrowser` › `assertSessionKind` lo comprueba al construir: una en memoria donde debía persistir (o al revés) lanza.
- `IsolatedBrowser` › `close`: Electron no ofrece destruir una `Session`; se vacía el contenido de la partición y se confía en que su nombre no vuelva a usarse. La sesión web de claude.ai es la excepción: persiste y solo se vacía al cerrar la sesión de la cuenta.
- `browserHardening` › `hardenSession`: se deniegan **todos** los permisos y **todas** las descargas, y toda petición `file:` de la partición (página, css, js, imágenes, `fetch`) pasa por un manejador propio que sirve solo lo que `FileAccess.resolve` acepta; lo demás da 403. Se midió con Electron 44.4.5 que ese manejador ve todas las peticiones, y `serveFile` usa el `file:` real de Chromium para que el tipo MIME sea correcto (también para `type="module"`).
- `browserHardening` › `hardenContents`: `window.open` y `target=_blank` se deniegan siempre, aunque la URL sea http: este navegador nunca abre ventanas, el agente navega con `navigate`. Las navegaciones y redirecciones que no pasen `isAllowedNavigationUrl` se cancelan.
- `IsolatedBrowser` › `navigate`: `loadURL` **no** dispara `will-navigate`, así que `navigate` valida antes con `normalizeNavigationUrl`; el bloqueo de `will-navigate` solo cubre lo que inicia la página.
- `navigationPolicy` › `normalizeNavigationUrl`: acepta http, https, `localhost` sin esquema y los `.html`/`.htm` que admite `FileAccess` (ver «Ficheros locales»); todo lo demás (otros `file:`, `chrome:`, `devtools:`, `javascript:`, `data:`, `about:`) se rechaza con el valor recibido. Una ruta de Windows pegada (`C:\…`) se detecta antes de `new URL`, que la leería como esquema `c:`, y `localhost:3000` igual.
- `fileAccess` › `createFileAccess`: la carpeta de trabajo, el scratchpad del CLI y el árbol de la carpeta de cada página de confianza ya admitida (ver «Ficheros locales»). `allowsPage` no cambia nada; solo `admitPage` amplía, y solo con la carpeta de esa página. La comparación va **por ruta real** (resuelve enlaces, junctions y nombres 8.3: el temporal de Windows sale abreviado) y por segmento, no por prefijo, de modo que `..notas.html` es un fichero de dentro. Lo que no existe cuenta como fuera. Sin carpeta de trabajo no se abre ningún fichero.
- `domReadScript`: es el **único JavaScript** que Mage inyecta en la página; es fijo y los parámetros entran como datos serializados, nunca como código. `domSnapshot` › `rawElementSchema` es `.strict()` a propósito: la salida es de nuestro script, y una clave de más indica que algo no es lo que creemos. La página no es de confianza: cada elemento se valida y se acota (200 nodos, nombres de 200 caracteres).
- `elementRegistry`: los ids de elemento son efímeros; los de una lectura caducan con la siguiente y el contador **nunca se reinicia**, para que un id viejo no apunte a un elemento nuevo.
- `captureAnnotation`: los colores de las anotaciones tienen R = B a propósito: el orden de canales de `toBitmap` (BGRA) no se ha medido y así da igual. Se limita todo lo que viene del renderer: 50 trazos, 2000 puntos por trazo, coordenadas hasta 20 000 DIP, imagen a 1568 px.
- `deviceScale`: la escala se deduce de un ancho físico y otro en DIP y se redondea a 2 decimales para que un ancho redondeado no dé 1,2492.
- `penSession` › `compose`: la captura se borra **antes** de componer, así que un fallo al componer tampoco la deja viva; una captura distinta o ya usada lanza `PenCaptureExpiredError`.
- `isolatedBrowser` › `ensureKeepPainting`: al adjuntar el CDP (clic, escritura o captura) se arranca un screencast mínimo (64×64, calidad 1, sin ack) para que Chromium siga pintando con Mage minimizado o tapado (medido). `releaseControl` desadjunta el CDP al tomar el control el usuario; la siguiente acción o captura lo vuelve a adjuntar.
- `isolatedBrowser` › `captureRaw`: nunca `capturePage`, que falla con la anfitriona minimizada o tapada aunque el screencast la tenga pintando (ver «Captura»).
- `viewPlacement`: nunca se usa `setVisible(false)`: una vista oculta no pinta, y sin pintar no hay clic, escritura ni captura (medido). Una vista sin panel se **aparca** en una ventana en pantalla pero invisible (`createParkingWindow`: opacidad 0, sin ratón, sin barra de tareas, no enfocable; en Linux, donde `setOpacity` no hace nada, va fuera de pantalla, sin medir) con el tamaño de una ventana normal (1280×800) para que la página maquete. Solo la ventana que aloja la vista puede soltarla: el hueco que se va de un panel no se lleva la vista que ahora está en otra ventana, y una ventana propia que ya devolvió su vista no se la vuelve a llevar con un hueco tardío.
- `browserPopout`: cerrar una ventana propia **no** destruye su vista (medido), por eso la vista se rescata tanto en `close` (antes de destruirse) como en `closed` (por si alguien llama a `destroy()`).
- `browserRegistry` › `beginAgentAction`: el visor de artifacts, que tiene la sesión web de claude.ai del usuario (sus conversaciones), **no puede ser controlado por ningún agente**: su id reservado da error. `states()` omite las entradas con la vista destruida por fuera; las cierra el siguiente barrido.
- `browserIpc`: solo atiende a ventanas de Mage (`requireWindow`); `openExternally` toma la URL del propio navegador, nunca del renderer, y `openExternal` conserva su guarda de https; las herramientas de desarrollo del navegador existen solo sin empaquetar (`isPackaged`). `BrowserFreezeFrame` no es una acción del usuario sobre la página (no toma el control): se usa para congelarla bajo un menú o un diálogo.
- `electronBrowserDeps`: es el único fichero del módulo que carga Electron y no tiene test unitario; lo cubre el spike. Su `serveFile` pasa por la red de Electron sin el manejador de protocolo propio (`bypassCustomProtocolHandlers`), que si no volvería a entrar en el manejador `file` de la partición en bucle.

Artifacts:
- `artifactWindow` › `partitionForAccount`: un artifact publicado con la cuenta A debe abrirse **con la cuenta A** aunque se mire desde la B, y en un navegador normal las cuentas comparten cookies de claude.ai; de ahí una partición **propia por cuenta**, persistente a propósito (si no, habría que iniciar sesión en cada apertura). El nombre se deriva de un hash **estable** de la ruta de la cuenta (que tiene separadores y dos puntos y no vale como nombre): si el hash cambiara, habría que iniciar sesión de nuevo en todas las cuentas.
- `artifactWindow`: la CSP de Mage se inyecta solo en `session.defaultSession`, así que una partición propia queda **fuera** de ella. Es inevitable (hay que cargar claude.ai) y se compensa con: sin preload, `sandbox: true`, `contextIsolation: true` y el endurecimiento de `claudeWeb`. Si algún día la CSP se aplicara globalmente, habría que exceptuar esta partición.
- `artifactWindow` › `openArtifactWindow`: la URL se valida **antes** de abrir nada y lanza con el valor recibido; reabrir el mismo artifact con la misma cuenta enfoca la ventana existente (en la clave cuenta + URL el salto de línea separa porque no aparece en ninguna de las dos), y la misma URL con otra cuenta abre la suya. Una ventana que se cierra tarde no borra la que se abrió después con la misma clave.
- `claudeWeb`: Mage **no lee el valor de ninguna cookie**, no las usa para llamar a la API y no rellena el inicio de sesión: lo hace el usuario en la página. `CLAUDE_WEB_SESSION_COOKIE` (`sessionKey`) está **sin medir**; solo se mira que exista. Si el nombre no casara, el visor sigue funcionando y solo fallaría la continuación automática tras iniciar sesión, por eso existe «Ya he iniciado sesión: abrir» (`skipSessionCheck`).
- `claudeWeb` › `claudeWebNavigationAllowed`: cualquier host https, no solo claude.ai: el inicio de sesión por SSO de empresa salta a un proveedor desconocido y vuelve. `claudeWebPopupAction` decide qué hacer con una emergente: hija (claude.ai, anthropic.com, Google y Apple, que abren el inicio de sesión con `window.opener`; la lista es una suposición razonable, no medida), navegador del sistema (cualquier otro https) o nada. `isHostOrSubdomain` compara host exacto o subdominio, nunca prefijo: `claude.ai.evil.com` no es `claude.ai`.
- `claudeWeb` › `claudeWebPermissionAllowed`: el único permiso concedido es escribir en el portapapeles desde claude.ai («Copiar enlace»). Las descargas (Docs como pptx o PDF) solo se aceptan si las inicia una página de claude.ai, con el diálogo de guardar para que el usuario elija dónde. `hardenClaudeWebSession` es idempotente porque el visor y la ventana de tarjeta comparten partición.
- `claudeWeb` › `forgetClaudeWebPartition`: si la carpeta de la partición no existe no hace nada, para no crear una partición vacía de una cuenta que nunca abrió la web. El nombre de la partición se valida contra `^persist:mage-artifact-<hex>$`: nunca una ruta por el nombre. `IsolatedBrowser` › `resolveTarget` exige además https en el perfil `claudeWeb`.
- `artifactViewer`: un visor a la vez; abrir otro de otra cuenta cierra la entrada y la reabre con la partición de esa cuenta. Cada apertura saca un número (`latest`) y si mientras se comprueba la sesión llega otra, la vieja no toca el visor: gana la última. El aviso de cookie es de un solo uso (`stopWatchingSession`).
- `frameClient`: el token se relee de la cuenta en **cada** petición (nunca se cachea), un 401 renueva la sesión **una vez** y se reintenta; si el token nuevo vuelve a dar 401, reintentar no arregla nada. El token solo viaja en `Authorization` hacia `api.anthropic.com`; ningún error lleva el token ni una URL con el token de lectura de un artifact (quien llama pasa una etiqueta sin secretos). Plazo de 15 s y tope de 4 MiB, los del CLI (medido contra el CLI 2.1.319). `getAsset` no sigue redirecciones (`redirect: 'manual'`) y no lleva OAuth.
- `artifactsService` › `toArtifactSummary`: lo que cruza al renderer es una lista cerrada de campos; ni `owner_account` ni ningún otro de la fila. Se descartan las filas `soft_deleted`, de otra clase o sin id válido (como el CLI), y el id es el «slug» (`^[A-Za-z0-9-]{1,64}$`: va en la ruta de la API y de subdominio). La validación es laxa (`.catch()` en lo opcional) porque el protocolo no es un contrato estable.
- `artifactsService` › `toThumbnailRef`: la miniatura solo es válida si es `https://<id>.frame.claudeusercontent.com/_f/<version>/_thumb.img` **de ese artifact** (medido); la variante oscura que no lo sea se descarta y se usa la clara. La referencia lleva un token de lectura (~50 min), por eso se queda en main y no entra en resúmenes, logs ni errores.
- `artifactsService` › `findArtifactByUrl`: la tarjeta del chat casa la fila por `open_url` normalizada (la forma `claude.ai/artifact/<id corto>` del CLI 2.1.319) o, para la forma antigua `claude.ai/code/artifact/<uuid>`, por el id de la fila (ese uuid **es** el id, medido).
- `artifactsService` › `visibilityOf`: solo mira la primera página de «Creados», con su caché; un artifact recién publicado dentro de los 60 s de una lista ya pedida no sale hasta que caduca. Pedir de nuevo al no encontrarlo lo arreglaría a costa de una petición por cada tarjeta vieja. `listAll`: cada lista de cada cuenta falla sola y su error viaja al renderer (se enseña junto a la cuenta, no se silencia). Una cuenta de clave de API no tiene lista: no es un error.
- `artifactsIpc`: solo atiende a las cuentas que main ya considera de la lista (`claudeOauthAccountDirs`): un `configDir` arbitrario haría que main leyera las credenciales de **cualquier** ruta y usara ese token. La URL a abrir solo puede ser la de un artifact de claude.ai; otra (o un `file:`) lanza con el valor recibido.
- `artifactThumbnails`: formato por los **bytes mágicos** (`imageMimeOf`), no por `Content-Type`; solo en memoria (120 entradas, la más antigua sale primero; tope de 1 MiB por imagen y 4 descargas a la vez); peticiones iguales comparten la descarga; la clave no lleva la URL (caduca y lleva el token) sino cuenta, id, versión y tema. El renderer solo admite `'self' data:` en su CSP, de ahí el `data:`. Un 403 es un token caducado: «Actualizar» trae URLs nuevas. Sin caché de disco: se añadiría si se midiera que reabrir la pantalla tarda por las descargas.
- `artifactsService` › `ArtifactsService`: el almacén de miniaturas por fila no tiene tope ni limpieza (son las filas de las páginas pedidas, decenas); si la lista creciera a miles habría que acotarlo.

## Cómo se prueba

- Navegador, sin Electron y con dobles: `src/main/browser/*.test.ts` — política de navegación y de ficheros (`navigationPolicy`, `fileAccess`), configuración (`isolationConfig`), `IsolatedBrowser` con Electron simulado, registro y control (`browserRegistry`, `browserAgent`), colocación y ventana propia (`viewPlacement`, `browserPopout`), lectura del DOM (`domReadScript`, `domSnapshot`, `elementRegistry`), pluma y captura (`penSession`, `annotatedCapture`, `captureAnnotation`, `deviceScale`), IPC (`browserIpc`) y zoom (`zoomSteps`). `electronBrowserDeps` no tiene test; lo cubren los spikes `spike/browser-file-spike.cjs` y `spike/browser-capture-spike.cjs` (este, también la captura con la ventana minimizada o tapada: Electron no admite minimizar por CDP, `Browser.getWindowForTarget` no existe, así que `verify:gui` no lo mide).
- Artifacts: `src/main/artifacts/*.test.ts` — `frameClient` (401, tope, plazo), `artifactsService` (saneado, caché, miniaturas, visibilidad), `artifactThumbnails`, `artifactsIpc`, `artifactViewer`, `artifactWindow` y `claudeWeb` (políticas puras).
- `pnpm verify:gui` (`scripts/verify-gui.mjs`), por nombre: «Navegador: panel, barra de control (Detener) y pluma…», «el navegador abre una web externa y la vista pinta», «Navegador: adelante, zoom y ventana propia sin recargar», «con un menú o un diálogo encima, la página se congela en una captura…» y «navegador con un título y una dirección largos»; para artifacts, «una publicación de artifact se pinta como tarjeta», «Artifacts: la galería enseña tarjetas con miniatura, tipo y filtros de dos cuentas…», «sin sesión web, el visor explica e inicia sesión; Abrir fuera usa la URL real» y «la tarjeta cubre todas las formas y sus controles responden».
