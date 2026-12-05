import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OFFLINE_FEATURES, codexBinary, codexOfflineArgs, descendantPids, guardedEnv, isLoopbackHost, remoteConnections,
  startEgressGuard, startRefusingServer,
} from './codexNetGuard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const NETSTAT = [
  '  Proto  Dirección local         Dirección remota       Estado           PID',
  '  TCP    127.0.0.1:50001        127.0.0.1:50002        ESTABLISHED     10',
  '  TCP    192.168.1.5:50003      140.82.121.4:443       ESTABLISHED     10',
  '  TCP    [fe80::1]:50004        [2606:4700::6810:85]:443  ESTABLISHED  12',
  '  TCP    192.168.1.5:50005      140.82.121.4:443       ESTABLISHED     99',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       10',
  '  TCP    [::]:445               [::]:0                 LISTENING       10',
  '  TCP    [::1]:50006            [::1]:50007            ESTABLISHED     10',
].join('\n');

describe('isLoopbackHost', () => {
  it.each(['127.0.0.1', '127.5.5.5', '::1', '[::1]', 'localhost', '0.0.0.0', '[::]', '*'])('isLoopbackHost_%s_esLocal', (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each(['140.82.121.4', 'github.com', '[2606:4700::6810:85]', '127.evil.com', '', undefined])('isLoopbackHost_%s_noEsLocal', (host) => {
    expect(isLoopbackHost(host)).toBe(false);
  });
});

describe('remoteConnections', () => {
  it('remoteConnections_variosPids_soloDevuelveLasRemotasDeLosSuyos', () => {
    const result = remoteConnections(NETSTAT, new Set([10, 12]));

    expect(result).toEqual(['140.82.121.4:443 ESTABLISHED', '[2606:4700::6810:85]:443 ESTABLISHED']);
  });

  it('remoteConnections_sinPids_devuelveVacio', () => {
    expect(remoteConnections(NETSTAT, new Set())).toEqual([]);
  });

  it('remoteConnections_textoVacio_devuelveVacio', () => {
    expect(remoteConnections('', new Set([10]))).toEqual([]);
  });
});

describe('descendantPids', () => {
  it('descendantPids_arbol_incluyeRaizYDescendientesSinAjenos', () => {
    const rows = [{ pid: 1, parent: 0 }, { pid: 2, parent: 1 }, { pid: 3, parent: 2 }, { pid: 4, parent: 99 }, { pid: 5, parent: 1 }];

    expect([...descendantPids(rows, 1)].sort()).toEqual([1, 2, 3, 5]);
  });

  it('descendantPids_raizSinFilas_devuelveSoloLaRaiz', () => {
    expect([...descendantPids([], 7)]).toEqual([7]);
  });

  it('descendantPids_cicloEnLasFilas_termina', () => {
    const rows = [{ pid: 1, parent: 2 }, { pid: 2, parent: 1 }];

    expect([...descendantPids(rows, 1)].sort()).toEqual([1, 2]);
  });
});

describe('codexOfflineArgs', () => {
  it('codexOfflineArgs_urlLocal_apagaLoQueBuscaFueraYDesviaElProveedorIntegrado', () => {
    const args = codexOfflineArgs({ openaiBaseUrl: 'http://127.0.0.1:5000/openai/v1' });

    const overrides = args.filter((_, i) => args[i - 1] === '-c');
    expect(overrides).toContain('openai_base_url="http://127.0.0.1:5000/openai/v1"');
    for (const feature of OFFLINE_FEATURES) expect(overrides).toContain(`features.${feature}=false`);
    expect(OFFLINE_FEATURES).toEqual(expect.arrayContaining(['plugins', 'remote_plugin', 'apps', 'in_app_updates']));
    expect(overrides).toContain('check_for_update_on_startup=false');
    expect(overrides).toContain('analytics.enabled=false');
  });

  it('codexOfflineArgs_conChatgptBaseUrl_tambienLaDesvia', () => {
    const args = codexOfflineArgs({ openaiBaseUrl: 'http://127.0.0.1:1/v1', chatgptBaseUrl: 'http://127.0.0.1:1/chatgpt/' });

    expect(args).toContain('chatgpt_base_url="http://127.0.0.1:1/chatgpt/"');
  });

  it.each(['https://api.openai.com/v1', 'http://localhost.evil.com/v1', 'no es una url', ''])('codexOfflineArgs_urlFueraDeLoopback_%s_lanzaConElValor', (url) => {
    expect(() => codexOfflineArgs({ openaiBaseUrl: url })).toThrow(JSON.stringify(url));
  });
});

describe('guardedEnv', () => {
  it('guardedEnv_puerto_poneElProxyEnTodasLasVariablesYSoloLoopbackSinProxy', () => {
    const base = { PATH: 'p' };

    const env = guardedEnv(base, 4321);

    for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) expect(env[name]).toBe('http://127.0.0.1:4321');
    expect(env.NO_PROXY).toBe('127.0.0.1,localhost,::1');
    expect(env.no_proxy).toBe('127.0.0.1,localhost,::1');
    expect(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe('1');
    expect(env.PATH).toBe('p');
    expect(base).toEqual({ PATH: 'p' });
  });
});

describe('codexBinary', () => {
  it('codexBinary_conVariable_laUsa', () => {
    expect(codexBinary({ MAGE_SPIKE_CODEX: 'C:\\x\\codex.exe' }, 'win32')).toBe('C:\\x\\codex.exe');
  });

  it('codexBinary_windowsSinVariable_rutaDeInstalacionDeCodex', () => {
    expect(codexBinary({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'win32')).toMatch(/Programs[\\/]OpenAI[\\/]Codex[\\/]bin[\\/]codex\.exe$/);
  });

  it('codexBinary_otroSistema_codexDelPath', () => {
    expect(codexBinary({}, 'linux')).toBe('codex');
  });
});

describe('startRefusingServer', () => {
  const open = [];
  afterEach(() => { for (const close of open.splice(0)) close(); });

  it('startRefusingServer_peticion_laAnotaYContesta400', async () => {
    const server = await startRefusingServer();
    open.push(server.close);

    const status = await new Promise((done, fail) => {
      const req = request(`${server.url}/responses`, { method: 'POST' }, (res) => { res.resume(); done(res.statusCode); });
      req.on('error', fail);
      req.end('{}');
    });

    expect(status).toBe(400);
    expect(server.requests).toEqual([{ method: 'POST', path: '/v1/responses' }]);
    expect(isLoopbackHost(new URL(server.url).hostname)).toBe(true);
  });
});

describe('startEgressGuard', () => {
  const open = [];
  afterEach(() => { for (const close of open.splice(0)) close(); });

  const viaProxy = (port, target) => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method: 'GET', path: target, headers: { host: new URL(target).host } }, (res) => { res.resume(); done(res.statusCode); });
    req.on('error', fail);
    req.end();
  });

  const connectViaProxy = (port, target) => new Promise((done, fail) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let reply = '';
    socket.on('data', (chunk) => { reply += chunk; });
    socket.on('close', () => done(reply.split('\r\n')[0]));
    socket.on('error', fail);
  });

  it('startEgressGuard_peticionHttpPorElProxy_laRechazaLaAnotaYAvisa', async () => {
    const notified = [];
    const guard = await startEgressGuard({ onAttempt: (what) => notified.push(what) });
    open.push(guard.close);

    const status = await viaProxy(guard.port, 'http://sitio-que-no-existe.invalid/ruta?secreto=1');

    expect(status).toBe(403);
    expect(guard.attempts).toEqual(['arranque: HTTP GET sitio-que-no-existe.invalid']);
    expect(notified).toEqual(guard.attempts);
    expect(JSON.stringify(guard.attempts)).not.toContain('secreto');
  });

  it('startEgressGuard_connectPorElProxy_laRechazaConElEtapaActual', async () => {
    const guard = await startEgressGuard({ onAttempt: () => {} });
    open.push(guard.close);
    guard.stage = 'caso-1';

    const reply = await connectViaProxy(guard.port, 'github.com:443');

    expect(reply).toContain('403');
    expect(guard.attempts).toEqual(['caso-1: CONNECT github.com:443']);
  });

  it('startEgressGuard_conIntentos_assertCleanLanzaConLaLista', async () => {
    const guard = await startEgressGuard({ onAttempt: () => {} });
    open.push(guard.close);
    await connectViaProxy(guard.port, 'github.com:443');

    expect(() => guard.assertClean()).toThrow('github.com:443');
  });

  it('startEgressGuard_sinIntentos_assertCleanNoLanza', async () => {
    const guard = await startEgressGuard({ onAttempt: () => {} });
    open.push(guard.close);

    expect(() => guard.assertClean()).not.toThrow();
    expect(guard.attempts).toEqual([]);
  });

  it('startEgressGuard_sinOnAttempt_unIntentoParaElProcesoConCodigo2YBorraLoRegistrado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-net-guard-test-'));
    const module = pathToFileURL(resolve(HERE, 'codexNetGuard.mjs')).href;
    const script = `
      import { request } from 'node:http';
      const { startEgressGuard } = await import(${JSON.stringify(module)});
      const guard = await startEgressGuard();
      guard.cleanOnTrip(${JSON.stringify(dir)});
      request({ host: '127.0.0.1', port: guard.port, method: 'GET', path: 'http://sitio-que-no-existe.invalid/', headers: { host: 'sitio-que-no-existe.invalid' } }).on('error', () => {}).end();
      setTimeout(() => process.exit(0), 10000);
    `;

    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('PARADO');
    expect(result.stderr).toContain('sitio-que-no-existe.invalid');
    expect(existsSync(dir)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });

  it('startEgressGuard_env_apuntaAlPuertoDelProxy', async () => {
    const guard = await startEgressGuard({ onAttempt: () => {} });
    open.push(guard.close);

    expect(guard.env({}).HTTPS_PROXY).toBe(`http://127.0.0.1:${guard.port}`);
  });

  it('startEgressGuard_watchSinPlataformaConNetstat_noLanzaYSeParaConClose', async () => {
    const guard = await startEgressGuard({ onAttempt: () => {} });

    const child = { pid: undefined, kill: () => {} };

    expect(() => guard.watch(child)).not.toThrow();
    expect(() => guard.unwatch(child)).not.toThrow();
    expect(() => guard.unwatch(child)).not.toThrow();
    guard.close();
  });
});
