// Spike: ¿ve el CLI de Claude una skill añadida (o borrada) en `<config>/skills/` A MITAD de sesión, sin reiniciarse?
//
// Contra: el `claude` REAL en stream-json (como lo lanza Mage) + `scripts/fake-anthropic-messages.mjs` en 127.0.0.1, con un
// `CLAUDE_CONFIG_DIR` temporal y una clave FALSA. Ni cuenta real ni cuota. Mide:
//   M0  control: una skill creada ANTES de arrancar sale en el primer `initialize` (si no, el resto no significa nada).
//   M1  los comandos del primer `initialize`.
//   M2  crea `<config>/skills/mage-spike-nueva/SKILL.md` y pide otro `initialize` SIN turno: ¿sale?
//   M3  un turno «ECO hola» y otro `initialize` tras su `result`: ¿sale?
//   M4  un turno `/mage-spike-nueva`: ¿la petición al servidor lleva el cuerpo de la skill, o el CLI dice que no existe?
//   M5  lo mismo que M2–M4 tras BORRAR la skill.
//   M6  tras M4 (y tras M5): un turno `/reload-skills` (comando del propio CLI) y otro `initialize`: ¿ahora sí?
//
// Uso:  node spike/claude-skills-reload-spike.mjs [--out <fichero>]   (por defecto .verify-out/claude-skills-reload-spike.json)
// Sale con 0 si todas las medidas llegaron a su respuesta y con 1 si alguna no llegó.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeAnthropic } from '../scripts/fake-anthropic-messages.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = path.resolve(outIndex === -1 ? path.join(repo, '.verify-out', 'claude-skills-reload-spike.json') : (args[outIndex + 1] ?? ''));
const CLAUDE = process.platform === 'win32' ? 'claude.exe' : 'claude';
const STEP_TIMEOUT_MS = 60_000;
const FAKE_KEY = 'sk-ant-fake-skills-reload';
const NEW_SKILL = 'mage-spike-nueva';
const CONTROL_SKILL = 'mage-spike-previa';
const BODY_MARKER = 'CUERPO-DE-LA-SKILL-MAGE-SPIKE';
const CREDENTIAL_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY'];

function scrubbedEnv(extra) {
  const env = { ...process.env };
  for (const name of CREDENTIAL_VARS) delete env[name];
  return { ...env, ...extra };
}

function claudeVersion() {
  const result = spawnSync(CLAUDE, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true, env: scrubbedEnv({}) });
  return `${result.stdout ?? ''}`.trim() || `desconocida (${result.error?.message ?? result.stderr})`;
}

function writeSkill(configDir, name) {
  const dir = path.join(configDir, 'skills', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Skill de prueba del spike\n---\n\n${BODY_MARKER} ${name}\n`);
}

// Un `claude` vivo con dos esperas: la respuesta a un control_request por su id y el siguiente `result`.
function startClaude({ cwd, env }) {
  const cliArgs = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--model', 'haiku'];
  const child = spawn(CLAUDE, cliArgs, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiters = [];
  const send = (value) => child.stdin.write(`${JSON.stringify(value)}\n`);
  const handle = (event) => {
    const index = waiters.findIndex((w) => w.match(event));
    if (index >= 0) waiters.splice(index, 1)[0].resolve(event);
  };
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line.length > 0) handle(JSON.parse(line));
    }
  });
  child.stderr.resume();
  const waitFor = (match) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), STEP_TIMEOUT_MS);
    waiters.push({ match, resolve: (event) => { clearTimeout(timer); resolve(event); } });
  });
  let seq = 0;
  const initialize = async () => {
    const id = `init-${++seq}`;
    const reply = waitFor((e) => e.type === 'control_response' && e.response?.request_id === id);
    send({ type: 'control_request', request_id: id, request: { subtype: 'initialize', hooks: {} } });
    const event = await reply;
    return event === null ? null : (event.response?.response?.commands ?? []).map((c) => c.name);
  };
  const turn = async (text) => {
    const reply = waitFor((e) => e.type === 'result');
    send({ type: 'user', message: { role: 'user', content: text } });
    return reply;
  };
  return { initialize, turn, pid: child.pid, kill: () => child.kill() };
}

// M4: lo que pasó con un turno `/skill`: si el CLI llamó al modelo, si la expandió y qué contestó. El falso contesta
// «ECO: <último texto del usuario>»: si el CLI no la reconoce, ese texto es el `/nombre` literal; si la reconoce, su cuerpo.
// (Mirar el marcador en `rawTail` no vale tras la primera expansión: arrastra el historial.)
async function invokeSkill(claude, fake) {
  const before = fake.requests.length;
  const result = await claude.turn(`/${NEW_SKILL}`);
  const text = result === null ? null : String(result.result ?? result.subtype);
  return {
    peticionesAlServidor: fake.requests.length - before,
    expandida: text === null ? null : !text.includes(`/${NEW_SKILL}`),
    resultado: text === null ? null : text.slice(0, 120),
  };
}

// M6: el comando `/reload-skills` del propio CLI (sale en su catálogo): ¿llama al modelo?, ¿y luego sí la ve?
async function measureReload(claude, fake) {
  const before = fake.requests.length;
  const result = await claude.turn('/reload-skills');
  const after = await claude.initialize();
  return {
    peticionesAlServidor: fake.requests.length - before,
    resultado: result === null ? null : String(result.result ?? result.subtype).slice(0, 200),
    laVeTrasRecargar: after === null ? null : after.includes(NEW_SKILL),
    invocacion: await invokeSkill(claude, fake),
  };
}

async function measureAfterChange(claude, fake) {
  const sinTurno = await claude.initialize();
  const eco = await claude.turn('ECO hola');
  const trasTurno = await claude.initialize();
  return {
    sinTurno: sinTurno === null ? null : sinTurno.includes(NEW_SKILL),
    trasTurno: eco === null || trasTurno === null ? null : trasTurno.includes(NEW_SKILL),
    invocacion: await invokeSkill(claude, fake),
    M6_reloadSkills: await measureReload(claude, fake),
  };
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mage-skills-reload-'));
  const [work, config, home] = ['work', 'config', 'home'].map((name) => path.join(root, name));
  for (const dir of [work, config, home]) fs.mkdirSync(dir);
  writeSkill(config, CONTROL_SKILL);
  const fake = await startFakeAnthropic({ cwd: work });
  // HOME propio también: sin él el CLI lee las skills de la carpeta personal del usuario.
  const env = scrubbedEnv({ CLAUDE_CONFIG_DIR: config, HOME: home, USERPROFILE: home, ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: FAKE_KEY });
  const claude = startClaude({ cwd: work, env });
  try {
    const first = await claude.initialize();
    const measures = {
      M0_controlEnElPrimero: first === null ? null : first.includes(CONTROL_SKILL),
      M1_comandos: first,
    };
    writeSkill(config, NEW_SKILL);
    measures.M2_M4_anadida = await measureAfterChange(claude, fake);
    fs.rmSync(path.join(config, 'skills', NEW_SKILL), { recursive: true, force: true });
    measures.M5_borrada = await measureAfterChange(claude, fake);
    return measures;
  } finally {
    claude.kill();
    await fake.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

const version = claudeVersion();
console.log(`claude --version: ${version}`);
const measures = await main();
console.log(JSON.stringify({ ...measures, M1_comandos: `${measures.M1_comandos?.length ?? 'sin respuesta'} comandos: ${measures.M1_comandos?.join(', ')}` }, null, 2));
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, `${JSON.stringify({ claudeVersion: version, ...measures }, null, 2)}\n`);
console.log(`JSON: ${outFile}`);
const values = [measures.M0_controlEnElPrimero, measures.M2_M4_anadida.sinTurno, measures.M2_M4_anadida.trasTurno, measures.M5_borrada.sinTurno, measures.M5_borrada.trasTurno];
process.exitCode = values.includes(null) ? 1 : 0;
