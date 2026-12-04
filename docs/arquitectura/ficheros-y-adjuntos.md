# Ficheros y adjuntos

Esta área decide qué ficheros del disco puede ver o escribir el panel «Ficheros» y cómo llegan al modelo los
documentos que el usuario adjunta o menciona. Toda lectura de un fichero ajeno (que lo escribió un agente o
viene de fuera de la carpeta) ocurre en `main`: el renderer solo pide por ruta y recibe contenido, una URL con
un token o una pregunta pendiente. Los límites de tamaño y la extracción de texto de Office también viven aquí.

Las menciones `@` (que resuelven a estos mismos documentos) están en [capacidades.md](capacidades.md); la
política por proveedor y los topes comunes viven en `src/shared/` ([ipc-y-compartido.md](ipc-y-compartido.md)).

## Piezas

Panel «Ficheros» (`src/main/files/`):
- `projectFileService.ts` — la frontera: leer, escribir, hoja y URL de medio de un fichero del panel.
- `mediaProtocol.ts` — el esquema `mage-file:` de solo lectura y el registro de tokens.
- `openRegularFile.ts` — abre un fichero ya aprobado por descriptor, sin carreras de comprobación y uso.
- `fileProbes.ts`, `pdfPages.ts` — sondeos baratos: ¿regular?, ¿binario?, número de páginas de un PDF.
- `touchedPaths.ts` — registro de lo que las conversaciones han visto, creado o editado fuera de su carpeta.
- `cliScratchpad.ts` — ¿una ruta cae en el scratchpad del CLI?
- `xlsxReader.ts`, `xmlScan.ts` — hoja de un libro `.xlsx`/`.xlsm` para la tabla de solo lectura.

Adjuntos (`src/main/attachments/`):
- `documentLoader.ts` — carga los documentos que el renderer manda por ruta (PDF, Office, texto).
- `officeText.ts` — extracción de texto de DOCX, PPTX y XLSX.
- `ipcAttachments.ts` — validación de los adjuntos base64 que llegan por IPC.

Cableado en `src/main/index.ts`: `createIpcProjectFileService`, `isUnderManagedPlans`, `isUnderManagedMemory`,
`approveOutsideFile`, `installMediaProtocol`; y `src/main/os/openWithService.ts` + `openableExtensions.ts`
(«Abrir fuera»).

## Cómo funciona

**Leer un fichero del panel.** El renderer manda `{ cwd, path }` (`ReadProjectFileParams`).
`ProjectFileService` › `classify` resuelve la ruta real y la acepta si se cumple una de estas condiciones:

```
dentro de cwd            → isInside(realpath(cwd), realpath(ruta))
raíz permitida de fuera  → planes, memoria o scratchpad del CLI (isAllowedOutsideCwd, decidido en main)
aprobada a mano          → el usuario dijo «Abrir» en el diálogo nativo de esta ejecución (isApprovedOutside)
tocada por una conversación → la vio, creó o editó una herramienta de esta ejecución (isTouchedByConversation)
```

Si no se cumple ninguna, `read` no lanza: devuelve `outsideCwd: true` y sin contenido. Es una **pregunta
pendiente**: el panel ofrece abrirlo y `ProjectFileApproveOutside` (`approveOutsideFile` en `index.ts`) enseña un
diálogo nativo con la ruta que resolvió main. Tras aprobar, la ruta entra en `approvedOutsidePaths` (en memoria,
por fichero y por ejecución). Un binario se dice «binario» antes que «demasiado grande»; más de 2 MiB
(`MAX_PROJECT_FILE_BYTES`) se dice `tooLarge`, nunca se trunca.

**Escribir.** `write` es un compare-and-swap por `mtime`: el panel manda el `mtime` que leyó; si el fichero cambió
en disco (lo reescribió el agente o el usuario en su editor) se rechaza en vez de pisarlo. Devuelve el `mtime`
nuevo para que el panel siga teniendo un testigo válido.

**Imágenes y PDF.** `media` no manda bytes por IPC: pide a `MediaTokenRegistry` › `issue` un token opaco y
devuelve `mage-file://v/<token>?v=<mtime>`. El `<img>`/`<iframe>` pide esa URL y `createMediaHandler` la resuelve
a la ruta real que se aprobó, comprueba que sigue siendo la misma, abre el fichero con `openRegularFile` y lo sirve
en streaming con cabeceras restrictivas (hasta 64 MiB, `MAX_MEDIA_BYTES`).

**Hojas de cálculo.** `sheet` lee un `.xlsx`/`.xlsm` (hasta 20 MiB) con `readXlsx`: descomprime solo
`workbook.xml` y sus relaciones, localiza la hoja pedida y descomprime solo esa hoja y `sharedStrings.xml`. El CSV
se parte en el renderer; los topes de filas, columnas y celdas son comunes (`src/shared/sheetLimits.ts`).

**Abrir fuera.** `OpenFileOutside` llama a `ProjectFileService` › `openablePath` (solo lo que Ficheros ya puede leer)
y luego a `OpenWithService` › `openOutside`: si la extensión está en la lista blanca (`isOpenableDocument`) se abre con
la app del sistema; si no, se revela en su carpeta y se devuelve `revealed` para que la interfaz avise.

**Adjuntos por ruta.** Un PDF, un Office o un texto de fuera de la carpeta viajan como `DocumentRef` (ruta y nombre).
Al enviar, `coordination/sessionIpc` llama a `loadDocuments`: por cada ref comprueba la ruta, lee la cabecera,
clasifica por los **bytes** (`classifyDocument`) y carga: el PDF como adjunto base64, el Office como texto extraído
(`extractOfficeText`) y el texto en línea, con el nombre como cabecera (`inlineBlock`). Si cualquiera falla, lanza y
el mensaje no se envía (el borrador se queda). Las imágenes y los PDF que reabren una conversación llegan en base64
y pasan por `validateAttachments`.

## Invariantes y trampas

**Frontera de `ProjectFileService`**
- `projectFileService` (cabecera): es la primera vez que el renderer puede escribir un fichero cualquiera del
  proyecto; por eso la frontera es lo importante. La comparación con la carpeta usa `relative()` sobre rutas
  **resueltas**, no un `startsWith` de cadenas: `C:\proj-otro` empieza por `C:\proj` y no está dentro.
- Alcance real de esa guarda: protege contra un `file_path` raro venido del CLI (de donde sale la ruta del panel);
  **no** protege contra un renderer comprometido, porque el `cwd` viaja en el mismo payload IPC que la ruta y quien
  falsea una falsea la otra. Cerrar esa mitad exige cruzar el `cwd` en el handler contra la confianza de la carpeta,
  y eso pide un `accountDir` que hoy no viaja en los parámetros (`ReadProjectFileParams`).
- Quien decide las raíces de fuera es main, con su lista por patrón, nunca un parámetro del renderer: si la raíz
  viajara por IPC, el límite lo pondría justo quien debe respetarlo. Lo mismo vale para lo «tocado»:
  `touchedPaths` se alimenta de eventos y transcripciones que main ya lee, nunca de un dato del renderer.
- `projectFileService` › `NEVER_SERVED_FILE_NAMES` (`.credentials.json`, `.claude.json`): nunca se sirven ni se
  aprueban, se pregunte lo que se pregunte; un clic de más en el diálogo, o que el agente los haya leído, no puede
  sacarlos. Lo aplican `media` (`assertServableMedia`), `isTouched`, `TouchedPathRegistry` › `recordTouches` y
  `approveOutsideFile`.
- `projectFileService` › `read`: un fichero que no existe, o que no es regular, devuelve `content: null` sin
  error: el agente pudo crearlo y borrarlo después, o la conversación se reabrió en otra máquina. Devolver vacío se
  vería como un fichero de verdad.
- `projectFileService` › `sheet`: lo que no se puede mostrar lanza con el valor recibido; el tope de tamaño se dice
  con `UserFacingError`, no se trunca. Fuera de las raíces es una pregunta pendiente (`outside`), como el texto.
- `fileProbes` › `isRegularFile` / `isBinaryFile`: abrir una carpeta para leer puede lanzar y abrir un FIFO sin
  escritor bloquea main para siempre, así que carpetas, FIFOs, sockets y dispositivos cuentan como «no existe». Un
  NUL en los primeros 8 KiB es lo que separa un binario de un texto (el criterio de git y de grep); un texto en
  UTF-16 lleva NULs y se trata como binario porque leído como UTF-8 se vería igual de ilegible.
- `pdfPages` › `countPdfPages`: cuenta objetos `/Type /Page` (sin la `s` de `/Pages`, que es el árbol). En un PDF con
  *object streams* las páginas van comprimidas y no se ven: devuelve `null` («no se sabe») y nunca un 0 que sería
  mentira. Por encima de 16 MiB no se lee el fichero entero solo para contar.

**Raíces de fuera permitidas (`src/main/index.ts`)**
- `isUnderManagedPlans`: el CLI escribe los planes en `<cuenta>/plans`, que no cuelga del cwd de nadie; sin esta raíz
  el panel listaba el plan y luego se negaba a abrirlo. **Solo** `plans`, nunca el config dir entero: ahí vive
  `.credentials.json` y abrir lectura arbitraria sobre él sería regalar las credenciales.
- `isUnderManagedMemory`: la memoria del CLI, `<cuenta>/projects/<slug>/memory/…`, anclada por estructura (nunca
  `projects` entero, donde viven las transcripciones de todas las conversaciones).
- `cliScratchpad` › `isUnderCliScratchpad`: el panel lista lo que el agente dice haber escrito y el agente escribe en
  su scratchpad, que tampoco cuelga del cwd. Se ancla **por estructura**, no por prefijo: hacen falta las cuatro capas
  `<temp>/claude[-<uid>]/<slug del cwd>/<sessionId>/scratchpad/<fichero>` y que la cuarta se llame `scratchpad`;
  permitir `<temp>` a secas o `<temp>/claude/` abriría lectura y escritura arbitrarias sobre un directorio donde
  escribe cualquier proceso. El sufijo `-<uid>` acepta cualquier identificador razonable porque la próxima versión del
  CLI puede cambiar el formato, y `claude` a secas es lo que escribe la versión con la que se reportó el fallo. Las
  rutas llegan ya canonicalizadas: en Windows la misma carpeta se escribe con el nombre 8.3 o el largo según quién la
  imprima, y comparar en crudo da un «fuera» que no lo es.
- `approvalKey` / `canonicalPath` (`index.ts`): clave canónica (8.3 resuelta y, en win32, sin mayúsculas), la misma al
  registrar y al consultar. `realpathSync.native` exige que la ruta exista, y aquí llegan ficheros que aún no existen
  (un guardado nuevo): se canonicaliza el ancestro más profundo existente (`os/resolvedPath` › `resolvedPath`). Un
  enlace roto no es un directorio ausente: se sigue su destino antes de clasificarlo, con tope de 40 saltos.
- `touchedPaths` › `TouchedPathRegistry`: global por ejecución, sin tope (una entrada por fichero distinto tocado,
  miles como mucho); si algún día no basta, se acota por conversación. Las rutas relativas se resuelven contra el
  cwd de la conversación que las tocó.

**Esquema `mage-file:`**
- `mediaProtocol` (cabecera): **capacidad, no ruta**. La URL lleva un token que solo emite main y solo después de que
  `ProjectFileService` haya decidido que ese fichero se puede leer; el renderer no puede construir una URL hacia un
  fichero que main no le haya entregado (si no, 403). **Solo medios**: se sirven los tipos de
  `MEDIA_MIME_BY_EXTENSION` (png, jpg, webp, gif, svg, pdf), nunca HTML ni JS. El SVG va siempre en `<img>` (sin
  scripts ni recursos externos), nunca inline ni en `<iframe>`. Cada respuesta lleva `nosniff`, `no-store` y su propia
  política `default-src 'none'`.
- Se registra solo en la sesión por defecto (`installMediaProtocol`): el navegador integrado y las ventanas de
  artifacts tienen sus propias particiones, así que una página web de allí no puede pedir `mage-file:`. El registro
  de privilegios (`registerSchemesAsPrivileged`) tiene que ir **antes** de `ready`.
- PDF, medido con Electron 44.11.6 (Chromium 152) en una ventana con `sandbox` y `contextIsolation`: el visor de PDF
  de Chromium carga en un `<iframe>` desde este esquema **sin** `webPreferences.plugins`, con estas mismas cabeceras.
  Lo único que lo rompe es que la política de contenido de la app se aplique también a las respuestas del esquema y
  de la extensión del visor (`chrome-extension:`): sus scripts y estilos quedan bloqueados y el visor no se monta.
  Por eso `windows/contentSecurityPolicy` › `appliesContentSecurityPolicy` las deja fuera. Reproducible con
  `spike/pdf-iframe-spike.cjs`.
- `MediaTokenRegistry`: un token por fichero (el mismo fichero da siempre el mismo token, así que no se acumulan)
  y de ida y vuelta. Crece con los ficheros distintos abiertos en la ejecución (decenas); si no basta, se vacía por
  conversación. El `host` de la URL (`v`) no se usa pero un esquema `standard` exige uno; `mtime` va en la URL solo
  para que la interfaz vuelva a pedir el fichero cuando cambia.
- `createMediaHandler`: entre emitir el token y servir, el fichero pudo pasar a ser un enlace a otra parte; si la ruta
  real ya no es la aprobada, 403. Una URL ilegible no es un error de programa sino una petición que no es de este
  esquema (`parseMediaUrl` devuelve `null`).
- `openRegularFile` › `openRegularFile`: la lectura la hace el descriptor abierto, no la ruta. Se abre con `O_NONBLOCK`
  (un FIFO sin escritor no cuelga main) y `O_NOFOLLOW` donde exista; `fstat` sobre ese descriptor debe dar un fichero
  regular; y se comprueba que la ruta sigue siendo ese fichero (misma ruta real y mismos `dev`/`ino`). Límite
  conocido: comprobar la ruta y abrir siguen siendo dos llamadas; cambiar un componente intermedio a un enlace y
  devolverlo en esos microsegundos exige dos cambios exactos seguidos. Cerrarlo del todo pide una apertura relativa a
  un directorio que Node no expone.
- `openRegularFile` › `servableFile`: el flujo es dueño del descriptor y lo cierra al acabar o cancelarse; `close()`
  no vuelve a cerrarlo, porque un descriptor cerrado se reutiliza y cerrarlo dos veces podría cerrar el de otro fichero.
  `ENOENT`, `ENOTDIR` y `ELOOP` al abrir son `null`; el resto de errores (permisos, demasiados ficheros) se propaga.

**«Abrir fuera»**
- `openableExtensions` › `OPENABLE_DOCUMENT_EXTENSIONS` es una lista **blanca**: lo que no está (ejecutables,
  scripts, accesos directos como `.url`, `.webloc` o `.appref-ms`, código, ficheros sin extensión, tipos
  desconocidos) no se abre porque abrirlo podría ejecutarlo; se muestra en su carpeta. `html` y `svg` quedan fuera
  a propósito: abiertos con el navegador del sistema ejecutan script.
- `isOpenableDocument` evita dos rodeos de Windows: los puntos y espacios finales se ignoran (`a.url.` se abre como
  `a.url`) y NTFS admite flujos alternativos (`b.url:x.pdf`), por lo que un `:` tras la letra de unidad hace que se
  muestre en su carpeta. Solo cuenta la última extensión (`informe.pdf.url` es un `.url`).

**Hojas XLSX**
- `xlsxReader` (cabecera): el libro es un fichero ajeno y no se ejecuta nada de él: ni fórmulas ni macros
  (`vbaProject.bin` ni se extrae); solo se lee el valor `<v>` guardado. Las guardas son las del lector de paquetes
  MCPB: número de entradas (10 000) y tamaño descomprimido **declarado** (64 MiB; fflate reserva lo declarado, así
  que una entrada que mienta no crece más), y solo se extraen las partes necesarias. Los nombres de entrada no se
  usan como ruta de disco, así que no hay zip-slip; `sheetPartOf` rechaza una parte que sale del zip.
- Límites conocidos: las fechas salen como número de serie y los números tal como se guardaron, sin el formato de
  celda (darles formato exige leer `styles.xml`); las celdas combinadas salen en su primera celda; la lectura es
  síncrona en main (hasta 20 MiB), y si se nota en libros enormes pasaría a un worker.
- `parseRow` solo avisa de columnas de más si su celda trae algo (el formato de columnas enteras deja celdas vacías
  hasta la XFD); `parseSheet` ignora filas sin contenido y se detiene en cuanto aparece contenido pasado el tope de
  filas, sin leer el resto. El tope de celdas se midió: 20 000 celdas se pintan en ≈0,5 s (200 000 tardaban 3,9 s).
- `xmlScan` (cabecera): el recorrido es **lineal** a propósito (`indexOf`, se detiene en la primera etiqueta sin
  cierre). Una expresión regular perezosa recorrería el resto del texto por cada apertura sin cierre, y un libro
  malicioso con decenas de miles las congelaría el proceso principal. Solo sirve para el XML regular de Excel (sin
  CDATA, comentarios ni elementos del mismo nombre anidados). `decodeXml` deshace entidades en una pasada
  (`&amp;amp;` es `&amp;`).

**Adjuntos y Office**
- `documentLoader` (cabecera): del renderer solo se usan la ruta y el nombre; la clase la deciden los **bytes**.
  `classifyDocument`: `%PDF-` es PDF; una extensión que promete PDF u Office sin su cabecera (`%PDF-` o zip) **no**
  cae a texto, se rechaza; sin bytes 0 en la cabecera es texto.
- `loadDocuments`: va en orden y de uno en uno (el texto y los PDF conservan el orden). El número y el peso total
  son del mensaje entero: se validan junto a las imágenes que ya llegan por IPC (`existing`). Un Office sin texto
  (solo imágenes) no se manda vacío (`officeEmpty`).
- Topes: PDF 20 MiB (`MAX_PDF_BYTES`), Office 50 MiB (`MAX_OFFICE_FILE_BYTES`), texto en línea 100 KiB, imagen 5 MiB
  por IPC y 15 MiB en total (`ipcAttachments` › `validateAttachments`); en un mensaje, hasta 20 adjuntos y 20 MiB.
  La validación de main es la frontera de verdad (el renderer valida por cortesía) y lanza con el motivo: un adjunto
  que se cae en silencio es peor que un error, porque el usuario cree que mandó algo que no mandó.
- `officeText` (cabecera): el Office es un zip ajeno y el texto se saca del XML con expresiones regulares (no hay un
  parser de XML instalado); es puro. Mismas guardas que `xlsxReader`, con 5 000 entradas: se cuentan todas, se suma
  solo el tamaño declarado de las aceptadas, solo se descomprimen las entradas de texto por lista cerrada de nombres
  (las imágenes incrustadas no se tocan) y el texto resultante no pasa de 500 000 caracteres: si lo pasa lanza, no
  trunca en silencio. Fuera de alcance: encabezados y pies de DOCX, notas de PPTX y fórmulas de XLSX (solo su valor).
- `officeText` › `extractXlsx`: el nombre de cada hoja se asigna **por orden** (la N-ésima del libro es la N-ésima
  de `worksheets`), sin leer `workbook.xml.rels`; falla con hojas reordenadas o borradas (la mejora es resolver el
  `r:id` de cada `<sheet>`). `parseSharedStrings` conserva una entrada por cada `<si>`, también las vacías, o los
  índices de las celdas se desplazarían. `decodeXmlEntities` va en una pasada (`&amp;lt;` queda `&lt;`).

## Cómo se prueba

Tests (`*.test.ts`) junto a cada módulo:
- `src/main/files/`: `projectFileService.test.ts` y `projectFileService.audit.test.ts` (fronteras, compare-and-swap,
  raíces de fuera, credenciales), `mediaProtocol.test.ts`, `openRegularFile.test.ts` (la carrera, con las llamadas al
  sistema inyectadas), `fileProbes.test.ts`, `pdfPages.test.ts`, `touchedPaths.test.ts`, `cliScratchpad.test.ts`,
  `xlsxReader.test.ts`, `xmlScan.test.ts`.
- `src/main/attachments/`: `documentLoader.test.ts`, `officeText.test.ts`, `ipcAttachments.test.ts`.
- `src/main/os/openWithService.test.ts` y `src/shared/attachments.test.ts`, `sheetLimits.test.ts`, `mentions`/`mentionDelivery`.

Comprobaciones de `scripts/verify-gui.mjs` (por nombre): «el panel de Ficheros ensena lo que el agente creo y
deja editarlo», «lo que la conversación tocó fuera de la carpeta se abre sin aviso; un adjunto de fuera sigue
preguntando», «el esquema de ficheros sirve una imagen y un PDF aprobados, y nada más», «Ficheros: imagen, PDF,
CSV y XLSX se ven con su visor y nunca como texto», «Ficheros: un XLSX de fuera de la carpeta pide aprobación…»,
«Ficheros: una hoja llena … se pinta en menos de 1 s», y los «Adjuntos: …» / «adjuntar un fichero…».
