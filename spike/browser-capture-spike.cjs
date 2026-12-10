// Mide cuándo `webContents.capturePage` de una `WebContentsView` falla («Current display surface not available for
// capture») según el estado de su ventana anfitriona, y si un screencast mínimo de CDP lo evita. Medido con
// Electron 44.11.6 en Windows 11. Turnos reales: 0 (sin red ni modelos: una página data: y Electron solo).
//
//   node spike/browser-capture-spike.cjs        (desde la raíz del repo)
//
// Casos, cada uno con su ventana nueva; captura a 0, 250 y 1000 ms de acabar `loadURL`:
//   A visible y en primer plano · B minimizada · C tapada entera por otra ventana opaca del spike ·
//   D como la de aparcamiento (`createParkingWindow`) · D2 aparcamiento tapado ·
//   E_* = B, C, D y D2 con el screencast mínimo arrancado tras cargar y antes de capturar ·
//   F_* = B, C, D y D2 con `IsolatedBrowser.captureRaw` (el código de Mage, empaquetado con esbuild).
// Salida: .verify-out/browser-capture-spike.json; código 0 si todos los casos F capturan, 1 si no.
// Dos modos en el mismo fichero, según `process.versions.electron` (como spike/browser-spike.cjs).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SPIKE_TIMEOUT_MS = 180_000;
// Lo que tarda Windows en dar la ventana por minimizada o tapada (cálculo de oclusión de Chromium).
const STATE_SETTLE_MS = 1500;
const CAPTURE_DELAYS_MS = [0, 250, 1000];
const CAPTURE_TIMEOUT_MS = 5000;
const SIZE = { width: 640, height: 400 };
const KEEP_PAINTING_SCREENCAST = { format: 'jpeg', quality: 1, maxWidth: 64, maxHeight: 64 };
const PAGE_URL = `data:text/html,${encodeURIComponent('<body style="background:#2a6"><h1>Captura</h1></body>')}`;

// ---------------------------------------------------------------- MODO NODE
function loadEsbuild(repo) {
  const pnpmDir = path.join(repo, 'node_modules/.pnpm');
  const dir = fs.readdirSync(pnpmDir).find((d) => d.startsWith('esbuild@'));
  if (dir === undefined) throw new Error(`No hay esbuild en ${pnpmDir}`);
  return require(path.join(pnpmDir, dir, 'node_modules/esbuild'));
}

function buildBundle(repo, tmp) {
  const bundle = path.join(tmp, 'capture-bundle.cjs');
  loadEsbuild(repo).buildSync({
    stdin: {
      contents: "export * from './isolatedBrowser';\nexport * from './electronBrowserDeps';\n",
      resolveDir: path.join(repo, 'src/main/browser'),
      loader: 'ts',
      sourcefile: 'capture-spike-entry.ts',
    },
    bundle: true, platform: 'node', format: 'cjs', outfile: bundle, external: ['electron'],
    alias: { '@shared': path.join(repo, 'src/shared') }, logLevel: 'error',
  });
  return bundle;
}

function runNodeMode() {
  const repo = path.resolve(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-capture-spike-'));
  try {
    const bundle = buildBundle(repo, tmp);
    const electron = require(path.join(repo, 'node_modules/electron'));
    const { ELECTRON_RUN_AS_NODE: _asNode, ...inherited } = process.env;
    const result = require('node:child_process').spawnSync(electron, [__filename], {
      env: {
        ...inherited,
        MAGE_CAPTURE_SPIKE_BUNDLE: bundle,
        MAGE_CAPTURE_SPIKE_TMP: tmp,
        MAGE_CAPTURE_SPIKE_OUT: path.join(repo, '.verify-out', 'browser-capture-spike.json'),
      },
      encoding: 'utf8',
      timeout: SPIKE_TIMEOUT_MS,
    });
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------- MODO ELECTRON
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise) {
  return Promise.race([promise, wait(CAPTURE_TIMEOUT_MS).then(() => { throw new Error(`TIMEOUT ${CAPTURE_TIMEOUT_MS} ms`); })]);
}

function describeImage(image) {
  if (image.isEmpty()) return 'vacía';
  const { width, height } = image.getSize();
  return `bien ${width}x${height}`;
}

async function captureOnce(capture) {
  try {
    return describeImage(await withTimeout(capture()));
  } catch (error) {
    return `error: ${error.message}`;
  }
}

function createHost(electron, kind) {
  const { BaseWindow, screen } = electron;
  if (kind === 'parking' || kind === 'parkingCovered') {
    const { x, y } = screen.getPrimaryDisplay().workArea;
    const window = new BaseWindow({ show: false, frame: false, skipTaskbar: true, focusable: false, x, y, ...SIZE });
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.showInactive();
    return window;
  }
  // Windows no trae al frente las ventanas que crea un proceso después de la primera (bloqueo del primer plano): sin
  // `alwaysOnTop` la «visible» quedaba debajo de la ventana activa del usuario, o sea tapada.
  const window = new BaseWindow({ show: false, x: 100, y: 100, ...SIZE, alwaysOnTop: kind === 'visible' });
  window.show();
  return window;
}

// Otra ventana opaca, encima y con las mismas medidas: tapa la anfitriona entera.
function cover(electron, host) {
  const { BrowserWindow } = electron;
  const bounds = host.getBounds();
  const margin = 40;
  const cover = new BrowserWindow({
    x: bounds.x - margin, y: bounds.y - margin, width: bounds.width + 2 * margin, height: bounds.height + 2 * margin,
    frame: false, alwaysOnTop: true, backgroundColor: '#000000', show: true,
  });
  return cover;
}

function applyState(electron, host, kind) {
  if (kind === 'minimized') host.minimize();
  if (kind === 'covered' || kind === 'parkingCovered') return cover(electron, host);
  if (kind === 'visible') host.focus();
  return null;
}

function hostState(host) {
  return { minimized: host.isMinimized(), visible: host.isVisible(), focused: host.isFocused() };
}

async function captureSeries(capture) {
  const series = {};
  let elapsed = 0;
  for (const delay of CAPTURE_DELAYS_MS) {
    await wait(delay - elapsed);
    elapsed = delay;
    series[`${delay}ms`] = await captureOnce(capture);
  }
  return series;
}

// Captura cruda de Electron, como `captureRaw` antes del arreglo; `screencast` la precede del screencast mínimo.
async function runRawCase(electron, name, kind, screencast) {
  const { WebContentsView, session } = electron;
  const host = createHost(electron, kind);
  const view = new WebContentsView({ webPreferences: { session: session.fromPartition(`capture-${name}`), sandbox: true } });
  host.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, ...SIZE });
  const coverWindow = applyState(electron, host, kind);
  await wait(STATE_SETTLE_MS);
  const state = hostState(host);
  await view.webContents.loadURL(PAGE_URL);
  if (screencast) {
    view.webContents.debugger.attach('1.3');
    await view.webContents.debugger.sendCommand('Page.startScreencast', KEEP_PAINTING_SCREENCAST);
  }
  const series = await captureSeries(() => view.webContents.capturePage(undefined, { stayHidden: true }));
  const cdpScreenshot = await captureByCdp(view.webContents);
  if (view.webContents.debugger.isAttached()) view.webContents.debugger.detach();
  view.webContents.close();
  coverWindow?.destroy();
  host.destroy();
  return { name, kind, screencast, state, series, cdpScreenshot };
}

// `Page.captureScreenshot` en la misma ventana, tras la serie de `capturePage`.
async function captureByCdp(contents) {
  const { nativeImage } = require('electron');
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  return captureOnce(async () => {
    const { data } = await contents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
    return nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
  });
}

// El código de Mage: `IsolatedBrowser.captureRaw` con las deps reales, sin carpeta de trabajo.
async function runMageCase(electron, name, kind) {
  const { IsolatedBrowser, electronBrowserDeps } = require(process.env.MAGE_CAPTURE_SPIKE_BUNDLE);
  const host = createHost(electron, kind);
  const browser = new IsolatedBrowser(require('node:crypto').randomUUID(), electronBrowserDeps);
  host.contentView.addChildView(browser.view);
  browser.view.setBounds({ x: 0, y: 0, ...SIZE });
  const coverWindow = applyState(electron, host, kind);
  await wait(STATE_SETTLE_MS);
  const state = hostState(host);
  await browser.view.webContents.loadURL(PAGE_URL);
  const series = await captureSeries(async () => (await browser.captureRaw()).image);
  await browser.close();
  coverWindow?.destroy();
  host.destroy();
  return { name, kind, screencast: 'captureRaw', state, series };
}

const RAW_CASES = [
  ['A', 'visible', false], ['B', 'minimized', false], ['C', 'covered', false], ['D', 'parking', false], ['D2', 'parkingCovered', false],
  ['E_B', 'minimized', true], ['E_C', 'covered', true], ['E_D', 'parking', true], ['E_D2', 'parkingCovered', true],
];
const MAGE_CASES = [['F_B', 'minimized'], ['F_C', 'covered'], ['F_D', 'parking'], ['F_D2', 'parkingCovered']];

const isOk = (result) => Object.values(result.series).every((value) => value.startsWith('bien'));

async function runElectronMode() {
  const electron = require('electron');
  electron.app.setPath('userData', path.join(process.env.MAGE_CAPTURE_SPIKE_TMP, 'profile'));
  // Cada caso cierra su ventana: sin este oyente Electron saldría al cerrar la primera.
  electron.app.on('window-all-closed', () => {});
  await electron.app.whenReady();
  const results = [];
  try {
    for (const [name, kind, screencast] of RAW_CASES) results.push(await runRawCase(electron, name, kind, screencast));
    for (const [name, kind] of MAGE_CASES) results.push(await runMageCase(electron, name, kind));
  } catch (error) {
    console.error(error.stack);
    electron.app.exit(1);
    return;
  }
  const mageOk = results.filter((r) => r.screencast === 'captureRaw').every(isOk);
  const out = { electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform, results, mageOk };
  const outPath = process.env.MAGE_CAPTURE_SPIKE_OUT;
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
  for (const r of results) {
    console.log(`${r.name.padEnd(5)} ${JSON.stringify(r.state)} serie=${JSON.stringify(r.series)} cdp=${r.cdpScreenshot ?? '-'}`);
  }
  electron.app.exit(mageOk ? 0 : 1);
}

if (process.versions.electron === undefined) {
  runNodeMode();
} else {
  runElectronMode();
}
