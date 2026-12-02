// Mide si el visor de PDF de Chromium carga dentro de un <iframe> cuyo origen es un esquema propio con privilegios
// (`mage-file:`), en una ventana como la de Mage (`sandbox` + `contextIsolation`), con la CSP de producción como
// cabecera, con y sin `webPreferences.plugins`, y con las cabeceras de respuesta que serviría el protocolo.
// También mide si `webRequest.onHeadersReceived` (donde Mage pone su CSP) se ejecuta sobre las respuestas del protocolo.
//
//   node spike/pdf-iframe-spike.cjs        (desde la raíz del repo)
//
// Salida: .verify-out/pdf-iframe-spike.json; código 0 si alguna variante pinta el visor.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SETTLE_MS = 6000;
const POLL_MS = 250;
const SCHEME = 'mage-file';
// Una extensión de Chromium que sirve el visor de PDF: su URL aparece como frame del iframe cuando carga.
const VIEWER_MARKERS = ['chrome-extension://', 'chrome-untrusted://pdf', 'chrome://pdf-viewer'];
// La CSP de producción de Mage con el esquema nuevo en img-src y frame-src.
const MAGE_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: mage-file:; frame-src mage-file:; connect-src 'self';";
const PROTOCOL_CSP = "default-src 'none'; style-src 'unsafe-inline'";

if (!process.versions.electron) {
  const { spawnSync } = require('node:child_process');
  const electron = require('electron');
  const run = spawnSync(electron, [__filename], { stdio: 'inherit' });
  process.exit(run.status ?? 1);
}

const { app, protocol, session, BrowserWindow, net } = require('electron');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

// PDF de una página, escrito a mano: sin tabla de referencias cruzadas válida, que Chromium reconstruye.
const MINIMAL_PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n' +
  '4 0 obj<</Length 44>>stream\nBT /F1 24 Tf 20 100 Td (Mage) Tj ET\nendstream endobj\n' +
  '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF\n';

// Una variante = con o sin `plugins`, con o sin cabeceras propias en la respuesta del protocolo, y qué hace la CSP de
// la app con las respuestas: `all` = las pisa todas (lo de hoy); `skipProtocolOnly` = deja las del esquema propio;
// `skip` = deja las del esquema propio y las de la extensión del visor (`chrome-extension:`).
const SKIPPED_SCHEMES = new Set([SCHEME, 'chrome-extension']);
const VARIANTS = [
  { name: 'sin plugins, CSP de la app sobre todo', plugins: false, route: 'csp', policy: 'all' },
  { name: 'sin plugins, la CSP de la app deja solo el esquema', plugins: false, route: 'csp', policy: 'skipProtocolOnly' },
  { name: 'sin plugins, la CSP de la app deja esquema y extensión', plugins: false, route: 'csp', policy: 'skip' },
  { name: 'con plugins, la CSP de la app deja esquema y extensión', plugins: true, route: 'csp', policy: 'skip' },
  { name: 'sin plugins, sin cabeceras propias, la CSP deja esquema y extensión', plugins: false, route: 'plain', policy: 'skip' },
];
const state = { policy: 'all' };
// Se ejecuta DENTRO del frame del visor: ¿están sus scripts cargados y el visor montado?
const VIEWER_PROBE = `(() => {
  const viewer = document.querySelector('pdf-viewer');
  return { viewerElement: viewer !== null, defined: customElements.get('pdf-viewer') !== undefined,
    shadowRoot: viewer !== null && viewer.shadowRoot !== null, embed: document.querySelector('embed') !== null,
    title: document.title, pages: viewer?.shadowRoot?.querySelector('viewer-toolbar')?.docLength ?? null };
})()`;

function frameUrls(contents) {
  return contents.mainFrame.framesInSubtree.map((frame) => frame.url);
}

function isViewerUrl(url) {
  return VIEWER_MARKERS.some((marker) => url.startsWith(marker));
}

async function measureVariant(variant, pagePath) {
  state.policy = variant.policy;
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, plugins: variant.plugins },
  });
  const contents = window.webContents;
  const events = [];
  contents.on('did-frame-finish-load', (_e, isMainFrame, processId, routingId) => {
    events.push({ isMainFrame, processId, routingId });
  });
  contents.on('console-message', (event) => events.push({ console: event.message }));
  contents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    events.push({ failLoad: { code, description, url, isMainFrame } });
  });
  // Que el iframe falle no debe tumbar la medición: se anota y se sigue mirando los frames.
  await contents.loadFile(pagePath, { query: { route: variant.route } }).catch((error) => {
    events.push({ loadFileError: String(error.code ?? error) });
  });
  let viewerFrame = null;
  const deadline = Date.now() + SETTLE_MS;
  while (Date.now() < deadline && viewerFrame === null) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    viewerFrame = frameUrls(contents).find(isViewerUrl) ?? null;
  }
  // Un frame con la URL del visor no demuestra nada si la CSP le bloquea sus scripts: se espera y se mira DENTRO.
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS / 3));
  const viewerWebFrame = contents.mainFrame.framesInSubtree.find((frame) => isViewerUrl(frame.url));
  const probe = viewerWebFrame === undefined ? null : await viewerWebFrame.executeJavaScript(VIEWER_PROBE);
  const violations = events.filter((event) => typeof event.console === 'string' && event.console.includes('Content Security Policy'));
  const result = {
    variant: variant.name,
    viewerFrame,
    probe,
    viewerRendered: probe !== null && probe.defined && probe.shadowRoot,
    cspViolations: violations.length,
    firstViolation: violations[0]?.console ?? null,
    frames: frameUrls(contents),
    iframeLoadFired: await contents.executeJavaScript('window.__iframeLoaded === true'),
    failures: events.filter((event) => event.failLoad !== undefined || event.loadFileError !== undefined),
  };
  window.destroy();
  return result;
}

async function main() {
  // Entre variante y variante no queda ventana: sin este oyente Electron cierra la app en silencio.
  app.on('window-all-closed', () => {});
  await app.whenReady();
  // Ruta larga (no 8.3): Chromium rechaza cargar `file://` con la forma corta de Windows.
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mage-pdf-spike-')));
  const pagePath = path.join(base, 'page.html');
  const pdfPath = path.join(base, 'doc.pdf');
  fs.writeFileSync(pdfPath, MINIMAL_PDF, 'latin1');
  // La CSP de producción prohíbe los scripts en línea: el de la página va en un fichero aparte, como en la app.
  fs.writeFileSync(
    pagePath,
    '<!doctype html><title>spike</title><iframe id="f" style="width:700px;height:500px"></iframe><script src="page.js"></script>',
  );
  fs.writeFileSync(
    path.join(base, 'page.js'),
    `const frame = document.getElementById('f');
frame.addEventListener('load', () => { window.__iframeLoaded = true; });
frame.src = 'mage-file://v/' + new URLSearchParams(location.search).get('route');`,
  );

  const headersSeen = new Set();
  session.defaultSession.protocol.handle(SCHEME, async (request) => {
    const route = new URL(request.url).pathname.slice(1);
    const headers = {
      'Content-Type': 'application/pdf',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    };
    if (route === 'csp') headers['Content-Security-Policy'] = PROTOCOL_CSP;
    const response = await net.fetch(pathToFileURL(pdfPath).href, { bypassCustomProtocolHandlers: true });
    return new Response(response.body, { status: 200, headers });
  });
  // Lo que hace Mage: su CSP sobre las respuestas de la sesión por defecto. Con `skip` se salta las del esquema propio.
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const scheme = details.url.split(':')[0];
    headersSeen.add(scheme);
    if (state.policy === 'skip' && SKIPPED_SCHEMES.has(scheme)) return callback({});
    if (state.policy === 'skipProtocolOnly' && scheme === SCHEME) return callback({});
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [MAGE_POLICY] } });
  });

  const results = [];
  for (const variant of VARIANTS) results.push(await measureVariant(variant, pagePath));
  const summary = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    // Esquemas cuyas respuestas pasan por `onHeadersReceived` (si sale `mage-file`, la CSP de la app los alcanza).
    onHeadersReceivedSchemes: [...headersSeen],
    results,
  };
  const out = path.join(process.cwd(), '.verify-out', 'pdf-iframe-spike.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  fs.rmSync(base, { recursive: true, force: true });
  app.exit(results.some((entry) => entry.viewerRendered) ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  app.exit(1);
});
