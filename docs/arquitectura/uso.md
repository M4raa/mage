# Uso

De dónde sale el consumo que enseña Mage: las ventanas de la suscripción (5 h y semanal) de cada cuenta, el gasto de las cuentas por clave de API y el histórico por días de «Cuentas y consumo». Hay una fuente por proveedor y una caché por fuente; ninguna gasta una petición de modelo.

El proceso `main` es el único que habla con los endpoints y lee los ficheros del CLI; al renderer solo cruzan agregados (`UsageInfo`, `UsageHistory`), nunca un token. Los precios y el cálculo del coste viven en `src/shared/modelPricing.ts`; aquí solo se cuentan tokens por clave de precio. Para quién es cada cuenta y cómo se leen sus credenciales, véase [cuentas.md](cuentas.md); para el evento del stream que alimenta la foto de ventanas, [motor.md](motor.md).

## Piezas

Consulta de ventanas (tiempo casi real):
- `src/main/usage/usageService.ts` — `UsageService`: endpoint OAuth de uso de Claude con caché, cooldown y renovación de sesión; guarda también la foto que el CLI emite en el stream.
- `src/main/usage/schemas.ts` — frontera Zod laxa de la respuesta del endpoint; `toUsageInfo` y `parseEpochMs`.
- `src/main/usage/lockoutPolicy.ts` — módulo puro e inmutable de «no reintentes esta clave hasta que pase un cooldown».
- `src/main/usage/agyUsage.ts` — `/usage` de agy: argumentos del CLI, parseo de su JSON y lectura con degradación explícita.
- `src/main/usage/apiUsage.ts` y `src/main/usage/apiUsageStore.ts` — tokens y coste de una cuenta por clave de API, acumulados en enteros y persistidos.

Histórico por días:
- `src/main/usage/usageHistoryService.ts` — `UsageHistoryService`: recorre las transcripciones, lee solo lo que creció y mantiene la caché y la foto diaria de ventanas.
- `src/main/usage/usageHistory.ts` — parseo puro de líneas de Claude, agregación por cuenta y día, picos de ventana.
- `src/main/usage/codexUsage.ts` — parseo puro de los registros de Codex.
- `src/main/usage/agyHistoryUsage.ts` — consumo de agy a partir de los pasos de sus bases SQLite.
- `src/main/usage/usageHistoryFs.ts` — disco: listar transcripciones de los tres formatos, leer un rango de bytes y validar la caché.
- `src/shared/modelPricing.ts` y `src/shared/usageHistory.ts` — precios y tipos de agregado compartidos con el renderer.

El cableado (qué dependencias recibe cada servicio) está en `src/main/index.ts` › `usageService`, `usageHistoryService`, `apiUsageStore`, `usageOfAccount`, `readAgyUsageCached` y `usageHistoryRoots`.

## Cómo funciona

```
Claude (suscripción)  ── UsageGet ──► usageOfAccount ─► UsageService.getUsage ─► endpoint /api/oauth/usage
        ▲                                                     ▲ superpone si es más reciente
        └─ evento usage_limits ─► UsageService.recordStreamUsage (foto del stream, gratis, en cada turno)
Codex                 ── UsageGet ──► UsageService.getStreamUsage (solo lo que trajo la sesión; null sin turnos)
agy                   ── AgyUsageRead ─► readAgyUsageCached ─► `agy usage --json`
Claude por clave API  ── UsageGet ──► ApiUsageStore.get  (alimentado por cada evento `result`)
Histórico             ── UsageHistoryService.history ─► transcripciones de Claude/Codex/agy ─► aggregateHistory
```

1. **Ventanas de Claude.** `getUsage` devuelve la caché si tiene menos de 180 s. Si no, comprueba el cooldown, relee el token del fichero de credenciales de la cuenta (nunca se cachea en memoria), pide el endpoint y valida con `UsageResponseSchema`. Un 401 pide a `refreshSession` un token nuevo y repite la consulta una sola vez; un 429 abre un cooldown. Con cooldown o sesión caducada se sirve el último valor conocido (`staleOrThrow`); sin ninguno se lanza con el motivo.
2. **Foto del stream.** El CLI incluye en su `rate_limit_event` las dos ventanas de cada turno. `src/main/index.ts` entrega el evento `usage_limits` a `recordStreamUsage`, con la clave de la cuenta. `withStreamWindows` la superpone a lo que dio el endpoint solo si es más reciente.
3. **Codex** no tiene endpoint de uso propio de Mage: `usageOfAccount` devuelve `getStreamUsage`, que es `null` hasta el primer turno (no es un error; el panel dice que los datos llegan con el primer turno).
4. **agy.** `readAgyUsageCached` ejecuta `agy usage --json` (y, en un agy anterior a 1.5.22 que no tiene el subcomando, el `--print /usage` de siempre, con la misma salida) por cuenta (cada una tiene su perfil y su login) con una caché de 180 s; `readAgyUsage` convierte el JSON en grupos de cubos con porcentaje usado y reset. Lo mismo alimenta `mage_get_usage` (`readAgy` del puerto de sesiones): `agyUsageEntryOf` toma las ventanas del grupo de Gemini, `weekly` del cubo `weekly` y `fiveHour` del `5h`, o `null` si no lo hay (la cuenta gratuita no tiene el de 5 h).
5. **Cuentas por clave de API.** Cada `result` de Claude de una cuenta de API pasa por `ApiUsageStore.record`: `apiAmountsOf` extrae los tokens y el coste, `nextFile` calcula el coste del turno y `addApiResult` suma a los totales de la cuenta. No hay ventanas: `usageOfAccount` devuelve ventanas vacías más `apiUsage`.
6. **Histórico.** `UsageHistoryService.history` (una sola pasada concurrente) recorre las raíces de transcripciones (`usageHistoryRoots`), lee de cada fichero solo los bytes nuevos desde el último desplazamiento guardado, agrupa por día local y, en `aggregateHistory`, por cuenta (dueña fija de la raíz o la que dice el índice de conversaciones). La caché se escribe entera en cada pasada.
7. **Foto diaria de ventanas.** Cada consulta de ventanas (`usageOfAccount`) llama a `recordWindows`, que guarda el pico del día de cada ventana. El histórico une esos picos con los que Codex apunta él mismo en cada `token_count`.

### Tokens y coste

- Los tokens son siempre enteros ≥ 0. Cada respuesta del modelo se anota con una clave de precio (`pricingKey`: modelo sin fecha de instantánea, sufijo `#long` si el prompt pasa del umbral de su familia y `#fast` en modo rápido). Ese reparto por clave es lo que viaja al renderer, que calcula el coste con `costMicroUsd` de `src/shared/modelPricing.ts`.
- El dinero va en micro-USD enteros, con la multiplicación en `BigInt` (tokens × precio supera 2^53). Un modelo sin precio da `null` («sin precio»), nunca 0.
- `parseMicroUsd` convierte el coste que da el CLI (un número JSON) en micro-USD pasando por texto decimal, sin coma flotante.

## Invariantes y trampas

**Endpoint de uso de Claude** (`usageService.ts`)
- La cabecera `anthropic-beta: oauth-2025-04-20` es imprescindible, y el `User-Agent` debe ser `claude-code/<versión>`: sin él el endpoint responde 429. En `src/main/index.ts` la versión se pasa como getter, no como valor, porque resolverla ejecuta el binario del CLI (decenas de milisegundos) y se haría antes de que arranque la app; así se paga en la primera consulta y la función ya cachea.
- El TTL de 180 s no es arbitrario: el endpoint devuelve un entero grueso y con retraso, así que preguntar más a menudo no aporta datos frescos.
- Todas las peticiones llevan un plazo de 15 s (`AbortSignal.timeout`). Sin él, una conexión colgada deja el panel girando para siempre, sin error y sin forma de reintentar.
- Un 401 significa que el `accessToken` del fichero caducó; reintentar con el mismo token no lo cura. Solo se repite una vez, y con el token que devuelve el renovador: si el recién renovado también da 401, el problema no es la caducidad. Tras el fallo se pone un cooldown de 5 min para no machacar un token muerto con cada refresco del panel, y se sirve el último valor (su `fetchedAt` delata la antigüedad). `refreshSession` nunca debe lanzar: un fallo al renovar no puede convertirse en un fallo del panel.
- En desarrollo no se inyecta renovador (`isDev`): no se quiere un segundo renovador de Mage sobre los tokens del HOME compartido con la instalación real.
- Un 429 abre un cooldown con `Retry-After` del servidor si es numérico y positivo, y 60 s si no. El tope es de 5 min: un `Retry-After` de 24 h bloqueaba el panel, y como el cooldown solo se limpia con una consulta correcta —que el propio cooldown impide— no se recuperaba hasta reiniciar Mage. Un valor mal formado se ignora sin lanzar: es un dato de cortesía.
- El mensaje de error lleva el estado HTTP y la cuenta, nunca el token. El servicio lee el token solo para la cabecera `Authorization`.
- `lockoutPolicy` es puro e inmutable (devuelve estado nuevo) y `lockOut` rechaza duraciones ≤ 0, que esconderían una llamada mal construida.
**Foto del stream**
- Se guarda aparte de la caché del endpoint a propósito: el stream trae solo las dos ventanas, y mezclarlas en la misma entrada borraría `limits` y `apiCreditsMinor`, que solo sabe el endpoint.
- Una foto con las dos ventanas a `null` no se guarda: `null` es «no se sabe», y guardarlo con fecha nueva taparía un dato bueno más antiguo.
- Al superponer, `fetchedAt` pasa a ser el del stream (es la marca del dato que se enseña) y una ventana `null` del stream deja la del endpoint. Si no hay nada del endpoint, `staleOrThrow` sirve solo ventanas del stream con `limits` vacío y créditos `null`: fingirlos sería peor que decir que no hay.
- El stream expresa `utilization` como fracción (0,36) y `resetsAt` en segundos, mientras que el endpoint da porcentaje: la conversión está en `src/main/engine/normalize.ts` (medida contra Claude Code 2.1.270). Una fracción fuera de 0..1 descarta la ventana entera en vez de inventar un porcentaje.
- El evento `rate_limit` (aviso al usuario) solo se emite si el CLI rechazó el turno; con estado `allowed` encendería el banner de límite alcanzado en cada turno.

**Frontera de datos** (`schemas.ts`)
- El esquema es laxo a propósito: el endpoint no es un contrato estable. Solo se exigen los tipos de los campos usados cuando existen; el resto pasa (`passthrough`) y se rellena con valores seguros (utilización 0, listas vacías, reset `null`).
- `resets_at` puede llegar como ISO o como epoch. Un número por debajo de 1e12 se interpreta como segundos; por encima, como milisegundos. Un valor no parseable da `null`, nunca `NaN`.
- Una ventana con `utilization: 0` y reset `null` significa «sin dato» en todo el panel; `recordUsageWindows` (`src/main/index.ts`) lo trata así y no apunta un 0 falso en el histórico.

**agy** (`agyUsage.ts`)
- Medido con agy 1.2.14 (spike de agy): `--output-format json --print /usage` es gratuito (cero turnos, uso a cero, y `remaining_fraction` no cambia entre dos llamadas). El texto redondea; el JSON no. En 1.2.14 había dos grupos: Gemini y «Claude y GPT»; en 1.5.24, con la cuenta gratuita, uno solo («Gemini Models», un cubo semanal). Desde 1.5.22 `agy usage --json` da el mismo JSON (medido en 1.5.24: cero turnos y cero tokens).
- Medido con agy 1.5.24 y la cuenta gratuita: `agy usage --json` trae solo el cubo `gemini-weekly` (sin 5 h). Sin sesión sale con código 1, stdout vacío y en stderr «Please sign in to view account usage…»: el motivo es lo que viaja como error. Justo tras caducar el token del fichero la primera llamada puede decir eso y la siguiente renovarlo, por eso `readAgyUsage` reintenta **una vez** ante «Please sign in» (y solo ante eso). `--print /usage` se queda para el inicio de sesión (`AGY_USAGE_ARGS`), que necesita que agy arranque como un turno, y como plan B de la lectura: un agy anterior a 1.5.22 no tiene el subcomando `usage` y `readAgyUsage` cae a `--print /usage` (misma salida, medida en 1.2.14 y 1.5.24) cuando el fallo dice que el subcomando no existe. Medido en 1.5.25 con un subcomando inexistente (no había un agy anterior a 1.5.22 en la máquina de medida): código 2, stdout vacío y `Error: unexpected argument "<palabra>". Prompts are read only from -p/--print…`, sin tocar la red; se reconoce `unexpected argument "usage"` y los avisos de «unknown/unrecognized/invalid command». Una versión vieja con otro texto no cae al plan B: el panel enseña ese error. Ante «Please sign in» no se cae al plan B, se reintenta el mismo subcomando.
- Una salida que no es JSON o sin grupos lanza con su tamaño; un grupo o cubo raro se omite sin tumbar al resto. `readAgyUsage` no es un `catch` mudo: el motivo viaja al panel con estado `unavailable`.
- Para verify:gui, `MAGE_AGY_USAGE_FAKE=<fichero>` sustituye la ejecución real por el contenido de un fichero (solo sin empaquetar: con la app instalada se ignora).

**Cuentas por clave de API** (`apiUsage.ts`, `apiUsageStore.ts`)
- El `result` del CLI trae el coste acumulado de la conversación, no el del turno: el del turno sale por diferencia con el acumulado anterior (`turnCostMicroUsd`). Si el acumulado baja (conversación nueva tras `/clear`), el acumulado es el coste del turno. Por eso el almacén guarda también `cumulativeByConversation`.
- Un `result` sin tokens no es un turno de la API (comando local, directo ya absorbido): no cambia el último turno ni el recuento; si trae coste, solo se suma a los totales para no perderlo.
- Cualquier valor no entero o negativo hace que `apiAmountsOf` descarte el resultado; las sumas lanzan al salirse de rango seguro en vez de desbordar en silencio.
- `forget` borra la cuenta pero conserva el mapa por conversación, que no es de la cuenta. El mapa no se poda (decenas de bytes por conversación); habría que podar por fecha si el fichero llegara a crecer.
- El fichero es `api-usage.json` en el directorio de datos de la app; un fichero inválido hace que `load` lance (no se sobrescribe a ciegas).

**Histórico** (`usageHistoryService.ts`, `usageHistory.ts`, `codexUsage.ts`, `agyHistoryUsage.ts`, `usageHistoryFs.ts`)
- Medido sobre las transcripciones de un usuario real: cientos de ficheros y ~850 MB solo del último mes. De ahí el diseño incremental: las transcripciones solo crecen por el final, así que por fichero se guarda hasta qué byte se leyó y lo que sumaba. Solo la primera pasada es cara. Si un fichero encoge (se reescribió), se relee desde el principio.
- Se lee por trozos de 8 MiB y solo hasta el último salto de línea: una línea a medio escribir (o más larga que el trozo) se lee la próxima vez. Una línea candidata que no es JSON se cuenta como ilegible para el log y no tumba el resto.
- **Claude**: cada respuesta del modelo es una línea `assistant` por bloque de contenido (pensamiento, texto, cada `tool_use`), todas con el mismo `message.id` y el mismo `usage`. Contar cada línea multiplicaría el consumo: el uso se cuenta una vez por `message.id` (se recuerdan los últimos 16 ids) y las herramientas, una por bloque. Los topes de límite son líneas `assistant` con `isApiErrorMessage` y `error: "rate_limit"`, de modelo `<synthetic>` y uso a cero: cuentan como tope, no como turno. El texto distingue «session limit»/«N-hour limit» (5 h), «weekly limit» y el resto.
- Sin el desglose `cache_creation` (transcripciones antiguas), toda la escritura de caché cuenta a 5 min, el precio más bajo de los dos.
- **Codex** (medido con codex-cli 0.16x, 14 registros, 453 respuestas): `token_usage_record` trae el uso de una respuesta con su `response_id`; la entrada incluye la parte en caché, que se resta para ir a su precio, y la salida incluye el razonamiento. No hay escritura de caché. El modelo viene de `turn_context` y la carpeta de `session_meta`. Las ventanas de `rate_limits` se reconocen por su duración (300 min = 5 h, 10080 min = semanal) y no por su posición `primary`/`secondary`. Un tope sostenido cuenta una sola vez (`atLimit` arrastra el estado entre líneas). Se deduplican los últimos 32 `response_id`.
- **agy** (medido con agy 1.3.x): las respuestas del modelo (paso 15) y los pasos auxiliares (23) traen el uso en el campo `5.9` del protobuf: entrada, salida total (pensamiento + respuesta), caché y el modelo como enumerado interno. Ese enumerado no se puede traducir a un nombre: la clave es `agy:<n>` y no tiene precio. Un paso ilegible se cuenta; uno sin instante se salta.
- La base SQLite de agy no crece por el final y está en modo WAL: la base no cambia hasta el checkpoint, así que el tamaño y la fecha juntan los de la base y su `-wal`, y con cualquiera cambiado se relee entera.
- Rollouts de Codex: Codex Desktop comprime a `.zst` los que llevan días sin escribirse. Un hilo con `.jsonl` y `.jsonl.zst` cuenta una vez (el de fecha más reciente; en empate, el `.jsonl`). Un `.zst` pesa su contenido descomprimido, porque los desplazamientos de lectura son sobre él; si no se puede descomprimir, no cuenta y se avisa una vez. Solo se baja hasta `AAAA/MM/DD`.
- Una carpeta que no existe o los ficheros que desaparecen entre el listado y el `stat` (el CLI puede estar escribiéndolos o borrándolos) no son un error; cualquier otro fallo de disco se propaga.
- La caché es nuestra y reconstruible: una versión vieja o un fichero roto se descarta con un aviso y se empieza de cero. La versión actual (3) guarda el detalle por modelo, topes, horas y herramientas de **todos** los días con actividad que siguen en disco (el periodo «Todo»); los días sin actividad no ocupan nada y se abren todos los ficheros, sea cual sea su fecha. La v2 guardaba 40 días: al encontrarla se releen todas las transcripciones una vez y se conserva su foto de ventanas, que no se puede releer. La v1 no casa con ningún esquema y se reconstruye entera. La foto de ventanas tampoco se poda (dos números por cuenta y día).
- **Periodo «Todo».** `history` devuelve todos los días; el renderer recorta a 7 o 30 (`periodOf`, `accountsUsageView.ts`) o, con «Todo», cubre desde `fromDay` (el primer día con consumo de cualquier fichero; sin ninguno, hoy) hasta hoy, con los días sin actividad de en medio. Bajo el selector se avisa de que solo cuenta lo que sigue en disco: el CLI borra transcripciones (`cleanupPeriodDays`) y lo borrado no se puede recontar. Medido con un historial sintético del tamaño real (849 transcripciones, 1,9 GB, 110 días con actividad): la relectura completa tarda ≈2,8 s fuera del renderer, el bucle de `main` no se bloquea más de 9 ms (30 ms con un fichero de 200 MB hecho solo de respuestas, el peor trozo de 8 MiB), la siguiente pasada tarda ≈50 ms y la caché ocupa ≈1,06 MB.
- El día es el día **local** del usuario (desfase en minutos); internamente todo lo demás es UTC. Una cuenta que el índice nombra pero que ya no existe cuenta como «sin atribuir».
- **Sin atribuir.** Una conversación es de una cuenta solo si el índice de conversaciones de ESE perfil de Mage la conoce (o si el registro es de una cuenta fija: Codex, agy). Las transcripciones de Claude de todas las cuentas suelen compartir una sola carpeta `projects`, así que lo lanzado desde la terminal o desde otro perfil de Mage se lee pero no tiene cuenta. `aggregateHistory` lo devuelve aparte con el mismo detalle que una cuenta (`unattributed` por día y `unattributedDetail`), y «Todas» lo trata como una fila más (`withUnattributed`, id `mage:unattributed`): fila «Sin atribuir» en el libro, en «Por cuenta» y en la tendencia por cuenta, y entra en el total del pie. El total de «Todas» es todo lo leído, no la suma de las cuentas. Sin consumo de nadie en el periodo, no hay fila.
- La foto diaria de ventanas guarda el pico del día y una lectura sin dato no borra lo que ya había; los picos de Codex (que trae el propio registro) se unen a los apuntados por Mage y gana el mayor.
- Una raíz de transcripciones compartida entre cuentas por enlace se resuelve a su ruta real antes de contarla, para no sumarla dos veces (`usageHistoryRoots`); las cuentas de agy de suscripción cuentan también las conversaciones del agy propio del usuario, que gastan de la misma suscripción.
- El emergente de uso de la barra de estado (`UsagePopover`) enseña **todas** las cuentas visibles, cada una con sus medidores (las de suscripción, sus dos ventanas con el reset; las de clave de API, tokens y coste). La cuenta en uso va arriba, marcada «En uso» y con la proyección de la semanal. Lee las ventanas de `usageByAccount` a través de `AccountRow.reading`: sin dato dice «sin dato», nunca un 0 % falso.

## Cómo se prueba

- Endpoint y ventanas: `src/main/usage/usageService.test.ts`, `src/main/usage/schemas.test.ts`, `src/main/usage/lockoutPolicy.test.ts`.
- agy: `src/main/usage/agyUsage.test.ts` (con `src/main/usage/__fixtures__/agy-usage.json` y `agy-usage-1.5.24.json`) y `src/main/usage/agyHistoryUsage.test.ts`.
- Cuentas por clave de API: `src/main/usage/apiUsage.test.ts` y `src/main/usage/apiUsageStore.test.ts`; el invariante de que una clave exportada no llega a un hijo está en `src/main/engine/apiKeyInvariant.test.ts`.
- Histórico: `src/main/usage/usageHistory.test.ts` (Claude), `src/main/usage/codexUsage.test.ts`, `src/main/usage/usageHistoryService.test.ts` y `src/main/usage/usageHistoryFs.test.ts`.
- Precios: `src/shared/modelPricing.test.ts`.
- verify:gui (`scripts/verify-gui.mjs`): «el panel de Uso enseña el uso de agy» y «el uso general de la barra de abajo enseña el uso de la cuenta de agy»; «Uso API de Claude enseña tokens y coste sin ventanas de suscripción»; «popover “Uso general” con 5 h y 7 d y su reset por cuenta»; «Cuentas y consumo: se abre como pestaña…», «Métricas: “Cuentas y consumo” responde las cinco preguntas con datos sembrados» y «Cuentas y consumo: “Sin atribuir” tiene su fila y entra en el total…» (historial sintético con lo no atribuido: la fila, el total del pie, «Por cuenta», el reparto de «Todas», la nota de `/stats`, el reparto junto a «Tokens» sin etiquetas recortadas y que sin nada sin atribuir no hay fila) y «Cuentas y consumo: el periodo «Todo» cubre desde el primer día con consumo…» (historial sintético con un día de hace 60: el total y las columnas con 30 días, «Todo» y 7, y el aviso solo con «Todo»).
- Periodo «Todo»: `src/main/usage/usageHistoryService.test.ts` (un fichero antiguo se lee, los días de hace meses se quedan en la caché, sin actividad cubre hoy y la foto antigua de ventanas se conserva), `src/main/usage/usageHistoryFs.test.ts` (la caché de 40 días se relee una vez conservando las ventanas) y `src/renderer/src/workbench/accountsUsageView.test.ts` (`periodOf`: 7, 30 y «Todo»).
- Lo no atribuido: `src/main/usage/usageHistory.test.ts` (todo atribuido, nada, mezcla y vacío) y `src/renderer/src/workbench/accountMetrics.test.ts` (`withUnattributed`: suma en el total de «Todas» y tiene su fila).
