// Capturas de diseño de `verify:gui --design-shots`: 20 pantallas de Mage con datos REALISTAS pero INVENTADOS,
// para que una herramienta de diseño proponga un rediseño. No es una comprobación (no mide ni da verde/rojo): siembra
// el perfil aislado, lleva la app a cada pantalla y guarda un PNG por pantalla en `<outDir>/NN-<nombre>.png`.
//
// Nada de lo que sale es del usuario: las cuentas y las carpetas viven en el HOME de prueba del perfil aislado, los
// correos son de `example.com` (dominio reservado por la RFC 2606) y ninguna captura envía un turno ni lanza un CLI.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { listenLoopback } from './loopbackListen.mjs';
import { encodeProjectFolderName } from './longTranscriptFixture.mjs';
import { TEST_ACCOUNT_EXPIRES_AT, TEST_ACCOUNT_TOKEN } from './profileSeed.mjs';

export const DESIGN_VIEWPORT = Object.freeze({ width: 1440, height: 900 });

// Las 20 capturas, en el orden de sus números de fichero.
export const DESIGN_SHOT_NAMES = Object.freeze([
  'principal-chat', 'principal-dividida', 'chat-herramientas', 'prompt-menu-barra', 'permiso',
  'lateral-conversaciones', 'panel-actividad', 'panel-contexto', 'panel-ficheros', 'panel-navegador',
  'artifacts', 'cuentas-consumo', 'tareas', 'ajustes-apariencia', 'ajustes-proveedores',
  'ajustes-permisos', 'ajustes-capacidades', 'nueva-conversacion', 'principal-tema-claro', 'widget',
]);

// La dividida va la ÚLTIMA al ejecutar: partir el espacio de trabajo no tiene vuelta atrás dentro de la tanda.
export const DESIGN_EXEC_LAST = 'principal-dividida';

export function designShotFileName(number) {
  if (!Number.isInteger(number) || number < 1 || number > DESIGN_SHOT_NAMES.length) throw new Error(`Número de captura no válido: ${JSON.stringify(number)}`);
  return `${String(number).padStart(2, '0')}-${DESIGN_SHOT_NAMES[number - 1]}.png`;
}

// `--design-shots` (todas) o `--design-shots=03,05` (solo esas). Sin el flag, null.
export function parseDesignShotsArg(argv) {
  const arg = argv.find((candidate) => candidate === '--design-shots' || candidate.startsWith('--design-shots='));
  if (arg === undefined) return null;
  const all = DESIGN_SHOT_NAMES.map((_, index) => index + 1);
  if (arg === '--design-shots') return all;
  const numbers = arg.slice('--design-shots='.length).split(',').map((part) => Number(part.trim()));
  const invalid = numbers.find((value) => !all.includes(value));
  if (invalid !== undefined || numbers.length === 0) throw new Error(`--design-shots no válido: ${JSON.stringify(arg)} (números del 1 al ${all.length})`);
  return numbers;
}

// Números a ejecutar en el orden real: los pedidos, con la dividida al final.
export function designExecutionOrder(numbers) {
  const lastNumber = DESIGN_SHOT_NAMES.indexOf(DESIGN_EXEC_LAST) + 1;
  return [...new Set(numbers)].sort((a, b) => a - b).filter((n) => n !== lastNumber).concat(numbers.includes(lastNumber) ? [lastNumber] : []);
}

// La marca medida en la ventana con `--production-brand`: null si es la de la app empaquetada, o el motivo con lo medido.
// La barra de título no pinta el nombre en producción: «Mage» lo lleva el nombre accesible del logo.
const DEVELOPMENT_MARK = '(dev)';
const APP_NAME = 'Mage';
export function productionBrandIssue({ titleBarText, documentTitle, logoLabel }) {
  if (typeof titleBarText !== 'string') return `no hay barra de título (texto: ${JSON.stringify(titleBarText)})`;
  if (titleBarText.includes(DEVELOPMENT_MARK)) return `la barra de título dice ${JSON.stringify(titleBarText)}`;
  if (documentTitle !== APP_NAME) return `el título de la ventana es ${JSON.stringify(documentTitle)}, no ${JSON.stringify(APP_NAME)}`;
  if (typeof logoLabel !== 'string' || !logoLabel.includes(APP_NAME)) return `el logo no se llama ${APP_NAME} (nombre: ${JSON.stringify(logoLabel)})`;
  return null;
}

// --- Datos de prueba -----------------------------------------------------------------------------

export const DESIGN_ACCOUNTS = Object.freeze({
  personal: { dir: '.claude', alias: 'Personal', email: 'ana.ruiz@example.com', org: 'Personal' },
  work: { dir: '.claude-trabajo', alias: 'Trabajo', email: 'ana.ruiz@trabajo.example.com', org: 'Taller Norte' },
});
export const DESIGN_CODEX = Object.freeze({ dir: '.codex-codex', alias: 'Codex', email: 'ana.ruiz@example.com' });
export const DESIGN_PROJECTS = Object.freeze(['tienda-web', 'api-pagos', 'docs-internas']);

// HOME de prueba con las dos cuentas de Claude (login válido con un token inventado que nunca sale a la red).
export function seedDesignHome(home, fsApi = fs) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new Error(`HOME de prueba no válido: ${JSON.stringify(home)}`);
  const credentials = JSON.stringify({ claudeAiOauth: { accessToken: TEST_ACCOUNT_TOKEN, refreshToken: TEST_ACCOUNT_TOKEN, expiresAt: TEST_ACCOUNT_EXPIRES_AT, scopes: [] } });
  for (const account of Object.values(DESIGN_ACCOUNTS)) {
    const accountDir = path.join(home, account.dir);
    fsApi.mkdirSync(accountDir, { recursive: true });
    fsApi.writeFileSync(path.join(accountDir, '.credentials.json'), credentials, 'utf-8');
    const state = JSON.stringify({ oauthAccount: { emailAddress: account.email, organizationName: account.org } });
    // La principal guarda su estado en la RAÍZ del HOME; las demás, dentro de su carpeta.
    fsApi.writeFileSync(path.join(account.dir === '.claude' ? home : accountDir, '.claude.json'), state, 'utf-8');
  }
}

// Dónde dejan los instaladores cada CLI, relativo al HOME (las rutas que buscan los resolutores de main).
const DESIGN_BINARIES = Object.freeze({
  win32: { MAGE_CLAUDE_BIN: ['.local', 'bin', 'claude.exe'], MAGE_CODEX_BIN: ['AppData', 'Local', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'], MAGE_AGY_BIN: ['AppData', 'Local', 'agy', 'bin', 'agy.exe'] },
  posix: { MAGE_CLAUDE_BIN: ['.local', 'bin', 'claude'], MAGE_CODEX_BIN: ['.local', 'bin', 'codex'], MAGE_AGY_BIN: ['.local', 'bin', 'agy'] },
});

// Los CLI que enseñan el asistente y Ajustes › Proveedores salen de ficheros vacíos dentro del HOME de prueba, por las
// variables MAGE_<CLI>_BIN (solo sin empaquetar): ninguna pantalla enseña la ruta de un CLI real ni la tanda lanza uno.
// Devuelve esas variables.
export function seedDesignBinaries(home, platform, fsApi = fs) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw new Error(`HOME de prueba no válido: ${JSON.stringify(home)}`);
  const layout = DESIGN_BINARIES[platform === 'win32' ? 'win32' : 'posix'];
  return Object.fromEntries(Object.entries(layout).map(([name, parts]) => {
    const file = path.join(home, ...parts);
    fsApi.mkdirSync(path.dirname(file), { recursive: true });
    fsApi.writeFileSync(file, '', 'utf-8');
    return [name, file];
  }));
}

// Cómo se pinta el HOME de prueba en una captura: el de un usuario inventado.
export function designHomeLabel(platform) {
  return platform === 'win32' ? 'C:\\Users\\ana' : '/home/ana';
}

const PROJECT_FILES = Object.freeze({
  'tienda-web': { 'package.json': '{\n  "name": "tienda-web",\n  "private": true\n}\n', 'src/carrito/descuento.ts': 'export function aplicarDescuento(total: number, porcentaje: number): number {\n  return Math.round(total * (1 - porcentaje / 100));\n}\n' },
  'api-pagos': { 'package.json': '{\n  "name": "api-pagos",\n  "private": true\n}\n', 'src/webhooks/reintentos.ts': 'export const MAX_REINTENTOS = 5;\n' },
  'docs-internas': { 'README.md': '# Documentación interna\n\nGuías del equipo.\n' },
});

// Las tres carpetas de proyecto en disco (las pestañas necesitan una carpeta real). Devuelve nombre → ruta.
export function seedDesignProjects(root, fsApi = fs) {
  return Object.fromEntries(DESIGN_PROJECTS.map((name) => {
    const dir = path.join(root, name);
    for (const [relative, content] of Object.entries(PROJECT_FILES[name])) {
      fsApi.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
      fsApi.writeFileSync(path.join(dir, relative), content, 'utf-8');
    }
    return [name, dir];
  }));
}

// Cada proyecto es un repositorio git propio (rama `main`, un commit): así la barra del chat no enseña la rama ni el diff
// del repositorio de Mage, que es donde vive el perfil de la tanda. `git` es `(args, cwd) => void` y lanza si falla.
export function initDesignRepos(projects, git) {
  const identity = ['-c', 'user.name=Ana Ruiz', '-c', 'user.email=ana.ruiz@example.com', '-c', 'commit.gpgsign=false'];
  for (const dir of Object.values(projects)) {
    git(['init', '-b', 'main'], dir);
    git(['add', '-A'], dir);
    git([...identity, 'commit', '-m', 'Estado inicial'], dir);
  }
}

// Skills propias de las dos cuentas y el catálogo de comandos del «/» (los doce curados de la app más estas).
export const DESIGN_SKILLS = Object.freeze([
  { name: 'revisar-pr', description: 'Revisa una pull request y resume los riesgos antes de aprobarla.' },
  { name: 'resumen-semanal', description: 'Resume lo avanzado esta semana a partir de los commits y las PR.' },
  { name: 'plantilla-adr', description: 'Crea un registro de decisión de arquitectura con el formato del equipo.' },
  { name: 'informe-incidencias', description: 'Ordena las incidencias abiertas por impacto y propone el siguiente paso.' },
]);
const CURATED_COMMANDS = Object.freeze(['agents', 'clear', 'compact', 'config', 'context', 'doctor', 'init', 'mcp', 'model', 'review', 'security-review', 'usage']);

// Escribe las skills (SKILL.md en cada cuenta) y el catálogo de comandos del perfil. Devuelve cuántas cuentas sembró.
export function seedDesignCommandCatalog({ userDataDir, home }, fsApi = fs) {
  const accounts = Object.values(DESIGN_ACCOUNTS).map((account) => path.join(home, account.dir));
  const commands = [
    ...CURATED_COMMANDS.map((name) => ({ name, description: '', argumentHint: null, aliases: [] })),
    // El CLI marca el origen de cada skill con un sufijo en la descripción; de él sale «Tuyas» en Ajustes.
    ...DESIGN_SKILLS.map((skill) => ({ name: skill.name, description: `${skill.description} (user)`, argumentHint: null, aliases: [] })),
  ];
  for (const account of accounts) {
    for (const skill of DESIGN_SKILLS) {
      const file = path.join(account, 'skills', skill.name, 'SKILL.md');
      fsApi.mkdirSync(path.dirname(file), { recursive: true });
      fsApi.writeFileSync(file, `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n\n${skill.description}\n`, 'utf-8');
    }
  }
  const byAccount = Object.fromEntries(accounts.map((dir) => [dir, { measuredAtMs: 1, commands }]));
  fsApi.writeFileSync(path.join(userDataDir, 'command-catalog.json'), JSON.stringify({ version: 1, byAccount }, null, 2), 'utf-8');
  return accounts.length;
}

// Ocupación de la ventana de contexto que enseña el panel «Contexto» (forma de `get_context_usage` del CLI).
export const DESIGN_CONTEXT_USAGE = Object.freeze({
  totalTokens: 62_400, maxTokens: 200_000, percentage: 31,
  categories: [
    { name: 'System prompt', tokens: 3_200, isDeferred: false }, { name: 'System tools', tokens: 11_800, isDeferred: false },
    { name: 'Memory files', tokens: 2_100, isDeferred: false }, { name: 'Skills', tokens: 1_300, isDeferred: false },
    { name: 'Messages', tokens: 44_000, isDeferred: false }, { name: 'Free space', tokens: 137_600, isDeferred: false },
  ],
});

// Ids de las transcripciones de las tres conversaciones (UUID con forma de verdad: el CLI las nombra así).
export const DESIGN_SESSION_IDS = Object.freeze({ long: '5d3a0000-0000-4000-8000-0000000000a1', tools: '5d3a0000-0000-4000-8000-0000000000a2', docs: '5d3a0000-0000-4000-8000-0000000000a3' });
const CONTEXT_TURNS = 8;

// Una transcripción REAL (formato de Claude Code) en `<cuenta>/projects/<cwd codificado>/<id>.jsonl` con ocho turnos y su
// uso de tokens: el panel «Contexto» la lee por el mismo camino que una conversación de verdad (gráficas incluidas).
export function writeContextTranscript({ accountDir, cwd, sessionId, nowMs }, fsApi = fs) {
  const dir = path.join(accountDir, 'projects', encodeProjectFolderName(cwd));
  fsApi.mkdirSync(dir, { recursive: true });
  const lines = [];
  for (let turn = 0; turn < CONTEXT_TURNS; turn += 1) {
    const stamp = new Date(nowMs - (CONTEXT_TURNS - turn) * 120_000).toISOString();
    const uuidOf = (index) => `5d3a0000-0000-4000-9000-${String(index).padStart(12, '0')}`;
    const usage = { input_tokens: 1_200 + turn * 150, output_tokens: 900 + turn * 220, cache_creation_input_tokens: 4_000 + turn * 1_800, cache_read_input_tokens: 9_000 + turn * 4_800 };
    // Solo el uso de tokens, sin texto: el chat lo pone la tanda y la app no debe hidratar mensajes de aquí.
    lines.push({ type: 'assistant', uuid: uuidOf(turn), parentUuid: turn === 0 ? null : uuidOf(turn - 1), timestamp: stamp, sessionId, cwd, message: { role: 'assistant', model: 'claude-sonnet-5-5', content: [], usage } });
  }
  fsApi.writeFileSync(path.join(dir, `${sessionId}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`, 'utf-8');
}

// Con `empty`, ningún servidor MCP (ni del perfil ni de las fuentes ajenas): el perfil no importa nada del usuario y la
// conversación no avisa de servidores de prueba que no conectan.
export function seedDesignMcp({ userDataDir, fakeSourcesDir }, fsApi = fs) {
  const none = JSON.stringify({ mcpServers: {} });
  const files = [path.join(userDataDir, 'shared-config', 'mcp-common.json'), path.join(fakeSourcesDir, '.claude.json'), path.join(fakeSourcesDir, 'Claude', 'claude_desktop_config.json')];
  for (const file of files) {
    fsApi.mkdirSync(path.dirname(file), { recursive: true });
    fsApi.writeFileSync(file, none, 'utf-8');
  }
}

export const PLAN_FILE_RELATIVE = path.join('docs', 'PLAN-REINTENTOS.md');
const PLAN_FILE_TEXT = '# Plan: reintentos del webhook\n\nObjetivo: no perder ningún cobro cuando el banco tarda en responder.\n\n## Pasos\n\n1. Guardar cada evento recibido con su identificador.\n2. Reintentar con espera exponencial: 1 s, 4 s, 16 s, 64 s y 5 min.\n3. Marcar el evento como fallido tras el quinto intento y avisar por correo.\n\n## Riesgos\n\n- Un reintento no puede cobrar dos veces: la operación es idempotente por `eventId`.\n';

// Escribe el fichero que «crea» la conversación de api-pagos (el panel Ficheros lo lee de disco).
export function seedPlanFile(projectDir, fsApi = fs) {
  const file = path.join(projectDir, PLAN_FILE_RELATIVE);
  fsApi.mkdirSync(path.dirname(file), { recursive: true });
  fsApi.writeFileSync(file, PLAN_FILE_TEXT, 'utf-8');
  return file;
}

// Respuesta larga del agente: encabezados, lista, bloque de código y tabla.
export const LONG_ANSWER = [
  '## Qué he cambiado',
  '',
  'El descuento del carrito se calculaba en tres sitios distintos y daba céntimos de diferencia. Lo he movido a **una sola función** y el total ya no se recalcula en cada render.',
  '',
  '### Pasos',
  '',
  '1. Extraje `aplicarDescuento` a `src/carrito/descuento.ts`.',
  '2. El resumen del pedido y el correo de confirmación usan ahora esa función.',
  '3. Añadí tests con los casos límite: 0 %, 100 % y totales con decimales.',
  '',
  '```ts',
  'export function aplicarDescuento(totalEnCentimos: number, porcentaje: number): number {',
  '  if (porcentaje < 0 || porcentaje > 100) throw new Error(`Porcentaje fuera de rango: ${porcentaje}`);',
  '  return Math.round(totalEnCentimos * (1 - porcentaje / 100));',
  '}',
  '```',
  '',
  '### Antes y después',
  '',
  '| Caso | Antes | Ahora |',
  '|---|---|---|',
  '| 19,99 € con 15 % | 16,99 € | 16,99 € |',
  '| 49,90 € con 33 % | 33,43 € | 33,43 € |',
  '| 10,00 € con 100 % | 0,01 € | 0,00 € |',
  '',
  'El último caso era el fallo que veían las clientas: un pedido gratis cobraba un céntimo. Los tests pasan y el cambio está listo para revisar.',
].join('\n');

const TIME = '10:42';
const user = (id, text) => ({ kind: 'user', id, text, time: TIME, attachments: [], nativeId: null });
const agent = (id, text) => ({ kind: 'agent', id, runs: [{ code: false, text }], streaming: false });

// Caja de herramienta con la forma que produce el reductor del motor.
export function toolBlock(id, tool, toolClass, over = {}) {
  return {
    kind: 'tool', id, toolUseId: `u-${id}`, tool, toolClass, command: '', meta: 'ok', isError: false, output: [],
    filePath: null, diff: null, writtenContent: null, artifact: null, artifactDraft: null, parentToolUseId: null, ...over,
  };
}

const HUNK = { oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' export const MAX_REINTENTOS = 5;', '+export const ESPERA_BASE_MS = 1000;', ' ', '-// pendiente', '+// espera exponencial'] };

// Conversación larga de tienda-web (captura 1 y compañeras): una petición y la respuesta larga.
export function longConversationBlocks() {
  return [
    user('d-u1', 'El descuento del carrito sale con céntimos de diferencia según la pantalla. ¿Puedes unificarlo?'),
    agent('d-a1', LONG_ANSWER),
  ];
}

// Conversación de api-pagos con herramientas, un artifact y una subsesión (capturas 3, 7 y 9).
export function toolsConversationBlocks(projectDir) {
  const planPath = path.join(projectDir, PLAN_FILE_RELATIVE);
  const reintentos = path.join(projectDir, 'src', 'webhooks', 'reintentos.ts');
  return [
    user('t-u1', 'Los webhooks del banco a veces llegan tarde y perdemos cobros. Plantea los reintentos y déjame un plan.'),
    toolBlock('t-read', 'Read', 'read', { command: reintentos, filePath: reintentos, output: [{ code: false, text: 'export const MAX_REINTENTOS = 5;' }] }),
    toolBlock('t-edit', 'Edit', 'edit', { command: reintentos, filePath: reintentos, diff: [HUNK] }),
    toolBlock('t-write', 'Write', 'edit', { command: planPath, filePath: planPath, writtenContent: PLAN_FILE_TEXT.split('\n') }),
    toolBlock('t-bash', 'Bash', 'command', { command: 'pnpm test --run webhooks', meta: 'ok · 2,4 s', output: [{ code: false, text: 'Test Files  3 passed (3)\n     Tests  14 passed (14)' }] }),
    toolBlock('t-artifact', 'Artifact', 'other', {
      command: path.join(projectDir, 'informe-reintentos.html'),
      artifactDraft: { title: 'Reintentos del webhook: propuesta', description: 'Esperas, límites y riesgos.', favicon: '🔁', localPath: path.join(projectDir, 'informe-reintentos.html') },
      artifact: { title: 'Reintentos del webhook: propuesta', description: 'Esperas, límites y riesgos.', favicon: '🔁', localPath: path.join(projectDir, 'informe-reintentos.html'), url: 'https://claude.ai/code/artifact/5c1e2a40-8b7d-4d0e-9a55-1f3c2b7e6d90' },
    }),
    toolBlock('t-sub', 'mcp__mage__mage_create_session', 'command', {
      delegation: { title: 'Revisar los logs de producción', conversationId: 'design-sub-1' }, delegationDraft: { title: 'Revisar los logs de producción' },
    }),
    agent('t-a1', 'He dejado el plan en `docs/PLAN-REINTENTOS.md`, subido el límite de espera y los tests pasan. Una sesión aparte revisa los logs de producción para confirmar cuántos eventos llegaron tarde.'),
  ];
}

export function secondConversationBlocks() {
  return [
    user('s-u1', 'Revisa el contraste de los tooltips en el tema claro.'),
    agent('s-a1', 'El fondo de la burbuja es oscuro en **los dos** temas, pero la tinta salía de un token que sí cambia. En claro quedaba negro sobre negro; ya usa la tinta fija.'),
  ];
}

// Conversación de la pestaña del navegador (captura 10): pide ver el carrito y el agente contesta con lo que ve.
export function browserConversationBlocks() {
  return [
    user('b-u1', 'Abre el carrito de la tienda y dime si el descuento del 15 % se ve bien.'),
    agent('b-a1', 'Lo tengo abierto en el navegador de la derecha: el total con el descuento del **15 %** sale como **54,22 €**, igual que en el cálculo.'),
  ];
}

// Filas del lateral: proyectos con varias conversaciones, fijadas y sin proyecto (cwd = carpeta temporal).
export function sidebarRows({ accountIds, projects, scratchDir, nowMs }) {
  const [personal, work] = accountIds;
  const minutes = (n) => nowMs - n * 60_000;
  const row = (accountId, sessionId, title, cwd, ago, over = {}) => ({ accountId, item: { sessionId, title, cwd, configDir: '', sizeBytes: 480_000, isScheduled: false, updatedAtMs: minutes(ago), ...over } });
  return [
    row(personal, 'ds-1', 'Descuento en el carrito', projects['tienda-web'], 4),
    row(personal, 'ds-2', 'Página de producto más rápida', projects['tienda-web'], 95),
    row(work, 'ds-3', 'Filtros del catálogo', projects['tienda-web'], 1500),
    row(work, 'ds-4', 'Reintentos del webhook', projects['api-pagos'], 22),
    row(work, 'ds-5', 'Conciliación diaria de cobros', projects['api-pagos'], 600),
    row(personal, 'ds-6', 'Checklist de altas y bajas', projects['docs-internas'], 2900),
    row(personal, 'ds-7', 'Glosario del equipo', projects['docs-internas'], 4400),
    row(personal, 'ds-8', 'Ideas para el blog', `${scratchDir}/ideas`, 35),
    row(work, 'ds-9', 'Dudas de regex', `${scratchDir}/regex`, 720, { providerId: 'codex' }),
  ];
}

export const PINNED_SESSIONS = Object.freeze(['ds-1', 'ds-4']);

// Historial de consumo de los últimos días para «Cuentas y consumo», con la forma que lee la pantalla.
export function usageHistory({ accountIds, nowMs }) {
  const day = (ago) => new Date(nowMs - ago * 86_400_000).toISOString().slice(0, 10);
  const usage = (input, output, cacheRead, cacheWrite, turns) => ({ inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWrite5mTokens: cacheWrite, cacheWrite1hTokens: 0, turns });
  const hours = (hour, turns) => Object.assign(new Array(24).fill(0), { [hour]: turns });
  const detail = (ago, byModel, hour, turns, project, tokens) => ({ day: day(ago), byModel, limits: { fiveHour: 0, weekly: 0, other: 0 }, hours: hours(hour, turns), tools: { Read: 4, Edit: 2, Bash: 3 }, sessions: [`ds-h${ago}`], projects: { [project]: tokens } });
  const totals = (d) => {
    const sum = (key) => Object.values(d.byModel).reduce((acc, u) => acc + u[key], 0);
    return { day: d.day, inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), cacheReadTokens: sum('cacheReadTokens'), cacheCreationTokens: sum('cacheWrite5mTokens') + sum('cacheWrite1hTokens'), turns: sum('turns') };
  };
  const personal = [6, 5, 3, 2, 1, 0].map((ago, i) => detail(ago, { 'claude-sonnet-5-5': usage(40_000 + i * 9000, 12_000 + i * 2500, 220_000, 30_000, 8 + i) }, 9 + (i % 5), 8 + i, 'tienda-web', 300_000 + i * 40_000));
  const work = [5, 4, 2, 1, 0].map((ago, i) => detail(ago, { 'claude-opus-5-5': usage(25_000 + i * 6000, 9000 + i * 1500, 150_000, 20_000, 5 + i), 'claude-haiku-5-5': usage(8000, 3000, 20_000, 0, 3) }, 11 + (i % 4), 8 + i, 'api-pagos', 210_000 + i * 30_000));
  return { generatedAt: nowMs, fromDay: day(29), unattributed: [], unattributedDetail: [], accounts: [
    { accountId: accountIds[0], days: personal.map(totals), detail: personal, windows: [] },
    { accountId: accountIds[1], days: work.map(totals), detail: work, windows: [] },
  ] };
}

// Dos artifacts de la cuenta que publica y uno compartido en la otra, para la pantalla «Artifacts».
export function artifactListing(accountIds, nowMs) {
  const item = (accountId, id, rel, title, audience, agoDays) => ({ accountId, id, kind: 'page', rel, title, openUrl: `https://claude.ai/artifact/${id}`, audience, sortTime: nowMs - agoDays * 86_400_000, external: false, typeTitle: null, viewCount: null, hasThumbnail: false });
  const pageOf = (accountId, rel, items) => ({ ok: true, page: { accountId, rel, items, nextPageToken: null } });
  return [
    { accountId: accountIds[0], mine: pageOf(accountIds[0], 'mine', [item(accountIds[0], 'dsA1', 'mine', 'Resumen de ventas de octubre', 'owner', 1), item(accountIds[0], 'dsA2', 'mine', 'Mapa de la migración del catálogo', 'users', 6)]), shared: pageOf(accountIds[0], 'shared', []) },
    { accountId: accountIds[1], mine: pageOf(accountIds[1], 'mine', [item(accountIds[1], 'dsB1', 'mine', 'Reintentos del webhook: propuesta', 'owner', 2)]), shared: pageOf(accountIds[1], 'shared', [item(accountIds[1], 'dsB2', 'shared', 'Guía de guardias del equipo', 'users', 9)]) },
  ];
}

// Dos tareas programadas con la forma del IPC `createTask`.
export function taskDrafts({ accountDir, folder, timeZone }) {
  const base = { language: 'es', provider: 'claude', accountDir, folders: [folder], documents: [], capabilities: [] };
  return [
    { ...base, name: 'Resumen de ventas de la semana', goal: 'Resume las ventas de la semana y destaca los tres productos que más crecen.', schedule: { kind: 'weekly', weekday: 1, time: { hour: 8, minute: 30 }, timeZone } },
    { ...base, name: 'Revisión de dependencias', goal: 'Revisa las dependencias con avisos de seguridad y propón las actualizaciones.', schedule: { kind: 'weekly', weekday: 5, time: { hour: 16, minute: 0 }, timeZone } },
  ];
}

// Servidor local con la página que enseña el navegador integrado. Devuelve su URL y cómo cerrarlo.
export async function startDesignPageServer() {
  const html = '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Tienda Norte</title><style>body{font-family:system-ui,sans-serif;margin:0;background:#f6f5f2;color:#1d1c1a}header{padding:20px 32px;background:#1d1c1a;color:#fff;font-weight:600}main{padding:32px;max-width:720px}.card{background:#fff;border:1px solid #e3e0da;border-radius:10px;padding:16px;margin:12px 0}</style></head><body><header>Tienda Norte</header><main><h1>Mi carrito</h1><div class="card"><strong>Cafetera de émbolo</strong><p>1 × 24,90 €</p></div><div class="card"><strong>Molinillo manual</strong><p>1 × 39,00 €</p></div><p>Total con descuento del 15 %: <strong>54,22 €</strong></p></main></body></html>';
  const server = http.createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); response.end(html); });
  const port = await listenLoopback(server);
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }) };
}
