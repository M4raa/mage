// Humo del EMPAQUETADO: arranca el ejecutable de Windows o Linux con un perfil aislado y comprueba por
// CDP que la app montada de verdad funciona.
//
// POR QUE EXISTE, y por que no vale `pnpm build`: un bundle en verde NO prueba que el .exe arranque.
// Los fallos de empaquetado —un modulo externalizado que no existe dentro del asar, un icono que no
// se copio, una ruta que en dev resolvia y dentro del asar no— solo aparecen ejecutando el binario.
// Este proyecto ya lo pago una vez con `zod` externalizado.
//
// Y POR QUE NO ESTA EN `verify:gui`: aquel harness comparte UNA ventana entre sus ~94 comprobaciones,
// con un contrato de estado estricto (quien abre algo, lo cierra). Abrir una segunda ventana a mitad
// de esa cadena arrastraria a todas las siguientes. Aqui el proceso es nuestro y el perfil esta
// aislado, asi que la multiventana se puede verificar sin efectos colaterales.
//
// Uso: `pnpm dist:win` o `pnpm dist:linux`, luego `pnpm smoke:packaged` (`MAGE_SMOKE_CDP_PORT=9262` cambia el puerto CDP).
// `--executable=/ruta/mage` comprueba tambien la instalacion .deb o un AppImage real.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const DEFAULT_CDP_PORT = 9333;
const MIN_CDP_PORT = 1024;
const MAX_CDP_PORT = 65535;

// Puerto de depuración (CDP): `MAGE_SMOKE_CDP_PORT` o 9333, para convivir con otras copias de trabajo a la vez.
function resolveCdpPort(raw) {
  if (raw === undefined || raw === '') return DEFAULT_CDP_PORT;
  const port = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < MIN_CDP_PORT || port > MAX_CDP_PORT) {
    throw new Error(`MAGE_SMOKE_CDP_PORT no es un puerto valido (entero entre ${MIN_CDP_PORT} y ${MAX_CDP_PORT}): "${raw}"`);
  }
  return port;
}

const CDP_PORT = resolveCdpPort(process.env.MAGE_SMOKE_CDP_PORT);
const ARRANQUE_MAX_S = 40;
const PROPAGACION_MAX_MS = 10_000;
// La ventana principal en modo bienvenida (src/main/windows/welcomeWindowMode.ts) y la holgura del redondeo con escalado.
const WELCOME_WINDOW_SIZE = { width: 760, height: 480 };
const WELCOME_SIZE_TOLERANCE_PX = 2;

const explicitExe = process.argv.find((arg) => arg.startsWith('--executable='))?.slice('--executable='.length);
const packagedPaths = { win32: ['win-unpacked', 'Mage.exe'], linux: ['linux-unpacked', 'mage'] };
if (explicitExe === undefined && packagedPaths[process.platform] === undefined) {
  throw new Error(`Indica --executable para verificar un paquete en ${process.platform}`);
}
const exe = explicitExe === undefined ? join(process.cwd(), 'release', ...packagedPaths[process.platform]) : resolve(explicitExe);
if (!existsSync(exe)) {
  throw new Error(`No hay app empaquetada en ${exe}. Construye primero el instalador de ${process.platform}.`);
}
const outDir = join(process.cwd(), '.verify-out', `packaged-${Date.now()}`);
mkdirSync(outDir, { recursive: true });
const expectedVersion = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version;

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Los avisos de terceros (con el texto MIT dentro) y los de Chromium, en la carpeta del ejecutable.
function noticeFilesNextTo(executable) {
  const dir = dirname(executable);
  const notices = join(dir, 'THIRD-PARTY-NOTICES.md');
  const terceros = existsSync(notices) && readFileSync(notices, 'utf8').includes('Permission is hereby granted');
  const chromium = existsSync(join(dir, 'LICENSES.chromium.html'));
  return { ok: terceros && chromium, terceros, chromium };
}
const paginasReales = (ctx) => (ctx?.pages() ?? []).filter((p) => !p.url().startsWith('devtools://'));

const perfil = mkdtempSync(join(tmpdir(), 'mage-smoke-'));
// El dispositivo de audio falso de Chromium pone un micrófono aunque la máquina no tenga ninguno, y la petición sigue
// pasando por el handler de permisos de Mage. `--use-fake-ui-for-media-stream` no: se salta el permiso y no mediría nada.
const proc = spawn(exe, [`--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${perfil}`, '--use-fake-device-for-media-stream'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, MAGE_SKIP_MODEL_PROBE: '1' },
  detached: process.platform !== 'win32',
  windowsHide: true,
});
let salida = '';
proc.on('error', (error) => { salida += `\n${error.message}`; });
proc.stdout.on('data', (d) => {
  salida += String(d);
});
proc.stderr.on('data', (d) => {
  salida += String(d);
});

let browser = null;
let ctx = null;
try {
  // --- 1. Arranca y monta -----------------------------------------------------------------------
  let page = null;
  for (let i = 0; i < ARRANQUE_MAX_S && page === null; i += 1) {
    await esperar(1000);
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      ctx = browser.contexts()[0];
      page = paginasReales(ctx)[0] ?? null;
    } catch {
      // Aun no escucha: se reintenta.
    }
  }
  if (page === null) {
    throw new Error(`La app no expuso CDP en ${ARRANQUE_MAX_S} s. Salida del proceso:\n${salida.slice(0, 2000)}`);
  }

  await page.waitForSelector('[role="tablist"]', { timeout: 30_000 });
  const arranque = await page.evaluate(() => ({
    titulo: document.title,
    barras: document.querySelectorAll('[role="tablist"]').length,
    conVersion: document.body.innerText.includes('v'),
  }));
  console.log('OK empaquetado:', JSON.stringify(arranque));
  await page.screenshot({ path: join(outDir, 'arranque.png') });

  // «Acerca de» enlaza las licencias del tag de esta versión, y los dos ficheros de avisos viajan junto al ejecutable
  // (un AppImage los lleva dentro de su imagen: ahí no se miran en disco).
  const about = await page.evaluate(() => window.mage.getAbout());
  const expectedLicensesUrl = `https://github.com/M4raa/mage/blob/v${expectedVersion}/THIRD-PARTY-NOTICES.md`;
  const avisos = exe.endsWith('.AppImage') ? null : noticeFilesNextTo(realpathSync(exe));
  if (about.versions.app !== expectedVersion || about.licensesUrl !== expectedLicensesUrl || (avisos !== null && !avisos.ok)) {
    throw new Error(`Version o licencias incompletas en el paquete: ${JSON.stringify({ versions: about.versions, licensesUrl: about.licensesUrl, avisos })}`);
  }
  console.log('OK version y licencias:', JSON.stringify({ versions: about.versions, avisos }));

  // El perfil es limpio: la ventana principal nace en modo bienvenida, a su tamaño fijo, con la bienvenida por encima
  // del workbench (que sigue montado debajo: el `tablist` de arriba ya lo ha encontrado).
  await page.waitForSelector('[data-welcome="full"]', { state: 'visible', timeout: 30_000 });
  // El viewport: con `titleBarStyle: 'hidden'` el contenido ocupa la ventana entera (`outerWidth` suma el borde invisible de
  // Windows). El perfil limpio está a la escala del 100 %.
  const bienvenida = await page.evaluate(() => ({ ancho: window.innerWidth, alto: window.innerHeight }));
  const fuera = (medido, esperado) => Math.abs(medido - esperado) > WELCOME_SIZE_TOLERANCE_PX;
  if (fuera(bienvenida.ancho, WELCOME_WINDOW_SIZE.width) || fuera(bienvenida.alto, WELCOME_WINDOW_SIZE.height)) {
    throw new Error(`La ventana de la bienvenida no mide ${WELCOME_WINDOW_SIZE.width} × ${WELCOME_WINDOW_SIZE.height}: ${JSON.stringify(bienvenida)}`);
  }
  await page.screenshot({ path: join(outDir, 'bienvenida.png') });
  console.log('OK bienvenida:', JSON.stringify(bienvenida));

  // --- 2. Multiventana --------------------------------------------------------------------------
  const ventanasAntes = paginasReales(ctx).length;
  await page.evaluate(() => window.mage.openWindow());
  await esperar(4000);
  const paginas = paginasReales(ctx);
  if (paginas.length !== ventanasAntes + 1) {
    throw new Error(`Se esperaba una ventana mas: antes=${ventanasAntes}, despues=${paginas.length}`);
  }
  const segunda = paginas[paginas.length - 1];
  await segunda.waitForSelector('[role="tablist"]', { timeout: 30_000 });

  // LA PROPIEDAD QUE PIDIO EL USUARIO: la configuracion es COMPARTIDA entre ventanas. Se cambia en una
  // y se comprueba que la otra se entera, sin tocarla.
  //
  // Se usa `window.mage` (el puente del preload, que SI existe en produccion) y no `__mageDev`: ese
  // puente es de desarrollo y el bundle de produccion lo deja fuera a proposito — lo descubrio este
  // mismo humo, que es justo para lo que sirve ejecutar el .exe de verdad.
  //
  // La opacidad de fondo es buen testigo: se persiste y ademas cambia el color CALCULADO de las
  // superficies, asi que la propagacion se comprueba en el DOM de la otra ventana y no en un numero
  // que podria venir de su propia lectura del fichero.
  const previas = await page.evaluate(() => window.mage.loadSettings());
  const objetivo = previas.backgroundOpacity === 80 ? 70 : 80;
  await page.evaluate((s) => window.mage.saveSettings(s), { ...previas, backgroundOpacity: objetivo });
  const persisted = JSON.parse(readFileSync(join(perfil, 'app-settings.json'), 'utf8'));
  if (persisted.backgroundOpacity !== objetivo) throw new Error(`La opacidad no se guardo en el perfil aislado: ${persisted.backgroundOpacity}`);
  console.log('OK persistencia:', JSON.stringify({ backgroundOpacity: persisted.backgroundOpacity }));

  const opaco = (texto) => /^rgb\(\d+, \d+, \d+\)$/.test(texto);
  let fondoSegunda = null;
  for (let i = 0; i < PROPAGACION_MAX_MS / 250; i += 1) {
    await esperar(250);
    fondoSegunda = await segunda.evaluate(() => getComputedStyle(document.body).backgroundColor);
    if (!opaco(fondoSegunda)) break;
  }
  if (fondoSegunda === null || opaco(fondoSegunda)) {
    throw new Error(
      `El ajuste NO se propago a la otra ventana: se puso opacidad ${objetivo} en la primera y el fondo de la segunda sigue opaco (${fondoSegunda})`,
    );
  }

  // Y el workspace es POR VENTANA: cada una lleva SUS pestañas, asi que las dos barras son
  // independientes aunque la configuracion sea la misma.
  const pestanas = {
    primera: await page.evaluate(() => document.querySelectorAll('[role="tab"]').length),
    segunda: await segunda.evaluate(() => document.querySelectorAll('[role="tab"]').length),
  };

  await page.evaluate((s) => window.mage.saveSettings(s), previas);
  await segunda.screenshot({ path: join(outDir, 'segunda-ventana.png') });
  console.log('OK multiventana:', JSON.stringify({ ventanas: paginas.length, fondoSegunda, pestanas }));

  // --- 3. Micrófono en la ventana principal ----------------------------------------------------
  // El permiso del dictado solo se concede a la página del renderer EMPAQUETADA dentro del asar: dev no lo mide.
  const microfono = await page.evaluate(async () => {
    const href = location.href;
    const asarAt = href.indexOf('app.asar');
    const url = { scheme: location.protocol, fromAsar: asarAt === -1 ? null : href.slice(asarAt) };
    const query = (await navigator.permissions.query({ name: 'microphone' })).state;
    const audioInputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput').length;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const tracks = stream.getAudioTracks().length;
      stream.getTracks().forEach((track) => track.stop());
      return { url, query, audioInputs, stream: true, tracks };
    } catch (error) {
      return { url, query, audioInputs, stream: false, name: error?.name ?? null, message: error?.message ?? String(error) };
    }
  });
  if (microfono.query !== 'granted' || !microfono.stream) {
    throw new Error(`La ventana principal empaquetada no obtiene el micrófono: ${JSON.stringify(microfono)}`);
  }
  console.log('OK micrófono:', JSON.stringify(microfono));
  console.log('Capturas:', outDir);
} finally {
  await browser?.close().catch(() => undefined);
  if (proc.pid !== undefined && proc.exitCode === null && proc.signalCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true });
    else {
      try { process.kill(-proc.pid, 'SIGTERM'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
}
