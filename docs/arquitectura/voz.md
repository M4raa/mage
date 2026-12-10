# Voz (dictado)

El dictado convierte el micrófono en texto dentro del prompt. Mage habla con el mismo endpoint de reconocimiento
(`voice_stream`) que usa el CLI de Claude, solo con **cuentas de Claude por suscripción con sesión iniciada**.
Todo ocurre en `main`: el renderer captura el audio PCM y lo manda por IPC en trozos; `main` abre un WebSocket con el
token de la cuenta, reenvía el audio y devuelve al renderer la transcripción parcial y final. El token nunca
sale de `main`.

## Piezas

- `src/main/voice/voiceService.ts` — decide quién puede dictar, prepara el token, abre una sesión por ventana y le lleva a la ventana dueña lo que transcribe; diagnostica y reintenta una apertura fallida.
- `src/main/voice/voiceSession.ts` — una conversación de dictado: socket, audio pendiente, keepalive, parada, temporizadores y estados.
- `src/main/voice/voiceProtocol.ts` — el protocolo medido: URL, cabeceras, mensajes de control y del servidor.
- `src/main/voice/voiceTranscript.ts` — acumula lo que dice el servidor en un texto único (puro).
- `src/main/voice/voiceEndpoint.ts` — a dónde habla el dictado: real, servidor falso de loopback (solo pruebas) o cerrado (puro).
- `src/main/voice/voiceIpc.ts` — frontera IPC: valida, comprueba que el emisor es el workbench y delega.
- `src/main/voice/voiceWebSocket.ts` — adaptador del `WebSocket` global de Node a la interfaz de la sesión; la única pieza que toca el socket real.
- `src/main/voice/voiceTestKit.ts` — dobles de prueba compartidos (reloj a mano, socket en memoria).
- `src/main/os/mediaPermissions.ts` — política de permisos de la sesión por defecto de Electron (micrófono incluido).
- `src/main/os/microphoneAccess.ts` — permiso del micrófono a nivel de aplicación en macOS y ajuste de privacidad de Windows.
- `scripts/fake-voice-server.mjs` — el servidor falso que usa `verify:gui`.

El cableado está en `src/main/index.ts` (`voiceEndpointDecision`, `voiceService`, `registerVoiceIpc`,
`installMediaPermissionHandlers`). Los tipos y topes que cruzan el IPC están en `src/shared/voice.ts`
([ipc-y-compartido.md](ipc-y-compartido.md)).

## Cómo funciona

```
renderer (micrófono → PCM 16 kHz, 16 bits, mono)
  │  VoiceStart {accountDir, cwd}  →  registerVoiceIpc › requireWorkbench → VoiceService.start
  │  VoiceChunk {streamId, pcm}    →  receiveVoiceChunk → VoiceService.chunk → VoiceSession.sendAudio
  │  VoiceStop  {streamId, discard}→  stopVoice → VoiceService.stop
  ▼
VoiceSession ⇄ wss://api.anthropic.com/api/ws/speech_to_text/voice_stream  (cabecera Authorization: Bearer <token>)
  ▲  VoiceEvent {transcript | done | error}  ←  emit(senderId, …)  ←  solo a la ventana dueña
```

1. **Empezar.** `VoiceService` › `start` anota una «generación» por ventana, vigila la ventana (`watch`), cancela
   cualquier flujo anterior suyo y comprueba que `accountDir` es una cuenta con voz (`accountDirs`) y que el
   endpoint no está cerrado. Después pide el permiso del micrófono (`ensureMicrophoneAccess`) y relee el token
   (`freshToken`; lo renueva si caduca en menos de 60 s). Si otro `start` de la misma ventana lo sustituyó
   mientras esperaba, lanza.
2. **Abrir.** `openStream` monta la URL (`voiceStreamUrl`: idioma de la interfaz, `linear16`, 16 kHz, 1 canal,
   parciales tipados), las cabeceras (`voiceHeaders`) y los *keyterms* (`sanitizeKeyterms([basename(cwd)])`: el nombre
   de la carpeta ayuda al reconocedor). El flujo solo se registra si su socket arrancó.
3. **Hablar.** Mientras el socket abre, el audio se guarda (hasta 10 s) y al abrir se manda tras un `KeepAlive`.
   Cada 8 s se repite el `KeepAlive`. Cada mensaje del servidor pasa por `parseVoiceMessage` y `mergeTranscript`; la
   sesión emite el texto confirmado y el parcial.
4. **Parar.** `stop` manda `CloseStream` y espera la transcripción final (`TranscriptEndpoint` o un cierre normal);
   con `discard: true` (Escape) se cancela sin entregar nada. El tope de un dictado es de 10 minutos.
5. **Fallar antes de abrir.** Si el socket se cierra antes de abrir, `VoiceService` › `diagnose` repite el mismo
   GET sin *upgrade* con las mismas cabeceras y mira el estado HTTP: 403 = la organización no tiene voz; 401 = se
   renueva la sesión **una vez** y se reabre devolviéndole el audio ya dicho; otro valor = error de conexión con ese estado.

## Invariantes y trampas

**Token y fronteras**
- `voiceService` (cabecera): el token de la cuenta solo vive en las cabeceras del socket y de la petición de
  diagnóstico; no se guarda aparte ni va a un log, y el texto transcrito tampoco se loguea nunca (solo tipos y longitudes).
- `voiceService` › `openAndStart`: lo que lance al montar la cabecera o abrir el socket puede llevar el token en su
  mensaje (undici lo cita). Al log va solo el nombre del error y al renderer el error de conexión genérico.
- `voiceProtocol` › `voiceHeaders`: solo `Authorization` y `User-Agent` con el mismo esquema que el resto de
  llamadas de Mage a la API (`claude-code/<versión>`); `x-app` y `anthropic-client-platform` sobran (medido). El
  mensaje de error por un token inválido es fijo y **no incluye el valor**, excepción deliberada a la norma de citarlo,
  porque es un secreto y el error acaba en el IPC o en el log. Un token válido es ASCII visible (0x21–0x7E): lo demás
  rompería la cabecera.
- `voiceService` › `refreshSession` (`index.ts`): en desarrollo no se pasa. Mage de desarrollo no añade otro
  renovador a los tokens de HOME compartidos con la instalada.
- `voiceIpc` › `registerVoiceIpc`: la ventana que manda es siempre la del evento (`event.sender.id`), nunca un id que
  diga el renderer. El widget, la ventana de depuración y la del navegador cargan el mismo preload que el workbench,
  pero solo el documento **principal** de una ventana del workbench puede dictar (es quien tiene el micrófono):
  `isWorkbenchMainFrame`.
- `voiceIpc` › `receiveVoiceChunk`: un trozo no tiene respuesta, así que uno con forma inválida, longitud 0 o impar,
  mayor que el tope o de un flujo ajeno se **descarta con un aviso** (sin audio ni texto) en vez de lanzar; lanzar
  desde un `on` tiraría un error sin dueño en main. Empezar y parar sí lanzan, con el valor recibido.
  `bytesOf` copia los bytes para no arrastrar el resto del buffer del IPC.

**Destino fijo y servidor falso**
- `voiceEndpoint` › `decideVoiceEndpoint`: el dictado va a `wss://api.anthropic.com` y a ningún otro sitio, salvo
  una excepción de prueba, `MAGE_TEST_VOICE_URL`. Solo vale sin empaquetar, hacia `ws://` de loopback y **con**
  `MAGE_TEST_HOME` (el perfil de prueba sin las cuentas reales). Las guardas van en ese orden a propósito: empaquetada,
  fuera de loopback o sin el HOME de prueba, la URL de pruebas se ignora (y `main` lo deja en el log con el motivo) y el
  token de una cuenta real nunca puede salir hacia un servidor ajeno. Con el HOME de prueba y sin URL válida el
  endpoint queda `closed` y el dictado no sale a la red (`VoiceService.start` lanza «no disponible»).
- `scripts/fake-voice-server.mjs`: WebSocket mínimo sobre `node:http`. Guion medido contra el endpoint real: cada
  3200 B (100 ms de PCM) manda un `TranscriptInterim` con una palabra más; con `CloseStream` manda el
  `TranscriptText` final y el `TranscriptEndpoint` y cierra con 1000 a los 100 ms. Escenarios: `ok`, `policy403`,
  `expired401`, `drop` (cierra con 1011 a media frase) y `dropOnStop`. Nunca devuelve el valor del token en sus
  estadísticas, solo un booleano.
- En `verify:gui` el micrófono real no se abre nunca: `getUserMedia` devuelve un tono de 440 Hz generado en la página.

**Protocolo (medido contra el binario real)**
- `voiceProtocol` › `streamQuery`: la query va en el orden del CLI; `forward_interims=typed` hace que los parciales
  lleguen como `TranscriptInterim` y que `TranscriptText` sea solo el texto confirmado. `endpointing_ms=300`,
  `utterance_end_ms=1000`.
- `voiceProtocol` › `sanitizeKeyterms`: réplica de la función del CLI (comas a espacio, solo ASCII imprimible,
  espacios colapsados, sin vacíos ni duplicados, unidos con coma y cortados a 1024 caracteres, el tope del CLI).
- `parseVoiceMessage` es un Zod tolerante: un campo con otra forma cuenta como ausente. Un tipo no documentado o un
  mensaje que no es JSON no rompe nada: sale como `unknown` y la sesión lo anota en el log. El `catch` de
  `parseJson` no traga un fallo: devuelve `undefined` y el mensaje se trata como desconocido.
- `voiceWebSocket`: un error de undici no trae el estado HTTP de un *upgrade* rechazado, solo un `error` y un cierre
  1006; por eso `VoiceService` pregunta al servidor con el GET de diagnóstico. Un mensaje binario del servidor no
  tiene significado en este protocolo y se descarta.

**Sesión y transcripción**
- `voiceSession` › `STOP_TIMEOUT_MS` (8 s): el servidor cierra a los 5,2–5,4 s del `CloseStream` (medido), pero la
  transcripción final llega a los ~0,3 s; si no llega, lo dictado no se tira.
- `voiceSession` › `finishIncompleteOrFail` / `warningIfDictated`: lo dictado **nunca se tira**. Si el servidor falla
  o se corta tras pedir el cierre (o cierra normal con el usuario aún dictando) y hay texto, se entrega con el aviso
  `voice.warnings.incomplete` (no fatal); sin texto no hay nada que entregar y es un fallo. Un cierre antes de abrir
  nunca es normal (`handleClose`).
- `voiceSession` › `buffer`: más de 10 s de audio (320 000 B) esperando a que abra el socket es un fallo de
  conexión; `sendAudio` exige una longitud par y mayor que 0 (PCM de 16 bits) y descarta lo que llega tarde.
- `voiceTranscript` › `withText`: el servidor manda el texto **acumulado** de la frase (medido), así que cada
  `TranscriptText` sustituye al anterior; si además repite lo ya confirmado de frases anteriores, también se
  sustituye para que nada salga duplicado. Límite conocido: una frase nueva que empezara exactamente con todo lo
  confirmado se confundiría con esto y se perdería la repetición. `finalTextOf` añade el parcial pendiente: si se para
  antes del último `TranscriptText`, lo dicho hasta entonces no se pierde.
- `voiceService` › `hold`: el audio de antes de abrir se guarda también aquí, por si hay que reabrir con un token
  renovado (la sesión fallida ya lo descartó); con el socket abierto ya no hace falta.
- `voiceService` › `generations` / `watch`: la vigilancia se instala **antes de cualquier espera** para que una
  recarga o un cierre durante el permiso del micrófono o la renovación llegue a ese inicio y no deje un socket para
  una página que ya no lo conoce. Al destruirse o recargarse la ventana, su flujo se cancela y se olvida.
- `voiceService` › `onSessionEvent`: los eventos se atienden por id de flujo; uno cancelado, terminado o sustituido
  ya no está y se ignora.

**Permisos de medios (`src/main/os/`)**
- `mediaPermissions` › `decidePermission`: sin handler Electron concede casi todo; aquí se invierte. Solo se
  concede el micrófono (solo `audio`) al marco **principal** de una ventana del workbench con la página del
  renderer de Mage, y escribir en el portapapeles (`clipboard-sanitized-write`, que usan los botones de copiar).
  Se deniega la cámara, el audio pedido por otra ventana, por un subframe o por una página ajena al renderer, las
  notificaciones, la geolocalización… Si falta `isMainFrame` cuenta como subframe, y si falta `requestingUrl`, no es
  del renderer. Cada tipo denegado deja una sola línea en el log (sin origen ni rutas) para que una rotura no pase
  inadvertida. En la consulta de permisos `media` trae un solo tipo en vez de una lista (`mediaTypesOfCheck`).
- En Electron no hay diálogo de permiso del navegador: el handler anterior decide en silencio. Lo que se comprueba
  antes de abrir el micrófono (`microphoneAccess` › `ensureMicrophoneAccess`, desde `voiceService` antes de
  conectar; un `false` es `voice.errors.micDenied`):
  - macOS: mira el estado y, si no está concedido, lo pide a nivel de aplicación (TCC); si el usuario ya lo denegó,
    macOS no vuelve a preguntar y `askForMediaAccess` contesta `false` al momento.
  - Windows: solo lee el ajuste global «Permitir que las aplicaciones de escritorio accedan al micrófono»
    (`getMediaAccessStatus`); bloquea solo con `denied`. Un estado dudoso (`unknown`, `not-determined`) no bloquea:
    lo resuelve `getUserMedia`.
  - Linux: nada que mirar; si falla, lo cuenta `getUserMedia`.
- Chromium mira los dispositivos antes de pedir el permiso: sin micrófono da `NotFoundError` y el handler de Mage ni
  se llama.
- `micCapture` › `micErrorKeyOf` convierte el fallo de `getUserMedia` en el aviso por la causa (`name` y `message` de
  Chromium, que también quedan en la consola del renderer):

  | `name` | `message` | Aviso |
  |---|---|---|
  | `NotFoundError`, `DevicesNotFoundError`, `OverconstrainedError` | cualquiera | `voice.errors.micNotFound` (no hay micrófono conectado o activado) |
  | `NotReadableError`, `TrackStartError`, `AbortError` | cualquiera | `voice.errors.micBusy` (otra aplicación lo usa en exclusiva o el sistema no deja abrirlo) |
  | `NotAllowedError`, `PermissionDeniedError`, `SecurityError` | contiene «system» (sin distinguir mayúsculas) | `voice.errors.micDenied` (lo bloquea el sistema) |
  | los mismos | sin «system» | `voice.errors.micDeniedByApp` (lo denegó el handler de Mage: es un fallo de Mage) |
  | otro o vacío | — | `voice.errors.micUnavailable` (último recurso) |

- La página empaquetada es una URL `file:` dentro de `app.asar/out/renderer/`; el humo del empaquetado
  (`scripts/smoke-packaged.mjs`) la arranca con el dispositivo de audio falso de Chromium
  (`--use-fake-device-for-media-stream`) y exige la consulta `granted` y un stream: es la prueba del handler fuera de
  desarrollo, donde el permiso se decide con la URL del servidor de Vite.

## Cómo se prueba

Tests (`*.test.ts`): `voiceProtocol.test.ts`, `voiceTranscript.test.ts`, `voiceEndpoint.test.ts`, `voiceSession.test.ts`
(con `voiceTestKit.ts`), `voiceSession.integration.test.ts` (contra un servidor real de loopback), `voiceService.test.ts`,
`voiceIpc.test.ts`, y en `src/main/os/`: `mediaPermissions.test.ts` y `microphoneAccess.test.ts`.

Comprobaciones de `scripts/verify-gui.mjs` (por nombre): «Micrófono: con la voz desactivada por la organización avisa
y no inserta nada», «Micrófono: un corte al parar inserta lo dictado y enseña el aviso de transcripción incompleta»,
«Micrófono: Escape cancela el dictado sin insertar nada ni interrumpir el turno», «Micrófono: el aviso dice la causa
(sin micrófono, ocupado o bloqueado por el sistema)». Esas tandas arrancan el servidor falso
con `MAGE_TEST_VOICE_URL` y no se ejecutan con el HOME real (el dictado iría al servicio real).
