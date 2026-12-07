// Spike: en qué ORDEN carga el CLI real de Claude las instrucciones de una conversación (las de la carpeta de cuenta,
// las del proyecto y sus variantes, las de la carpeta padre y el `--append-system-prompt` de Mage) y dónde va cada una
// (prompt de sistema o mensajes). Es lo que sigue el Inspector de instrucciones de Claude.
// Contra un servidor Anthropic FALSO (sin cuota, sin turnos reales; la cuenta es una clave de API de mentira y el HOME
// una carpeta temporal) y con la guarda de red: cualquier salida fuera de loopback para la prueba.
//   node spike/claude-instructions-order-spike.mjs
// Medido en Claude Code 2.1.333.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeAnthropic } from '../scripts/fake-anthropic-messages.mjs';
import { startEgressGuard } from '../scripts/lib/codexNetGuard.mjs';

const CLI_TIMEOUT_MS = 120_000;
const NATIVE_BINARY = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const CLAUDE_BINARY = process.env.MAGE_CLAUDE_BIN ?? (fs.existsSync(NATIVE_BINARY) ? NATIVE_BINARY : execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim());

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-claude-order-'));
const home = path.join(root, 'home');
const accountDir = path.join(root, 'cuenta');
const parent = path.join(root, 'padre');
const project = path.join(parent, 'proyecto');
for (const dir of [home, accountDir, path.join(project, '.claude')]) fs.mkdirSync(dir, { recursive: true });

// Cada fuente con su marca. `append` es lo que Mage pasa por `--append-system-prompt`.
const SOURCES = {
  cuenta: [path.join(accountDir, 'CLAUDE.md'), 'MARCA_CUENTA'],
  padre: [path.join(parent, 'CLAUDE.md'), 'MARCA_PADRE'],
  proyecto: [path.join(project, 'CLAUDE.md'), 'MARCA_PROYECTO'],
  proyectoPuntoClaude: [path.join(project, '.claude', 'CLAUDE.md'), 'MARCA_PROYECTO_PUNTO_CLAUDE'],
  local: [path.join(project, 'CLAUDE.local.md'), 'MARCA_LOCAL'],
};
const APPEND_MARK = 'MARCA_APPEND_DE_MAGE';
for (const [file, mark] of Object.values(SOURCES)) fs.writeFileSync(file, `# Instrucciones\n${mark}\n`);

function runClaude(fake, guard) {
  const env = guard.env({
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: accountDir,
    ANTHROPIC_API_KEY: 'sk-ant-api03-clave-falsa-del-spike',
    ANTHROPIC_BASE_URL: fake.url,
  });
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BINARY, ['-p', 'ECO hola', '--append-system-prompt', APPEND_MARK], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
    guard.watch(child);
    const timer = setTimeout(() => child.kill(), CLI_TIMEOUT_MS);
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('close', () => { clearTimeout(timer); guard.unwatch(child); resolve(output); });
  });
}

const guard = await startEgressGuard();
guard.cleanOnTrip(root);
const fake = await startFakeAnthropic({ cwd: project, captureBodies: true });
try {
  guard.stage = 'claude -p';
  const output = await runClaude(fake, guard);
  const request = fake.requests.find((r) => r.stream === true && r.body?.messages?.length > 0) ?? fake.requests.at(-1);
  if (request?.body === undefined) throw new Error(`sin petición al servidor falso: ${output.slice(0, 300)}`);
  const system = JSON.stringify(request.body.system ?? '');
  const messages = JSON.stringify(request.body.messages ?? []);
  // El orden de llegada al modelo: primero el prompt de sistema y después los mensajes.
  // La carpeta temporal (lleva el usuario del sistema) se enmascara antes de sacar etiquetas.
  const all = `${system}\n${messages}`.replaceAll(JSON.stringify(root).slice(1, -1), '<tmp>');
  const marks = { ...Object.fromEntries(Object.entries(SOURCES).map(([name, [, mark]]) => [name, mark])), append: APPEND_MARK };
  const found = Object.entries(marks).map(([name, mark]) => ({ name, where: system.includes(mark) ? 'system' : messages.includes(mark) ? 'messages' : 'no llega', at: all.indexOf(mark) }));
  const order = found.filter((entry) => entry.at >= 0).sort((a, b) => a.at - b.at).map((entry) => `${entry.name} (${entry.where})`);
  // La etiqueta con la que el CLI presenta cada fichero, justo delante de su contenido.
  const labels = Object.fromEntries(found.filter((entry) => entry.at >= 0 && entry.where === 'messages').map((entry) => [entry.name, all.slice(Math.max(0, entry.at - 160), entry.at).split('Contents of').at(-1)?.replace(/\\\\/g, '\\').slice(0, 140)]));
  console.log(JSON.stringify({ claude: path.basename(CLAUDE_BINARY), order, found, labels }, null, 1));
  guard.assertClean();
  console.log('Intentos de salida fuera de loopback: 0');
} finally {
  await fake.close();
  guard.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
