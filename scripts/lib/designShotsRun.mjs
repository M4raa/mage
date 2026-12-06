// Ejecución de `verify:gui --design-shots`: lleva la app (ya arrancada, con el perfil aislado) a cada pantalla y guarda
// su PNG. Los datos y el orden viven en `designShots.mjs`. Una captura que falla NO para la tanda: se anota y sigue.
import fs from 'node:fs';
import path from 'node:path';
import { localUserLeaks } from './redactUserData.mjs';
import {
  DESIGN_ACCOUNTS, DESIGN_CODEX, DESIGN_CONTEXT_USAGE, DESIGN_SESSION_IDS, DESIGN_SHOT_NAMES, DESIGN_VIEWPORT, PINNED_SESSIONS, artifactListing, designExecutionOrder, designShotFileName,
  browserConversationBlocks, designHomeLabel, longConversationBlocks, productionBrandIssue, secondConversationBlocks, seedPlanFile, sidebarRows, startDesignPageServer, taskDrafts, toolsConversationBlocks, usageHistory, writeContextTranscript,
} from './designShots.mjs';

const SETTLE_MS = 400;
const WAIT_MS = 15_000;
const PROMPT_TYPE_DELAY_MS = 25;
const MODAL = '[role="dialog"][aria-modal="true"]';

const DESIGN_RUNTIME_PROVIDER = Object.freeze({ id: 'custom:ollama-local', label: 'Ollama local' });
const evalIn = (page, fn, arg) => page.evaluate(fn, arg);
const settle = (page, ms = SETTLE_MS) => page.waitForTimeout(ms);

// --- Preparación ---------------------------------------------------------------------------------

// Cuentas por su papel: la principal («Personal»), la de trabajo y la de Codex, que se inyecta en el store (el sondeo
// real de Codex lanzaría su CLI, y esta tanda no lanza ninguno).
async function prepareAccounts(page, home) {
  const ids = await evalIn(page, ({ work, codex, homeDir, aliases }) => {
    const s = window.__mageDev.store.getState();
    const claude = s.accounts.filter((a) => a.providerId === 'claude');
    const personal = claude.find((a) => a.isMain);
    const trabajo = claude.find((a) => a.id.includes(work));
    if (personal === undefined || trabajo === undefined) return null;
    s.renameAccount(personal.id, aliases.personal);
    s.renameAccount(trabajo.id, aliases.work);
    const codexId = `${homeDir}/${codex.dir}`;
    window.__mageDev.store.setState((state) => ({ accounts: [...state.accounts.filter((a) => a.id !== codexId), { ...state.accounts[0], id: codexId, providerId: 'codex', provider: 'Codex', alias: codex.alias, baseAlias: codex.alias, monogram: 'C', email: codex.email, isMain: false, apiBilled: false, usage: { fiveHour: { pct: 9, label: '3 h' }, weekly: { pct: 18, label: '4 d' } } }] }));
    return { personal: personal.id, work: trabajo.id, codex: codexId };
  }, { work: DESIGN_ACCOUNTS.work.dir, codex: DESIGN_CODEX, homeDir: home.replace(/\\/g, '/'), aliases: { personal: DESIGN_ACCOUNTS.personal.alias, work: DESIGN_ACCOUNTS.work.alias } });
  if (ids === null) throw new Error('El HOME de prueba no descubrió las dos cuentas de Claude (Personal y Trabajo)');
  return ids;
}

// Consumo de la barra de estado y del popover: la red del uso está cerrada en la tanda, así que se siembra.
function seedUsage(page, ids) {
  return evalIn(page, ({ personal, work }) => {
    const window5h = (pct, hours) => ({ utilization: pct, resetsAt: Date.now() + hours * 3_600_000 });
    // La barra de estado lee `account.usage` ({pct, label}); el resto de pantallas, `usageByAccount`.
    const shown = { [personal]: { fiveHour: { pct: 38, label: '2 h 30 min' }, weekly: { pct: 57, label: '2 d 22 h' } }, [work]: { fiveHour: { pct: 12, label: '4 h' }, weekly: { pct: 24, label: '5 d' } } };
    window.__mageDev.store.setState((s) => ({
      refreshUsage: async () => undefined,
      accounts: s.accounts.map((a) => (shown[a.id] === undefined ? a : { ...a, usage: shown[a.id] })),
      usageByAccount: { ...s.usageByAccount,
        [personal]: { fiveHour: window5h(38, 2.5), sevenDay: window5h(57, 70), limits: [], apiCreditsMinor: null, fetchedAt: Date.now() },
        [work]: { fiveHour: window5h(12, 4), sevenDay: window5h(24, 120), limits: [], apiCreditsMinor: null, fetchedAt: Date.now() } },
    }));
  }, ids);
}

// El historial del lateral: filas de los tres proyectos, dos fijadas y dos sin proyecto (en la carpeta temporal).
async function seedSidebar(page, ids, projects) {
  const scratch = await evalIn(page, () => { const s = window.__mageDev.store.getState(); return s.scratchRoots[0] ?? s.scratchDir ?? ''; });
  const rows = sidebarRows({ accountIds: [ids.personal, ids.work], projects, scratchDir: scratch, nowMs: Date.now() });
  await evalIn(page, ({ list, pinned }) => window.__mageDev.store.setState((s) => ({
    loadConversationHistory: async () => undefined, allConversationHistory: list, settings: { ...s.settings, pinnedConversations: pinned, archivedConversations: [] },
  })), { list: rows, pinned: PINNED_SESSIONS });
}

async function openTab(page, { accountId, cwd, title }) {
  return evalIn(page, async (params) => {
    const s = window.__mageDev.store.getState();
    await s.newTab({ accountId: params.accountId, cwd: params.cwd, model: 'sonnet', provider: 'claude', title: params.title, privacy: 'shared' });
    return window.__mageDev.store.getState().activeTabId;
  }, { accountId, cwd, title });
}

const setBlocks = (page, tabId, blocks) => evalIn(page, ({ id, list }) => window.__mageDev.store.setState((s) => ({ blocksByChat: { ...s.blocksByChat, [id]: list } })), { id: tabId, list: blocks });
const activate = (page, tabId) => evalIn(page, (id) => window.__mageDev.store.getState().setActiveTab(id), tabId);

// Las tres conversaciones de la tanda: tienda-web (respuesta larga), api-pagos (herramientas) y docs-internas.
async function prepareTabs(page, ids, projects) {
  const spec = {
    long: { accountId: ids.personal, cwd: projects['tienda-web'], title: 'Descuento en el carrito', blocks: longConversationBlocks() },
    tools: { accountId: ids.work, cwd: projects['api-pagos'], title: 'Reintentos del webhook', blocks: toolsConversationBlocks(projects['api-pagos']) },
    docs: { accountId: ids.personal, cwd: projects['docs-internas'], title: 'Guía de incorporación', blocks: secondConversationBlocks() },
  };
  seedPlanFile(projects['api-pagos']);
  const tabs = {};
  for (const [key, tab] of Object.entries(spec)) {
    tabs[key] = await openTab(page, tab);
    writeContextTranscript({ accountDir: tab.accountId, cwd: tab.cwd, sessionId: DESIGN_SESSION_IDS[key], nowMs: Date.now() });
    await seedTabContext(page, { tabId: tabs[key], sessionId: DESIGN_SESSION_IDS[key] });
    // La app hidrata el chat desde esa transcripción al leerla: se espera a que acabe y SOLO ENTONCES se pone el chat de la tanda.
    await activate(page, tabs[key]);
    await waitTranscriptHydrated(page, tabs[key]);
    await setBlocks(page, tabs[key], tab.blocks);
  }
  await activate(page, tabs.long);
  return tabs;
}

function waitTranscriptHydrated(page, tabId) {
  return page.waitForFunction((id) => {
    const dev = window.__mageDev;
    return dev.transcriptStoreFor(id).getState().isFinal;
  }, tabId, { timeout: WAIT_MS });
}

// Ocupación de la ventana (la del CLI) y la sesión a reanudar de cada pestaña: así el panel «Contexto» sale lleno, con su
// transcripción real en disco, sin arrancar el CLI (la sesión es perezosa: no hay proceso hasta el primer mensaje).
const seedTabContext = (page, { tabId, sessionId }) => evalIn(page, ({ id, session, usage }) => window.__mageDev.store.setState((s) => ({
  contextUsageByChat: { ...s.contextUsageByChat, [id]: usage },
  tabs: s.tabs.map((t) => (t.id === id ? { ...t, resumeSessionId: session } : t)),
})), { id: tabId, session: sessionId, usage: DESIGN_CONTEXT_USAGE });

async function prepareDesign(page, { home, projects }) {
  await page.setViewportSize(DESIGN_VIEWPORT);
  await page.locator('[role="toolbar"]').first().waitFor({ state: 'attached', timeout: WAIT_MS });
  const ids = await prepareAccounts(page, home);
  await seedUsage(page, ids);
  await seedSidebar(page, ids, projects);
  const tabs = await prepareTabs(page, ids, projects);
  await settle(page, SETTLE_MS * 3);
  return { page, ids, tabs, projects };
}

// Deja la ventana sin pantallas ni diálogos abiertos antes de cada captura.
async function resetScreens(page) {
  await evalIn(page, async () => {
    const s = window.__mageDev.store.getState();
    s.closeSettings();
    s.closeToolDialog();
    // «Cuentas y consumo» es una pestaña del centro: se cierra solo si está abierta.
    if (JSON.stringify(s.splitLayout).includes('"mage:consumo"')) await s.closeTab('mage:consumo');
  });
  await page.keyboard.press('Escape');
  await page.locator(MODAL).first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => undefined);
}

// --- Las 20 capturas -----------------------------------------------------------------------------

const revealPanel = (page, id) => evalIn(page, (panel) => window.__mageDev.panelStore.getState().revealPanelById(panel), id);

async function shotWithSettings(c, section) {
  await evalIn(c.page, (key) => window.__mageDev.store.getState().openSettings(key), section);
  await c.page.locator(MODAL).first().waitFor({ state: 'visible', timeout: WAIT_MS });
  await settle(c.page);
  // «Proveedores» localiza los CLI al abrir: se espera a que acabe para no fotografiar un «Comprobando…».
  const checked = await c.page.waitForFunction(() => !/Comprobando…|Comprobando\.\.\./.test(document.body.innerText), null, { timeout: WAIT_MS }).then(() => true, () => false);
  return checked ? {} : { note: 'Algún proveedor sigue «Comprobando…» tras 15 s.' };
}

async function shotPermission(c) {
  await activate(c.page, c.tabs.long);
  await evalIn(c.page, () => {
    const dev = window.__mageDev;
    const tabId = dev.store.getState().activeTabId;
    const request = { requestId: 'design-perm', toolUseId: 'tu-design-perm', toolName: 'Bash', input: { command: 'pnpm test --run carrito', description: 'Ejecutar los tests del carrito' }, description: null, requiresUserInteraction: true, displayName: 'Bash' };
    dev.store.setState((s) => dev.reduceEvent(s, tabId, { kind: 'permission_request', request }));
  });
  const cleanup = () => evalIn(c.page, () => {
    const dev = window.__mageDev;
    dev.store.setState((s) => dev.reduceEvent(s, s.activeTabId, { kind: 'permission_cancelled', requestId: 'design-perm' }));
  });
  return { cleanup };
}

async function shotPromptMenu(c) {
  await activate(c.page, c.tabs.long);
  await c.page.locator('[data-prompt-editor="true"] .cm-content').first().click();
  await c.page.keyboard.type('/', { delay: PROMPT_TYPE_DELAY_MS });
  const cleanup = async () => { await c.page.keyboard.press('Backspace'); await c.page.keyboard.press('Escape'); };
  return { cleanup };
}

async function shotFiles(c) {
  await activate(c.page, c.tabs.tools);
  await revealPanel(c.page, 'files');
  const entry = c.page.locator('[data-files-panel] [data-created-file]').first();
  await entry.waitFor({ state: 'visible', timeout: WAIT_MS });
  // El visor puede abrirse solo con el primer fichero: solo se pulsa si no está ya, o se cerraría.
  await settle(c.page);
  if ((await entry.getAttribute('aria-pressed')) !== 'true') await entry.click();
  await c.page.locator('[data-files-panel] [data-created-file][aria-pressed="true"]').first().waitFor({ state: 'visible', timeout: WAIT_MS });
  await settle(c.page, 1500);
  return {};
}

// El panel «Contexto» de la conversación de api-pagos: ventana ocupada + las gráficas de su transcripción.
async function shotContext(c) {
  await activate(c.page, c.tabs.tools);
  await revealPanel(c.page, 'context');
  await c.page.locator('[data-context-window="true"]').waitFor({ state: 'visible', timeout: WAIT_MS });
  const loaded = await c.page.waitForFunction(() => !document.body.innerText.includes(window.__mageDev.t('chat.transcript.loading')), null, { timeout: WAIT_MS }).then(() => true, () => false);
  return loaded ? {} : { note: 'La transcripción del panel Contexto seguía cargando tras 15 s.' };
}

// El panel del navegador solo existe con una sesión viva: se abre una pestaña del runtime propio contra un servidor falso
// local (sin CLI y sin enviar nada). La página es una vista nativa de Electron: no sale en la captura del DOM.
async function shotBrowser(c) {
  const server = await startDesignPageServer();
  const fake = await c.deps.startFakeOpenAiServer();
  const { tabId } = await c.deps.openRuntimeTab(c.page, { fake, userDataDir: c.deps.userDataDir, provider: DESIGN_RUNTIME_PROVIDER, model: 'qwen2.5-coder' });
  // La carpeta de la pestaña es un proyecto de la tanda (la temporal vive dentro del repositorio de Mage y enseñaría su rama).
  await evalIn(c.page, ({ id, cwd }) => window.__mageDev.store.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, cwd } : t)) })), { id: tabId, cwd: c.projects['docs-internas'] });
  const cleanup = async () => {
    await evalIn(c.page, ({ id, provider }) => { const s = window.__mageDev.store.getState(); s.closeTab(id); s.removeCustomProvider(provider); }, { id: tabId, provider: DESIGN_RUNTIME_PROVIDER.id });
    await fake.close();
    await server.close();
  };
  try {
    await evalIn(c.page, (id) => window.__mageDev.store.getState().renameTab(id, 'Catálogo con Ollama'), tabId);
    await setBlocks(c.page, tabId, browserConversationBlocks());
    await evalIn(c.page, (id) => window.__mageDev.store.getState().ensureSession(id), tabId);
    await revealPanel(c.page, 'browser');
    await c.page.locator('[data-browser-panel]').waitFor({ state: 'visible', timeout: WAIT_MS });
    const address = c.page.locator('[data-browser-address]');
    await address.fill(server.url);
    await address.press('Enter');
    await settle(c.page, 2500);
  } catch (error) {
    await cleanup();
    throw error;
  }
  return { cleanup, note: 'La página del navegador es una vista nativa de Electron: la captura del DOM enseña el panel y su barra, no la página.' };
}

async function shotArtifacts(c) {
  const accountIds = [c.ids.personal, c.ids.work];
  await evalIn(c.page, ({ listing, publisher }) => {
    const src = window.__mageDev.artifactsSource;
    window.__designArtifactsOriginal = { list: src.list, publisher: src.publisher, visibility: src.visibility };
    src.list = async () => listing;
    src.publisher = async () => publisher;
    src.visibility = async () => ({ audience: 'owner', openUrl: 'https://claude.ai/artifact/dsA1' });
    window.__mageDev.store.getState().openArtifactsLibrary();
  }, { listing: artifactListing(accountIds, Date.now()), publisher: accountIds[0] });
  await c.page.locator('[data-artifacts-library] [data-artifact-card]').nth(1).waitFor({ state: 'visible', timeout: WAIT_MS });
  const cleanup = () => evalIn(c.page, () => { Object.assign(window.__mageDev.artifactsSource, window.__designArtifactsOriginal); delete window.__designArtifactsOriginal; });
  return { cleanup };
}

async function shotAccountsUsage(c) {
  const history = usageHistory({ accountIds: [c.ids.personal, c.ids.work], nowMs: Date.now() });
  await evalIn(c.page, (data) => {
    const src = window.__mageDev.usageHistorySource;
    window.__designUsageLoad = src.load;
    src.load = async () => data;
    window.__mageDev.store.getState().openAccountsUsage();
  }, history);
  await c.page.locator('[data-accounts-usage]').waitFor({ state: 'visible', timeout: WAIT_MS });
  await c.page.locator('[data-usage-question="top"] [data-ranked-row]').first().waitFor({ state: 'visible', timeout: WAIT_MS });
  const cleanup = () => evalIn(c.page, () => { window.__mageDev.usageHistorySource.load = window.__designUsageLoad; delete window.__designUsageLoad; });
  return { cleanup };
}

async function shotTasks(c) {
  const timeZone = await evalIn(c.page, () => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const drafts = taskDrafts({ accountDir: c.ids.personal, folder: c.projects['tienda-web'], timeZone });
  const created = [];
  for (const draft of drafts) created.push(await evalIn(c.page, (d) => window.mage.createTask(d), draft));
  await evalIn(c.page, async () => { await window.__mageDev.taskStore.getState().load(); window.__mageDev.store.getState().openScheduledTasks(); });
  await c.page.locator('[data-scheduled-tasks]').waitFor({ state: 'visible', timeout: WAIT_MS });
  await c.page.locator('[data-scheduled-card]').nth(1).waitFor({ state: 'visible', timeout: WAIT_MS });
  const cleanup = async () => {
    for (const task of created) await evalIn(c.page, (id) => window.mage.removeTask(id), task.id);
    await evalIn(c.page, () => window.__mageDev.taskStore.getState().load());
  };
  return { cleanup };
}

async function shotNewConversation(c) {
  await evalIn(c.page, () => window.__mageDev.store.getState().openNewTabDialog());
  await c.page.locator('[role="dialog"][aria-labelledby="newtab-title"]').waitFor({ state: 'visible', timeout: WAIT_MS });
  return {};
}

async function shotLightTheme(c) {
  await activate(c.page, c.tabs.long);
  await revealPanel(c.page, 'context');
  const previous = await evalIn(c.page, () => window.__mageDev.store.getState().settings.theme);
  await evalIn(c.page, () => window.__mageDev.store.getState().setTheme('light'));
  await c.page.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, { timeout: WAIT_MS });
  return { cleanup: () => evalIn(c.page, (theme) => window.__mageDev.store.getState().setTheme(theme), previous ?? 'dark') };
}

async function shotWidget(c) {
  await shotWithSettings(c, 'window');
  const toggle = c.page.getByRole('switch').first();
  await toggle.check();
  const deadline = Date.now() + WAIT_MS;
  let widget;
  while (widget === undefined && Date.now() < deadline) {
    widget = c.page.context().browser().contexts().flatMap((ctx) => ctx.pages()).find((p) => p.url().includes('widget.html'));
    if (widget === undefined) await settle(c.page, 200);
  }
  if (widget === undefined) throw new Error('No apareció la ventana del widget (widget.html)');
  await widget.waitForLoadState('domcontentloaded');
  await settle(c.page, 1500);
  return { target: widget, cleanup: () => toggle.uncheck() };
}

const activateTab = (key) => async (c) => { await activate(c.page, c.tabs[key]); return {}; };

const SHOTS = {
  'principal-chat': activateTab('long'),
  'principal-dividida': async (c) => {
    await activate(c.page, c.tabs.docs);
    await evalIn(c.page, (id) => window.__mageDev.store.getState().movePaneTab(id, [], 'left'), c.tabs.long);
    await revealPanel(c.page, 'context');
    return {};
  },
  'chat-herramientas': activateTab('tools'),
  'prompt-menu-barra': shotPromptMenu,
  permiso: shotPermission,
  'lateral-conversaciones': async (c) => { await activate(c.page, c.tabs.docs); await revealPanel(c.page, 'conversations'); return {}; },
  'panel-actividad': async (c) => { await activate(c.page, c.tabs.tools); await revealPanel(c.page, 'activity'); return {}; },
  'panel-contexto': shotContext,
  'panel-ficheros': shotFiles,
  'panel-navegador': shotBrowser,
  artifacts: shotArtifacts,
  'cuentas-consumo': shotAccountsUsage,
  tareas: shotTasks,
  'ajustes-apariencia': (c) => shotWithSettings(c, 'appearance'),
  'ajustes-proveedores': (c) => shotWithSettings(c, 'providers'),
  'ajustes-permisos': (c) => shotWithSettings(c, 'hooksPermissions'),
  'ajustes-capacidades': (c) => shotWithSettings(c, 'skills'),
  'nueva-conversacion': shotNewConversation,
  'principal-tema-claro': shotLightTheme,
  widget: shotWidget,
};

// --- Bucle ---------------------------------------------------------------------------------------

// La carpeta de los proyectos y el HOME sintéticos viven en el perfil de la tanda, dentro del repositorio: se pintan como
// una carpeta de proyectos y el HOME de un usuario inventado. Solo cambia el texto pintado, nunca el estado de la app.
function localTextMasks(projectsRoot, home) {
  const root = path.dirname(Object.values(projectsRoot)[0]);
  const homeLabel = designHomeLabel(process.platform);
  return [[root, 'C:\\proyectos'], [root.replace(/\\/g, '/'), 'C:/proyectos'], [home, homeLabel], [home.replace(/\\/g, '/'), homeLabel.replace(/\\/g, '/')]];
}

// El texto que enseña la pantalla (lo visible y lo escrito en los campos).
function visibleText(target) {
  return evalIn(target, () => [document.body.innerText, ...[...document.querySelectorAll('input, textarea')].map((field) => field.value)].join('\n'));
}

// Una captura nunca enseña el HOME ni el usuario reales: si aparecen, la pantalla sacó un dato de esta máquina y no se guarda.
export async function assertNoLocalUser(target) {
  if (localUserLeaks(await visibleText(target))) throw new Error('la pantalla enseña el HOME o el usuario reales del sistema: no se guarda');
}

function maskLocalText(page, masks) {
  return evalIn(page, (pairs) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const masked = pairs.reduce((text, [from, to]) => (from.length === 0 ? text : text.split(from).join(to)), node.nodeValue ?? '');
      if (masked !== node.nodeValue) node.nodeValue = masked;
    }
  }, masks);
}

async function takeShot(c, number, outDir) {
  const name = DESIGN_SHOT_NAMES[number - 1];
  await resetScreens(c.page);
  await prepareAccounts(c.page, c.home);
  const result = await SHOTS[name](c);
  try {
    await settle(c.page, SETTLE_MS * 2);
    if (result.target === undefined) await maskLocalText(c.page, c.masks);
    await assertNoLocalUser(result.target ?? c.page);
    const file = path.join(outDir, designShotFileName(number));
    await (result.target ?? c.page).screenshot({ path: file });
    return { file, note: result.note ?? null };
  } finally {
    await result.cleanup?.();
  }
}

// Lo que la ventana enseña de su marca: el texto de la barra de título, el título del documento y el nombre del logo.
function measureBrand(page) {
  return evalIn(page, () => {
    const bar = document.querySelector('[data-titlebar]');
    const label = window.__mageDev.t('app.titleBar.settingsLabel');
    const logo = bar === null ? null : [...bar.querySelectorAll('button[aria-label]')].find((button) => button.getAttribute('aria-label') === label);
    return { titleBarText: bar === null ? null : bar.innerText, documentTitle: document.title, logoLabel: logo?.getAttribute('aria-label') ?? null };
  });
}

// Con la marca de producción pedida, una ventana que aún dice «(dev)» para la tanda: sus capturas no valdrían.
export async function assertProductionBrand(page, log) {
  const measured = await measureBrand(page);
  const issue = productionBrandIssue(measured);
  if (issue !== null) throw new Error(`Marca de producción: ${issue}`);
  log(`  ✓ marca de producción: título «${measured.documentTitle}», logo «${measured.logoLabel}», barra sin «(dev)»`);
}

// Saca las capturas pedidas. Devuelve una fila por captura con su fichero, su nota o el error.
export async function runDesignShots(page, { numbers, outDir, projects, home, productionBrand, log, deps }) {
  fs.mkdirSync(outDir, { recursive: true });
  const c = { ...(await prepareDesign(page, { home, projects })), home, deps, masks: localTextMasks(projects, home) };
  if (productionBrand) await assertProductionBrand(page, log);
  const rows = [];
  for (const number of designExecutionOrder(numbers)) {
    const label = designShotFileName(number);
    try {
      const taken = await takeShot(c, number, outDir);
      rows.push({ number, ok: true, ...taken });
      log(`  ✓ ${label}${taken.note === null ? '' : ` — ${taken.note}`}`);
    } catch (error) {
      rows.push({ number, ok: false, file: null, note: error.message });
      log(`  ✗ ${label} — ${error.message}`);
      await resetScreens(page).catch((resetError) => log(`    (la limpieza también falló: ${resetError.message})`));
    }
  }
  return rows;
}
