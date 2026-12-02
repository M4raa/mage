import type { LogFn } from '../debug/logBus';

// Lo mínimo que se le pide a un hijo: un stdin que emite `error`.
export interface ChildWithStdin {
  readonly stdin: { on: (event: 'error', listener: (err: Error) => void) => unknown };
}

// Un EPIPE al escribir justo cuando el hijo muere es una excepción no capturada en `main` si nadie escucha el
// `error` de su stdin. Solo se anota (el `code`, nunca el mensaje ni lo escrito, que puede llevar un código de
// login): el cierre del proceso ya lo gestionan los handlers de `exit`/`error` de quien lo lanzó.
export function logStdinErrors(child: ChildWithStdin, log: LogFn, processName: string): void {
  child.stdin.on('error', (err) => {
    log('warn', 'Escritura en el stdin de un proceso fallida (ya había terminado)', {
      process: processName,
      code: (err as NodeJS.ErrnoException).code,
    });
  });
}
