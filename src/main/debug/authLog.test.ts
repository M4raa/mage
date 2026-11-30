import { describe, expect, it, vi } from 'vitest';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { AUTH_LOG_MAX_BYTES, AuthLog, describeErrorForAuthLog, scrubAuthLine, type AuthLogDeps } from './authLog';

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

  it('scrubAuthLine_rutaEscapadaJson_quitaElHome', () => {
    const escapada = '"C:\\\\Users\\\\ana\\\\.claude-work"';

    const out = scrubAuthLine(`Cuenta desconocida: ${escapada}`, HOME);

    expect(out).not.toContain('ana');
    expect(out).toBe('Cuenta desconocida: "~\\\\.claude-work"');
  });

  it('scrubAuthLine_homeEnMayusculasYAlFinal_quitaElHome', () => {
    expect(scrubAuthLine('en c:\\users\\ANA', HOME)).toBe('en ~');
    expect(scrubAuthLine('(C:/Users/ana)', HOME)).toBe('(~)');
  });

  it('scrubAuthLine_homePrefijoDeOtroUsuario_noLoToca', () => {
    expect(scrubAuthLine('ruta C:\\Users\\anabel\\x', HOME)).toBe('ruta C:\\Users\\anabel\\x');
  });

  it('scrubAuthLine_homeRaiz_noLoToca', () => {
    const texto = 'ruta /home/u/.claude-work y C:\\datos';

    expect(scrubAuthLine(texto, '/')).toBe(texto);
    expect(scrubAuthLine(texto, 'C:')).toBe(texto);
    expect(scrubAuthLine(texto, '')).toBe(texto);
  });

  it('scrubAuthLine_carpetaDeCuentaLarga_seQueda', () => {
    const cuenta = `.claude-${'cuenta-del-trabajo-'.repeat(3)}oficina`;

    expect(scrubAuthLine(`Login de C:\\Users\\ana\\${cuenta}: x`, HOME)).toBe(`Login de ~\\${cuenta}: x`);
  });

  it('scrubAuthLine_email_seRedacta', () => {
    expect(scrubAuthLine('hint ana.lopez@empresa.com fin', HOME)).toBe('hint [REDACTED] fin');
    expect(scrubAuthLine('login_hint=ana%40empresa.com&x=1', HOME)).toBe('login_hint=[REDACTED]&x=1');
  });

  it('scrubAuthLine_uuidDe36_sigueIntactoYHashDe40SeTapa', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    const hash = '0123456789abcdef0123456789abcdef01234567';

    expect(scrubAuthLine(`id ${uuid} y ${hash}`, HOME)).toBe(`id ${uuid} y [REDACTED]`);
  });
});

describe('describeErrorForAuthLog', () => {
  it('describeErrorForAuthLog_errorAjenoConCodigo_nombreYCodigoSinMensaje', () => {
    const err = Object.assign(new Error('fallo en https://x/authorize?login_hint=ana%40x.com'), { code: 'ENOENT' });

    expect(describeErrorForAuthLog(err)).toBe('Error ENOENT');
  });

  it('describeErrorForAuthLog_errorAjenoSinCodigo_soloElNombre', () => {
    expect(describeErrorForAuthLog(new TypeError('secreto'))).toBe('TypeError');
  });

  it('describeErrorForAuthLog_noEsUnError_textoFijo', () => {
    expect(describeErrorForAuthLog('sk-ant-abc')).toBe('valor lanzado que no es un Error');
  });

  it('describeErrorForAuthLog_userFacingError_suTextoDeMage', () => {
    const err = new UserFacingError(localized('errors.accounts.loginInProgress', { configDir: '/h/.c' }));

    expect(describeErrorForAuthLog(err)).toContain('/h/.c');
    expect(describeErrorForAuthLog(err)).not.toContain('⁣');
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

  it('write_rotacionBloqueada_anadeLaLineaIgual', () => {
    const lleno = 'x'.repeat(AUTH_LOG_MAX_BYTES);
    const { files, deps, onWriteError } = fakeDisk({ [FILE]: lleno });
    const bloqueo = Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    const log = new AuthLog({ ...deps, rename: () => { throw bloqueo; } });

    log.write('warn', 'nueva');

    expect(files.get(FILE)).toBe(`${lleno}2026-11-29T10:00:00.000Z warn nueva\n`);
    expect(onWriteError).toHaveBeenCalledWith(bloqueo);
  });

  it('write_falloDeDisco_avisaYNoLanza', () => {
    const { deps, onWriteError } = fakeDisk();
    const error = new Error('EACCES');
    const log = new AuthLog({ ...deps, appendFile: () => { throw error; } });

    expect(() => log.write('info', 'algo')).not.toThrow();
    expect(onWriteError).toHaveBeenCalledWith(error);
  });
});
