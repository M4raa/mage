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
//   node scripts/update-test.mjs launch [--exe=<ruta>]  # abre la app de prueba instalada con un perfil de usuario
//                                                       # temporal y espera a que se cierre para borrarlo
//   node scripts/update-test.mjs drive <accion> [...]   # maneja por CDP (puerto 9275) la app de prueba ya arrancada
// Pasos:
//   1. Instalar un `from` (doble clic, o `/S` en silencio; un instalador asistido admite `/D=<carpeta>`).
//   2. Con `serve` en marcha, `launch` (en otra consola: no vuelve hasta que la app se cierra). A los ~20 s descarga la
//      siguiente: el dialogo propio sale en la ventana enfocada y la barra de estado la da por lista.
//   3. «Reiniciar ahora» (o `drive install-update`): se instala la version nueva. La app de prueba NO vuelve sola (la
//      plantilla la relanzaria con explorer.exe y el entorno REAL, medido): `launch` ve la version nueva instalada, la
//      vuelve a abrir con el mismo perfil temporal y comprueba su version por CDP. Que la Mage real vuelve sola se mide
//      con la Mage real, no aqui.
//   4. Desinstalar con «Uninstall MageUpdateTest.exe /S» de su carpeta (cierra la app); `launch` borra entonces el perfil
//      y comprueba que en el perfil real no queda nada de la prueba.
// Nunca publica: `--publish never` y sin GH_TOKEN.
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installerWithoutRelaunch, pathsOutside, realProfileLeftovers, testProfileEnv } from './lib/updateTestProfile.mjs';
import { appVersionFromFileVersion, nextPatchVersion } from './lib/updateTestVersion.mjs';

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
  '-c.nsis.runAfterFinish=false',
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
  const extra = [`-c.extraMetadata.version=${nextVersion}`, `-c.releaseInfo.releaseNotesFile=${notesFile}`, `-c.nsis.include=${writeInstallerWithoutRelaunch()}`];
  buildInstaller({ config, outDir: path.join(outRoot, 'to'), extra });
  console.log(`[update-test] listo: from ${packageVersion(repoRoot)} y to ${nextVersion}; instala un from y luego «serve»`);
}

// Solo el `to`, que es el que instala la actualizacion: sin esto, `--force-run` relanza la app con el entorno real.
function writeInstallerWithoutRelaunch() {
  const file = path.join(outRoot, 'installer.update-test.nsh');
  writeFileSync(file, installerWithoutRelaunch(readFileSync(path.join(repoRoot, 'resources', 'brand', 'installer.nsh'), 'utf-8')), 'utf-8');
  return file;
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
// La app la abre `launch` con `--remote-debugging-port=9275`; cada accion se conecta,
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
  // Las carpetas de las cuentas que ve la app (con `launch`, todas dentro del perfil temporal).
  accounts: async (page) => {
    await waitForWorkbench(page);
    return { accounts: await accountDirs(page) };
  },
};

async function accountDirs(page) {
  return page.evaluate(async () => (await window.mage.listAccounts()).map((account) => account.configDir));
}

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

// --- launch: la app de prueba con un perfil de usuario temporal ---------------------------------------------------
// La app de prueba no debe ver las cuentas reales (lanzaria sus sondeos de modelos): se abre con HOME, USERPROFILE,
// APPDATA y LOCALAPPDATA en una carpeta temporal, creada aqui y borrada cuando ya no queda ningun proceso de la prueba.

const APP_EXE = 'MageUpdateTest.exe';
const PROFILE_QUIET_MS = 15_000;
const PROCESS_POLL_MS = 2_000;

// El de un clic instala en la carpeta del `name` del paquete y el asistido en la del `productName`.
function installedExe(explicit) {
  if (explicit !== undefined) return explicit;
  const programs = path.join(process.env.LOCALAPPDATA ?? '', 'Programs');
  const found = ['mage-update-test', 'MageUpdateTest'].map((dir) => path.join(programs, dir, APP_EXE)).find((file) => existsSync(file));
  if (found === undefined) throw new Error(`La app de prueba no esta instalada en ${programs}: instala un «from» o pasa --exe=<ruta>`);
  return found;
}

function createProfile() {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'mage-update-test-profile-')));
  const env = testProfileEnv(withoutGhToken(), dir);
  mkdirSync(env.APPDATA, { recursive: true });
  mkdirSync(env.LOCALAPPDATA, { recursive: true });
  return { dir, env };
}

// Lo que da `os.homedir()` dentro del ejecutable empaquetado con ese entorno (el fuse runAsNode esta encendido).
function packagedHomedir(exe, env) {
  const result = spawnSync(exe, ['-e', 'process.stdout.write(require("os").homedir())'], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${exe} como node termino con ${result.status}: ${result.stderr}`);
  return result.stdout;
}

// Procesos vivos de la prueba: la app (desde su carpeta) y el instalador de la actualizacion (que el actualizador deja
// dentro del perfil temporal).
function liveTestProcesses(roots) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.ExecutablePath }'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`No se pudo listar los procesos: ${result.stderr}`);
  const paths = result.stdout.split(/\r?\n/).filter((line) => line.trim() !== '');
  return paths.filter((file) => roots.some((root) => pathsOutside([file], root).length === 0));
}

// Hasta que pasan PROFILE_QUIET_MS seguidos sin ningun proceso: al actualizar hay un relevo entre la app, el instalador
// y la app relanzada.
async function waitUntilClosed(roots) {
  let quietSince = null;
  for (;;) {
    const alive = liveTestProcesses(roots).length > 0;
    if (alive) quietSince = null;
    else quietSince ??= Date.now();
    if (quietSince !== null && Date.now() - quietSince >= PROFILE_QUIET_MS) return;
    await new Promise((resolve) => setTimeout(resolve, PROCESS_POLL_MS));
  }
}

// Las cuentas y la version que ve la app recien abierta.
async function appSnapshot(profileDir) {
  const { browser, page } = await connectApp();
  try {
    await waitForWorkbench(page);
    const accounts = await accountDirs(page);
    const version = await page.evaluate(async () => (await window.mage.getAbout()).versions.app);
    return { version, accounts, outside: pathsOutside(accounts, profileDir) };
  } finally {
    await browser.close();
  }
}

function openApp(exe, profile) {
  spawn(exe, [`--remote-debugging-port=${CDP_PORT}`], { env: profile.env, detached: true, stdio: 'ignore' }).unref();
}

// La version del ejecutable instalado (null si ya no esta: desinstalado).
function installedVersion(exe) {
  if (!existsSync(exe)) return null;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Item -LiteralPath $env:MAGE_UPDATE_TEST_EXE).VersionInfo.ProductVersion'], { env: { ...process.env, MAGE_UPDATE_TEST_EXE: exe }, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`No se pudo leer la version de ${exe}: ${result.stderr}`);
  return appVersionFromFileVersion(result.stdout.trim());
}

// Los fallos no cortan la espera: el perfil temporal solo se borra con la app cerrada.
function snapshotFailures(snapshot, expectedVersion) {
  console.log(JSON.stringify(snapshot));
  const failures = [];
  if (snapshot.outside.length > 0) failures.push(`La app de prueba ve cuentas fuera del perfil temporal: ${JSON.stringify(snapshot.outside)}`);
  if (expectedVersion !== undefined && snapshot.version !== expectedVersion) failures.push(`La app reabierta dice ${snapshot.version} y la instalada es ${expectedVersion}`);
  return failures;
}

// Abre la app y, cada vez que se cierra con una version nueva instalada (la actualizacion), la vuelve a abrir con el
// mismo perfil y comprueba esa version. Acaba cuando se cierra sin cambio de version o desinstalada.
async function runWithProfile(exe, profile) {
  openApp(exe, profile);
  let snapshot = await appSnapshot(profile.dir);
  const failures = snapshotFailures(snapshot);
  for (;;) {
    await waitUntilClosed([path.dirname(exe), profile.dir]);
    const version = installedVersion(exe);
    if (version === null || version === snapshot.version) return failures;
    console.log(`[update-test] instalada la ${version}: se reabre con el perfil temporal`);
    openApp(exe, profile);
    snapshot = await appSnapshot(profile.dir);
    failures.push(...snapshotFailures(snapshot, version));
  }
}

// En el perfil real solo puede quedar lo que deja el instalador `from` (y se borra); cualquier otra cosa la escribio la
// app con el entorno real y se deja para mirarla.
function checkRealProfile() {
  const { remove, unexpected } = realProfileLeftovers(process.env, (dir) => (existsSync(dir) ? readdirSync(dir) : null));
  if (unexpected.length > 0) throw new Error(`La prueba dejo esto en el perfil real: ${JSON.stringify(unexpected)}`);
  for (const dir of remove) rmSync(dir, { recursive: true, force: true });
  console.log(`[update-test] perfil real limpio${remove.length > 0 ? ` (borrado lo del instalador from: ${remove.join(', ')})` : ''}`);
}

async function launch(args) {
  const exe = installedExe(args.find((arg) => arg.startsWith('--exe='))?.slice('--exe='.length));
  const profile = createProfile();
  let failures;
  try {
    const homedir = packagedHomedir(exe, profile.env);
    if (path.resolve(homedir).toLowerCase() !== profile.dir.toLowerCase()) throw new Error(`os.homedir() de la app empaquetada no respeta USERPROFILE: ${homedir} (perfil ${profile.dir})`);
    console.log(JSON.stringify({ profile: profile.dir, homedir }));
    failures = await runWithProfile(exe, profile);
  } finally {
    rmSync(profile.dir, { recursive: true, force: true, maxRetries: 5 });
    console.log(`[update-test] perfil temporal borrado: ${profile.dir}`);
  }
  checkRealProfile();
  if (failures.length > 0) throw new Error(failures.join('\n'));
}

const command = process.argv[2];
if (command === 'build') build();
else if (command === 'build-from') buildFrom(process.argv[3]);
else if (command === 'serve') serve();
else if (command === 'launch') await launch(process.argv.slice(3));
else if (command === 'drive') await drive(process.argv[3], process.argv.slice(4));
else throw new Error(`Uso: node scripts/update-test.mjs build|build-from <arbol>|serve|launch [--exe=<ruta>]|drive <accion> (recibido: ${JSON.stringify(command)})`);
