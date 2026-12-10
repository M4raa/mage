// Prueba de la actualizacion de punta a punta SIN publicar nada: la version del paquete y la siguiente (parche + 1)
// construidas en local, y un servidor `generic` en 127.0.0.1 que sirve la segunda.
//
// POR QUE: el dialogo de «lista para instalar» y la forma de instalar (silenciosa o no) los decide el codigo de la
// version INSTALADA; esto mide el salto antes de publicarlo, tambien desde un instalador de una version anterior.
//
// POR QUE OTRA APP: las builds llevan otro appId, otro productName, otro `name` y otro nombre de acceso directo, asi
// que se instalan en su propia carpeta (%LOCALAPPDATA%\Programs\MageUpdateTest), con su propia entrada de
// «Aplicaciones», sus propios accesos (MageUpdateTest.lnk) y su propio userData (%APPDATA%\MageUpdateTest). La Mage
// instalada de verdad, sus accesos, sus ajustes y su updater no se tocan: instalar la version falsa encima de la real
// la dejaria apuntando a este servidor para siempre.
//
// Uso (Windows, desde la raiz del repo):
//   node scripts/update-test.mjs build                  # `pnpm run build` + from (version del paquete) y to (siguiente)
//   node scripts/update-test.mjs build-from <arbol>     # solo el instalador from de OTRO arbol (p. ej. un worktree del
//                                                       # tag v0.1.9) en release/update-test/from-<su version>
//   node scripts/update-test.mjs serve                  # sirve release/update-test/to en http://127.0.0.1:8765/
//   node scripts/update-test.mjs drive <accion> [...]   # maneja por CDP (puerto 9275) la app de prueba ya arrancada
// Pasos:
//   1. Instalar un `from` (doble clic, o `/S` en silencio; un instalador asistido admite `/D=<carpeta>`).
//   2. Con `serve` en marcha, abrir MageUpdateTest (con `--remote-debugging-port=9275` para `drive`). A los ~20 s
//      descarga la siguiente: el dialogo propio sale en la ventana enfocada y la barra de estado la da por lista.
//   3. «Reiniciar ahora» (o `drive install-update`): se instala y Mage vuelve sola en la version nueva.
//   4. Desinstalar con «Uninstall MageUpdateTest.exe /S» de su carpeta y borrar %APPDATA%\MageUpdateTest.
// Nunca publica: `--publish never` y sin GH_TOKEN.
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextPatchVersion } from './lib/updateTestVersion.mjs';

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const outRoot = path.join(repoRoot, 'release', 'update-test');
const PORT = 8765;
const CDP_PORT = 9275;
const FAKE_NOTES = [
  '### Añadido',
  '- Versión **falsa** de la prueba local de actualización (`scripts/update-test.mjs`).',
  '- Si lees esto en el diálogo de Mage, las notas llegan desde `latest.yml`.',
  '',
  '### Corregido',
  '- Nada: no se publica nunca.',
].join('\n');

// Lo que separa esta app de la Mage de verdad (ver cabecera).
const ISOLATION = [
  '-c.appId=com.m4raa.mage.updatetest',
  '-c.productName=MageUpdateTest',
  '-c.extraMetadata.name=mage-update-test',
  '-c.extraMetadata.productName=MageUpdateTest',
  '-c.nsis.shortcutName=MageUpdateTest',
];

// El `publish` de GitHub no se puede pisar con -c (electron-builder FUSIONA el objeto y el `owner`/`repo`
// que quedan no valen para `generic`): se escribe una copia de electron-builder.yml con ese bloque
// cambiado. Las rutas del yml son relativas al proyecto, no al fichero, asi que la copia vale tal cual.
function writeConfig(sourceRoot, name) {
  const original = readFileSync(path.join(sourceRoot, 'electron-builder.yml'), 'utf-8').replace(/\r\n/g, '\n');
  const block = /^publish:\n(?:[ ]{2}.*\n)+/m;
  if (!block.test(original)) throw new Error(`${sourceRoot}: electron-builder.yml no tiene el bloque \`publish:\` esperado`);
  mkdirSync(outRoot, { recursive: true });
  const file = path.join(outRoot, `electron-builder.${name}.yml`);
  writeFileSync(file, original.replace(block, `publish:\n  provider: generic\n  url: http://127.0.0.1:${PORT}/\n`), 'utf-8');
  return file;
}

function run(command, args, cwd = repoRoot) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: true, env: withoutGhToken() });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} termino con ${result.status}`);
}

function packageVersion(root) {
  return JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf-8')).version;
}

// Por si acaso: sin token, electron-builder no puede publicar aunque se lo pidiera algo.
function withoutGhToken() {
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  return env;
}

function buildInstaller({ config, outDir, extra = [], cwd = repoRoot }) {
  const args = ['--config', config, '--win', 'nsis', '--x64', '--publish', 'never', ...ISOLATION, `-c.directories.output=${outDir}`];
  run('pnpm', ['exec', 'electron-builder', ...args, ...extra], cwd);
}

function build() {
  run('pnpm', ['run', 'build']);
  const nextVersion = nextPatchVersion(packageVersion(repoRoot));
  const config = writeConfig(repoRoot, 'update-test');
  const notesFile = path.join(outRoot, `NOTES-${nextVersion}.md`);
  writeFileSync(notesFile, `${FAKE_NOTES}\n`, 'utf-8');
  buildInstaller({ config, outDir: path.join(outRoot, 'from') });
  buildInstaller({ config, outDir: path.join(outRoot, 'to'), extra: [`-c.extraMetadata.version=${nextVersion}`, `-c.releaseInfo.releaseNotesFile=${notesFile}`] });
  console.log(`[update-test] listo: from ${packageVersion(repoRoot)} y to ${nextVersion}; instala un from y luego «serve»`);
}

// El instalador `from` de otro arbol (con sus dependencias ya instaladas), con el mismo aislamiento, en su propia
// carpeta para no pisar el `from` de `build`.
function buildFrom(tree) {
  if (tree === undefined || !existsSync(path.join(tree, 'electron-builder.yml'))) throw new Error(`build-from necesita la carpeta de un arbol de Mage (recibido: ${JSON.stringify(tree)})`);
  // La ruta larga: con una corta 8.3 (C:\Users\NOMBRE~1\...) lingui no reconoce sus catalogos y el build falla.
  const root = realpathSync.native(path.resolve(tree));
  const version = packageVersion(root);
  run('pnpm', ['run', 'build'], root);
  const config = writeConfig(root, `from-${version}`);
  const outDir = path.join(outRoot, `from-${version}`);
  buildInstaller({ config, outDir, cwd: root });
  console.log(`[update-test] listo: ${outDir}`);
}

// Servidor estatico minimo de la carpeta `to` (latest.yml, el .exe y su .blockmap). Solo GET, solo
// ficheros de esa carpeta: nada de rutas con `..`.
function serve() {
  const root = path.join(outRoot, 'to');
  if (!existsSync(path.join(root, 'latest.yml'))) throw new Error(`No hay ${path.join(root, 'latest.yml')}: ejecuta «build» antes`);
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '');
    const file = path.join(root, name);
    const inside = path.relative(root, file);
    if (req.method !== 'GET' || name === '' || inside.startsWith('..') || !existsSync(file) || !statSync(file).isFile()) {
      console.log(`[update-test] 404 ${req.method} ${req.url}`);
      res.writeHead(404).end();
      return;
    }
    console.log(`[update-test] 200 ${req.url}`);
    res.writeHead(200, { 'Content-Length': statSync(file).size });
    createReadStream(file).pipe(res);
  });
  server.listen(PORT, '127.0.0.1', () => {
    const version = /^version:\s*(\S+)/m.exec(readFileSync(path.join(root, 'latest.yml'), 'utf-8'))?.[1];
    console.log(`[update-test] sirviendo ${version} en http://127.0.0.1:${PORT}/ (Ctrl+C para parar)`);
  });
}

// --- drive: la app de prueba instalada, por CDP ------------------------------------------------------------------
// La app se arranca a mano (o la relanza el instalador) con `--remote-debugging-port=9275`; cada accion se conecta,
// hace lo suyo con `window.mage` o el DOM, escribe un JSON por stdout y se desconecta sin cerrar la app.

const DRIVE_WAIT_MS = 180_000;
const DRIVE_POLL_MS = 1_000;

async function connectApp() {
  const { chromium } = await import('playwright-core');
  const deadline = Date.now() + DRIVE_WAIT_MS;
  for (;;) {
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`);
      const page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => /index\.html/.test(candidate.url()));
      if (page !== undefined) return { browser, page };
      await browser.close();
    } catch (err) {
      if (Date.now() > deadline) throw new Error(`Sin la app de prueba en el puerto ${CDP_PORT}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (Date.now() > deadline) throw new Error(`La app de prueba no tiene la ventana principal en el puerto ${CDP_PORT}`);
    await new Promise((resolve) => setTimeout(resolve, DRIVE_POLL_MS));
  }
}

async function waitFor(check, what) {
  const deadline = Date.now() + DRIVE_WAIT_MS;
  for (;;) {
    const value = await check();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`Se acabo el plazo esperando ${what}`);
    await new Promise((resolve) => setTimeout(resolve, DRIVE_POLL_MS));
  }
}

// La marca que pone App.tsx al montar el workbench, y un respiro para que la bienvenida decida si sale (los ajustes
// reales llegan por IPC justo después).
const WORKBENCH_MOUNTED_MARK = 'mage:workbench-mounted';
const WELCOME_SETTLE_MS = 3_000;

async function waitForWorkbench(page) {
  await page.waitForFunction((mark) => window.mage !== undefined && performance.getEntriesByName(mark).length > 0, WORKBENCH_MOUNTED_MARK, { timeout: DRIVE_WAIT_MS });
  await page.waitForTimeout(WELCOME_SETTLE_MS);
}

const DRIVE_ACTIONS = {
  // Version, si se ve la bienvenida y el estado del actualizador.
  state: async (page) => {
    await waitForWorkbench(page);
    return page.evaluate(async () => ({ about: await window.mage.getAbout(), welcome: document.querySelectorAll('[data-welcome]').length, update: await window.mage.getUpdateState() }));
  },
  // Da la bienvenida (o el asistente de una version anterior) por completada, como si el usuario la hubiera hecho.
  // Tras montar el workbench: antes, el renderer aún puede guardar sus ajustes recién leídos encima (medido).
  'complete-onboarding': async (page) => {
    await waitForWorkbench(page);
    return page.evaluate(async () => {
      const settings = await window.mage.loadSettings();
      await window.mage.saveSettings({ ...settings, onboardingCompletedVersion: 1 });
      return { onboardingCompletedVersion: (await window.mage.loadSettings()).onboardingCompletedVersion };
    });
  },
  'wait-ready': async (page) => waitFor(() => page.evaluate(async () => {
    const state = await window.mage.getUpdateState();
    return state.kind === 'ready' ? state : null;
  }), 'la actualizacion descargada'),
  'install-update': async (page) => {
    await page.evaluate(() => {
      void window.mage.installUpdate();
    });
    return { requested: true };
  },
  // Recorre la bienvenida con las opciones pedidas (`path=1 desktopShortcut=0 openAtLogin=1`) y captura cada paso.
  welcome: async (page, args) => driveWelcome(page, args),
  'login-off': async (page) => page.evaluate(() => window.mage.applyInstallOptions([{ id: 'openAtLogin', enable: false }])),
};

async function driveWelcome(page, args) {
  const shots = args.find((arg) => arg.startsWith('--shots='))?.slice('--shots='.length) ?? null;
  const wanted = Object.fromEntries(args.filter((arg) => /^\w+=[01]$/.test(arg)).map((arg) => [arg.split('=')[0], arg.endsWith('=1')]));
  const layer = page.locator('[data-welcome="full"]');
  await layer.waitFor({ state: 'visible', timeout: DRIVE_WAIT_MS });
  const shot = async (name) => {
    if (shots !== null) await page.screenshot({ path: path.join(shots, `${name}.png`) });
  };
  const next = async (step) => {
    await layer.locator('[data-welcome-action="next"]:not([aria-disabled="true"])').click({ timeout: DRIVE_WAIT_MS });
    await page.locator(`[data-welcome-step="${step}"]`).waitFor({ state: 'visible', timeout: DRIVE_WAIT_MS });
  };
  await shot('1-bienvenida');
  await next('options');
  await page.locator('[data-welcome-folder]').waitFor({ state: 'visible' });
  const offered = await page.$$eval('[data-welcome-option]', (rows) => rows.map((row) => ({ id: row.getAttribute('data-welcome-option'), checked: row.querySelector('input')?.checked ?? null })));
  for (const option of offered) {
    if (option.id in wanted && wanted[option.id] !== option.checked) await page.locator(`[data-welcome-option="${option.id}"] input`).click();
  }
  const folder = (await page.locator('[data-welcome-folder]').textContent())?.trim() ?? null;
  await shot('2-opciones');
  await next('agents');
  await shot('3-tus-ias');
  await next('preparing');
  await layer.locator('[data-welcome-action="next"]:not([aria-disabled="true"])').waitFor({ timeout: DRIVE_WAIT_MS });
  const tasks = await page.$$eval('[data-welcome-task]', (rows) => rows.map((row) => ({ id: row.getAttribute('data-welcome-task'), state: row.getAttribute('data-welcome-task-state'), text: row.textContent?.trim() })));
  await shot('4-preparando');
  await next('done');
  const terminal = await page.locator('[data-welcome-summary="terminal"]').count();
  await shot('5-listo');
  await layer.locator('[data-welcome-action="open"]').click();
  await page.locator('[data-welcome]').waitFor({ state: 'detached', timeout: DRIVE_WAIT_MS });
  return { folder, offered, wanted, tasks, terminal };
}

async function drive(action, args) {
  const handler = DRIVE_ACTIONS[action];
  if (handler === undefined) throw new Error(`Accion de drive desconocida: ${JSON.stringify(action)} (hay: ${Object.keys(DRIVE_ACTIONS).join(', ')})`);
  const { browser, page } = await connectApp();
  try {
    console.log(JSON.stringify(await handler(page, args)));
  } finally {
    await browser.close();
  }
}

const command = process.argv[2];
if (command === 'build') build();
else if (command === 'build-from') buildFrom(process.argv[3]);
else if (command === 'serve') serve();
else if (command === 'drive') await drive(process.argv[3], process.argv.slice(4));
else throw new Error(`Uso: node scripts/update-test.mjs build|build-from <arbol>|serve|drive <accion> (recibido: ${JSON.stringify(command)})`);
