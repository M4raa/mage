# Arquitectura de Mage

Esta carpeta explica **cómo funciona** cada área del código de Mage: qué piezas tiene, cómo
fluye una petición de punta a punta y, sobre todo, **por qué** está hecho así. Recoge los porqués,
las medidas contra los CLI reales y las trampas ya pagadas que antes solo vivían en comentarios
sueltos del código. Los comentarios del código se mantienen cortos y, cuando una decisión necesita
más contexto, remiten a un fichero de aquí; la explicación larga vive en esta carpeta.

Cada fichero de área sigue la misma plantilla: qué hace, **Piezas** (los ficheros importantes),
**Cómo funciona** (el flujo principal), **Invariantes y trampas** (cada porqué no obvio, con el
símbolo donde vive: `fichero` › `función`, nunca números de línea) y **Cómo se prueba**.
Antes de «arreglar por consistencia» algo de una de estas áreas, lee su sección de invariantes.

## Proceso principal (`src/main`)

Núcleo:

- [motor.md](motor.md) — `src/main/engine/`: `AgentSession`, `ProviderAdapter`, los tres adapters de CLI (Claude Code, `agy`, `codex`), la fábrica de sesiones, el modelo de eventos común, los permisos y el rebobinado.
- [runtime.md](runtime.md) — `src/main/runtime/`: el runtime propio (bucle LLM + herramientas) para los modelos sin CLI.
- [cuentas.md](cuentas.md) — `src/main/accounts/` y `src/main/secrets/`: un directorio de configuración por cuenta, suscripción frente a clave de API, la bóveda y la convergencia de credenciales.
- [uso.md](uso.md) — `src/main/usage/`: de dónde sale el uso, ventanas de 5 h y semanal, cálculo de tokens y coste.
- [conversaciones.md](conversaciones.md) — `src/main/conversations/`, `src/main/transcripts/` y `src/main/state/`: historial, transcripciones y estado del workspace.
- [sistema.md](sistema.md) — `src/main/os/`, `locks/`, `config/`, `update/`, `i18n/`, `notifications/`, `status/`, `startupMode.ts` y el orden de arranque de `src/main/index.ts`.

Integraciones y capas compartidas:

- [mcp-y-host.md](mcp-y-host.md) — servidores MCP y el host que expone Mage a otros clientes.
- [capacidades.md](capacidades.md) — catálogos de capacidades (skills, plugins, comandos y similares).
- [tareas.md](tareas.md) — tareas programadas y su ejecución.
- [ficheros-y-adjuntos.md](ficheros-y-adjuntos.md) — acceso a ficheros del proyecto, adjuntos y menciones.
- [git.md](git.md) — el servicio de Git (estado, ramas, diffs y acciones).
- [voz.md](voz.md) — dictado por voz y permisos de micrófono.
- [artifacts-y-navegador.md](artifacts-y-navegador.md) — artifacts y el navegador integrado.
- [ventanas.md](ventanas.md) — ventanas, widget y ciclo de vida de la aplicación.
- [ipc-y-compartido.md](ipc-y-compartido.md) — el contrato IPC y el código de `src/shared` común a main y renderer.

## Interfaz y verificación

- [interfaz.md](interfaz.md) — estructura del renderer (`src/renderer`): arranque, `workbenchStore`, docks y zonas, el árbol de paneles del centro y sus pestañas, el registro de paneles, temas, idioma, accesibilidad, y las ventanas de depuración y widget.
- [interfaz-chat.md](interfaz-chat.md) — el chat: de eventos y transcripciones a bloques, Markdown y código, herramientas, subsesiones, el prompt (menciones, adjuntos, dictado, cola), rebobinar y el desplazamiento del hilo.
- [interfaz-paneles.md](interfaz-paneles.md) — paneles laterales y vistas: Conversaciones, Actividad, Contexto, Ficheros, Git y PR, navegador, Cuentas y consumo, Tareas, Artifacts, Novedades y Ajustes.
- [verificacion.md](verificacion.md) — `scripts/verify-gui.mjs` y `scripts/lib/`: perfil aislado, servidores falsos, un solo turno por tanda, capturas de diseño, cómo se añade una comprobación y las trampas ya pagadas.
