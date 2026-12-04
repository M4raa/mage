# Ventanas, widget, temas y depuración

Todo lo que en el proceso `main` tiene que ver con las ventanas de Mage: cuántas hay y cómo se
identifican, dónde se colocan, qué pasa al cerrarlas, qué política de contenido y de navegación
llevan, el widget flotante, la importación de temas de color y la ventana de depuración con su
registro. La regla común es que la decisión sea una función pura (sin `electron`) y que la ejecute
`src/main/index.ts`, para poder probar lo que no debe romperse sin arrancar nada.

## Piezas

Ventanas (`src/main/windows/`):
- `src/main/windows/windowManager.ts` — `WindowManager`: N ventanas del workbench en UN proceso, ids estables, cola de lo que espera a una ventana nueva, difusión y envío dirigido.
- `src/main/windows/windowBounds.ts` — `WindowBoundsStore` y `fitSavedBounds`: tamaño, posición y maximizado por ventana, validados contra las pantallas.
- `src/main/windows/dropTarget.ts` — `resolveDropTarget`: a dónde cae una pestaña soltada fuera de su ventana.
- `src/main/windows/closePolicy.ts` — `resolveCloseAction`, `parseCloseAnswer`, `interpretCloseAnswer`: qué hace la X de una ventana.
- `src/main/windows/contentSecurityPolicy.ts` — la política de contenido y a qué respuestas no se aplica.
- `src/main/windows/navigationGuard.ts` — `installNavigationGuard` e `isRendererUrl`: una ventana con el preload solo navega a su renderer.
- `src/main/windows/externalLinks.ts` — `installExternalLinkHandler`: los enlaces que piden ventana nueva van al navegador del sistema.
- `src/main/windows/backgroundTestWindow.ts` — modo de prueba en segundo plano de `pnpm verify:gui`.

Widget (`src/main/widget/`):
- `src/main/widget/widgetWindow.ts` — `WidgetWindowController`: la ventana flotante (HUD siempre visible), su colocación y la reproducción del último estado.
- `src/main/widget/widgetPlacement.ts` — geometría pura: esquina, encaje en pantalla, tolerancia.
- `src/main/widget/widgetPrefsStore.ts` — preferencias propias del widget (`widget-prefs.json`).
- `src/main/widget/widgetSessionTracker.ts` — sigue las sesiones vivas del coordinador y avisa al widget agrupando ráfagas.
- `src/main/widget/widgetSessionView.ts` — proyección de una sesión a lo que el widget pinta.
- `src/main/widget/widgetAnswer.ts` — construye en main la decisión a partir de la petición pendiente.
- `src/main/widget/widgetIpc.ts` — los canales IPC del widget, con la comprobación de quién llama.

Temas (`src/main/theme/`):
- `src/main/theme/themeMarketService.ts` — búsqueda y descarga de temas de color de Open VSX.
- `src/main/theme/vsixZip.ts` — lector mínimo de ZIP para leer ficheros concretos de un `.vsix`.
- `src/main/theme/vsixJson.ts` — `parseJsonc`: JSON con comentarios y comas colgantes.

Depuración (`src/main/debug/`):
- `src/main/debug/logBus.ts` — `LogBus`: único punto por el que pasan los registros en desarrollo.
- `src/main/debug/redact.ts` — `redact`: enmascara credenciales por nombre de campo.
- `src/main/debug/debugWindow.ts` — `DebugWindowController`: ventana visor del flujo de registros (solo desarrollo).
- `src/main/debug/authLog.ts` — `AuthLog`: registro en disco de los eventos de sesión de las cuentas.

Lo cablea todo `src/main/index.ts` (fábrica de la ventana del workbench, `onWorkbenchClose`,
`dropTabOutside`, `applyContentSecurityPolicy`, `getWidgetWindow`, `openDebugWindow`,
`registerThemeIpc1`). Contrato compartido: `src/shared/widget.ts`, `src/shared/debug.ts`,
`src/shared/themeMarket.ts` y los canales de ventanas de `src/shared/ipc.ts` (ver
[ipc-y-compartido.md](ipc-y-compartido.md)).

## Cómo funciona

**Varias ventanas, un solo proceso.** Mage no es multi-instancia: hay un `main` con N ventanas, de
modo que ajustes, temas, permisos, carpetas de confianza, cuentas y sesiones del motor son el mismo
objeto para todas. Lo que cambia por ventana es lo que el renderer guarda por su cuenta: pestañas,
disposición de paneles, cuenta activa y conversaciones abiertas (ficheros `workspace-state*.json` y
`panels-layout*.json` por ventana, ver [conversaciones.md](conversaciones.md)). `WindowManager` no
importa `electron`: recibe la fábrica de ventanas y trabaja contra un contrato mínimo
(`ManagedWindow`). La configuración real de la ventana (`webPreferences`: `contextIsolation`,
`sandbox`, preload) vive en un solo sitio, la fábrica de `index.ts`.

**Mover una pestaña a otra ventana.** El arrastre es del renderer (DOM); main solo transporta.
Si se suelta fuera de su ventana, el renderer llama a `dropTabOutside`; main lee el cursor
(`screen.getCursorScreenPoint()`), reúne los bounds de las ventanas visibles y decide con
`resolveDropTarget`: `self` (nada), `window` (se envía por `WINDOW_TAB_RECEIVED_CHANNEL` y se enfoca)
o `outside` (`WindowManager.openWith` abre una ventana nueva bajo el cursor con la pestaña esperando).
La ventana nueva la **recoge** con `takePendingTabs` cuando su renderer ya ha cargado sus cuentas.

**Cerrar una ventana.** El evento `close` de cada ventana del workbench llama a `onWorkbenchClose`:
guarda los bounds, pide a `resolveCloseAction` la acción (`close`, `hide`, `quit`, `ask`) y la ejecuta.
Con `ask`, `askCloseBehavior` manda `CLOSE_PROMPT_CHANNEL` a esa ventana; el renderer pinta su diálogo y
contesta por `IpcChannel.CloseAnswer`; `answerClosePrompt` valida la respuesta (`parseCloseAnswer`),
la traduce (`interpretCloseAnswer`) y `applyCloseOutcome` oculta, sale o cancela, guardando
`closeBehavior` si el usuario marcó «Recordar» y difundiéndolo a todas las ventanas. Si el renderer
está caído o cargando, se usa el diálogo nativo (`askCloseBehaviorNatively`).

**Política de contenido y navegación.** `applyContentSecurityPolicy` (en `index.ts`) pone la política
de `contentSecurityPolicy(isDev)` como cabecera de respuesta en `session.defaultSession`, salvo a las
respuestas que no son páginas de la app. Cada ventana con preload instala además
`installNavigationGuard` con `isRendererUrl`, y todo `webContents` creado (`web-contents-created`)
recibe `installExternalLinkHandler`.

**Widget flotante.**
```
renderer principal ──snapshot──▶ main ──WIDGET_SNAPSHOT──▶ ventana widget
coordinador de sesiones ──▶ WidgetSessionTracker ──WIDGET_SESSIONS──▶ ventana widget
ventana widget ──WidgetAnswer / Interrupt / OpenSession──▶ registerWidgetIpc ──▶ coordinador
```
`openWidget` abre la ventana y arranca el tracker; `closeWidget` los para. El tracker se suscribe a
cada sesión viva, recuerda el resultado del último turno y, cuando hay algo relevante, avisa (agrupado
con `queueMicrotask`). Si llega una petición que el widget no había visto, `revealWidgetForRequest` lo
expande sin robar foco (salvo «No molestar»). El widget contesta a través de `registerWidgetIpc`, que
comprueba que quien llama es su ventana y delega en el coordinador.

**Temas de Open VSX.** `search` pide una página de 100 resultados ordenados por descargas;
`fetchThemes` resuelve los datos de una extensión, descarga su `.vsix` una vez, lee del ZIP cada
tema que declara el manifest y devuelve colores y reglas de token ya saneados. El renderer los mapea
a los tokens de Mage (`src/renderer/src/workbench/vscodeTheme.ts`) y los guarda en los ajustes.

**Depuración.** Todo registro pasa por `LogBus` (que redacta credenciales antes de notificar). En
desarrollo, `DebugWindowController` reproduce el historial al cargar y empuja cada entrada nueva por
`DebugChannel.Log`. Aparte, `AuthLog` escribe en disco (`<userData>/logs/auth.log`) los eventos de
sesión de las cuentas, porque el bus muere con el proceso.

## Invariantes y trampas

**Ventanas**
- `index.ts` › `createWorkbenchWindow`: es la **única fábrica** de ventanas del workbench; la principal y las secundarias comparten literalmente las mismas `webPreferences` (aislamiento de contexto, sin integración de Node, `sandbox`), así que no hay forma de abrir una ventana menos aislada. El preload es un único fichero CommonJS que solo pide `electron` (ver [ipc-y-compartido.md](ipc-y-compartido.md)).
- `windowManager.ts` › `nextWindowId`: el id es **estable** entre arranques (`main`, `w2`, `w3`…, siempre el hueco libre más bajo). Así la segunda ventana recupera el estado que tenía la segunda ventana la vez anterior y no se deja un fichero huérfano por cada apertura.
- `windowManager.ts` › `isWindowId`: los ids llegan por IPC y acaban formando nombres de fichero de estado; se validan con la forma exacta que acuña `nextWindowId`. En `index.ts`, `workspaceFilePath`, `getPanelLayoutStore` y `discardWindowState` caen a `main` si el id no es válido: la frontera nunca convierte un id arbitrario en una ruta.
- `windowManager.ts` › `openWith`: la pestaña movida se **encola antes de crear** la ventana y se recoge con `takePending` (modelo «pull»). Empujarla con `send` nada más crearla se perdía, porque su renderer aún no tenía el listener, y la pestaña desaparecía de las dos ventanas. `takePending` devuelve el contenido una sola vez.
- `windowManager.ts` › `openWith` / `WindowManagerDeps.discardState`: los ids se reasignan, así que antes de crear la ventana se borra el estado persistido de ese id; sin ello la ventana nueva restauraba lo que tenía la anterior con ese id y además adoptaba la pestaña movida.
- `windowManager.ts` › `get` y `forgetDestroyed`: una ventana destruida se olvida al consultarla; su evento `closed` puede no haber llegado aún y cualquier llamada sobre ella lanzaría «Object has been destroyed».
- `windowManager.ts` › `create`: el manejador de `closed` solo borra la entrada si sigue siendo **la misma ventana** de ese id. Si se recreó (enfocar la principal tras cerrarla), el `closed` tardío de la vieja no puede borrar la nueva.
- `windowManager.ts` › `broadcast(…, exceptWebContentsId)`: se puede saltar a quien originó el cambio para evitar el eco; quien acaba de cambiar un ajuste ya lo tiene, y devolvérselo podría pisar una edición en curso. `windowIdOf` resuelve quién habla por el `event.sender`, nunca por un id que mande el renderer.
- `windowManager.ts` › `sendTo`: lanza con el id recibido si la ventana no existe; el renderer eligió un destino y debe enterarse de que ya no está, no perder la pestaña en silencio.
- `windowBounds.ts` › `fitSavedBounds` / `MIN_VISIBLE_PX`: unos bounds guardados solo se restauran si al menos 100 px de ancho y de alto caen dentro del área de trabajo de alguna pantalla actual. Un monitor que ya no está (portátil desenchufado) dejaría la ventana inalcanzable. El tamaño se acota al mínimo de la ventana: un fichero editado a mano no puede dejarla de 10 px.
- `windowBounds.ts` › `WindowBoundsStore.load` / `readAll`: fichero ausente o JSON corrupto significa «sin dato» (es una comodidad, no un dato de negocio) y cada ventana se valida por separado, de modo que una entrada con basura se descarta sin tirar las demás. Un fallo de **lectura** (por ejemplo `EBUSY`) sí lanza, para que el siguiente `save` no pise el fichero conservando una sola ventana. `index.ts` › `restoredWindowBounds` lo traza y abre con el tamaño por defecto.
- `index.ts` › `saveWindowBounds`: se guarda al cerrar (también al salir, porque `app.quit()` cierra cada ventana, oculta o no) y, con la ventana maximizada, se guardan los bounds **normales**, que son a los que vuelve al desmaximizar.
- `dropTarget.ts` › `resolveDropTarget`: usa el cursor global de main, no `e.screenX/Y` del evento (en GTK llega a veces a 0). Si el cursor está sobre la propia ventana gana ella: sin conocer el orden en Z, soltar sobre un solape no puede sacar la pestaña de donde el usuario la está viendo.
- `index.ts` › `dropTabOutside`: en Linux con Wayland no hay posición global fiable del cursor fuera de la app, así que devuelve `none` y queda el menú contextual. `DROP_WINDOW_OFFSET_PX` desplaza la ventana nueva para que el puntero caiga sobre su barra de pestañas y no en la esquina exacta, donde el sistema pone el tirador de redimensión.
- `closePolicy.ts` › `resolveCloseAction`: el **orden** de las reglas es la invariante. Primero `isQuitting` → `close`: `app.quit()` cierra todas las ventanas y basta con que una impida su `close` para cancelar la salida entera; era lo que dejaba a medias la instalación de una actualización. Luego: una secundaria se cierra sin más; con otras ventanas visibles se cierra; en macOS el botón rojo oculta sin preguntar; después manda `closeBehavior`.
- `closePolicy.ts` › `interpretCloseAnswer`: «Cancelar» (o Esc) nunca se recuerda; recordar «no cerrar» dejaría la X sin efecto para siempre. `closeAnswerFromNative` trata un índice desconocido de botón como cancelar.
- `closePolicy.ts` › `parseCloseAnswer`: la respuesta del diálogo propio viene del renderer, es frontera y se valida entera (esquema estricto).
- `index.ts` › `askCloseBehavior` / `answerClosePrompt` / `releaseClosePrompt`: solo hay una pregunta pendiente a la vez (`closePromptWindow`) y solo se acepta la respuesta de la ventana a la que se preguntó. Si ese renderer se recarga (`did-start-loading`) o cae (`render-process-gone`), la pregunta se libera: el renderer que tenía que contestar ya no existe. Si el renderer no puede pintar el diálogo (caído o cargando), se usa el nativo y la X nunca se queda sin respuesta.
- `index.ts` › `visibleWorkbenchWindowCount`: una ventana oculta en segundo plano no cuenta como visible; una minimizada sí.

**Contenido y navegación**
- `contentSecurityPolicy.ts` › `contentSecurityPolicy`: en desarrollo se relaja (`unsafe-eval`, WebSocket) por el HMR y el refresco de React; en producción queda estricta. `mage-file:` solo se admite en `img-src` y `frame-src` (imágenes y visor de PDF que sirve el esquema propio, ver [ficheros-y-adjuntos.md](ficheros-y-adjuntos.md)), nunca en scripts, estilos ni conexiones. Las fuentes no admiten `data:`: por eso el renderer fuerza `.woff2` siempre como fichero (`electron.vite.config.ts`).
- `contentSecurityPolicy.ts` › `appliesContentSecurityPolicy`: no se pisa la cabecera de las respuestas del esquema propio (llevan la suya, restrictiva) ni las de `chrome-extension:`. Medido: con la política de la app encima, el visor de PDF de Chromium no puede cargar sus propios scripts y estilos y se queda sin montar.
- `navigationGuard.ts` › `installNavigationGuard`: el preload da a la página todo `window.mage`. Si una ventana navegara a otra página (al soltar un enlace o un `.html` donde nadie recoge el `drop`) esa página heredaría el preload. Por eso solo se permite el propio renderer: en desarrollo su origen (`ELECTRON_RENDERER_URL`), en producción los ficheros de su carpeta. Se vigilan `will-navigate` **y** `will-redirect`; `loadURL`, `loadFile` y `reload()` no pasan por la guarda. Lo instalan el workbench, la ventana propia del navegador (`createBrowserPopoutWindow`), el widget y la ventana de depuración.
- `navigationGuard.ts` › `isRendererUrl` / `parseUrl` / `filePathOf`: una URL que no parsea, o un `file://host/…` sin ruta local, simplemente «no es del renderer»; no es un error tragado. `originForLog` deja en el registro solo el origen: lo soltado es contenido del usuario.
- `externalLinks.ts` › `installExternalLinkHandler`: sin manejador, Electron crea una `BrowserWindow` propia para `<a target="_blank">` o `window.open`. Medido: un clic en un enlace del chat abría una segunda ventana de Mage en vez del navegador. Se decide una vez para todas las ventanas (`web-contents-created`): la URL va al navegador del sistema y nunca nace otra ventana. `openExternal` solo admite https y lanza si no; el rechazo se registra (el clic no hace nada, pero no en silencio). Las ventanas web de artifacts y el navegador integrado ponen después su propio manejador, que manda (ver [artifacts-y-navegador.md](artifacts-y-navegador.md)).

**Modo de prueba en segundo plano**
- `backgroundTestWindow.ts` › `isBackgroundTestRun`: solo con la app **sin empaquetar** y `MAGE_TEST_BACKGROUND=1` (lo pone el harness; una instalada lo ignora siempre). La ventana se coloca a la izquierda de todas las pantallas (`offScreenPosition`) y se muestra sin activar (`placeOffscreenInactive`).
- `backgroundTestWindow.ts` › `BACKGROUND_TEST_SWITCHES`: sin esos cuatro switches de Chromium, Windows da por tapada una ventana fuera de pantalla y Chromium deja de producir frames (rAF parado, capturas que no llegan, animaciones congeladas). Se añaden antes de `ready`, que es cuando Chromium los lee. Widget y depuración respetan el mismo modo (`backgroundTest`).

**Widget**
- `widgetWindow.ts` › `close` / `dispose`: se quita el listener `closed` **antes** de destruir. `onClosed` significa «el sistema cerró la ventana por su cuenta» y apaga la preferencia; un cierre pedido por el usuario no debe dispararlo (sería un bucle).
- `index.ts` › `getWidgetWindow` / `notifyWidgetEnabledChanged`: si la ventana se cierra por fuera del renderer, main no escribe el ajuste: avisa a todas las ventanas y el renderer, único escritor de ajustes, lo persiste. Así no hay carrera de escritura entre main y renderer sobre el mismo fichero.
- `widgetWindow.ts` › `wireSnapshotReplay`: la ventana guarda el último snapshot, las sesiones y las preferencias y los reproduce en `did-finish-load`; sin ello el widget se vería en blanco hasta el siguiente cambio de estado.
- `widgetWindow.ts` › `sendUiLanguage`: el widget no está en `WindowManager`, así que no recibe la difusión general del cambio de idioma y se le avisa aparte.
- `widgetWindow.ts` › `showInactive` / `reveal`: nunca roba el foco ni abre un widget apagado; no llama a `focus()`.
- `widgetPlacement.ts` › `WIDGET_BOUNDS_TOLERANCE_PX` / `sameBounds`: `setBounds` redondea a +1/+2 px con la escala de pantalla al 125 % y 150 % (medido); por debajo de 2 px no se recoloca, o el redondeo provocaría recolocaciones sin fin. `resizeAnchored` conserva el borde derecho y el superior al pasar de compacto a expandido. `relocate` encaja en la pantalla que lo contiene o, si no hay ninguna, lo lleva a la esquina de la principal; `onDisplaysChanged` no actúa en el modo de prueba (la ventana vive fuera de las pantallas a propósito).
- `widgetPrefsStore.ts` › `WidgetPrefsStore`: se lee una vez y se cachea (main es el único escritor). Un fichero ilegible o con otra forma se avisa en el registro y se parte de los valores por defecto sin sobrescribir hasta la primera escritura; si el parche no cambia nada, no se escribe. Los `undefined` del parche se quitan para que no pisen el valor actual.
- `widgetSessionTracker.ts` › `WIDGET_SYNC_INTERVAL_MS`: el coordinador no avisa al **crear** una sesión, así que se sondea una vez por segundo para suscribirse a las nuevas (techo conocido: un aviso de alta lo sustituiría). `RELEVANT_EVENT_KINDS` filtra los eventos que pueden cambiar lo que se pinta; los deltas de texto, la mayoría del tráfico, no avisan. `emit` reemplaza el conjunto de peticiones vistas en cada aviso, así no crece, y no emite si se llamó a `stop()` entre medias.
- `widgetSessionTracker.ts` › `outcomeAfter`: `result` y `error` fijan el resultado del último turno; un turno nuevo (`session_state` en `running`) lo borra; `acknowledge` lo pone a `none` cuando el usuario va a esa sesión.
- `widgetSessionView.ts` › `toWidgetSessionView` / `toWidgetRequest`: la vista no lleva la cola, la referencia nativa ni el id de conversación. Solo permisos y preguntas de opción única se contestan en el widget; el resto (preguntas múltiples, que requieren interacción, elicitations) se marcan `in_app` y se contestan en la ventana de Mage. El detalle se recorta a 160 caracteres para que no pinte un comando entero.
- `widgetAnswer.ts` › `decideWidgetAnswer`: la decisión se **construye en main** con la petición pendiente que main tiene; el widget solo elige y nunca manda `updatedInput`. Permitir una pregunta sin respuesta lanza; una opción que no existe lanza con la etiqueta recibida; una petición que ya no está pendiente da `rejected` (respuesta tardía).
- `widgetIpc.ts` › `registerWidgetIpc`: `requireWidget` exige que quien llama sea la ventana del widget (excepto las preferencias, que también usa Ajustes). Un `WidgetInterrupt` con mensajes en cola lanza: `interrupt` del coordinador vacía la cola y la devuelve a la pestaña, y desde el widget esos mensajes se perderían. Una sesión que ya no existe responde `rejected` (`already_answered`) o nada, nunca un error.

**Temas**
- `themeMarketService.ts` › `fetchThemes`: se descarga el `.vsix` (un ZIP) una sola vez y se lee de dentro. El endpoint `/file/<ruta>` de Open VSX solo sirve ficheros registrados (`package.json`, README…) y da 404 para los anidados como `theme/dracula.json` (verificado con Dracula). Si el manifest no declara `contributes.themes` se lanza con el marcador `NOT_A_COLOR_THEME`: Open VSX clasifica los *icon themes* en la misma categoría (medido el 2026-09-17: 4 de los 24 más descargados) y el renderer necesita distinguirlos de un fallo de red.
- `themeMarketService.ts` › `search` / `SEARCH_PAGE_SIZE`: Open VSX acepta hasta 100 por petición (medido el 2026-09-18). Se pide la página grande de una vez —una sola respuesta JSON, sin `.vsix`— y la rejilla la revela por trozos. Una consulta vacía devuelve los más descargados para que la pantalla de Apariencia no arranque en blanco; `offset` pagina contra el propio registro.
- `themeMarketService.ts` › `resolveNlsLabel`: un manifest puede declarar el nombre del tema como clave `%clave%`; medido el 2026-09-17, `vscode.theme-defaults` declara así sus ocho contribuciones y la tienda mostraba el literal. Se resuelve contra `package.nls.json` del propio `.vsix`, tolerante a propósito: sin fichero, sin clave o con ZIP ilegible devuelve el nombre tal cual, porque un nombre feo es mejor que un tema que no se puede importar.
- `themeMarketService.ts` › `readVariant` / `readIncludedTheme`: el `include` de un tema es relativo al fichero del tema y se lee un solo nivel del mismo ZIP; uno roto se ignora (se usa lo propio). Los colores propios pisan a los del `include`; las reglas de token se **concatenan** con la base primero, porque en TextMate gana la última regla que casa, igual que hace VS Code. `readTokenColors` descarta lo que no encaja: es la frontera con JSON ajeno y lo que sale viaja por IPC, se persiste y se entrega al resaltador.
- `themeMarketService.ts` › `readValidVariants`: una extensión puede contribuir varios temas; los ilegibles se saltan con un aviso (ruta dentro del paquete) y se ofrecen los demás. Si ninguno vale, falla con el error del primero.
- `vsixZip.ts` › `MAX_MEMBER_BYTES` / `inflateEntry`: el `.vsix` viene de un registro abierto (cualquiera publica) y se descomprime síncrono en `main`. Sin tope, un miembro con ratio de bomba lo bloquearía o lo tumbaría por memoria; se rechaza por tamaño declarado y `inflateRawSync` lleva `maxOutputLength`. Solo se admiten métodos 0 (almacenado) y 8 (deflate) y se busca el fin del directorio central (hasta 65 535 bytes de comentario) desde el final. `readZipMemberText` busca por sufijo normalizado y sin distinguir mayúsculas, así da igual el prefijo `extension/`.
- `vsixJson.ts` › `parseJsonc` / `stripJsonComments`: los temas de VS Code llevan comentarios `//` y `/* */`; el eliminador es consciente de cadenas (no toca `//` dentro de una URL ni confunde una comilla escapada con el fin). Límite conocido: las comas colgantes se quitan con una expresión regular sobre todo el texto ya sin comentarios, sin distinguir cadenas.
- Solo se leen datos de tema (colores declarativos); nunca se ejecuta código de la extensión.

**Depuración**
- `logBus.ts` › `publish`: sin suscriptores, un `debug` no se clona ni se retiene. En producción no hay ventana de depuración, por el bus pasa cada evento del motor (todos los deltas y salidas de herramienta) y el historial de 2 000 entradas retenía cadenas enteras de cientos de kB. Los niveles superiores a `debug` sí se guardan aunque nadie escuche: son el historial que se reproduce al abrir la ventana.
- `redact.ts` › `redact`: enmascara por **nombre de campo** (`token`, `credential`, `apikey`, `secret`, `password`, `oauthaccount`, `userid`, `machineid`, `authorization`, `bearer`, normalizado sin separadores ni mayúsculas), recursivo, con tope de profundidad 8 y a prueba de ciclos. Invariante de seguridad: ni tokens, ni la cuenta OAuth, ni identificadores de usuario o máquina, ni el contenido del fichero de credenciales salen jamás al flujo de depuración.
- `debugWindow.ts` › `DebugWindowController`: la ventana solo existe en desarrollo (`index.ts` › `openDebugWindow` sale si no `isDev`); el preload expone `window.mageDebug` en todas las ventanas, algo inocuo porque no filtra Node.
- `authLog.ts` › `AuthLog.write`: un fallo de disco no puede romper un login, se avisa y se sigue. `rotateIfFull` va aparte: un fichero que otro proceso tiene abierto no se puede renombrar (`EBUSY` en Windows) pero sí seguir añadiéndole; la línea se escribe igualmente. Al llegar a 1 MiB se renombra a `.1` pisando el anterior. `index.ts` › `getAuthLog` lo crea solo para su dueño (modo `0600`) y avisa una sola vez por proceso (un disco lleno no inunda el bus).
- `authLog.ts` › `scrubAuthLine`: red de seguridad por encima de quien ya compone mensajes sin tokens, URLs, códigos ni correos; redacta clave de Anthropic, JWT, correo (también como `%40`) y cualquier tramo opaco de 40+ caracteres, que no empieza justo tras un punto para respetar los nombres de carpeta de cuenta (`.claude-…`, largos y necesarios para distinguir cuentas).
- `authLog.ts` › `replaceHome`: sustituye la carpeta del usuario por `~` en sus tres formas (`\`, `/` y la `\\` de un `JSON.stringify`), sin distinguir mayúsculas (Windows no lo hace) y solo si lo que sigue la cierra, para que el home de `ana` no se coma el comienzo de la carpeta de `anabel`. Un home con menos de dos caracteres útiles no se sustituye.
- `authLog.ts` › `describeErrorForAuthLog`: de un error ajeno solo se escribe su nombre y código; su `message` puede citar una URL con el correo del usuario, una ruta o un trozo de respuesta. El texto de un `UserFacingError` sí es de Mage y se escribe.

**Colores y material de la ventana (en `index.ts`)**
- `resolveWindowBackground` fija `nativeTheme.themeSource` y devuelve el fondo neutro del tema (`THEME_WINDOW_DARK` / `THEME_WINDOW_LIGHT`, los valores de `--color-mg-window` de cada tema base) para evitar el destello al tema equivocado antes de que el renderer aplique `data-theme`; el widget usa solo `resolveThemeBackgroundColor`, sin reconfigurar la interfaz nativa.
- `IpcChannel.TitleBarOverlay`: el color de los botones del sistema se cambia sobre la ventana **que llama**, no sobre la principal; con varias ventanas, recolorear la principal desde otra dejaba sin actualizar la que cambió de tema. `titleBarOverlayFromTheme` solo conoce los dos temas base: en cuanto el renderer aplica el tema real (también uno importado) manda los suyos. macOS no admite el overlay.
- `IpcChannel.WindowOpacitySet`: la opacidad reduce el alfa de las superficies del DOM; sin material detrás sería alfa sobre negro, no translucidez. Solo en Windows 11 (acrílico con fondo transparente) y se aplica a **todas** las ventanas. En macOS y Linux el ajuste mezcla contra el color de fondo; el equivalente nativo (`vibrancy`) no está verificado.

## Cómo se prueba

- Ventanas: `src/main/windows/windowManager.test.ts` (ids, cola pendiente, destruidas, difusión), `windowBounds.test.ts`, `dropTarget.test.ts`, `closePolicy.test.ts` (orden de reglas y respuesta), `contentSecurityPolicy.test.ts`, `navigationGuard.test.ts`, `externalLinks.test.ts`, `backgroundTestWindow.test.ts`; todos sin Electron, con dobles.
- Widget: `src/main/widget/widgetPlacement.test.ts`, `widgetPrefsStore.test.ts`, `widgetSessionTracker.test.ts`, `widgetSessionView.test.ts`, `widgetAnswer.test.ts` y `widgetIpc.test.ts`.
- Temas: `src/main/theme/themeMarketService.test.ts`, `vsixJson.test.ts` y `vsixZip.test.ts` (con `zipFixture.ts` para construir ZIP de prueba).
- Depuración: `src/main/debug/logBus.test.ts`, `redact.test.ts`, `authLog.test.ts` y `logMessages.test.ts`.
- `pnpm verify:gui` (en `scripts/verify-gui.mjs`): «verify:gui en segundo plano: ventana fuera de pantalla, con foco simulado y frames»; «Ventanas: mover una pestaña a una ventana nueva la entrega allí…»; «la X pregunta con el diálogo propio, cuenta las que trabajan y sobrevive a una recarga»; «clic en un enlace externo no abre otra ventana de Mage»; «soltar un enlace o un .html fuera del chat no navega la ventana»; «el renderer corre en el sandbox de Chromium y sigue sin ver Node»; «Widget flotante: activarlo abre su ventana y desactivarlo la cierra» y las tres del widget (plegado y expandido, permiso contestado una vez con respuesta tardía rechazada, «No molestar»); «Apariencia: cambiar de tema aplica data-theme», «Tema Hoja…» y «Apariencia: la opacidad de fondo cambia las superficies y vuelve atrás». Por defecto el harness corre en segundo plano (`MAGE_TEST_BACKGROUND`); `--foreground` lo deja a la vista.
