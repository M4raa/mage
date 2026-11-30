import { describe, expect, it, vi } from 'vitest';
import { CliLoginService, parseAuthorizeUrl, parseAuthStatus, type CliLoginDeps, type CliLoginProcess } from './cliLoginService';

const DIR = '/home/u/.claude-work';
const URL_MANUAL =
  'https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a&response_type=code' +
  '&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&code_challenge_method=S256&state=abc';

// Salida REAL del CLI 2.1.270 (medida el 2026-09-14): la URL viaja dentro de un hyperlink OSC-8, asi
// que aparece DOS VECES seguidas y pegada a bytes de escape.
const SALIDA_REAL = `Opening browser to sign in…\nIf the browser didn't open, visit: ]8;;${URL_MANUAL}${URL_MANUAL}]8;;\nPaste code here if prompted > `;

const STATUS_CON_SESION = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  email: 'a@b.c',
  orgId: 'c683014d',
  orgName: 'gar.im',
  subscriptionType: 'team',
});
const STATUS_SIN_SESION = JSON.stringify({ loggedIn: false, authMethod: 'none' });

type FakeProcess = CliLoginProcess & {
  emit: (chunk: string) => void;
  exit: (code: number | null) => void;
  readonly written: string[];
};

// Proceso falso: guarda lo escrito por stdin y deja disparar salida/exit desde el test. Con
// `exitOnWrite`, sale con ese codigo tras recibir el code, como el CLI real tras canjearlo.
function fakeProcess(exitOnWrite: number | null = null): FakeProcess {
  const outputs: ((chunk: string) => void)[] = [];
  const exits: ((code: number | null) => void)[] = [];
  const written: string[] = [];
  const exit = (code: number | null): void => exits.forEach((listener) => listener(code));
  return {
    written,
    onOutput: (listener) => outputs.push(listener),
    onExit: (listener) => exits.push(listener),
    writeLine: (text) => {
      written.push(text);
      if (exitOnWrite !== null) queueMicrotask(() => exit(exitOnWrite));
    },
    kill: vi.fn(),
    emit: (chunk) => outputs.forEach((listener) => listener(chunk)),
    exit,
  };
}

// Deja correr las microtareas pendientes (el servicio encadena varias antes de decidir).
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function deps(overrides: Partial<CliLoginDeps> = {}): CliLoginDeps {
  return {
    spawnLogin: () => fakeProcess(),
    readAuthStatus: async () => STATUS_CON_SESION,
    openPrivate: async () => 'private',
    validateConfigDir: () => true,
    log: () => undefined,
    urlTimeoutMs: 50,
    ...overrides,
  };
}

describe('parseAuthorizeUrl', () => {
  it('parseAuthorizeUrl_salidaRealConHyperlinkOsc8_devuelveUnaSolaUrl', () => {
    // El fallo que esto evita: un indexOf('https://') se lleva las DOS ocurrencias concatenadas.
    expect(parseAuthorizeUrl(SALIDA_REAL)).toBe(URL_MANUAL);
  });

  it('parseAuthorizeUrl_salidaParcialSinUrlTodavia_devuelveNull', () => {
    expect(parseAuthorizeUrl('Opening browser to sign in…\n')).toBeNull();
  });

  it('parseAuthorizeUrl_conCodigosDeColor_losIgnora', () => {
    expect(parseAuthorizeUrl(`[36m${URL_MANUAL}[0m`)).toBe(URL_MANUAL);
  });

  it('parseAuthorizeUrl_urlDeOtraCosa_noLaConfundeConLaDeAuthorize', () => {
    expect(parseAuthorizeUrl('visita https://claude.com/docs para mas informacion')).toBeNull();
  });
});

describe('parseAuthStatus', () => {
  it('parseAuthStatus_conSesion_sacaEmailYOrg', () => {
    expect(parseAuthStatus(STATUS_CON_SESION)).toEqual({ loggedIn: true, email: 'a@b.c', org: 'gar.im' });
  });

  it('parseAuthStatus_sinSesion_loggedInFalseYCamposNulos', () => {
    expect(parseAuthStatus(STATUS_SIN_SESION)).toEqual({ loggedIn: false, email: null, org: null });
  });

  it('parseAuthStatus_conRuidoAntesDelJson_loEncuentraIgual', () => {
    expect(parseAuthStatus(`aviso del CLI\n${STATUS_CON_SESION}`)?.loggedIn).toBe(true);
  });

  it('parseAuthStatus_salidaVaciaOJsonRoto_devuelveNullYNoLanza', () => {
    expect(parseAuthStatus('')).toBeNull();
    expect(parseAuthStatus('{ esto no es json')).toBeNull();
  });

  it('parseAuthStatus_sinCampoLoggedIn_devuelveNullEnVezDeSuponerQueNo', () => {
    // "No se sabe" y "no hay sesion" no son lo mismo: el llamador trata null como fallo explicito.
    expect(parseAuthStatus(JSON.stringify({ email: 'a@b.c' }))).toBeNull();
  });
});

describe('CliLoginService.start', () => {
  it('start_configDirNoGestionado_lanzaSinSpawnear', async () => {
    const spawnLogin = vi.fn(() => fakeProcess());

    await expect(new CliLoginService(deps({ validateConfigDir: () => false, spawnLogin })).start(DIR, null)).rejects.toThrow(/no valida/i);
    expect(spawnLogin).not.toHaveBeenCalled();
  });

  it('start_cuandoElCliImprimeLaUrl_laAbreEnPrivadoYLaDevuelve', async () => {
    const child = fakeProcess();
    const openPrivate = vi.fn(async () => 'private' as const);
    const service = new CliLoginService(deps({ spawnLogin: () => child, openPrivate }));

    const started = service.start(DIR, 'a@b.c');
    child.emit(SALIDA_REAL);

    expect(await started).toEqual({ authorizeUrl: URL_MANUAL, browser: 'private' });
    expect(openPrivate).toHaveBeenCalledWith(URL_MANUAL);
  });

  it('start_urlPartidaEnDosTrozos_laReconstruye', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child }));

    const started = service.start(DIR, null);
    child.emit(SALIDA_REAL.slice(0, 90));
    child.emit(SALIDA_REAL.slice(90));

    expect((await started).authorizeUrl).toBe(URL_MANUAL);
  });

  it('start_ventanaNoPrivada_loDevuelveComoAvisoNoComoFallo', async () => {
    const child = fakeProcess();
    const log = vi.fn();
    const service = new CliLoginService(deps({ spawnLogin: () => child, openPrivate: async () => 'normal', log }));

    const started = service.start(DIR, null);
    child.emit(SALIDA_REAL);

    expect((await started).browser).toBe('normal');
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('ventana normal'));
  });

  it('start_elCliNoImprimeLaUrl_lanzaAlVencerElPlazoYMataElProceso', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child, urlTimeoutMs: 10 }));

    await expect(service.start(DIR, null)).rejects.toThrow(/no imprimió la URL/i);
    expect(child.kill).toHaveBeenCalled();
  });

  it('start_elCliMuereAntesDeLaUrl_lanzaEnVezDeEsperarAlPlazo', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child, urlTimeoutMs: 10_000 }));

    const started = service.start(DIR, null);
    child.exit(1);

    await expect(started).rejects.toThrow(/terminó \(código 1\)/i);
  });

  it('begin_escribeInicioYUrlRecibidaSinLaUrl', async () => {
    const child = fakeProcess();
    const log = vi.fn();
    const service = new CliLoginService(deps({ spawnLogin: () => child, log }));

    const started = service.start(DIR, 'a@b.c');
    child.emit(SALIDA_REAL);
    await started;

    const lines = log.mock.calls.map(([, message]) => String(message));
    expect(lines).toEqual([`Inicio de sesión: lanzando el CLI para ${DIR}`, `URL de inicio de sesión recibida para ${DIR}`]);
    expect(lines.some((line) => line.includes('oauth') || line.includes('a@b.c'))).toBe(false);
  });

  it('start_spawnLanza_dejaLineaDeFallo', async () => {
    const log = vi.fn();
    const fallo = Object.assign(new Error(`spawn C:\\Users\\ana\\claude.exe ENOENT`), { code: 'ENOENT' });
    const service = new CliLoginService(deps({ spawnLogin: () => { throw fallo; }, log }));

    await expect(service.start(DIR, 'a@b.c')).rejects.toBe(fallo);

    expect(log.mock.calls).toEqual([
      ['info', `Inicio de sesión: lanzando el CLI para ${DIR}`],
      ['warn', `Inicio de sesión de ${DIR} no se pudo lanzar: Error ENOENT`],
    ]);
    // Un login que no arrancó no deja nada en curso: el siguiente intento no choca con él.
    await expect(service.start(DIR, null)).rejects.toBe(fallo);
  });

  it('start_openPrivateRechazaConUrl_noEscribeLaUrl', async () => {
    const child = fakeProcess();
    const log = vi.fn();
    const rechazo = new Error('No se pudo abrir https://claude.com/cai/oauth/authorize?login_hint=ana%40x.com&state=abc');
    const service = new CliLoginService(deps({ spawnLogin: () => child, openPrivate: async () => { throw rechazo; }, log }));

    const started = service.start(DIR, 'ana@x.com');
    child.emit(SALIDA_REAL);

    await expect(started).rejects.toBe(rechazo);
    const lines = log.mock.calls.map(([, message]) => String(message));
    expect(lines.at(-1)).toBe(`Inicio de sesión de ${DIR} interrumpido antes de abrir el navegador: Error`);
    expect(lines.some((line) => line.includes('authorize') || line.includes('ana') || line.includes('%40'))).toBe(false);
  });

  it('start_conOtroLoginEnCurso_lanza', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child }));
    const started = service.start(DIR, null);
    child.emit(SALIDA_REAL);
    await started;

    await expect(service.start('/home/u/.claude-otra', null)).rejects.toThrow(/en curso/i);
  });
});

describe('CliLoginService.submitCode', () => {
  // Arranca un login ya listo para recibir el code. Por defecto el CLI falso sale con 0 tras el code.
  async function started(
    overrides: Partial<CliLoginDeps> = {},
    exitOnWrite: number | null = 0,
  ): Promise<{ service: CliLoginService; child: FakeProcess }> {
    const child = fakeProcess(exitOnWrite);
    const service = new CliLoginService(deps({ spawnLogin: () => child, ...overrides }));
    const pending = service.start(DIR, null);
    child.emit(SALIDA_REAL);
    await pending;
    return { service, child };
  }

  it('submitCode_antesDeSalirElCli_noConsultaAuthStatus', async () => {
    const readAuthStatus = vi.fn(async () => STATUS_CON_SESION);
    const { service, child } = await started({ readAuthStatus }, null);

    const result = service.submitCode('abc123#state');
    await flush();
    expect(readAuthStatus).not.toHaveBeenCalled();
    child.exit(0);

    expect((await result).status).toBe('ok');
    expect(readAuthStatus).toHaveBeenCalledTimes(1);
  });

  it('submitCode_cliSaleCon0_verificaYDevuelveOk', async () => {
    const { service } = await started();

    expect(await service.submitCode('abc123#state')).toEqual({ status: 'ok', email: 'a@b.c', org: 'gar.im', reason: null });
  });

  it('submit_exito_escribeFin', async () => {
    const log = vi.fn();
    const { service } = await started({ log });
    log.mockClear();

    await service.submitCode('abc123#state');

    const lines = log.mock.calls.map(([level, message]) => `${String(level)} ${String(message)}`);
    expect(lines).toEqual([`info Código enviado al CLI de ${DIR}`, `info Inicio de sesión completado para ${DIR}`]);
    expect(lines.some((line) => line.includes('abc123'))).toBe(false);
  });

  it('submit_fallo_escribeElMotivo', async () => {
    const log = vi.fn();
    const { service } = await started({ log }, 1);

    await service.submitCode('abc#def');

    expect(log).toHaveBeenLastCalledWith('warn', `Inicio de sesión fallido para ${DIR}: cli_exit_1`);
  });

  it('submitCode_cliSaleConDistintoDe0_devuelveErrorSinAuthStatus', async () => {
    const readAuthStatus = vi.fn(async () => STATUS_CON_SESION);
    const { service } = await started({ readAuthStatus }, 1);

    expect(await service.submitCode('abc#def')).toMatchObject({ status: 'error', reason: 'cli_exit_1' });
    expect(readAuthStatus).not.toHaveBeenCalled();
  });

  it('submitCode_cliDiceLoginFailed_traduceLaFraseConocida', async () => {
    const { service, child } = await started({}, null);

    const result = service.submitCode('abc#def');
    child.emit('Login failed: Request failed with status code 400\n');
    child.exit(1);

    expect((await result).reason).toBe('cli_login_rejected');
  });

  it('submitCode_cliNoSaleEnPlazo_mataYDevuelveTimeout', async () => {
    const { service, child } = await started({ exchangeTimeoutMs: 10 }, null);

    expect((await service.submitCode('abc123#state')).reason).toBe('cli_exchange_timeout');
    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('submitCode_noMataAntesDelExit', async () => {
    const { service, child } = await started({}, null);

    const result = service.submitCode('abc123#state');
    await flush();
    expect(child.kill).not.toHaveBeenCalled();
    child.exit(0);
    await result;

    expect(child.kill).not.toHaveBeenCalled();
  });

  it('submitCode_cliDiceInvalidCode_devuelveErrorSinMatarYAdmiteOtroCode', async () => {
    // Medido (S2 de P-026): con un code sin `#` el CLI avisa y vuelve a esperar, sin salir.
    const { service, child } = await started({}, null);

    const first = service.submitCode('123456');
    child.emit('Invalid code. Please make sure the full code was copied.\nPaste code here if prompted > ');
    expect((await first).reason).toBe('cli_invalid_code');
    expect(child.kill).not.toHaveBeenCalled();

    const second = service.submitCode('abc123#state');
    child.exit(0);
    expect((await second).status).toBe('ok');
    expect(child.written).toEqual(['123456', 'abc123#state']);
  });

  it('submitCode_invalidCodeDeUnIntentoAnterior_noContaminaElSiguiente', async () => {
    const { service, child } = await started({ exchangeTimeoutMs: 10 }, null);
    const first = service.submitCode('123456');
    child.emit('Invalid code. Please make sure the full code was copied.\n');
    await first;

    // Sin salida nueva tras el segundo code, la frase vieja no debe decidir: vence el plazo.
    expect((await service.submitCode('abc123#state')).reason).toBe('cli_exchange_timeout');
  });

  it('submitCode_cliYaMuertoAntesDelCode_noEscribeYDevuelveSuSalida', async () => {
    const { service, child } = await started({}, null);
    child.exit(1);

    expect((await service.submitCode('abc123#state')).reason).toBe('cli_exit_1');
    expect(child.written).toEqual([]);
  });

  it('submitCode_sinLoginEnCurso_devuelveError', async () => {
    const result = await new CliLoginService(deps()).submitCode('abc123');

    expect(result).toEqual({ status: 'error', email: null, org: null, reason: 'no_login_in_progress' });
  });

  it('submitCode_codeValido_loRelayaPorStdinYVerificaConElCli', async () => {
    const { service, child } = await started();

    const result = await service.submitCode('  abc123#state  ');

    expect(child.written).toEqual(['abc123#state']); // sin espacios, una sola linea
    expect(result).toEqual({ status: 'ok', email: 'a@b.c', org: 'gar.im', reason: null });
  });

  it('submitCode_codeConEspaciosDentro_seRechazaEnLaFrontera', async () => {
    // Un salto de linea partiria el relay en dos y el CLI leeria basura como segunda respuesta.
    const { service, child } = await started();

    const result = await service.submitCode('abc 123');

    expect(result.reason).toBe('bad_code_format');
    expect(child.written).toEqual([]);
  });

  it('submitCode_codeVacio_seRechaza', async () => {
    const { service } = await started();

    expect((await service.submitCode('   ')).reason).toBe('bad_code_format');
  });

  it('submitCode_elCliDiceQueNoHaySesion_devuelveErrorEnVezDeOk', async () => {
    const { service } = await started({ readAuthStatus: async () => STATUS_SIN_SESION });

    expect(await service.submitCode('abc123')).toMatchObject({ status: 'error', reason: 'auth_status_not_logged_in' });
  });

  it('submitCode_authStatusIlegible_devuelveErrorNoUnOkAOscuras', async () => {
    const { service } = await started({ readAuthStatus: async () => 'sin json' });

    expect((await service.submitCode('abc123')).reason).toBe('auth_status_unreadable');
  });

  it('submitCode_authStatusLanza_seTrataComoIlegibleYNoPropaga', async () => {
    const { service } = await started({
      readAuthStatus: async () => {
        throw new Error('ENOENT');
      },
    });

    expect((await service.submitCode('abc123')).reason).toBe('auth_status_unreadable');
  });

  it('submitCode_trasTerminar_liberaElTurnoParaOtroLogin', async () => {
    const { service } = await started();
    await service.submitCode('abc123');

    // Si no se hubiera liberado, esto lanzaria "ya hay un login en curso".
    const otro = fakeProcess();
    const second = new CliLoginService(deps({ spawnLogin: () => otro }));
    const pending = second.start(DIR, null);
    otro.emit(SALIDA_REAL);

    await expect(pending).resolves.toBeDefined();
  });
});

describe('CliLoginService.cancel', () => {
  it('cancel_conLoginVivo_mataElProceso', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child }));
    const pending = service.start(DIR, null);
    child.emit(SALIDA_REAL);
    await pending;

    service.cancel();

    expect(child.kill).toHaveBeenCalled();
  });

  it('cancel_dosVeces_noVuelveAMatar', async () => {
    const child = fakeProcess();
    const service = new CliLoginService(deps({ spawnLogin: () => child }));
    const pending = service.start(DIR, null);
    child.emit(SALIDA_REAL);
    await pending;

    service.cancel();
    service.cancel();

    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it('cancel_sinLoginEnCurso_noHaceNada', () => {
    expect(() => new CliLoginService(deps()).cancel()).not.toThrow();
  });
});
