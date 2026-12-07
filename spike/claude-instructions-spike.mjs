// Spike: dónde pone el CLI real de Claude el CLAUDE.md de su carpeta de cuenta y el `--append-system-prompt`, si
// resuelve los `@imports`, y que lo que Mage añade (instructionsBridge.ts) llega a una cuenta alternativa y no a la
// principal. Contra un servidor Anthropic FALSO (sin cuota, sin turnos reales): la cuenta es una clave de API de
// mentira y el HOME es una carpeta temporal.
//   node spike/claude-instructions-spike.mjs
// Sale con 1 si algo no da lo esperado.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { startFakeAnthropic } from '../scripts/fake-anthropic-messages.mjs';
import { linguiCatalogPlugin } from '../scripts/lib/linguiEsbuildPlugin.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN_MARK ='MARCA_GLOBAL_PRINCIPAL';
const IMPORT_MARK = 'MARCA_IMPORTADA';
const ALT_MARK = 'MARCA_PROPIA_ALTERNATIVA';
const CLI_TIMEOUT_MS = 120_000;

// Se resuelve ANTES de cambiar el HOME: el PATH de Windows puede traer `%USERPROFILE%` sin expandir. Por defecto la
// ruta del instalador nativo; `MAGE_CLAUDE_BIN` la sustituye.
const NATIVE_BINARY = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
const CLAUDE_BINARY = process.env.MAGE_CLAUDE_BIN ?? (fs.existsSync(NATIVE_BINARY) ? NATIVE_BINARY : execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim());

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-claude-instructions-'));
const home = path.join(root, 'home');
const mainDir = path.join(home, '.claude');
const altDir = path.join(root, 'alt');
const project = path.join(root, 'project');
for (const dir of [mainDir, altDir, project]) fs.mkdirSync(dir, { recursive: true });
// Cada variante de `@import` con su marca: la medida dice cuáles resuelve el CLI.
const IMPORT_CASES = {
  relativo: ['@extra.md', IMPORT_MARK],
  absoluto: [`@${path.join(root, 'abs.md').replaceAll('\\', '/')}`, 'MARCA_ABSOLUTO'],
  tilde: ['@~/tilde.md', 'MARCA_TILDE'],
  anidado: ['@nested.md', 'MARCA_ANIDADO'],
  profundo: ['', 'MARCA_PROFUNDO'],
  enCodigoEnLinea: ['`@incode.md`', 'MARCA_EN_CODIGO'],
  enBloqueDeCodigo: ['```\n@fenced.md\n```', 'MARCA_EN_BLOQUE'],
  pegadoAPalabra: ['correo@pegado.md', 'MARCA_PEGADO'],
  inexistenteQuedaComoTexto: ['@falta.md', '@falta.md'],
};
const importFiles = { 'extra.md': IMPORT_MARK, 'nested.md': 'MARCA_ANIDADO\n@deep.md', 'deep.md': 'MARCA_PROFUNDO', 'incode.md': 'MARCA_EN_CODIGO', 'fenced.md': 'MARCA_EN_BLOQUE', 'pegado.md': 'MARCA_PEGADO' };
for (const [name, text] of Object.entries(importFiles)) fs.writeFileSync(path.join(mainDir, name), `Texto importado: ${text}\n`);
fs.writeFileSync(path.join(root, 'abs.md'), 'MARCA_ABSOLUTO\n');
fs.writeFileSync(path.join(home, 'tilde.md'), 'MARCA_TILDE\n');
fs.writeFileSync(path.join(mainDir, 'CLAUDE.md'), `# Global\n${MAIN_MARK}\n${Object.values(IMPORT_CASES).map(([line]) => line).join('\n')}\n`);
fs.writeFileSync(path.join(altDir, 'CLAUDE.md'), `# Propio\n${ALT_MARK}\n`);

function runClaude(fake, configDir, extraArgs) {
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_API_KEY: 'sk-ant-api03-clave-falsa-del-spike',
    ANTHROPIC_BASE_URL: fake.url,
  };
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BINARY, ['-p', 'ECO hola', ...extraArgs], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill(), CLI_TIMEOUT_MS);
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('close', () => { clearTimeout(timer); resolve(output); });
  });
}

// Dónde aparece cada marca en la última petición: system prompt o mensajes.
async function measure(fake, name, configDir, extraArgs) {
  const before = fake.requests.length;
  const output = await runClaude(fake, configDir, extraArgs);
  const request = fake.requests.slice(before).find((r) => r.stream === true && r.body?.messages?.length > 0) ?? fake.requests.at(-1);
  if (request?.body === undefined) return { name, error: `sin petición al servidor falso: ${output.slice(0, 300)}` };
  const system = JSON.stringify(request.body.system ?? '');
  const messages = JSON.stringify(request.body.messages ?? []);
  const where = (mark) => ({ system: system.includes(mark), messages: messages.includes(mark) });
  const importsAt = (text) => Object.fromEntries(Object.entries(IMPORT_CASES).map(([label, [, mark]]) => [label, text.includes(mark)]));
  return { name, [MAIN_MARK]: where(MAIN_MARK), [ALT_MARK]: where(ALT_MARK), importsInMessages: importsAt(messages), importsInSystem: importsAt(system) };
}

// Lo que Mage añade al `--append-system-prompt`, con su código REAL (empaquetado con esbuild): para cada cuenta, el
// texto o null. Es lo que decide qué cuentas lo reciben.
async function mageGlobalInstructions(accountDir) {
  const bundleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-claude-instructions-bundle-'));
  try {
    const require = createRequire(path.join(repo, 'package.json'));
    const esbuild = require(path.join(repo, 'node_modules/.pnpm/esbuild@0.25.12/node_modules/esbuild'));
    const outfile = path.join(bundleDir, 'bundle.cjs');
    await esbuild.build({ entryPoints: [path.join(repo, 'spike/claude-instructions-entry.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, alias: { '@shared': path.join(repo, 'src/shared') }, plugins: [linguiCatalogPlugin(repo)], logLevel: 'error' });
    const { claudeGlobalInstructions } = createRequire(import.meta.url)(outfile);
    const realFs = { exists: fs.existsSync, readFile: (file) => fs.readFileSync(file, 'utf8'), isFile: (file) => fs.existsSync(file) && fs.statSync(file).isFile() };
    return claudeGlobalInstructions(realFs, { accountDir, claudeUserDir: mainDir, caseInsensitive: process.platform === 'win32' || process.platform === 'darwin', homeDir: home });
  } finally {
    fs.rmSync(bundleDir, { recursive: true, force: true });
  }
}

const withAppend = (text) => (text === null ? [] : ['--append-system-prompt', text]);

const fake = await startFakeAnthropic({ cwd: project, captureBodies: true });
try {
  const [forMain, forAlt] = [await mageGlobalInstructions(mainDir), await mageGlobalInstructions(altDir)];
  const results = [
    await measure(fake, 'principal, con lo que Mage le añade', mainDir, withAppend(forMain)),
    await measure(fake, 'alternativa con CLAUDE.md propio, SIN append (el fallo)', altDir, []),
    await measure(fake, 'alternativa con lo que Mage le añade', altDir, withAppend(forAlt)),
  ];
  console.log(JSON.stringify({ mageAñadeALaPrincipal: forMain !== null, mageAñadeALaAlternativa: forAlt !== null, results }, null, 1));
  const [main, alt, appended] = results;
  const ok = !results.some((r) => r.error)
    && forMain === null && forAlt !== null
    && (main[MAIN_MARK].system || main[MAIN_MARK].messages) && !main[MAIN_MARK].system
    && !alt[MAIN_MARK].system && !alt[MAIN_MARK].messages
    && appended[MAIN_MARK].system && !appended[MAIN_MARK].messages
    && appended[ALT_MARK].messages
    && ['relativo', 'absoluto', 'tilde', 'anidado', 'profundo'].every((label) => appended.importsInSystem[label])
    && ['enCodigoEnLinea', 'enBloqueDeCodigo', 'pegadoAPalabra'].every((label) => !appended.importsInSystem[label]);
  process.exitCode = ok ? 0 : 1;
} finally {
  await fake.close();
  fs.rmSync(root, { recursive: true, force: true });
}
