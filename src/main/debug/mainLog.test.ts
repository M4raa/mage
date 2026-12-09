import { describe, expect, it } from 'vitest';
import { scrubAuthLine } from './authLog';
import { LogBus } from './logBus';
import { formatMainLogLine, MAIN_LOG_DATA_MAX_CHARS } from './mainLog';
import type { LogEntry } from '@shared/debug';

// Lo que acaba en disco: el `LogBus` redacta, `formatMainLogLine` compone y `AuthLog` pasa `scrubAuthLine`.
function lineFor(data: unknown, message = 'Spawn del agente'): string {
  const persisted: LogEntry[] = [];
  new LogBus(() => '2026-12-09T00:00:00.000Z', (entry) => persisted.push(entry)).publish('engine', 'info', message, data);
  return scrubAuthLine(formatMainLogLine(persisted[0]!), 'C:\\Users\\ana');
}

describe('formatMainLogLine', () => {
  it('mainLogLine_conToken_redactado', () => {
    const line = lineFor({ accessToken: 'abc', detail: 'falló con sk-ant-api03-XXXXXXXX y ana@example.com' });

    expect(line).not.toContain('abc');
    expect(line).not.toContain('sk-ant-api03');
    expect(line).not.toContain('ana@example.com');
    expect(line).toContain('[REDACTED]');
  });

  it('mainLogLine_largo_recortado', () => {
    const line = formatMainLogLine({ source: 'engine', message: 'stderr del CLI', data: { chunk: 'x'.repeat(MAIN_LOG_DATA_MAX_CHARS * 2) } });

    expect(line.length).toBeLessThan(MAIN_LOG_DATA_MAX_CHARS + 50);
    expect(line.endsWith('…')).toBe(true);
  });

  it('mainLogLine_textoDelUsuarioYArgumentos_soloQuedanLosFlags', () => {
    const line = lineFor({
      sessionId: 's1',
      args: ['-p', '--resume', 's1', '-n', 'Mi encargo secreto', '--append-system-prompt', 'instrucciones del proyecto'],
      event: { kind: 'user_message', text: 'hola, esto es privado' },
      cwd: 'C:\\Users\\ana\\proyecto',
    });

    expect(line).toBe('[engine] Spawn del agente {"sessionId":"s1","args":["-p","--resume","-n","--append-system-prompt"],"event":{"kind":"user_message","text":"[REDACTED]"},"cwd":"~\\\\proyecto"}');
  });

  it('mainLogLine_mensajeMultilinea_unaSolaLinea', () => {
    const line = formatMainLogLine({ source: 'renderer', message: 'Git no pudo hablar con el remoto:\r\nfatal: no existe\nPrueba otra vez', data: { code: 128 } });

    expect(line).toBe('[renderer] Git no pudo hablar con el remoto: ⏎ fatal: no existe ⏎ Prueba otra vez {"code":128}');
  });

  it('mainLogLine_sinDatos_soloOrigenYMensaje', () => {
    expect(formatMainLogLine({ source: 'main', message: 'arranque' })).toBe('[main] arranque');
  });
});
