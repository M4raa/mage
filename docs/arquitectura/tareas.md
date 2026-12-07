# Tareas

Una **tarea** es un encargo con objetivo, carpetas autorizadas, documentos de entrada y, opcionalmente, un horario. Mage la lanza como una conversación normal de Claude o Codex, le añade instrucciones técnicas, y después **verifica** que los ficheros que el modelo dice haber producido existen y están dentro de lo autorizado, en lugar de fiarse de que diga «hecho». `src/main/tasks/` es la parte de `main`: persistencia, validación, planificación, comprobación de entregables y el cableado con el lanzamiento de sesiones. La pantalla y el diálogo de «Nueva tarea» viven en el renderer.

Las tareas **programadas de Claude Desktop** se listan aparte, en solo lectura, y no son tareas de Mage.

## Piezas

- `src/main/tasks/taskService.ts` — el servicio: crea, edita, activa, lanza ahora, recoge las pendientes, enlaza con la sesión y verifica. Todo llega inyectado.
- `src/main/tasks/taskStore.ts` — persistencia en `<userData>/tasks/tasks.json` con validación registro a registro.
- `src/main/tasks/taskRuns.ts` — transiciones puras del registro al lanzarse o fallar (`startedRun`, `failedRun`, `isDue`, `nextRunFor`).
- `src/main/tasks/deliverableChecker.ts` — comprobación pura de entregables; `taskNodeFs.ts` — su `node:fs` real.
- `src/main/tasks/taskInstructions.ts` — instrucciones técnicas que se añaden a la sesión (en inglés).
- `src/main/tasks/taskLaunch.ts` — carpetas extra como `additionalDirectories` de Claude.
- `src/main/tasks/taskRunMarker.ts` — marca en el índice la conversación que creó una tarea.
- `src/main/tasks/taskIpc.ts` — frontera IPC con Zod; `keepAwake.ts` — «Mantener activo»; `desktopScheduledTasks.ts` — lectura de las tareas de Claude Desktop.
- Cableado en `src/main/index.ts` (`tickTaskScheduler`, `startTaskScheduler`, el lanzamiento de sesión que reclama la tarea); tipos y límites en `src/shared/tasks.ts` y `src/shared/taskSchedule.ts`.

## Cómo funciona

### Crear y validar
1. El renderer manda un borrador por IPC; `taskIpc` lo valida con Zod (longitudes, número de carpetas, documentos y capacidades según `TASK_LIMITS`).
2. `TaskService.validate` lo recorta y normaliza: nombre y objetivo no vacíos, horario no vencido, cuenta conocida para ese proveedor, rutas absolutas y existentes, duplicados fuera (con la regla de mayúsculas del sistema). Al menos una carpeta; la **primera es la de trabajo**.
3. `create` guarda el registro con `verdict: 'pending'` y `nextRunAtMs` calculado.

### Lanzar una tarea
1. El renderer crea la sesión mandando `taskId`. En el lanzamiento de `index.ts`, `claimForLaunch` identifica la tarea: por `taskId` en la primera sesión, o por `resumeSessionId` (que es el `conversationId` guardado) al reanudar. Si el proveedor o la cuenta no casan con los de la tarea, lanza.
2. `buildTaskInstructions` produce las instrucciones técnicas (carpetas autorizadas, documentos de solo lectura, capacidades elegidas, formato del plan y de los entregables) y se unen a las del proyecto por el canal `projectInstructions` (Claude `--append-system-prompt`, Codex `developerInstructions`).
3. Las carpetas que no son la de trabajo (`launchExtrasFor`) se añaden a Claude como `permissions.additionalDirectories` dentro del fragmento de `--settings` que el adapter ya pasa (`withTaskDirectories`); en Codex solo se pueden leer, su sandbox solo escribe en la carpeta de trabajo.
4. Tras crear la sesión, `bindSession` enlaza tarea y sesión, y `taskRunMarker` anota en el índice, en cuanto se conoce su id, la conversación como «creada por una tarea» (una sola vez; al reanudar no se vuelve a marcar).

### Programar
1. Cada 30 s (`TASK_SCHEDULER_TICK_MS`) `tickTaskScheduler` sincroniza «Mantener activo» y, si `hasDue()`, avisa a la ventana principal.
2. El renderer pide las pendientes con `takeDue`: devuelve las vencidas (activadas, con horario y `nextRunAtMs <= ahora`) ordenadas, las marca como lanzadas y adelanta su próxima en **un solo guardado**. Una segunda llamada ya no las devuelve. Solo atiende la ventana principal.
3. Si la sesión no llega a arrancar, el renderer lo cuenta por `reportRunFailed` y queda en `lastRun` (error acotado a 500 caracteres).
4. «Ejecutar ahora» (`runNow`) lanza sin mover la próxima programada.
5. El planificador solo corre con Mage abierto.

### Verificar los entregables
El modelo termina su último mensaje con un bloque `mage-deliverables` con un JSON de rutas. El renderer lo extrae y manda `verify`. `checkDeliverables` resuelve cada ruta contra la carpeta de trabajo, descarta duplicados y marca cada una: `ok`, `missing`, `notFile`, `unreadable` (se intenta leer 1 byte) o `outsideScope` (cae fuera de las carpetas autorizadas). El veredicto (`verified` / `incomplete`) lo calcula `taskVerdictOf`. «Guardar una copia…» solo copia un entregable ya verificado `ok` de esa tarea, a una ruta que elige main con un diálogo nativo.

## Invariantes y trampas

- `taskService` › `claimForLaunch`/`claimById`: main no se fía del renderer para saber qué tarea es una sesión; el `taskId` se valida (longitud) y debe casar con proveedor y cuenta de la tarea. Una sesión que no casa lanza con lo recibido.
- `taskService` › `withNativeId`: el `conversationId` de una tarea de Codex no se conoce al lanzar; se rellena de forma perezosa en `list()` a partir de la sesión viva. En Claude coincide con el id de sesión.
- `taskRuns` › `startedRun`: al arrancar, la sesión anterior y los entregables ya no cuentan, y la **siguiente se calcula desde ahora**, no desde la que tocaba: una tarea diaria que lleva tres días sin ejecutarse corre una sola vez, no tres. Si llega con más de 5 minutos de retraso sobre lo previsto queda marcada `late` («con retraso, Mage estaba cerrado»).
- `taskIpc` › `TasksTakeDue`: solo la ventana principal recoge las ejecuciones programadas; otra ventana recibe una lista vacía y no puede lanzarlas.
- `taskIpc` › `saveCopy`: la ruta de destino la elige siempre main con el diálogo nativo, nunca el renderer, y solo se copia lo que Mage ya verificó `ok`.
- `deliverableChecker` › `isInsideFolder`: compara con prefijo y separador sobre claves ya resueltas (`comparablePath`) y **no** con `path.relative`, porque en Windows `relative` ignora siempre las mayúsculas y aquí manda `caseInsensitive` (decidido por el sistema).
- `taskNodeFs` › `statOrNull`: solo «no existe» (o un tramo que no es carpeta) es `null`; cualquier otro error de E/S se relanza. `canReadOneByte` devuelve `false` si el sistema operativo lo niega: es el contrato de `canRead`, no un error tragado.
- `taskStore` › `loadTasks`: un fichero que no se puede leer (JSON roto, versión o forma desconocidas) se aparta como `tasks.json.corrupt-<hora>` y se empieza vacío, con aviso; cada registro se valida por separado, de modo que uno roto no tira los demás. Un registro anterior a las tareas programadas se lee con nombre vacío, sin horario, activado y sin ejecuciones (`.catch` en esos campos).
- `taskInstructions`: van en inglés por el canal de instrucciones del proyecto. Una sección con lista vacía no se escribe, y Codex lleva un texto distinto para las carpetas extra (solo lectura).
- `taskLaunch` › `withTaskDirectories`: las carpetas extra van dentro del fragmento de `--settings` que ya pasa el adapter, así no hay que tocar el motor. Se fusionan sin duplicados con lo que ya hubiera.
- `taskRunMarker`: un fallo del índice no corta la sesión: se traza y la conversación queda sin insignia.
- `keepAwake` › `sync`: idempotente; arranca el bloqueo de suspensión una sola vez y lo suelta cuando ya no hay tareas activas o el ajuste está apagado.
- `desktopScheduledTasks`: el horario de una tarea de Claude Desktop no está en ningún fichero legible; main solo devuelve el `SKILL.md` en bruto (hasta 64 KiB) y el renderer lee su frontmatter.
- `index` › `startTaskScheduler`: cada vuelta va en `try/catch` que registra el error: una vuelta rota no debe tumbar `main`.

## Cómo se prueba

- `src/main/tasks/*.test.ts`: servicio (validación, reclamación, `takeDue` en un guardado, verificación), transiciones de `taskRuns`, `deliverableChecker` con un sistema de ficheros doble (límites de carpeta, mayúsculas, duplicados), `taskStore` (cuarentena y registros viejos), instrucciones, IPC, `keepAwake` y `taskNodeFs` sobre una carpeta temporal.
- `pnpm verify:gui` (`scripts/verify-gui.mjs`): «Tareas programadas: Nueva tarea no deja guardar sin carpeta y Escape solo cierra el diálogo», «una tarea sembrada se lista, su comprobación distingue ok, ausente y fuera de alcance, y se quita», «Tareas programadas: pantalla, programar, activar, buscar, duplicar, eliminar, Mantener activo y De Claude Desktop» y la comprobación del aviso de la tarea programada de Claude Desktop.
