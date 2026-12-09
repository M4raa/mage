# Política de seguridad

## Qué maneja Mage, para que sepas qué estás mirando

Mage **lanza procesos** del CLI de un agente de código en tu máquina y **lee y escribe ficheros** en
las carpetas que autorices. Además toca cosas sensibles por diseño:

- El **directorio de configuración** del CLI (`~/.claude` y similares), donde vive el fichero de
  credenciales de tu sesión.
- Variables de entorno del proceso hijo, que se sanean antes de lanzarlo (`scrubAgentEnv`) para que
  una credencial del entorno no se cuele en el agente.
- Los valores (variables de entorno y cabeceras) de los **servidores MCP comunes** van cifrados en la bóveda del sistema
  (`<datos de Mage>/secrets.json`); `mcp-common.json` solo guarda una referencia y Ajustes nunca los enseña. Si la
  bóveda no está disponible (p. ej. Linux sin llavero), se quedan en claro en ese fichero y Ajustes lo avisa. A agy le
  llegan por conversación, dentro del mensaje con el que Mage abre la sesión (`session/new`, por la entrada estándar de
  su proceso): Mage no los escribe en ningún fichero de agy ni en su línea de comandos. Una versión anterior sí los
  copiaba al `mcp_config.json` de agy («Sincronizar con agy»); si quedó algo exportado, Mage ofrece una vez quitarlo
  (con copia de seguridad, y solo lo que exportó ella). Ojo al volver a una versión anterior de Mage: no entiende esas referencias y los servidores comunes arrancarían con «[object Object]» como valor;
  en esa versión, vuelve a escribir sus valores en Ajustes.
- Los valores de los **servidores MCP** que reparte Mage a Claude (variables de entorno y cabeceras, también las
  claves que guardas en la bóveda) se escriben en el fichero de configuración MCP de cada cuenta,
  `<datos de Mage>/shared-config/generated/claude-<huella>.mcp.json`, que se reescribe en cada arranque: en Linux y
  macOS con permisos `0600`, en Windows dentro de la carpeta de datos de tu perfil. No van en el entorno del CLI
  porque, medido con Claude Code 2.1.319, el CLI pasa su entorno entero a los comandos que ejecuta el agente (un
  `env` los habría enseñado), mientras que el `env` de un servidor del fichero solo le llega a ese servidor. Es un
  fichero tuyo más: un agente con permiso para leer fuera de su carpeta podría abrirlo. A Codex se le siguen
  pasando por el entorno de su proceso, que (medido con codex-cli 0.164.0) también heredan los comandos del agente;
  por eso Mage le pasa esas variables y la clave de API en `shell_environment_policy.exclude`, que las quita del
  shell del agente sin quitárselas al servidor MCP. No excluye una variable que ya tengas en tu entorno (`PATH`,
  `HOME`…): el shell la vería igualmente. Tampoco la credencial de la sesión ante Mage, que es la de ese mismo
  agente (Claude Code también la deja en su shell). Esa lista se une con el `exclude` que tengas en el
  `config.toml` de la cuenta; si Mage no lo entiende, avisa en el log y aplica solo la suya. Un servidor cuyas
  variables tengan `*`, `?`, `[` o `]` en el nombre no se pasa a Codex, que las leería como comodines.
- Un **registro de sesiones** en `<datos de Mage>/logs/auth.log`: cuándo se lanza, completa o falla un inicio de
  sesión, cada renovación del token de una cuenta y cada cambio de estado de su login (vigente, caducada, sin sesión),
  con la carpeta de la cuenta y la hora. No guarda tokens, códigos, URLs de inicio de sesión ni emails; tu carpeta de
  usuario aparece como `~` y lo que tenga forma de credencial se escribe `[REDACTED]`. Al llegar a 1 MiB pasa a
  `auth.log.1` (pisando el anterior) y empieza otro, así que nunca ocupa más de 2 MiB. En Linux y macOS se crea
  legible solo por tu usuario (`0600`).
- Las imágenes y los PDF del panel Ficheros se enseñan por un esquema propio de solo lectura (`mage-file:`), solo en las
  ventanas de Mage: la URL lleva un token que Mage emite para ficheros que ya puede leer (nunca una ruta), el esquema
  sirve solo imágenes y PDF, solo ficheros regulares (una carpeta o un FIFO con nombre de imagen cuentan como
  inexistentes), y cada respuesta prohíbe scripts, así que un SVG o un PDF que escriba un agente no ejecutan nada.
  «Abrir fuera» abre con la aplicación del sistema solo documentos de una lista blanca (imágenes, PDF, texto y datos,
  ofimática, audio y vídeo); cualquier otro fichero —programas, scripts, accesos directos como `.url`, páginas HTML o
  SVG, ficheros sin extensión y tipos desconocidos— se muestra en su carpeta, sin abrirlo.
- El **uso de CPU y memoria** de los procesos de tus conversaciones (el agente y sus hijos), solo mientras ves el panel
  de Contexto. En Windows lo lee un PowerShell auxiliar que solo consulta procesos (nombre, padre, tiempos y memoria) y
  no lee su contenido; se para tras 30 s sin peticiones y al salir de Mage.
- Un **servidor local en `127.0.0.1`**, solo mientras el runtime propio de Mage (los proveedores que das de alta tú)
  conecta o inicia sesión por OAuth en un servidor MCP remoto: recibe la redirección del navegador, solo acepta la que
  lleva el `state` de ese inicio de sesión y se cierra al terminar, al fallar o al caducar el plazo.
- Un **host local** para otros clientes de la misma máquina (terminal, widget, MCP): un *named pipe* en Windows o
  un socket Unix en Linux y macOS (directorio `0700`, socket `0600`), nunca un puerto de red. Hay dos credenciales:
  - El **token de arranque**: 32 bytes aleatorios que se generan en cada arranque y viven en un fichero que solo lee
    tu usuario (`<datos de Mage>/run/host-token`); no se pasa por variables de entorno ni llega a los agentes ni a la
    interfaz. Toda conexión lo presenta, pero como cualquier proceso de tu usuario puede leer ese fichero (también un
    agente), por sí solo **solo deja leer**: listar proyectos, cuentas y sesiones, su estado y sus resultados, y pedir
    el emparejamiento. Crear o enviar, cambiar opciones, contestar permisos, dar de alta cuentas o parar Mage
    responden «no está emparejado».
  - El **token de cliente**, para un cliente **emparejado**. La primera vez que un cliente (por ejemplo `mage chat`)
    necesita algo más que leer, Mage enseña en su ventana «¿Autorizas a «…» a controlar Mage?», con «Rechazar» como
    opción por defecto. Sin respuesta en 2 minutos, o si Mage corre sin ventana, se rechaza. Si lo autorizas, Mage
    entrega al cliente un token propio UNA vez y guarda solo su SHA-256, con el nombre, el tipo, la fecha de alta y la
    del último uso, en `<datos de Mage>/host-clients.json`. La terminal guarda el suyo en
    `<datos de Mage>/run/client-token`, legible solo por tu usuario. Ojo: «tu usuario» incluye a los agentes que ejecutan comandos en tu máquina; si sospechas que uno lo ha leído, revoca ese cliente. Cualquiera se revoca en Ajustes ›
    Hooks y permisos › Programas emparejados: revocar corta en el acto las conexiones abiertas con ese token, y el cliente
    tendrá que volver a pedir permiso.

  Las sesiones que lanza Mage no pasan por el diálogo: su servidor MCP (`mage mcp`) presenta, además del token de
  arranque, una credencial de su sesión que solo recibe el proceso de esa sesión (nunca está en disco) y que deja de
  valer cuando la sesión termina. Con ella solo se abre el canal MCP, cuyas herramientas aplican sus propios límites
  (qué sesiones puede ver o crear, profundidad, cuentas); no da acceso a los demás métodos de escritura. En Windows,
  Node no permite restringir el descriptor de seguridad del pipe, así que la barrera real son estos tokens.

- Las dependencias de producción pasan `pnpm audit` en cada integración.
- Dependabot propone actualizaciones de las dependencias y de las acciones de GitHub.
- Quedan con aviso abierto dos paquetes de **desarrollo**, `tar` (7.x) y `glob` (7.x), que solo existen en las
  herramientas que construyen el instalador (`electron-builder` y sus dependencias) y no viajan en él. Se aceptan
  porque la versión que los arregla cambia la API que esas herramientas usan (`tar` 8 ya no devuelve un stream en
  `extract`, que usa `node-gyp`; `glob` 14 dejó la API de callback que usan `@electron/asar` 3 y `rimraf` 2), y
  forzarla rompería el empaquetado. Además, las rutas afectadas no se ejecutan al construir el instalador de
  Windows: `tar` solo se usa en los destinos `tar.*` de Linux y macOS, al extraer descargas `.tar.gz` y al
  reconstruir módulos nativos (Mage no tiene ninguno), y `glob` 7 solo en rutas de `@electron/asar` que
  `electron-builder` no llama. Se revisan al actualizar `electron-builder`.
- Cada release lleva su SBOM CycloneDX (`mage-<versión>-sbom.cdx.json`) (incluye también las dependencias de desarrollo).

Mage **no envía telemetría** ni tiene servidor propio: no hay ningún sitio al que tu contenido viaje
por parte del proyecto. Las peticiones que hace Mage por su cuenta están todas en la sección siguiente.

## Conexiones que hace Mage por su cuenta

Los CLI que lanza Mage hablan con su fabricante como lo harían en tu terminal. Codex continúa una conversación con el
proveedor que lleva escrito el propio hilo, no con el de la cuenta: por eso lo que Mage lleva a una cuenta de Codex se
escribe con el proveedor de esa cuenta, y Mage no reanuda en una cuenta un hilo escrito para otro proveedor (lo avisa
sin mandar nada). Aparte de eso, el proceso principal de Mage hace estas peticiones:

| Para qué | A dónde | Qué envía | Cuándo |
|---|---|---|---|
| Panel de uso de las cuentas de Claude por suscripción | `GET https://api.anthropic.com/api/oauth/usage` | El token de acceso de esa cuenta, leído de su `.credentials.json`; `anthropic-beta: oauth-2025-04-20`; `User-Agent: claude-code/<versión>` | Al consultar el uso; como mucho una vez cada 3 minutos por cuenta |
| Renovar la sesión de esa cuenta | `POST https://platform.claude.com/v1/oauth/token` | El *refresh token* de la cuenta y el identificador de cliente público de Claude Code | Solo si la consulta de uso o la de artifacts responde 401, o si el dictado va a empezar con un token que caduca en menos de un minuto o que el servidor rechaza. El token nuevo se escribe en el `.credentials.json` de esa cuenta |
| Lista de artifacts de las cuentas de Claude por suscripción | `GET https://api.anthropic.com/api/frame/artifacts` | El token de acceso de esa cuenta, leído de su `.credentials.json`; `anthropic-beta: oauth-2025-04-20`; `User-Agent: claude-code/<versión>`; cabeceras `X-Frame-*` del CLI | Al abrir la pantalla o el panel de artifacts |
| Miniaturas de la pantalla de artifacts | `GET https://<id>.frame.claudeusercontent.com/_f/<versión>/_thumb.img` | Solo el token de lectura de esa miniatura que trae la lista de artifacts, en la query; sin el token de la cuenta ni cookies; `User-Agent: claude-code/<versión>` | Al enseñar las tarjetas; una vez por artifact, versión y tema mientras Mage sigue abierto |
| Dictado por voz en el prompt (cuentas de Claude por suscripción) | `wss://api.anthropic.com/api/ws/speech_to_text/voice_stream` y, solo si no abre, un `GET` a la misma URL para saber por qué | El audio del micrófono (PCM 16 kHz) mientras dictas; el token de acceso de esa cuenta, leído de su `.credentials.json`; `User-Agent: claude-code/<versión>`; el idioma de la interfaz y el nombre de la carpeta de la conversación como término de ayuda | Solo entre que pulsas el micrófono y lo vuelves a pulsar |
| Estado del servicio de Claude | `GET https://status.claude.com/api/v2/summary.json` | Nada tuyo | Cuando la interfaz enseña el estado |
| Buscar e importar temas | `https://open-vsx.org` | El texto que buscas | Solo al buscar o importar un tema |
| Actualizaciones | Releases de GitHub de `M4raa/mage` | Nada tuyo | Al arrancar y al pedirlo en Ajustes › Versiones |
| Git: Fetch, Pull y Publicar rama | Los remotos de tu repositorio | Lo que `git` envía con tus credenciales del sistema (gestor de credenciales o clave SSH); Mage no lee ni guarda ninguna | Solo al pulsarlos |
| Proveedores que das de alta tú (Ollama, LM Studio…) | La URL que pusiste | Tus mensajes y, si la diste, tu clave | Al probar el proveedor y en cada turno |

**Por qué se presenta como Claude Code.** El endpoint de uso responde 429 a cualquier otro `User-Agent`, así
que Mage manda el del CLI, con la versión del `claude` que tienes instalado: la lee ejecutando `claude --version`
en tu máquina, sin red, y si no puede usa una fija. La renovación usa el cliente OAuth público de Claude Code
porque es el que emitió ese token. Son tus credenciales y no salen de tu máquina hacia ningún otro sitio. No es
una integración oficial: Anthropic puede cambiar esos endpoints, y entonces el panel de uso deja de funcionar.

El token OAuth de la cuenta se usa también para listar sus artifacts, siempre desde el proceso principal; el token de
lectura de una miniatura (el que trae la lista) no sale de ese proceso ni va a un log. Mage no guarda copia local del
contenido de los artifacts.

El dictado captura el micrófono solo mientras dictas y manda el audio desde el proceso principal; el token no llega a la
interfaz. El texto transcrito no se guarda ni va a un log (el log solo anota tipos de mensaje y longitudes). Solo el
documento principal de las ventanas de trabajo de Mage, con la propia página de Mage (no un marco incrustado, ni otra
página, ni el widget o la ventana de depuración), puede dictar y pedir el micrófono, y solo audio;
la cámara y el resto de permisos del navegador se deniegan, salvo escribir en el portapapeles.

El visor de artifacts abre `https://claude.ai/artifact/…` en el navegador integrado de Mage, con la sesión de claude.ai
que **tú** inicias para esa cuenta dentro del propio visor. Esa sesión vive en una partición persistente propia de la
cuenta (`<datos de Mage>/Partitions/mage-artifact-<huella>`), que no comparten ni otra cuenta ni el navegador de los
agentes. Está endurecida: sin preload, solo `https`, permisos y descargas limitados a lo que pide la página de
claude.ai, y los enlaces a otros sitios salen al navegador del sistema. Mage no lee sus cookies (solo comprueba que
exista la de sesión), no las usa para llamar a la API ni las guarda en ningún otro sitio, y los agentes no pueden
controlar ese navegador. La sesión se borra con «Cerrar sesión» del visor o al borrar la cuenta.

## Cómo informar de una vulnerabilidad

**No abras una issue pública.** Usa el aviso privado de GitHub:

> Security → Report a vulnerability (*private vulnerability reporting*)

Cuenta qué encontraste, cómo reproducirlo y qué impacto tiene. Si puedes, incluye versión de Mage
(Ajustes › Acerca de) y sistema operativo.

**Qué esperar:** acuse de recibo en unos días y, si el fallo se confirma, un arreglo en una versión
nueva con crédito a quien lo encontró, salvo que prefieras no aparecer. Esto lo mantiene una persona
en su tiempo: no hay acuerdos de nivel de servicio ni programa de recompensas.

## Versiones con soporte

Solo la **última versión publicada**. El proyecto está en beta y no se retro-portan arreglos.

## Qué cuenta y qué no

Cuenta, por ejemplo: que una credencial acabe en un log o en una transcripción, que una ruta escape
de la carpeta autorizada, que el proxy local acepte peticiones de fuera de la máquina, que el host local acepte una conexión sin el token o deje escribir a un cliente sin emparejar, que el flujo
de permisos pueda saltarse, o que una actualización se pueda suplantar.

No cuenta que Mage ejecute comandos: **es lo que hace**. El agente pide permiso y tú decides; si das
permiso a algo destructivo, se ejecuta. Lo mismo con abrir una carpeta ajena: lanzar un agente dentro
de un repositorio ejecuta lo que ese repositorio traiga (sus *hooks*, su configuración, sus servidores
MCP). Por eso Mage pregunta antes la primera vez que trabaja en una carpeta nueva.

En Claude, publicar un artifact, `git push` y crear o comentar en GitHub con `gh` piden permiso siempre, también en
Auto y Aceptar ediciones; solo «Omitir permisos» se lo salta.
