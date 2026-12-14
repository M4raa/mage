# Novedades de Mage

Lo que cambia de una versión a otra, contado para quien usa la app. La más reciente va arriba. Mage
enseña estas mismas notas en su pestaña de novedades al actualizarse, y en Ajustes › Versiones.

## 0.1.10 — 2026-12-14

### Añadido
- **Bienvenida nueva.** Sustituye al asistente: Bienvenida → Opciones → Tus IAs → Preparando → Listo. «Tus IAs» comprueba solas Claude Code, Codex y Gemini y, si no hay ninguna, busca una IA local (Ollama, LM Studio u otro servidor compatible con OpenAI) y la deja «Dar de alta». De lo que falta enseña el comando oficial con «Copiar el comando de instalación» y «Guía oficial»: Mage no instala ninguna IA por su cuenta. Si no hay ninguna cuenta de Claude con sesión, «Listo» lo avisa con «Ir a Cuentas».
- **Mage necesita al menos una IA.** Sin ninguna utilizable, Mage abre solo «Tus IAs» («Mage necesita al menos una IA») y no deja seguir hasta tener una; se vuelve a comprobar sola al volver a la ventana y con «Volver a comprobar», y «Usar un servidor…» lleva a Proveedores y modelos.
- **Aviso de Claude Code ausente.** Una pestaña de Claude sin Claude Code instalado, o con uno que no responde, lo dice con el comando oficial para copiar y «Volver a comprobar», en vez de fallar al enviar. Ajustes › Cuentas enseña qué Claude Code usa Mage: ruta, versión y origen (instalador oficial, npm o PATH).
- **Citar.** Al seleccionar texto de un mensaje sale «Citar»: escribes tu respuesta (opcional) y la cita se añade con Intro o se envía ya con Ctrl+Intro. Las citas se apilan encima del prompt, cada una con su respuesta al pasar el ratón, y en el mensaje enviado se ven como tarjetas.
- **«Subir cambios».** Con commits sin subir, la barra del PR enseña «Subir cambios ↑N» (también en el menú de rama y en el panel Git): sube la rama a su destino de un clic y sin forzar, y se desactiva, diciendo por qué, si hay commits por traer.
- **Consumo en el equipo.** El panel de Contexto enseña la CPU y la RAM de la conversación: su agente y todo lo que cuelga de él, con la lista de procesos.
- **Carpetas y orden de cuentas en el inicio.** Los avatares de la barra de cuentas se reordenan arrastrando o con su menú; soltar uno sobre otro crea una carpeta, que se abre, se renombra y se deshace («Crear carpeta», «Sacar de la carpeta», «Deshacer carpeta»). «Visible en el inicio» (en Ajustes › Cuentas) y «Ocultar del inicio» (en el menú del avatar) quitan una cuenta de la barra sin tocarla.
- **El motivo de cada permiso.** La tarjeta de permiso de Claude dice por qué pregunta: una regla «ask», el modo de permisos, el clasificador del modo Auto, un hook…
- **Rutas que se abren.** Una ruta en código en una respuesta abre el fichero en Ficheros y, con `ruta:línea`, en esa línea resaltada.
- **Dónde se guarda la conversación.** Debajo del input, «Fichero de la conversación» dice la ruta de su transcripción y la enseña en su carpeta.
- **El prompt resalta** enlaces, comandos de «/» y menciones mientras escribes.
- **Buscador en Artifacts**, por título o tipo.
- **Registros.** Ajustes › Acerca de › «Abrir la carpeta de registros»: lo que ha pasado en Mage, para adjuntarlo a un aviso de fallo, sin credenciales ni el texto de tus mensajes.

### Cambiado
- **Instalador de un clic (Windows).** Se instala para tu usuario sin pantallas y abre Mage al acabar. Las opciones (añadir `mage` al PATH, acceso directo en el escritorio y abrir Mage al iniciar sesión, que en Windows arranca en la bandeja) pasan al paso «Opciones» de la bienvenida.
- **Actualización silenciosa.** Mage se cierra, se actualiza sin enseñar el instalador y se vuelve a abrir.
- **La Biblioteca ya no tiene catálogo propio.** Mage no trae skills, plugins ni MCP de terceros, y desaparece «Añadir desde el catálogo» en Skills, Plugins y MCP y conectores: lo que ves es lo que instalas tú. Si instalaste Exa o Firecrawl con una versión anterior, se conservan como MCP comunes tuyos, solo en la cuenta y el motor donde los instalaste y con su clave, y desde ahí se ven y se quitan. Lo demás que instaló el catálogo sigue en Ajustes y se quita como cualquier otro.
- **El arreglo del CI se ofrece, no se lanza.** «Auto-fix» pasa a «Ofrecer arreglo»: con el CI roto o un conflicto, la barra del PR enseña «El CI ha fallado» (o «Conflicto con…») con «Intentar arreglarlo», y solo ese clic pide el arreglo al agente, que hace commit sin push: nada se envía ni se sube sin tu clic.
- **«Omitir permisos» no pregunta.** Al pasar a «Omitir permisos» o salir de él, Mage reabre la conversación antes del siguiente mensaje, así que en «Omitir» ya no te pregunta por un `git push` y fuera de él vuelve a hacerlo.
- **Conversación independiente en su proyecto.** Una conversación independiente lanzada desde otra abre su pestaña enfocada, en su proyecto y con sus instrucciones, y la tarjeta lanzada trae «Abrir conversación».
- **Tarjeta «Lanzar».** Se queda en su sitio: «Lanzando…» mientras arranca y, al acabar, un tick con la tarjeta oscurecida.
- **Tiempo del turno.** Cuenta desde el envío y no vuelve a cero a mitad de turno por la cola; una pestaña recargada ya no enseña «0 s» fijo.
- **Gemini al reabrir.** Una conversación de Gemini reabierta enseña su contexto, y Ficheros lista lo que leyó, escribió o editó; en el hilo, una edición sale con su diff. El contexto de Codex también se guarda con la conversación.
- **Emergente de uso compacto.** Una línea por ventana («5h ▬ 30 % · 14:32»), sin la palabra «reset»; solo se desplaza la lista de cuentas y el pie queda fijo.
- **Centro de notificaciones.** Guarda las 100 últimas, y la campana dice «99+» por encima de 99.
- **Lateral de Conversaciones.** La lista carga más al bajar, sin botones de página.
- **Ventana de contexto.** El Inspector y el anillo dicen por separado la ventana del modelo y el punto en que se compacta, y se actualizan al cambiar de modelo.
- **Subsesiones.** Siguen siendo usables con la creadora cerrada: si preguntan, la pregunta pasa a ti, y su resultado le llega a la creadora cuando vuelve. Solo avisan si fallan, y sus chips enseñan su estado y abren la conversación aunque ya esté cerrada.
- **«Refrescar sesión»** dice siempre cómo acabó, y una sesión caducada se renueva sola al detectarla. El aviso rojo de Chats solo sale con una cuenta sin sesión y lleva a «Ir a Cuentas».
- **Avisos del micrófono.** Dicen la causa: no hay micrófono, está ocupado o el sistema no deja usarlo.
- **Una sola marca de selección**, centrada, solo en las filas de lista.
- La ficha de una mención ya no trae «Usar la ruta»; cada pestaña tiene su propio deshacer, y deshacer devuelve la mención con su ficha.
- El fallo de una herramienta se despliega en el hilo.
- Pulsar en el hilo lleva el foco al input; Parar y «A la cola» van centrados con los demás botones de la caja, y las pestañas de encima del prompt comparten su borde y su fondo.
- Las fichas de fichero usan la fuente del hilo.
- Una palabra con punto (como `console.log`) ya no es una ruta salvo con una extensión de fichero conocida.

### Corregido
- Mage encuentra Claude Code instalado con npm y ya no usa la copia que trae Claude Desktop.
- Una conversación de Claude que murió antes de guardarse ya no se queda reintentando; si Claude Code no la encuentra, lo dice, y «no está activa» dice por qué terminó el proceso.
- El error de un agente que no llega a arrancar ya no se pierde.
- Una subsesión que Mage cierra deja de contar como abierta y con «Tu turno», y la creadora recibe el error de un turno cortado.
- La captura del navegador funciona con Mage minimizado o tapado, y el navegador abre los `.html` de las carpetas de confianza.
- El «/» ve las skills instaladas por fuera de Mage.
- Nuevo chat ya no sugiere carpetas que ya no existen y avisa de un proyecto sin carpeta.
- La bienvenida ya no asoma un instante al volver a abrir Mage.
- El mensaje que mantiene la caché ya no se manda con «Omitir permisos» ni con tareas en segundo plano vivas.

### Seguridad
- Las reglas que piden permiso para acciones externas (como `git push` o `gh pr create`) valen también por PowerShell, no solo por Bash.
- Ningún push sale sin tu clic: ni el arreglo del CI ni «Subir cambios», que nunca fuerza.
- Mage ya no añade a tus sesiones MCP que no hayas instalado tú.

### Limitaciones conocidas
- El consumo en el equipo no se ha comprobado en Linux ni en macOS.
- «Subir cambios» se fía del último Fetch: si el remoto avanzó después, el push se rechaza (sin forzar nada).
- Las conversaciones de Gemini y Codex de antes de esta versión no tienen su contexto guardado: lo tendrán desde su siguiente turno.

## 0.1.9 — 2026-12-07

### Añadido
- **Migración ligera.** «Migrar la conversación a…» ofrece «Completa» (la misma conversación, en el formato del destino) o «Ligera»: una copia que arranca con un resumen por turno y la ruta de la transcripción completa, y deja la original como está. En las de más de 500 000 tokens se propone «Ligera». La migrada sigue en su proyecto y fijada, y cada mensaje enseña el icono del proveedor que lo respondió.
- **Buscar por contenido.** El buscador del lateral encuentra también por lo que se dijo y abre la conversación en la coincidencia; Ctrl+F («Buscar en la conversación») busca dentro de la que tienes abierta.
- **Fijar con el clic derecho.** «Fijar» y «Quitar de fijadas» en una conversación o en un proyecto.
- **Lateral de Conversaciones.** «Nuevo chat» y «Nuevo proyecto» fijos arriba; la sección «Proyectos» con accesos a los fijados y a los más recientes; la lista ocupa todo el alto, por páginas («Anterior · n/N · Siguiente»); y «Localizar en Conversaciones» marca en la lista la conversación abierta.
- **Nuevo chat.** Proyectos y carpetas en dos columnas, con «Recientes» encima, y «Volver al scratchpad» tras elegir carpeta.
- **«Permitir siempre» en Codex y Gemini.** Sus CLI no lo tienen: lo guarda y lo aplica Mage, para un comando con su línea exacta, para editar dentro de la carpeta de trabajo y, en Gemini, para una herramienta MCP. Las reglas se ven, se añaden, se editan y se quitan en Ajustes › Hooks y permisos, y quitar una deja de valer en el acto.
- **Gemini, al nivel de los otros dos.** Una conversación de Gemini puede crear subsesiones con el MCP de Mage y «Divergir»; le llegan los MCP comunes, las skills comunes y tus `GEMINI.md` y `CLAUDE.md` globales; y su cuota sale también en el resumen de uso.
- **Las skills comunes, en los tres.** Las de `~/.claude/skills` llegan también a Codex y a Gemini, y en Gemini una skill recién añadida ya está en la primera conversación.
- **Ficheros.** El panel tiene dos zonas: lo que tocó la conversación, con su estado de git y sus +/−, y un visor de texto, imagen, PDF y hojas de cálculo (CSV y XLSX, de solo lectura). Un fichero editado se ve entero con las líneas cambiadas marcadas. En el chat, la ficha de lo que escribió el agente se despliega con su diff y «Abrir en Ficheros», y las imágenes y los PDF que cita salen con su miniatura.
- **Git.** El selector de rama trae Fetch, Pull, «Publicar rama», «Nueva rama…» y las ramas locales y remotas; «Ver cambios y commits» abre el panel Git, con la rama, los ficheros con su estado, el diff de cada uno y los últimos commits.
- **Dictado por voz.** «Dictar por voz» en el prompt, con atajo y vista previa: el texto se inserta en el cursor y no se envía. Con las cuentas de Claude por suscripción.
- **Documentos adjuntos.** PDF (hasta 20 MiB), Word, PowerPoint, Excel y texto, también de fuera de la carpeta de la conversación. Lo que no se puede adjuntar deja su ruta con un aviso, «Usar la ruta» cambia un adjunto por su ruta y «Reintentar» los vuelve a mandar.
- **Artifacts.** Una galería en tarjetas con miniaturas y filtros (Relación, Cuenta y Tipo), y un visor que abre el artifact real en claude.ai con la sesión web de cada cuenta («Iniciar sesión en claude.ai» y «Cerrar sesión»).
- **Cuentas y consumo.** Una pestaña con «Todas» (una recomendación, el libro de cuentas y qué consume más por cuenta, modelo y proyecto) y una página por cuenta con sus dos ventanas como línea de tiempo, su historia y sus cifras. Periodo «Todo», el desglose de tokens también en «Todas», y lo que no se puede atribuir a una cuenta en «Sin atribuir», dentro del total. Lo que lanzas desde la terminal cuenta para la cuenta de Mage con ese login.
- **Tope de aviso semanal por cuenta.** Se pone en Ajustes › Cuentas y se ve como una raya en la barra de estado, en el panel Uso, en el widget y en Cuentas y consumo.
- **Pestañas encima del prompt.** Una por subagente, subsesión y tarea en segundo plano.
- **Chat.** La hora de cada mensaje, en pequeño, y el icono del proveedor en cada respuesta.
- **Ajustes por proveedor.** Un filtro (Todos, Claude, Codex, Gemini y Otros) en Cuentas, Proveedores y modelos, Skills, MCP y conectores, Plugins y Hooks y permisos; plugins, hooks y skills se ven con su proveedor. «Buscar un ajuste» encuentra también por descripción y por valor.
- **Temas con variantes.** Una extensión de Open VSX con varios temas deja elegir la variante (Dark Modern ya se puede importar).

### Cambiado
- **Aspecto nuevo.** Paleta nueva en los temas claro y oscuro (también en los importados), letra Figtree y JetBrains Mono incluida, una sola forma para diálogos, botones y menús, y el prompt con el borde del color de la cuenta.
- **Proyectos a mano.** Un proyecto es solo el que creas con «Nuevo proyecto», y una conversación es del proyecto donde se creó o al que la mueves, no de su carpeta; las subsesiones heredan el de su creadora. Lo que antes se agrupaba por carpeta va a «Sin proyecto».
- **Modos de permiso.** Vuelve el deslizador, con una parada por cada modo del proveedor de la pestaña, con su nombre y, encima, la explicación del elegido.
- **Tareas programadas y Artifacts** se abren cada una en su ventana, desde su botón de la barra izquierda.
- **Parar** se ve al instante y funciona desde el momento de enviar; parar un turno de Claude ya no sale como error.
- **Conversaciones grandes.** Se abren por el final y cargan el resto al subir, sin saltos.
- **Gemini.** Los MCP le llegan por conversación: desaparece «Sincronizar con agy» (Mage ofrece una vez quitar lo que copió antes a su `mcp_config.json`, con una copia previa). agy se lanza con tu carpeta de usuario real y desaparece la sección «Carpetas que agy ve desde su perfil».
- **Instrucciones.** Lo del proyecto va después de lo global y gana en un conflicto; tu `CLAUDE.md` global llega también a las cuentas de Claude que no son la principal; y en Claude el panel Instrucciones las enseña en el orden en que las carga el CLI.
- **Modelos.** Se acepta cualquier modelo que dé el proveedor, también al cambiarlo en una conversación de un proveedor propio. Una conversación de Codex o Gemini se reabre con el modelo que tenía y, si ya no existe, con el de por defecto y un aviso.
- **Cuentas.** El emergente de uso de la barra de estado enseña todas las cuentas con sus medidores, la que está en uso arriba; el menú del avatar trae «Cambiar a», «Ver el consumo» y «Gestionar cuentas…»; y el dinero va con dos decimales, con el exacto en su ayuda.
- **Migración.** Desaparece «Nueva conversación con su historial»: su papel lo hace «Ligera».
- **Atajos.** Las combinaciones se ven como las escribe tu sistema; «Quitársela y usarla aquí» deja a la otra acción «Sin atajo».
- **Asistente.** Empieza siempre por el primer paso, también desde «Volver a verlo», y sin cuentas dice que se añaden en Ajustes › Cuentas.
- Ajustes › MCP y conectores enseña el MCP de Mage en una fila con su interruptor, y Acerca de › «Ver licencias» abre en GitHub las de tu versión.
- Crear un fichero ya no abre solo el panel Ficheros.
- Al dar de alta un proveedor, un servidor que no ofrece chat lo dice claro.
- Los menús ya no se salen de la pantalla.

### Corregido
- «Continuar en:» lleva la conversación a la cuenta elegida y quita el aviso de límite.
- Un turno parado que el agente no cierra ya no se come el siguiente.
- Migrar no pierde mensajes con caracteres de control ni con separadores de línea, de Claude se migra la rama activa, lo migrado a Codex se reanuda con el proveedor de su cuenta y las conversaciones migradas antes a Gemini se pueden abrir.
- Una conversación de Codex sigue en su proyecto al cerrar la pestaña.
- La respuesta de una subsesión se ve siempre como su ficha, no titula la pestaña y no entra en el historial del prompt; el mensaje recuperado del historial deja el cursor al final.
- Un ajuste que Mage no entiende ya no vacía su lista ni el resto de ajustes: solo se descarta ese elemento.
- En los proveedores propios, una compactación a mitad de turno ya no deja llamadas de herramienta sin cerrar.
- Escribir a un CLI que acaba de terminar ya no deja un error sin capturar.

### Seguridad
- **Dictado.** El token de la cuenta se queda en el proceso principal y nunca sale en un error, y el micrófono solo se concede a la ventana principal.
- **Abrir fuera de Mage.** Solo abre documentos de una lista conocida (lo demás se enseña en su carpeta) y nunca ejecuta nada.
- **Artifacts.** La sesión web de claude.ai de cada cuenta vive en su propia partición, endurecida y vetada a los agentes; desaparece la copia local de los artifacts y Mage borra la que quedaba.
- Borrar una cuenta de Codex borra sus reglas de «Permitir siempre».
- La clave con que el uso reconoce la cuenta de una conversación lleva una sal local.
- Electron 44.11.6 y el SDK de MCP, con sus avisos de seguridad resueltos.

### Limitaciones conocidas
- Cómo se ven los atajos en macOS no se ha comprobado en un Mac.
- «Permitir siempre» de Codex guarda la orden tal como la envuelve su shell: si Codex cambia de shell, la regla deja de casar y vuelve a preguntar.
- Gemini fija al crear la conversación las instrucciones propias de Mage y el menú «/»: un MCP común añadido después llega a las conversaciones que se abran desde entonces, y una skill nueva la usa el modelo pero puede faltar en el menú «/» hasta la siguiente conversación.
- Los MCP propios de `~/.gemini/config/mcp_config.json` no llegan por ahora a las conversaciones de Gemini en Mage.

## 0.1.8 — 2026-12-01

### Añadido
- **Ajustes rediseñado.** Una navegación a la izquierda con todas las secciones y, en las que son listas, su contador; cada sección tiene la misma forma de lista y detalle. «Buscar un ajuste» salta al control y lo resalta, y Ctrl+F busca dentro del diálogo. «Gestionar cuentas» está en el avatar y «Biblioteca» desaparece: sus skills, plugins y MCP se gestionan en su propia sección.
- **Secciones de Ajustes nuevas o renovadas.** Skills con catálogo para Claude y Codex y «Desinstalar» para las propias y las de proyecto; Plugins con detalle, filtros y «Añadir desde el catálogo»; Hooks y permisos con las reglas agrupadas por familias; Carpetas de confianza sin las carpetas temporales y con la tuya marcada; Proveedores y modelos con la versión de cada CLI; Versiones con la tarjeta de estado de la actualización; y Acerca de con las licencias de terceros plegables.
- **Conversaciones con selector.** «Todas», «Abiertas» y «Te necesitan», cada una con su contador; las filas ya no repiten la cuenta y las archivadas van en su sección plegada, al final.
- **«Tu turno» y la bandeja «Te necesitan».** Cada fila lleva delante un glifo con su estado, y la que acabó un turno que aún no has visto dice «Tu turno». Arriba del lateral, la bandeja reúne las conversaciones que piden permiso o esperan tu turno, y Ctrl+J salta a la siguiente (se reasigna en Ajustes › Atajos de teclado).
- **Proyectos y subsesiones en el lateral.** Cada proyecto es una tarjeta que recuerda si está plegada, con su contador fijo y el «+» siempre visible; «Sin proyecto» va al final. Las subsesiones cuelgan con una línea en «L» hacia cada hija, y se recuerda el plegado de cada creadora.
- **agy por ACP.** Mage habla con agy por su protocolo ACP: en los modos que preguntan, los permisos salen en la interfaz de Mage; cancelar un turno no cierra agy; el modo, el modelo y el esfuerzo se cambian sin relanzarlo; reanudar recupera el historial; y las imágenes llegan como imagen.
- **Las skills nuevas, sin reiniciar Mage.** Una skill que instalas o quitas desde Mage sale al momento en Ajustes › Skills y en el menú «/» de las conversaciones sin sesión.
- **Actividad más clara.** Los pasos van numerados y cada turno se pliega, con el activo abierto y el plegado animado (salvo con movimiento reducido); al volver a la pestaña sigue donde la dejaste, con el botón de ir al último.
- **El pensamiento, en el hilo.** La línea de «trabajando» despliega el pensamiento del agente en el chat, y cada turno lo guarda plegado.
- **Pestañas.** Ctrl+Mayús+T reabre las últimas 20 cerradas de cada ventana; al volver a una pestaña, el hilo queda donde estaba (abajo, si estaba abajo); una subsesión se puede pasar a otra cuenta como cualquier pestaña, y abrir una que ya se cerró abre su conversación del historial.
- **HTML en el cuerpo de un PR.** Desplegables, enlaces y listas se ven como tales; lo demás sale como texto.
- **Los inicios de sesión dejan rastro.** Los inicios de sesión, las renovaciones y los cambios de estado de cada cuenta quedan en `logs/auth.log`, dentro de la carpeta de datos de Mage, sin tokens ni datos personales. En una cuenta de Claude con la sesión caducada, «Volver a comprobar» vuelve a leer el disco y «Refrescar sesión» lo mira antes de lanzar el CLI.
- **Para los agentes.** En el MCP de Mage, `mage_create_session` con `detached` abre una conversación independiente, sin vínculo de subsesión, y `mage_set_resume_on_reset` deja que una sesión active o quite sobre sí misma «Continuar al restablecerse».

### Cambiado
- **Paneles.** Tareas programadas y Artifacts se ven por defecto bajo Conversaciones (al actualizar se aplica una vez; lo que cambies después se respeta); las conversaciones de una tarea salen de la lista general y se ven en la propia tarea. En la zona de abajo, el panel ocupa todo el ancho.
- **Cabecera más limpia.** Fuera la barra de menús de tres puntos (el menú nativo y los atajos se quedan) y los botones Crear PR, Mejorar prompt, Handoff, Abrir terminal y Abrir en editor.
- **Prompt.** Pegar ficheros que no son imágenes los adjunta como el «+» y el tope sube a 20 adjuntos; las listas numeradas se renumeran al insertar en medio; el % de contexto es un anillo con el número en su ayuda.
- **Menús.** Crecen desde su origen, hacia arriba o hacia abajo según dónde nacen.
- **Títulos.** En Claude, tras el primer turno el CLI genera un título con sentido, y las subsesiones nacen con su nombre. El historial de Codex y de agy usa el título que guarda su CLI antes que el primer mensaje.
- **Bloqueos.** Una conversación bloqueada por una instancia de Mage que murió se toma sola; ya no existe «Tomar el control».
- El relay de `mage mcp` arranca con un punto de entrada mínimo, más ligero que antes.

### Corregido
- Un menú o un diálogo encima del navegador integrado ya no queda debajo: la página se congela en una captura mientras tanto.
- Mover la última pestaña de una ventana secundaria cierra esa ventana.
- Codex: el historial, el uso y la transcripción leen también los rollouts comprimidos (`.jsonl.zst`).
- Los errores al crear una sesión desde la terminal salen en el idioma del cliente.
- Linux: el AppImage usa el runtime nuevo y, sin FUSE, ya no escribe en su salida las rutas que extrae (rompía `mage mcp`).
- Renombrar una conversación de un proveedor propio (Ollama, LM Studio…) va directo, sin enviar «/rename» como texto.
- Reabrir una pestaña cerrada que sigue en segundo plano se engancha a su sesión, sin lanzar un segundo proceso.

### Seguridad
- **Secretos de los MCP comunes en la bóveda del sistema.** Los valores (variables y cabeceras) ya no se guardan en claro: al actualizar se migran, Ajustes enseña «••••» con «Cambiar» y desaparece «Mostrar valores». Sin bóveda (Linux sin llavero) se quedan como estaban y Ajustes lo avisa; a agy solo se copian si lo confirmas.
- **Codex ya no deja ver los secretos de los MCP al shell del agente.** Mage los pasa en `shell_environment_policy.exclude`, que se une con el tuyo; un servidor con comodines en el nombre de una variable no se pasa.
- **El registro de inicios de sesión, sin datos personales.** Tu carpeta de usuario aparece como `~` y no lleva emails, URLs de inicio de sesión ni tokens; en Linux y macOS solo lo lee tu usuario, y nunca pasa de 2 MiB.
- El error de un `mcp_config.json` de agy roto y los de los MCP comunes ya no citan su contenido.

### Limitaciones conocidas
- En Linux, el AppImage necesita `libfuse2`; sin él sale «Cannot mount AppImage». Se arranca con `APPIMAGE_EXTRACT_AND_RUN=1`, que deja unos 300 MB en `/tmp`.
- Una skill añadida con una conversación de Claude ya abierta no la usa esa conversación hasta reiniciarla: Mage lo avisa y ofrece reiniciarla con su historial.
- Con la sincronización con agy activa, los MCP comunes con valores en la bóveda llegan a agy sin esos valores hasta que marcas su casilla.
- Volver a una versión anterior de Mage: no entiende las referencias de la bóveda, y los MCP comunes arrancarían con un valor roto hasta que los vuelvas a escribir en Ajustes.
- Una conversación que nace en «Omitir permisos» no añade las acciones que siempre preguntan si después se cambia de modo sin reabrirla.
- El visor de artifacts enseña una copia local: puede pedir a la red, pero sin cookies de claude.ai ni acceso a otros ficheros.

## 0.1.7 — 2026-11-20

### Añadido
- **Todos tus artifacts en Mage.** Una pantalla nueva lista los artifacts que has creado y los que han compartido contigo, de todas tus cuentas de Claude, y los abre dentro de Mage sin iniciar sesión en claude.ai. La tarjeta de un artifact publicado dice quién puede verlo y enlaza para cambiarlo en claude.ai.
- **Acciones que siempre preguntan.** En Claude, publicar un artifact, `git push` y crear o comentar en GitHub con `gh` piden permiso también en Auto y en Aceptar ediciones; solo «Omitir permisos» se lo salta. La lista está en Configuración › Hooks y permisos.
- **Navegador como el de Claude Desktop.** Adelante, copiar la dirección, abrirla en el navegador del sistema, zoom por navegador (Ctrl + `+`/`-`/`0`) y sacarlo a una ventana propia sin recargar la página.
- **Enlaces del chat.** El clic abre en el navegador de Mage; Ctrl o el clic central, en el del sistema; el botón derecho ofrece los dos y copiar. Se puede invertir en Configuración.
- **Ficheros en el chat.** Cada fichero que el agente crea o edita deja una ficha en el hilo que lo abre en Ficheros. Los adjuntos de un mensaje enviado salen como fichas con nombre y tamaño, y se abren en Ficheros › Adjuntos.
- **Cerrar una conversación que trabaja** pregunta: dejarla en segundo plano, cerrarla y pararla, o cancelar. Con «No volver a preguntar», se cambia en Configuración › Almacenamiento.
- **Subsesiones con confirmación.** Si el agente crea una sesión sin decir modelo o esfuerzo, sale una tarjeta «Lanzar» con los valores heredados para revisarlos. Las tareas programadas, las sesiones delegadas y Ultracode no la ven.
- **Uso y reanudación para los agentes.** El MCP de Mage da el uso de 5 h y semanal de cada cuenta con su hora de reset, y una sesión puede «continuar al restablecerse» la ventana de 5 h (nunca la semanal), también desde el «+» de la pestaña.
- **Las subsesiones se cierran al acabar.** Cinco minutos después de entregar su resultado, una subsesión suelta su proceso (salvo que se cree para seguir viva) y se reabre al escribirle; ya no se quedan horas ocupando memoria.
- **Emparejar el host.** Un cliente nuevo de la terminal (`mage chat`) pide permiso en la ventana de Mage la primera vez; los emparejados se revocan en Configuración › Hooks y permisos.
- «Reintentar» en una cuenta sin sesión vuelve a leer lo que haya escrito el CLI.

### Cambiado
- **Paneles.** Por defecto se ven Conversaciones, Contexto, Ficheros, Actividad y Navegador; el resto está en «Añadir panel». Al actualizar se aplica una vez; lo que añadas después se respeta. Un panel escondido se abre solo cuando algo lo pide.
- **Artifact siempre disponible** en Claude: sale el ajuste de Configuración.
- **Prompt.** La caja es más baja, la línea de debajo tiene menos margen, el % de contexto va a la derecha del modelo y los desplegables de `/` y `@` salen encima de la caja.
- Las fichas de los ficheros mencionados en el prompt enseñan su tamaño.

### Corregido
- La pestaña marcada podía no ser la que se veía al restaurar con la activa de una cuenta que ya no estaba.
- Ctrl+Tab (y abrir desde el widget, una tarea o una subsesión) deja el teclado en la pestaña que se ve, también con paneles divididos; una pregunta MCP del otro panel ya no te cambia de pestaña.
- El botón «Navegador» abre los `.html` del scratchpad del CLI.
- El estado de la sesión de una cuenta se vuelve a leer al acabar cada turno.

### Seguridad
- El host local ya no acepta, en ningún proveedor, modos con acceso total sin preguntar desde la terminal.
- El token de arranque del host solo deja leer; escribir exige un cliente emparejado.
- Los secretos de los servidores MCP ya no viajan en el entorno del CLI de Claude, donde el agente podía leerlos con un comando: van al fichero de configuración MCP de la cuenta.
- Dependencias de producción sin avisos altos: Mage pasa a zod 4, que cierra el último (GHSA-mrhx-c7xc-m3w5); Dependabot activado y un SBOM CycloneDX en cada versión.

### Limitaciones conocidas
- Una conversación que nace en «Omitir permisos» no añade las acciones que siempre preguntan si después se cambia de modo sin reabrirla.
- Recargar la ventana con una subsesión esperando «Lanzar» pierde su tarjeta.
- El visor de artifacts enseña una copia local: puede pedir a la red, pero sin cookies de claude.ai ni acceso a otros ficheros.
- Codex sigue recibiendo los secretos de sus MCP por el entorno (sin medir).

## 0.1.6 — 2026-11-16

### Añadido
- **Tareas programadas.** Mage ejecuta tareas a una hora o con repetición, solo mientras la app está abierta. Si una ejecución se perdió con Mage cerrado, se hace una sola vez al arrancar y queda marcada «con retraso». Tienen una pantalla completa con «Tuyas» y «De Claude Desktop», y «Tareas» del lateral se une a ellas. Cada ejecución abre su propia conversación con la insignia de programada, sea cual sea el proveedor, y no te quita la pestaña ni la cuenta que tenías.
- **Subsesiones.** Una sesión creada por el agente lleva nombre propio y cuelga en el lateral de la conversación que la creó. En el chat aparece como una tarjeta que la abre, y sus respuestas se pliegan en «Recibió N mensajes». Las creadas por el MCP de Mage no abren pestaña hasta que las pulsas, y sus avisos suben a la conversación creadora, plegada, y a su carpeta.
- **Ultracode en Claude.** Un interruptor en el submenú de esfuerzo; Mage lo recuerda por conversación, como el esfuerzo.
- **Capacidades en Configuración.** Skills enseña el origen de cada una (tuya, de proyecto, de la organización o de un plugin) y, al pulsarla, su ficha con un resumen y el contenido de su SKILL.md, «Probar en chat» y abrir su carpeta. Organización muestra las políticas que se aplican a cada cuenta; editarlas es un enlace a la consola de Anthropic, solo para administradores. Plugins lista los instalados y «Descubrir» los de los marketplaces que la cuenta conoce, y permite instalar, quitar, activar y desactivar con el CLI de la cuenta; avisa de que la carpeta de plugins es común a todas tus cuentas de Claude (instalar o quitar afecta a todas; activar o desactivar, solo a la cuenta). MCP y conectores tiene «Descubrir» y los conectores en tabla.
- **Adjuntar cualquier archivo.** «Adjuntar archivo» del «+» y soltar en el chat aceptan cualquier fichero. Las imágenes van como imagen y el resto como mención con @: un PDF se adjunta en Claude, el texto va dentro del mensaje y lo demás como ruta. Un fichero de fuera de la carpeta entra como su ruta y el agente lo lee con tu permiso.
- **Las pestañas inactivas sueltan su proceso.** Tras unos minutos sin uso y fuera de la vista se cierra el proceso del agente (no la pestaña) y se reanuda al escribir. Nunca ocurre con «Mantener viva la caché» ni con trabajo en segundo plano, y los minutos se cambian, o se apaga, en Configuración.
- Con el prompt vacío, ↑ y ↓ recorren los mensajes que has enviado en esa conversación, como en el CLI.
- Un enlace soltado sobre el prompt inserta su URL.
- Tras rebobinar, la Actividad enseña la rama descartada atenuada y con su etiqueta.
- El navegador de Mage abre los `.html` de la carpeta de la conversación con sus recursos.
- Guía de uso mínima en `docs/`: instalación, cuentas, facturación, comando `mage` y datos locales.

### Cambiado
- **Caja del prompt.** El texto de una línea queda centrado con «+» y enviar. «Pedir commit al agente» pasa al «+». Debajo del input van los permisos y el modelo; el esfuerzo, «Más modelos» y Ultracode, dentro del menú del modelo, igual en todos los proveedores. Retroceso tras el número de una lista lo borra entero.
- **Sin conversaciones privadas ni «Compartido».** Al arrancar, las privadas pasan al historial normal de su cuenta.
- **Lateral.** Las conversaciones sin proyecto van arriba, debajo de las fijadas y antes de los proyectos. Cada chat sale solo con su nombre, ordenado por la última interacción, tuya o del agente. Los proyectos salen desplegados, y las carpetas solo cambian de orden si las arrastras; la nueva entra arriba.
- **Cuentas y consumo** responde ahora cuánto te queda, cómo vas (consumo diario apilado), qué consume más, en qué se van los tokens (con los aciertos de caché) y cuándo trabajas más (mapa de horas), con colores aptos para daltonismo. En «Todas las cuentas», «Por cuenta» lista todas las que consumieron, de Claude, Codex y agy.
- La barra de estado ya no tiene el indicador de proveedor y cuenta.
- Con un menú abierto dentro de un diálogo, Escape solo cierra el menú.
- La lista de respaldo de modelos de Gemini (agy) ya no trae los 3.6.

### Corregido
- El coste de «Mantener viva la caché» en cuentas por clave de API ya no suma el acumulado de la conversación. La 0.1.4 lo daba por corregido y no lo estaba; ahora sí.
- Los pensamientos de una conversación de Claude rebobinada o divergida vuelven a su respuesta al reabrirla.
- `mage chat --account` con una ruta encuentra la cuenta escrita en forma corta o larga de Windows.
- Con un proveedor propio (Ollama, LM Studio…), Escape y «Parar» cortan también la espera a que conecten los MCP.
- Al migrar una conversación, la original ya no deja atrás sus datos guardados (pensamientos, PR y estado de rebobinado).
- El enmascarado de secretos ya no estropea los ids de sesión que devuelve el MCP de Mage.

### Seguridad
- El paquete ignora `NODE_OPTIONS` y `--inspect`, y solo carga su propio `app.asar`, con comprobación de integridad.
- Contestar permisos desde la terminal viene apagado; se enciende en Configuración.
- El OAuth de los MCP y el inicio de sesión de agy solo abren `https` (y `localhost` para la vuelta del OAuth).
- El navegador de Mage no abre ficheros de fuera de la carpeta de la conversación.
- `SECURITY.md` explica las peticiones que hace Mage por su cuenta y por qué se presenta como Claude Code al consultar el uso.

### Limitaciones conocidas
- Las tareas programadas solo se ejecutan con Mage abierto; las de Claude Desktop se ven sin su horario.
- «Descubrir» de Plugins solo enseña los marketplaces que la cuenta ya conoce; no se añaden desde Mage.
- Todas las cuentas de Claude comparten plugins, skills, comandos, agentes y conversaciones; hoy no se puede separar por cuenta.
- Una pestaña que sigue un cliente de terminal o del MCP no suelta su proceso por inactividad.
- Con agy no hay diálogo de permisos.
- El instalador de Windows no está firmado.
- Linux solo se ha probado en WSL sin escritorio.
- Una conversación rebobinada antes de esta versión puede seguir mostrando algún pensamiento descuadrado.

## 0.1.5 — 2026-11-10

### Añadido
- **Cuentas y consumo.** Al pulsar el resumen de uso de la barra de estado se abre una pantalla con todas tus cuentas de Claude, Codex y Gemini (agy): a la izquierda, cada cuenta con sus ventanas de uso y su coste; a la derecha, el detalle de la elegida con el coste equivalente a precios de lista, tokens, respuestas, conversaciones, los topes alcanzados, un gráfico por día y el desglose por modelo. Si apuntas lo que pagas por el plan, Mage calcula cuánto lo aprovechas y cuánto te rinde. Desde ahí también inicias o refrescas sesión, renombras, cambias el color, ocultas o eliminas una cuenta.
- **Tareas en segundo plano.** Lo que el agente deja corriendo (un comando en segundo plano, un monitor) sale en un dock propio encima del input, con su tiempo y un botón para pararlo, así el chat no parece colgado.
- **«Refrescar sesión»** en una cuenta expirada, y al arrancar Mage renueva solas las que han caducado.
- En Ajustes › Proveedores y modelos, cada proveedor es una tarjeta con su logo, y Codex y agy tienen modo de permiso y esfuerzo por defecto.

### Cambiado
- **El servidor MCP de Mage viene apagado.** Al encenderlo, toda conversación nueva o reabierta de Claude o Codex lo carga, privadas incluidas (las que ya están abiertas no se relanzan). Apagado, el modelo sabe que no tiene sesiones ni navegador de Mage y te lo dice en vez de sustituirlos por otra cosa.
- **MCP y conectores, rediseñado:** Servidores, Conectores y Extensiones usan la misma fila (estado, nombre, etiquetas y la acción principal), y el MCP de Mage está arriba con su interruptor.
- **Caja del prompt nueva:** «+» (con las acciones y adjuntar imagen), el texto y enviar; debajo, la cuenta, la carpeta, la rama, «Compartido» y el % de contexto a la izquierda, y el modelo, el esfuerzo y el modo de permiso (ahora un selector) a la derecha.
- La barra de estado dice «proveedor · cuenta» y enseña el uso en dos barritas con su %.
- **Preguntas del agente:** puedes saltar a cualquier pregunta con sus pasos, «Otra cosa» es una opción más, se distingue la elección única (círculo) de la múltiple (casilla) y «Responder» está siempre activo: lo que no contestes va como omitido. Las respuestas a medias se conservan al cambiar de chat.
- Las conversaciones del scratch no pertenecen a ningún proyecto salvo que las muevas tú, y los proyectos se ven de 10 en 10 («Mostrar N más…»), el último tocado primero.
- Al subir en el chat aparece «Ir al final», centrado encima del input.
- Las sesiones delegadas avisan a su creadora con la respuesta y la creadora sigue sola. Las herramientas de solo lectura del MCP de Mage no piden permiso.

### Corregido
- **Lag al escribir, al cambiar de pestaña y durante el streaming:** Mage releía el índice de conversaciones en cada consulta. Ahora lo lee una vez.
- El chat vuelve a tener aire entre mensajes; la rueda, ↑, RePág o Inicio sueltan el final en el acto, y el chat solo se vuelve a pegar cuando llegas abajo del todo.
- Al volver a un chat, el mensaje ya no se pierde por «SDK host reconnected».
- Las herramientas del navegador del agente vuelven a funcionar, y el panel del navegador ocupa su alto (antes salía en blanco).
- Las sugerencias de `@` y `/` salen encima de su carácter, no al principio del input.
- El popover de uso de todas las cuentas tiene scroll y se puede entrar en él con el ratón.
- La etiqueta «Factura API» vuelve a tener color.
- El alias de una cuenta va sin el prefijo del proveedor.
- Una conversación compartida sin cuenta apuntada ya no sale con la cuenta activa.
- En el editor, la viñeta tiene su hueco y las listas llevan sangría francesa.
- La lista de carpetas recientes del chat nuevo es más baja y tiene scroll.

## 0.1.4 — 2026-11-08

### Añadido
- **Rebobinar, Reintentar y Divergir.** Desde la burbuja de un mensaje puedes volver a ese punto de la conversación. En Claude puedes restaurar también los ficheros (casilla apagada por defecto; no cubre lo que se escribió con Bash). En Codex se rebobina la conversación, no los ficheros, y puedes guardar antes una copia. **Reintentar** repite un turno y **Divergir** abre una conversación nueva desde ese mensaje («Rama de …»). Lo que tenías en la cola vuelve a borrador.
- **Mantener viva la caché de Claude.** Con una conversación grande abierta (100 000 tokens o más, ajustable), Mage refresca la caché antes de que caduque con un turno mínimo que no queda en la conversación, para que el siguiente mensaje no la pague entera otra vez. Se configura en Ajustes, enseña cuántos se han hecho y su coste, y viene apagado en las cuentas por clave de API.
- **El comando `mage` en la terminal.** `mage chat` conversa con tus sesiones desde una terminal (contesta permisos y preguntas), `mage stop` cierra un Mage sin ventanas y `mage account add` da de alta una cuenta por clave de API sin que la clave pase por la línea de comandos. En Windows, el instalador lo añade a tu PATH (casilla marcada); en Linux, el paquete deja `/usr/bin/mage` si está libre. Si no hay ningún Mage abierto, `mage` lo arranca sin ventanas.
- **Las conversaciones de la terminal aparecen en la ventana** como una pestaña más, con su cuenta y su modelo, y se pueden seguir desde los dos sitios.
- **Sesiones que crean sesiones.** Mage se ofrece como servidor MCP a Claude y a Codex (Ajustes › Servidor MCP de Mage): una conversación puede encargar trabajo a otra de Claude o Codex, preguntarle a su creadora y devolver el resultado. Cada delegada tiene su pestaña con «Encargada por …» y la profundidad máxima se ajusta (de 1 a 5).
- **El widget acompañante.** Una píldora que crece a lista con tus sesiones y su estado (permiso pendiente, error, trabajando…), para contestar un permiso sin volver a la ventana. Aparece sin quitarte el foco y respeta «No molestar».
- **Biblioteca de capacidades.** En Configuración › Biblioteca: un catálogo curado (con ECC) de skills, agentes, MCP, hooks y plugins con su versión, su procedencia y su licencia; vista previa de lo que se instala sin ejecutar nada; instalar, activar, actualizar y quitar en tus cuentas sin tocar lo que no es suyo. Los MCP que piden clave la guardan en la bóveda.
- **Tareas.** Una sección «Tareas» en el lateral para encargar trabajos generales (un documento con fuentes, una síntesis, ordenar una carpeta) con sus carpetas y documentos autorizados. La pestaña enseña el plan, el progreso y los entregables, y Mage comprueba que los ficheros existen y se pueden abrir (no juzga si el trabajo está bien).
- **Navegador integrado** en un panel, aislado del resto de Mage, con **pluma** para dibujar sobre una captura y mandársela al modelo.
- **Interfaz nueva:** el lateral reúne las conversaciones de todas tus cuentas (Fijadas, Proyectos, Sin proyecto, Privadas) con filtros y búsqueda (Ctrl/Cmd+K); pestaña, cabecera y caja del prompt rediseñadas; menciones con `@` de ficheros, imágenes y PDF; panel de **pull requests** que distingue PR de repositorios distintos con el mismo número; las referencias al plan del chat («F0.4», «§3.4») se enlazan; iconos con movimiento que respetan «reducir movimiento».
- **El chat va mucho más fluido** con conversaciones largas: cambiar a una pestaña con miles de mensajes pasa de más de 1,6 s a unos 130 ms.
- **Temas importados** con mejor contraste: Mage deriva los bordes, la selección y el foco cuando el tema no los distingue, y el texto sobre la selección se lee (al menos 4,5:1). Un tema claro importado ya pinta sus colores.
- **Cuatro botones en cada permiso:** «Permitir esta vez», «Permitir en esta sesión», «Permitir siempre» y «Denegar» (teclas 1–4). «Permitir siempre» solo existe en Claude: guarda la regla, por comando, en la configuración de esa cuenta y avisa antes de que valdrá para todas sus conversaciones nuevas. Codex y los proveedores propios tienen «esta vez», «esta sesión» y «denegar». Gemini (agy) no pide permisos: aplica sus reglas sin preguntar. No se ofrecen «esta sesión» ni «siempre» para preguntas ni para `git push`, `git commit` o `gh pr create`.
- **Adjuntar imágenes** con un botón en la barra del prompt o soltándolas en el chat (además de pegarlas).
- **Imanes al redimensionar** los paneles y las herramientas: el divisor se pega al 25, 33, 50, 67 y 75 % (Alt o Mayús lo desactivan).
- **Las sesiones delegadas heredan** el modo de permisos, el esfuerzo y el modelo de la que las lanza, salvo que la petición diga otros («con sonnet, esfuerzo alto y modo plan»). Nunca pueden tener más permisos que su creadora.
- El panel de **Ficheros** se ordena en Creados, Editados, Leídos y Mencionados, también con Codex y agy.
- Escribir `/` a mitad de una frase sugiere skills y comandos de proyecto o de plugin.

### Cambiado
- El instalador de Windows se llama `mage-<versión>.exe` (antes `mage-setup-beta-…`).
- En Linux el paquete se llama **`mage-desktop`**: Debian y Ubuntu ya tienen otro paquete `mage`. Si tenías el `.deb` de 0.1.3, desinstálalo antes (`sudo apt remove mage`).
- Borrar una conversación de Codex la borra de verdad en disco (antes solo desaparecía de la lista), junto con sus revisiones.
- El instalador de Windows pregunta el idioma y Mage lo usa en su primer arranque.
- `/rename <nombre>` cambia el nombre de la pestaña al instante, también con un turno en marcha.
- Copiar un mensaje con imágenes copia el texto y la primera imagen (el portapapeles del sistema guarda una sola). En el texto, cada `[Imagen N]` que añadiste con el botón o arrastrándola lleva su ruta; las pegadas, no.
- Las teclas por defecto de los permisos pasan a 1/2/3/4 (Denegar, de la 3 a la 4). Los atajos que hayas cambiado se conservan.

### Corregido
- Las conversaciones creadas desde la terminal o por otra sesión usan siempre su propia cuenta y su modelo; si Mage no puede saberlos, la pestaña queda de solo lectura (nunca cobra a otra cuenta).
- El error de una clave de API inválida se ve como error, en la ventana y en `mage chat`, en vez de un turno vacío.
- `mage chat` ya no pierde lo que escribes antes de que la sesión esté lista.
- Escape sobre un menú abierto ya no interrumpe el turno.
- Una barra invisible ya no tapa las tablas pequeñas del chat.
- El AppImage en modo terminal funciona sin pantalla.
- Con zoom grande, todos los avisos del chat se ven.
- Las menciones con `@` ofrecen los ficheros también en una carpeta que un repositorio superior ignora.
- `mage chat --account` acepta el nombre que diste en `mage account add --name`, y los errores del host salen en el idioma de la terminal.
- Borrar una conversación borra también lo que Mage guardaba de sus rebobinados.
- Migrar un chat nuevo sin mensajes ya no hace desaparecer la pestaña.
- Gemini (agy) ya no falla al arrancar con «--model … conflicts with --effort»: con los modelos que ya llevan el esfuerzo en el nombre, el control de esfuerzo no aparece.
- Cambiar de cuenta en una pestaña nueva cambia también su proveedor y su modelo (antes el mensaje podía salir por la cuenta anterior).
- Continuar un chat en otra cuenta lo deja en el mismo sitio, con su título y lo que tenías escrito.
- Enviar con Ctrl+Enter justo al terminar el turno ya no deja la pestaña ocupada con un turno de 0 tokens, ni pierde el mensaje: Mage ya no hace que el CLI lo descarte y, si aun así no llega a enviarse, lo avisa y lo devuelve al prompt.
- **El coste de las cuentas por clave de API se contaba de más** en toda conversación de más de un turno (el CLI da el coste acumulado y Mage lo sumaba en cada turno). Desde esta versión se cuenta bien; ver «Limitaciones conocidas».
- En las pestañas creadas desde la terminal o por otra sesión, la respuesta ya no sale dos veces.
- El modelo elegido en los selectores se lee sin pasar el ratón por encima.
- La viñeta de una lista en el prompt no desaparece con el cursor al lado.

### Seguridad
- El navegador integrado no comparte cookies ni sesión con el tuyo, no tiene acceso a Mage y solo abre `http(s)` y `localhost`.
- El servidor MCP de Mage solo atiende a las sesiones de Mage (cada una con su credencial) y cada una solo ve las sesiones que creó.
- Un cliente de terminal comprueba que el host es el de Mage antes de enviarle nada.
- La terminal (`mage chat`) y cualquier otro proceso ya no pueden poner una sesión en «Omitir permisos»: solo desde la ventana.
- La ventana de Mage no carga páginas de fuera (por ejemplo, al soltar un enlace fuera del chat).
- Mage ya no pasa a los agentes las variables de Microsoft Foundry, el token de Bedrock, las cabeceras propias de Anthropic, `OPENAI_BASE_URL` ni `GOOGLE_GENAI_USE_VERTEXAI` que tengas en tu entorno (podían cambiar a quién se factura).
- La librería de MCP sube a 1.32.2, que corrige el reenvío de cabeceras al seguir una redirección a otro servidor.

### Limitaciones conocidas
- Las herramientas para que el agente maneje el navegador (navegar, hacer clic, escribir, capturar) no salen en esta versión: vendrán en 0.1.5. El panel del navegador y la pluma sí.
- Con Codex: los ficheros no se rebobinan; las carpetas extra de una tarea son de solo lectura; parte de lo nuevo (menciones de PDF, preguntas de una delegada, el navegador) no se ha podido probar con Codex real.
- Con el chat virtualizado, la búsqueda del navegador (Ctrl+F) no encuentra mensajes que no estén en pantalla.
- Mientras haya un Mage sin ventanas en marcha, el acceso directo no abre la ventana: ciérralo con `mage stop`.
- Linux: solo se ha probado en WSL sin escritorio (Ubuntu 26.04, Debian 13, Arch). El rpm se genera sin probar.
- La instalación y la actualización automática desde 0.1.3 en Windows no se han probado en una máquina limpia.
- Los totales de uso de las cuentas por clave de API guardados antes de esta versión están inflados y no se recalculan. Solo vuelven a cero si borras la cuenta y la das de alta otra vez. Una conversación que ya existía suma su coste acumulado una sola vez en su primer turno tras actualizar.
- El coste de «Mantener viva la caché» en cuentas por clave de API sigue contando de más: se corrige en 0.1.5.
- Todas las cuentas de Claude comparten las conversaciones, skills, plugins, comandos y agentes de `~/.claude`, y una cuenta nueva hereda las reglas de permisos de la principal; hoy no se puede separar por cuenta.
- Con Codex, que una delegada traduzca bien el modo de permisos de Claude solo se ha probado con tests.
- Borrar `[Imagen N]` del texto no quita la imagen adjunta; quítala desde su miniatura.

## 0.1.3 — 2026-11-02

### Corregido
- Una conversación de Claude que se rebobinó en el CLI ya no enseña, al reabrirla, la parte que se descartó: Mage lee solo la rama que sigue viva, con todas sus herramientas, también las que se lanzaron en paralelo.
- Una conversación de Codex rebobinada aparece una sola vez en el historial, y al reabrirla o al migrarla a otra cuenta ya no reaparece lo que se descartó.
- El aviso de coste al cambiar de modelo o de esfuerzo dice de qué pestaña es también en una pestaña sin título («Nuevo chat»).
- El aviso de «Omitir permisos» sale al activarlo, no al volver a un chat que ya lo tenía ni al reabrir Mage.
- Los avisos largos del chat (rutas sin espacios incluidas) se parten y no desbordan el panel.
- Configuración › Notas de versión tiene «Buscar actualizaciones», que consulta al momento y dice si busca, si Mage está al día, si hay error o si hay una versión lista.
- Una cuenta de Claude sin login válido, la principal incluida, ofrece «Iniciar sesión» desde la barra lateral sin recrearla.
- Al cerrar una pestaña se activa la siguiente (o la anterior), no la primera.
- Las pestañas se reordenan arrastrándolas en su barra, y soltar una sobre la barra de otro panel lo reúne.
- El ⏎ del prompt es un botón que envía; si el envío falla, el mensaje vuelve a la caja.
- Actividad dice que está cargando, o el motivo del error, al reabrir una conversación en vez de «sin actividad».
- El login OAuth de MCP evita puertos bloqueados por el navegador y explica los puertos fijos no válidos.
- Los avatares toman la inicial del nombre de cuenta. Cada cuenta nueva recibe el color menos usado y lo conserva al añadir otras, así que no se repiten mientras queden colores libres. El color por defecto de las cuentas existentes puede cambiar una vez con esta versión; los elegidos a mano se conservan.
- Dar de alta un proveedor propio y abrir enseguida una conversación con él ya no falla con «Proveedor no configurado».
- Las conversaciones muestran un indicador mientras cargan y el motivo si no se pueden leer.
- Con la ventana dividida, una pregunta en el otro panel ya no roba el foco, y el chat sigue mostrando el final cuando aparece una pregunta. «Otra cosa» se alcanza con las flechas.
- Configuración › Almacenamiento tiene «Permitir Artifact (publica en claude.ai)», apagado por defecto: con él, las sesiones de Claude Code pueden usar la herramienta Artifact (se aplica al reabrir la conversación).
- Los nuevos chats empiezan con worktree desactivado; la elección de cada pestaña se conserva al reiniciar.
- Las viñetas del prompt siguen siendo viñetas en la línea del cursor.
- Los borradores nuevos se guardan fuera del temporal. Si desaparece un borrador antiguo, se recrea su carpeta y se avisa de los archivos perdidos.
- La confianza reconoce rutas equivalentes, permite autorizar la carpeta superior y respeta las revocaciones. Los borradores de Mage son de confianza por defecto.
- El handoff usa una bifurcación sin persistencia y no añade su instrucción interna a la conversación original.
- Un ejecutable ausente no provoca reintentos repetidos de arranque.
- Traer la base de un worktree admite las copias locales de Mage y sigue rechazando cambios sin confirmar.
- El panel de Contexto ya no cuenta como compactación una caché caducada tras una pausa: solo las compactaciones reales del CLI.
- El uso de tokens de un turno de Codex cuenta todas las llamadas al modelo del turno, no solo la última.
- Una conversación de Codex o agy recupera su modelo y su esfuerzo al reabrirla desde el historial.
- Las pestañas de Codex y agy ya no salen vacías al reiniciar Mage: se reabren con su conversación. Una pestaña guardada por la 0.1.2 cuya conversación no se encuentra lo dice («Ábrela desde el historial de la cuenta») y su primer mensaje empieza una nueva.
- Una conversación de Codex o agy que sigue trabajando en segundo plano ya no se puede abrir en otra ventana desde el historial, y borrarla, moverla o reabrirla para su agente antes de tocarla.
- El historial ordena y fecha las conversaciones de Codex por su último mensaje: Codex no actualiza la fecha de modificación de sus ficheros y una conversación larga se quedaba con la hora en que empezó.
- Durante «Crear PR», un push forzado o saltarse los hooks se deniega aunque la conversación tenga «Permitir siempre Bash», también con la pestaña cerrada.
- Consultar el estado de Git revalida los permisos de la cuenta antes de devolver datos de caché.
- La bóveda rechaza explícitamente los backends Linux inseguros, incluso si anuncian cifrado disponible.
- Refrescar una transcripción truncada sustituye el historial anterior y sus errores.
- Las lecturas incrementales conservan los índices tras líneas en blanco y esperan a que termine una línea parcial.
- El runtime propio recupera las herramientas al cambiar a un modelo que las admite.
- Un error al comprobar un permiso conserva un historial válido para continuar la conversación.
- Cerrar una sesión libera el cliente MCP aunque todavía esté consultando sus herramientas.
- Auto permite comodines sobre archivos internos aunque haya otros nombres con caracteres Unicode.
- Al contestar un permiso, la tarjeta queda en «Enviando…» con los botones desactivados y se cierra con la decisión que acepta Mage. Si otra ventana o cliente contestó antes, se cierra con su decisión sin dar error; si el envío falla, se ve el error y el permiso sigue pendiente.
- Los errores que vienen del proceso principal se ven sin el prefijo técnico «Error invoking remote method…».
- En Linux sin `which` (Arch), Mage encuentra los programas del PATH: los CLI de los agentes, `gh`, `git`, los editores y la shell ya no salen como no instalados.
- En Windows, renovar el bloqueo de una conversación o guardar un ajuste mientras otro proceso lee ese fichero ya no falla: se reintenta un momento.
- Una conversación nueva de Codex enseña que arranca en solo lectura (pide permiso antes de escribir), con «Permitir escribir» para que escriba dentro de su carpeta.

### Añadido
- Mage habla **inglés**. En Configuración › Apariencia › **Idioma** eliges **Sistema**, **Español** o **English**, y la interfaz cambia al momento, sin reiniciar. Las fechas, los números y los plurales siguen el idioma elegido; en castellano los decimales llevan coma («1,2 s», «12,50 $»). Lo que envías al modelo no cambia con el idioma de la interfaz.
- **Enviar ahora o a la cola.** Con un turno en marcha, **Enter** deja el mensaje en la cola, que sale al terminar el turno, y **Ctrl+Enter** (**Cmd+Enter** en macOS) lo envía ahora, para corregir al agente mientras trabaja. El botón de enviar se divide en **A la cola ▾ Enviar ahora**. Si el agente está esperando un permiso, el mensaje directo le llega al contestarlo. Un mensaje de la cola se edita en su propia fila (Enter guarda y Escape cancela) y se puede quitar.
- Mage deja un host local para otros clientes: un socket privado que solo abre quien tiene el token de esa ejecución, con el protocolo versionado. Ve el mismo flujo de eventos que la ventana, contesta permisos y preguntas (se contestan una sola vez, gane quien gane) y puede enviar mensajes. Puede crear sesiones en una carpeta que ya sea de confianza; no concede confianza por su cuenta.
- Una conversación abierta en otra instancia de Mage (la instalada, la de desarrollo u otro perfil) se ve en solo lectura, con el aviso «Abierta en otra instancia de Mage (<perfil>)». Si esa instancia la suelta o se cierra, esta pasa a ser la dueña sin pulsar nada (también al volver a la pestaña o a la ventana) y lo dice con «Ya puedes continuar aquí»; si se cae, aparece «Tomar el control». Un `claude` lanzado a mano en una terminal no se puede bloquear desde Mage.
- En Linux sin escritorio, Mage arranca como host sin ventanas (con `--headless` o sin `DISPLAY`). Pedir la interfaz gráfica a ese host dice que no está disponible y no lo reinicia ni toca sus sesiones.

### Seguridad
- El host local responde a un reto firmado con el token de la sesión, para que un cliente compruebe que habla con Mage antes de enviarle el token. Un programa que ocupe el nombre del host antes que Mage no puede hacerse pasar por él: sin el token no sabe firmar la respuesta.
- Crear una sesión desde el host local exige que la carpeta sea de confianza, igual que desde la ventana.
- La interfaz corre en el sandbox de Chromium en las tres ventanas (principal, widget y depuración).
- Las órdenes sobre una sesión (enviar, contestar, parar, cambiar modelo…) se validan antes de llegar al motor y solo las acepta la ventana que la creó o la principal.
- En Linux, si Mage se inicia sin el sandbox de Chromium (el AppImage lo hace cuando el sistema no permite los espacios de nombres de usuario), avisa de forma persistente con el motivo y recomienda el paquete .deb o activar esos espacios.
- Si el host local no arranca, la ventana lo avisa de forma persistente con el motivo; la interfaz sigue funcionando. Un arranque fallido no deja el token ni la dirección del host en disco.
- En Linux, Mage comprueba el llavero al arrancar sin activar servicios y en menos de 3 segundos. Si no está instalado, arrancado o desbloqueado, las cuentas de suscripción siguen funcionando, y crear o usar una cuenta de API da un error con el estado del llavero, los comandos de tu distribución y el enlace a la guía; ese intento ya no deja la carpeta de la cuenta creada. Sin escritorio, Mage pide el Secret Service para poder usar la bóveda.

## 0.1.2 — 2026-10-08

### Añadido
- Pestaña de **novedades**: al actualizar Mage se abre sola con las notas de la versión instalada, y
  en su menú lateral están todas las anteriores. También se abre desde Configuración › Notas de versión.
- **MCP y conectores** se divide en tres pestañas, como en Claude Desktop: **Servidores**, **Conectores**
  y **Extensiones**.
- Los servidores MCP comunes se comparten con **todos los proveedores**: Claude y Codex los cargan al
  abrir cada sesión, y a agy se le copian con **Sincronizar con agy** (o solos, si activas la
  sincronización automática), sin tocar lo que agy ya tenía y con una copia previa de su fichero. Una
  columna dice qué proveedores carga cada uno, lo propio de cada CLI lleva su insignia («Solo Claude»,
  «Solo agy»…) y **Solo en…** elige en qué proveedores y cuentas se carga.
- **Conectores** por cuenta con su último estado y la fecha en que se comprobó, **Conectar** en los que
  piden autorización y un interruptor para no usar los de claude.ai en una cuenta. «Claude in Chrome»
  aparece como solo disponible en Claude Desktop. Las Apps de ChatGPT se consultan por cuenta de Codex;
  si el CLI rechaza la consulta, se muestra el error y se puede reintentar.
- **Extensiones** `.mcpb` propias de Mage: instalar desde archivo, importar las de Claude Desktop
  copiándolas (ya no dependen de que Desktop siga instalado), activarlas, configurarlas y
  desinstalarlas. Los valores sensibles de su configuración se guardan cifrados. Mage avisa si a una le
  falta configurar algo o necesita `node`/`python` en el PATH.
- **Pull requests y CI en la conversación**, como en Claude Desktop y con el GitHub CLI (`gh`): la fila
  del chat enseña el PR de la rama con sus checks (✓ ✗ ●) y, al desplegarlo, los que fallan, los runs
  de la rama con **Relanzar** y **Cancelar**, el **auto-merge** nativo de GitHub (squash) y el
  **auto-fix**, que abre un turno para que el agente arregle un CI roto o un conflicto. Lo que escribe en
  GitHub pide confirmación. El PR se sigue aunque la ventana no tenga el foco y avisa cuando termina el CI.
- **Crear PR** deja en el input el prompt para que el agente suba la rama y abra el PR (lo envías tú), y
  el PR que crea se vincula solo a la conversación. Durante ese turno Mage no deja forzar el push, saltar
  los hooks ni abrir el PR en otro repositorio.
- **Worktrees**: en un repositorio git, cada conversación nueva trabaja en su propia copia en
  `.claude/worktrees/`, en una rama `claude/…` con el tema del primer mensaje (la casilla **Worktree**
  lo desactiva). Al cerrar la pestaña el worktree se borra si no tiene cambios (la rama se queda), y al
  reabrir la conversación vuelve. **Traer la base** fusiona la rama base en la del worktree.
- Si falta `gh` o no tiene sesión, la fila del chat lo dice con un aviso que se puede descartar para
  siempre (se recupera en Configuración › General), donde también está **Archivar al fusionar o cerrar
  el PR**.

- **Añadir cuenta para cualquier proveedor**: Anthropic, OpenAI y Google, por suscripción o con
  **clave de API**, y servidores locales (IP y puerto). Las claves se guardan cifradas y solo las recibe
  su cuenta; las pestañas de una cuenta que factura la API llevan la marca **Factura API**.
- **Codex** (OpenAI) como proveedor, con su propio diálogo de permisos, su catálogo de modelos y sus
  límites de uso. Login, turnos, aprobaciones, interrupción, reanudación e instrucciones comprobados
  con una cuenta real y Codex 0.160.0.
- **Uso de agy** en el panel de Uso: las ventanas de 5 h y semanal de cada grupo de modelos.
- **Uso de Claude por API** en el panel: tokens y coste del último turno y el acumulado por cuenta,
  guardados entre reinicios. Estas cuentas no muestran ventanas de suscripción.
- La campana de notificaciones está en la cabecera, junto a idea y fallo. Los avisos aparecen arriba a
  la derecha y muestran el tiempo restante con una barra verde que vira a rojo; se pausa con el aviso
  o la ventana sin foco. Los errores permanecen hasta descartarlos y no muestran barra.
- El historial permite crear **proyectos** como carpetas de chats, asignarles conversaciones desde el
  menú contextual y vincularlos a la carpeta de una aplicación. Cada proyecto admite instrucciones
  propias que se aplican al iniciar los chats de Claude, Codex, agy y el runtime de Mage.
- **Comandos de agy**: al empezar una conversación de agy eliges qué comandos de terminal puede
  ejecutar, escritos exactamente como los lanzará (o los deniegas). Cuando agy deniega uno, el aviso
  ofrece **permitirlo para la próxima conversación**. Lo mismo con sus **herramientas MCP**: eliges el
  servidor entre los que carga agy y la herramienta exacta, o todas las del servidor; si agy deniega una,
  el aviso dice cuál y ofrece permitirla.
- agy ve tus carpetas `~/.gemini/config` (sus MCP, skills y plugins) y `~/.ssh`, y en Configuración ›
  Proveedores y modelos puedes añadirle las de tus herramientas (`.aws`, `.kube`…).
- Los modos de permiso salen del propio CLI: si Claude o Codex estrenan uno, Mage lo ofrece.
- **Runtime propio de Mage para los modelos sin CLI** (Ollama, LM Studio y cualquier servidor compatible
  con OpenAI): Mage habla con el servidor directamente, sin pasar por el CLI de Claude, y la
  conversación se ve igual que las demás.
  - El modelo puede leer y buscar en tu proyecto, escribir y editar ficheros (con su diff) y ejecutar
    comandos. Lo que cambia algo pide permiso con el mismo diálogo de siempre, y tiene los cinco modos
    de permiso. En Configuración › Proveedores y modelos eliges con qué terminal ejecuta los comandos.
  - Usa los **servidores MCP comunes**; si uno pide iniciar sesión, Mage abre el navegador. Puedes
    decidir qué herramientas puede usar cada modelo.
  - Sus conversaciones salen en el historial y se pueden reanudar; funcionan `/clear`, `/rename` y
    `/compact`.
  - Mage conoce la ventana de contexto del modelo, avisa cuando se acerca al límite y, al llenarse,
    resume la conversación con el propio modelo para seguir.
  - Con un modelo que no admite herramientas, la conversación lo dice y sigue como chat; si el modelo
    escribe la llamada como texto, Mage la ejecuta igualmente.
  - **Probar conexión**, al dar de alta el servidor, rellena sus modelos, la ventana de contexto y si
    admite herramientas.
- **Avisos propios de Mage**, arriba a la derecha: los errores se quedan hasta que los cierras, el resto se
  va solo (y no mientras tienes el ratón encima o Mage en segundo plano). Con Mage delante también te
  avisa de lo que pasa en las conversaciones que no estás viendo —un permiso pendiente, un turno
  terminado, un subagente que acaba, un límite de uso— y el aviso te lleva a ella. La **campana** de la
  cabecera guarda los últimos de la ventana: marcarlos como leídos o limpiarlos.
- **Modelo, esfuerzo y modo de permiso en las pestañas de agy**: se pueden cambiar como en Claude y Codex. agy
  los toma al arrancar, así que el cambio se aplica en el siguiente mensaje (Mage relanza agy en la misma
  conversación; si hay un turno en marcha, espera a que termine). El modo ofrece los dos que admite agy:
  **Aceptar ediciones** y **Plan**; en ambos agy deniega los comandos que no hayas permitido.
- **Instrucciones del proyecto para Codex y agy**: si tu proyecto solo tiene `CLAUDE.md`, Mage se lo da
  a Codex como su `AGENTS.md` y a agy como su `GEMINI.md` en cada conversación, junto con tu
  `~/.claude/CLAUDE.md`, sin escribir nada en el repositorio. Si el proyecto ya tiene el fichero propio de
  ese agente, se usa el suyo. El Inspector › Instrucciones dice qué recibe la conversación, y el README
  explica la convención recomendada: `AGENTS.md` con el contenido y `CLAUDE.md` con `@AGENTS.md`.
- **Formularios de servidores MCP** (elicitation): cuando un servidor MCP pide datos al usuario, la
  conversación enseña un formulario encima del input, generado de lo que pide el servidor (texto,
  contraseña, número, entero, casilla o lista), con validación y **Aceptar / Rechazar / Cancelar**. Se
  maneja con el teclado (Esc cancela, Ctrl+Intro acepta), avisa si la pestaña no se ve y se cancela
  solo si cierras la pestaña o muere la sesión. Funciona con Claude, Codex y el runtime propio. Lo que no
  encaja en un formulario sencillo se cancela con un aviso; los datos escritos nunca se guardan en logs.
- **Historial de Codex y de agy**: la barra lateral lista las conversaciones de la cuenta de Codex
  activa (sus rollouts) y las de agy que Mage ha lanzado, y se pueden reabrir: el chat recupera sus
  mensajes y herramientas y Codex reanuda su hilo (`thread/resume`) y agy su conversación (`--conversation`).
  Cada CLI tiene su lector, porque cada uno guarda su historial en su propio formato.
- **Migrar una conversación a otro proveedor**: al pasar una conversación parada de una cuenta a una de otro
  proveedor (Claude, Codex o agy, en cualquier dirección) Mage la traduce al formato nativo del destino y sigue
  siendo **la misma conversación**: Claude la reanuda con `--resume`, Codex con `thread/resume` y agy con
  `--conversation`, con sus mensajes y herramientas. La de origen se retira tras comprobar lo escrito. Se pierden
  los pensamientos y las imágenes (y, en agy, las herramientas pasan a texto). Entre cuentas de Codex el rollout se
  copia sin pérdida. Aparte queda «Nueva conversación con su historial», que abre una conversación nueva con el
  historial como contexto (límite configurable en Ajustes).
- **Varias cuentas de agy por suscripción**: en «Añadir cuenta» › Google · agy › Suscripción, Mage crea un perfil propio
  por cuenta y lanza agy para iniciar sesión: abre el enlace de Google en el navegador, tú pegas el código que te da la
  web (agy espera 60 s) y el login queda guardado en el perfil de esa cuenta, sin tocar la sesión de agy de tu equipo.
  Cada cuenta tiene su chip, su uso (cuotas por grupo de modelos, en el uso general de la barra de abajo y solo en su
  panel de Uso) y su historial de conversaciones, que también incluye las del CLI propio de agy: al reanudar una se copia
  al perfil de la cuenta. Funciona porque Mage lanza agy con `SSH_CONNECTION`, que le hace guardar el token en un fichero
  del perfil en vez de en el Administrador de credenciales de Windows; si el perfil no tiene ese fichero, Mage se niega a
  lanzarlo para no usar la cuenta global sin avisar.

### Cambiado
- **Tokens y contexto iguales en los tres proveedores**: la línea «Tokens del turno» cuenta la **entrada** igual en
  Claude, Codex y agy (todo lo enviado al modelo, con su caché dentro y desglosada entre paréntesis; antes Claude no
  enseñaba lo escrito en caché y el total no cuadraba). El panel de **Contexto** de Codex y agy ya no se queda en
  «Cargando transcripción…»: Codex enseña la ocupación de su ventana y agy su último prompt, y los dos los tokens
  acumulados desde que Mage abrió la conversación. Las pestañas de **Claude** también llevan su marca de proveedor.
- El aviso al activar **Omitir permisos** dice claramente lo que implica: el modelo podrá ejecutar
  cualquier comando y modificar cualquier fichero sin preguntar, así que úsalo solo con proyectos y
  contenido de confianza.
- Las pestañas de **agy** mantienen la conversación en un solo proceso: el contexto se conserva,
  interrumpir ya no la pierde, admite imágenes (las abre con su propia herramienta), el esfuerzo llega a
  **Máximo** y los turnos largos ya no se cortan a los 30 minutos.
- Cuando agy deniega un comando, la conversación dice **qué comando** y por qué.
- agy corre con un perfil propio de Mage también con tu suscripción: lo que Mage le configura nunca toca
  tu configuración de agy. Sus conversaciones de antes no se ven desde Mage (tampoco se podían reanudar
  tras reiniciar).
- «Confirmar cambios» se llama ahora **Pedir commit al agente**, que es lo que hace.
- Sin pestañas abiertas se ve la misma pantalla que en un chat nuevo, con sus proyectos recientes:
  elegir un proyecto abre la conversación en esa carpeta, y **＋ Nuevo chat** la abre siempre en una
  carpeta temporal.
- El deslizador de modo ya no cambia de ancho entre pasos: **Manual** tiene icono propio, el pulgar se
  desliza de un paso a otro y el menú se queda en su sitio.
- Mage funciona ahora sobre Electron 44 (Node 24), con los parches de seguridad al día.
- Al cerrar la ventana, la pregunta es un diálogo de Mage y dice cuántas conversaciones siguen
  trabajando.
- Cuando una actualización termina de descargarse, Mage lo avisa con su propio diálogo y las novedades
  de la versión que llega, en la ventana que estés usando; si eliges **Más tarde**, queda a la vista en
  la barra de estado hasta que reinicies. Con Mage en la bandeja no aparece nada hasta que vuelves.
- El instalador tiene el aspecto de Mage y va en castellano; al actualizar solo enseña el progreso y el
  final.
- El aviso de coste al cambiar de modelo o de esfuerzo, y el de «Omitir permisos», salen ahora como aviso
  de Mage y dicen de qué conversación son.
- Al cerrar la pestaña de un worktree con cambios, el aviso trae **Abrir carpeta** y **Copiar ruta**.
- Desaparecen los proveedores **OpenAI · API** y **Gemini · API**: una clave de OpenAI o de Gemini se
  añade ahora como cuenta de Codex o de agy («Añadir cuenta»). Una pestaña que usaba uno de ellos se
  abre con Claude.

### Corregido
- En Codex se pueden cambiar el modelo, el esfuerzo y el nivel de permisos desde el prompt. Los
  permisos incluyen solicitar aprobación, aprobar automáticamente dentro del proyecto y acceso
  completo; al cambiar de proveedor en un chat nuevo se elige su cuenta y su catálogo. El Inspector
  deja de pedir a Codex y agy los ajustes efectivos del CLI de Claude.
- Las cuentas y pestañas se muestran al arrancar sin esperar al sondeo de login de Codex; se confirma en segundo plano con caché.
- Los errores MCP de Codex no muestran detalles de autenticación; las claves conocidas se ocultan
  también en resultados de herramientas y permisos antes de llegar a la interfaz.
- Codex recibe el esfuerzo configurado al iniciar cada turno; antes usaba el predeterminado del CLI.
- Codex abre los hilos con permisos en 0.160.0, muestra el texto devuelto por MCP y conserva el
  contenido de los cambios para el diálogo de aprobación de edición.
- Los enlaces del chat se abren en el navegador del sistema, no en otra ventana de Mage.
- Los proveedores compatibles con OpenAI (Ollama, LM Studio…) ya responden: antes el turno terminaba
  vacío.
- El historial de conversaciones ya no deja la app trabada unas décimas de segundo cada vez que se
  actualiza.
- El aviso «Abre una pestaña…» ya no se queda en el prompt después de abrir un chat.
- Volver a elegir en un desplegable la opción que ya estaba puesta no cuenta como un cambio: el selector
  de modelo avisaba «Modelo cambiado» sin haber cambiado nada.
- La fila de controles del prompt ya no baja unos píxeles al elegir un esfuerzo alto.
- Si falla algo que acabas de pedir (cambiar de rama, borrar una conversación, abrir un enlace, mover una
  pestaña a otra ventana, guardar la configuración, instalar la actualización…), Mage lo dice en vez de
  no hacer nada.
- **Modelos locales (runtime propio de Mage):**
  - En **Auto**, el agente solo ejecuta sin preguntar comandos de una lista corta (leer ficheros, `git`
    sin red, test y build del proyecto); todo lo demás pregunta. Antes se escapaban comandos que borraban
    o leían fuera del proyecto (`rm -rf $HOME`, `$env:USERPROFILE`, `cd; …`). Al entrar en Auto, Mage
    avisa de que no es un sandbox.
  - Glob y Grep ya no leen fuera del proyecto sin preguntar (`../**`, rutas absolutas), y un enlace
    simbólico o un junction dentro del proyecto ya no sirve para salir de él.
  - «Permitir siempre» vale dentro del proyecto: lo que va fuera de él o a la red pregunta siempre, y su
    tarjeta ya no ofrece recordarlo. En «Omitir permisos», un comando que nombra una ruta de fuera del
    proyecto también pregunta; no es una barrera: lo que sale del proyecto sin nombrarlo se ejecuta.
  - `git -C <carpeta> push`, `git -c … pull`, `git --git-dir=… fetch` y similares cuentan como acceso a
    la red: su tarjeta lo marca como red y nunca se puede «Permitir siempre».
  - Un bloque de JSON en la respuesta del modelo (un `package.json` citado, un README con trampa) ya no
    se ejecuta como si fuera una llamada a una herramienta.
  - «Probar conexión» solo usa la clave guardada con la URL del proveedor guardado.
  - Con solo un servidor local dado de alta (sin cuentas de Claude, Codex ni agy) ya se puede abrir una
    conversación.
  - Un servidor MCP que pide iniciar sesión ya no abre el navegador solo en cada pestaña: sale un aviso
    con **Iniciar sesión**, uno por servidor para toda la app.
  - `Write` ya no pisa un fichero que no ha leído antes o que ha cambiado desde que lo leyó.
  - Una búsqueda con una expresión muy costosa ya no congela la app, un comando que deja procesos en
    segundo plano ya no cuelga el turno y reabrir una conversación de un modelo sin herramientas nativas
    la reconstruye bien.
  - Si no se puede guardar la conversación en disco, Mage lo dice en el chat.
- Los avisos de terceros listan solo los paquetes que viajan de verdad en la aplicación.

### Seguridad
- Las claves de API de los proveedores se guardan cifradas con el almacén del sistema y la interfaz ya
  no las ve; las de la 0.1.1 se cifran solas al arrancar.
- Las variables `OPENAI_API_KEY` y `CODEX_API_KEY` ya no llegan a los agentes que lanza Mage.

## 0.1.1 — 2026-09-30

### Añadido
- Botón **Copiar** en los bloques de código y en cada mensaje del chat.
- Al pasar por encima de una imagen pegada se ve su nombre, y borrar `[Imagen N]` quita la imagen.
- Clic en cualquier hueco del chat para escribir en el prompt.
- **Modo y esfuerzo como deslizadores**, y modo de permiso por defecto en Configuración.
- Tarjetas de **proyectos recientes** al abrir un chat, y un ajuste para que un chat nuevo empiece en
  una carpeta temporal o en el último proyecto.
- Al cerrar la ventana, Mage pregunta si salir del todo o seguir en **segundo plano** (con «recordar
  mi decisión»).
- Arrastra una pestaña o una conversación **fuera de Mage** para abrirla en una ventana nueva, o
  suéltala sobre otra ventana para moverla allí.
- **Borrar cuentas** desde el menú de la cuenta (la cuenta por defecto no se puede borrar).
- Al añadir una cuenta se elige primero el **proveedor**.
- Monograma de la cuenta en cada pestaña, y color de cuenta a elección.
- Ventana **Uso general** con la hora de reinicio de 5 h y de 7 días de todas las cuentas.
- El límite de uso se explica en castellano, con la opción de **continuar automáticamente** cuando se
  reinicie.
- **MCP y conectores** rehechos: servidores comunes, de cada cuenta y de proyecto; importación desde
  Claude Desktop y desde el CLI de Claude Code; comprobación de su estado.
- `/context`, `/mcp`, `/rename` y `/clear` muestran su resultado en el chat.
- Los mensajes que envías con un turno en marcha esperan **en cola** y salen al terminar.
- Los subagentes en segundo plano se agrupan encima del prompt («N en ejecución»), con su tarea y un
  botón «Ver más».
- Clic en una notificación para ir a la conversación que la lanzó.
- Abrir y editar ficheros de fuera de la carpeta de la conversación, pidiendo permiso antes.
- Las palabras del indicador de trabajo son las mismas que las del CLI de Claude Code.
- Iconos propios en los paneles y en las herramientas.
- Reordenar los iconos del dock arrastrando o con Subir/Bajar.

### Corregido
- La caja del prompt vuelve a una línea al borrar texto, y ya no salta hacia arriba al crecer.
- Al volver a una pestaña, el chat y el prompt quedan al final, no arriba del todo.
- `/rename` cambia el nombre de la pestaña al momento.
- El panel Contexto muestra el contexto real, también con Opus 1M.
- El cursor de mano en todo lo que se puede pulsar.
- Los paneles movidos o escondidos y el tamaño de la ventana se conservan al reiniciar.
- Cerrar la ventana ya no deja procesos `claude` huérfanos.
- «Mover a ventana nueva» ya no pierde la pestaña.
- Un mensaje enviado al cambiar de cuenta en un chat nuevo sale por la cuenta correcta.
- El uso de las cuentas no activas ya no marca un 0 % falso.
- Los subagentes en segundo plano ya no salen como «Terminado · 0 s».
- La hora de reinicio del uso sale siempre en formato español.

## 0.1.0 — 2026-09-28

Primera versión pública (alpha).

### Añadido
- Varias conversaciones con el CLI real de Claude Code en pestañas, con **varias cuentas**, cada una
  con su propia suscripción.
- Paneles divisibles, varias ventanas, dock de herramientas acoplables y temas (también los de VS Code).
- Panel de **Actividad**: el chat queda limpio y cada paso del agente (pensamiento, herramientas) se
  consulta aparte.
- Las preguntas del agente aparecen ancladas encima del prompt.
- Los cinco modos de permiso del CLI: Plan, Manual, Aceptar ediciones, Auto y Omitir permisos.
- Los modelos reales que ofrece tu cuenta.
- **Git**: rama, cambios, cambio de rama y un botón que deja preparado el prompt para que el agente
  haga el commit.
- Referencias `[Imagen N]` a las imágenes pegadas.
- Los selectores bajan debajo del texto cuando el prompt crece.
- Servidores MCP compartidos entre cuentas.
- Análisis de uso por cuenta, historial de conversaciones y widget flotante.

### Corregido
- Alta de cuenta: el código de inicio de sesión ya no se da por «ya usado».
- Nombres de conversación: `/rename` y los mensajes de sistema ya no salen como título.
- La lista numerada del prompt enseña todos los números.
- El aviso de «más de 10 imágenes» desaparece.
- Ya no salta «Permiso requerido» con el permiso ya concedido.
