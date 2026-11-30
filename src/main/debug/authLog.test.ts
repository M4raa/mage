import { describe, expect, it, vi } from 'vitest';
import { AUTH_LOG_MAX_BYTES, AuthLog, scrubAuthLine, type AuthLogDeps } from './authLog';

const HOME = 'C:\\Users\\ana';
const FILE = 'C:\\datos\\logs\\auth.log';

// Disco falso en memoria: un fichero por ruta, con su contenido.
function fakeDisk(initial: Record<string, string> = {}): { files: Map<string, string>; deps: AuthLogDeps; onWriteError: ReturnType<typeof vi.fn> } {
  const files = new Map(Object.entries(initial));
  const onWriteError = vi.fn();
  const deps: AuthLogDeps = {
    appendFile: (path, text) => files.set(path, (files.get(path) ?? '') + text),
    fileSize: (path) => (files.has(path) ? Buffer.byteLength(files.get(path) ?? '') : null),
    rename: (from, to) => {
      files.set(to, files.get(from) ?? '');
      files.delete(from);
    },
    mkdir: () => undefined,
    now: () => new Date('2026-11-29T10:00:00.000Z'),
    homeDir: HOME,
    filePath: FILE,
    onWriteError,
  };
  return { files, deps, onWriteError };
}

describe('scrubAuthLine', () => {
  it('scrubAuthLine_rutaDelHogar_virgulilla', () => {
    expect(scrubAuthLine('Login de C:\\Users\\ana\\.claude-work: x', HOME)).toBe('Login de ~\\.claude-work: x');
  });

  it('scrubAuthLine_rutaConBarrasNormales_virgulilla', () => {
    expect(scrubAuthLine('Login de C:/Users/ana/.claude-work', HOME)).toBe('Login de ~/.claude-work');
  });

  it('scrubAuthLine_tokenSkAnt_redactado', () => {
    expect(scrubAuthLine('clave sk-ant-oat01-abc_DEF-123 fin', HOME)).toBe('clave [REDACTED] fin');
  });

  it('scrubAuthLine_jwt_redactado', () => {
    expect(scrubAuthLine('token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJh fin', HOME)).toBe('token [REDACTED] fin');
  });

  it('scrubAuthLine_tramoLargo_redactado', () => {
    const tramo = 'a'.repeat(40);

    expect(scrubAuthLine(`valor ${tramo} y ${'b'.repeat(39)}`, HOME)).toBe(`valor [REDACTED] y ${'b'.repeat(39)}`);
  });

  it('scrubAuthLine_textoNormal_igual', () => {
    const texto = 'Inicio de sesión lanzado para ~/.claude-work (logged_out → logged_in)';

    expect(scrubAuthLine(texto, HOME)).toBe(texto);
  });
});

describe('AuthLog.write', () => {
  it('write_lineaConFechaNivelYMensaje', () => {
    const { files, deps } = fakeDisk();

    new AuthLog(deps).write('info', 'Login de C:\\Users\\ana\\.claude: hola');

    expect(files.get(FILE)).toBe('2026-11-29T10:00:00.000Z info Login de ~\\.claude: hola\n');
  });

  it('write_alcanzaElTope_rotaAPuntoUno', () => {
    const lleno = 'x'.repeat(AUTH_LOG_MAX_BYTES);
    const { files, deps } = fakeDisk({ [FILE]: lleno, [`${FILE}.1`]: 'viejo' });

    new AuthLog(deps).write('warn', 'nueva');

    expect(files.get(`${FILE}.1`)).toBe(lleno);
    expect(files.get(FILE)).toBe('2026-11-29T10:00:00.000Z warn nueva\n');
  });

  it('write_falloDeDisco_avisaYNoLanza', () => {
    const { deps, onWriteError } = fakeDisk();
    const error = new Error('EACCES');
    const log = new AuthLog({ ...deps, appendFile: () => { throw error; } });

    expect(() => log.write('info', 'algo')).not.toThrow();
    expect(onWriteError).toHaveBeenCalledWith(error);
  });
});
