# Contribuir a Mage

Gracias por mirar. Esto explica cómo levantar el proyecto, qué se espera de un cambio y qué cosas
tienen una razón detrás que no se ve a simple vista.

El proyecto se escribe en **castellano en los comentarios y en inglés en los identificadores**. Las
issues y los PR puedes escribirlos en castellano o en inglés, lo que te resulte natural.

## Levantar el proyecto

```bash
pnpm install
pnpm dev          # la app, con recarga en caliente
pnpm check        # typecheck (node + web) + lint + tests + avisos de terceros al día
pnpm build        # además atrapa fallos de bundle que el typecheck no ve
```

Necesitas **Node 24+** (la mayor del Electron de Mage), **pnpm 11+** y, para usarla de verdad, el CLI de al menos uno de los tres que
Mage lanza (Claude Code, Codex o `agy`), instalado y con sesión iniciada. Mage no trae el agente dentro:
lanza el que tengas tú. `pnpm check` y la integración continua no necesitan ninguno.

## Antes de abrir un PR

1. **`pnpm check` en verde.** Incluye `pnpm notices:check`: si tocas dependencias, regenera los avisos
   de terceros con `pnpm notices` y commitea el resultado — publicar binarios con ese fichero
   desfasado incumple las licencias de las dependencias.
2. **Si el cambio se ve, `pnpm verify:gui`.** Arranca la app real con un perfil aislado y mide el DOM
   por CDP. No escribas un driver de usar y tirar: **añade una comprobación al harness**. Solo envía un
   turno, el de su última comprobación, y por defecto contra un servidor falso local; contra tu
   suscripción únicamente si pasas `--turn=real`.
3. **Si el cambio se nota al usar la app, añade su línea a [`CHANGELOG.md`](CHANGELOG.md)**, en la
   sección de la versión en curso. `pnpm check` falla si esa versión no tiene sección, y su texto es el
   que Mage enseña al actualizarse y el que lleva la release de GitHub.
4. **Deja una prueba que falle si tu lógica se rompe.** La lógica de negocio vive en módulos puros
   (parser, cálculo de uso, `AccountService`, los adapters) justo para que se pueda probar sin FS, sin
   red y sin procesos.

## Cómo está escrito esto

Lee [`CLAUDE.md`](CLAUDE.md) antes de un cambio grande: es la guía corta del proyecto, con los
invariantes que no se rompen. Los tres que más gente pisa:

- **El motor es el CLI real de cada fabricante**: Claude Code en modo headless `stream-json`, Codex por
  `codex app-server` y `agy` por ACP. **No se usa el Agent SDK.** Cada cuenta es por suscripción (el
  inicio de sesión del CLI) o por clave de API, y Mage borra del entorno las claves exportadas para que
  ninguna cuenta facture por la vía equivocada.
- **Multiplataforma de verdad.** Nada de rutas ni comandos por sistema fuera de las abstracciones que
  ya existen (`LinkService`, `OpenWithService`, los resolutores de binario). `path.join`, `os.homedir()`.
- **Nunca se loguea ni se emite una credencial.** Ni tokens, ni `oauthAccount`, ni identificadores de
  máquina.

Para las instrucciones para agentes de un proyecto recomendamos una convención:
**`AGENTS.md`** con el contenido y **`CLAUDE.md`** con una sola línea, `@AGENTS.md`, para que Claude
Code, Codex y `agy` lean lo mismo. Si un proyecto solo tiene `CLAUDE.md`, Mage hace de puente y se lo da
a Codex como `AGENTS.md` y a `agy` como `GEMINI.md` sin escribir en el repositorio
(`src/main/instructions/instructionsBridge.ts`; lo medido, en `spike/codex-spike.mjs --instructions` y
`spike/agy-spike.mjs --instructions`).

Y las skills de [`.claude/skills/`](.claude/skills/) ahorran tiempo: recogen, con su causa raíz
medida, errores que este proyecto ya pagó — el protocolo real del CLI, qué hace falta al tocar el
proceso `main`, y cómo se verifica la interfaz sin fiarse del ojo.

## Estilo

Lo esencial: funciones cortas con una responsabilidad, precondiciones al principio y salida temprana,
dependencias inyectadas por parámetros (no instanciadas dentro), `===`, sin números mágicos, y parseo
validado en la frontera —lo que entra del CLI pasa por esquemas Zod—. Nada de `catch` que silencia un
error: si algo falla, el mensaje lleva el valor que recibió.

## Issues

- **Fallos**: cuenta qué esperabas, qué pasó, y tu sistema operativo y versión de Mage (están en
  Ajustes › Acerca de). Si hay un error en pantalla, cópialo entero.
- **Ideas**: di el problema que tienes, no solo la solución que imaginas. La mitad de las buenas
  decisiones de este proyecto salieron de entender el problema de otra manera.
- **Seguridad**: no abras una issue. Ver [`SECURITY.md`](SECURITY.md).

## Lo que probablemente no entre

- Reimplementar el agente, o llamar a la API de pago en vez de lanzar el CLI.
- Código específico de un sistema operativo fuera de su abstracción.
- Telemetría de cualquier clase. Mage no tiene servidor propio ni lo va a tener.
