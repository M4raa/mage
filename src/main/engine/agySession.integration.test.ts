import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { agyLinkedPaths } from '@shared/agyRules';
import { defaultLinkDeps, LinkService } from '../os/linkService';
import { AgentSession } from './agentSession';
import { AgyAdapter } from './agyAdapter';
import { agyProfileSettings, writeAgyProfileSettings, type AgyProfileMode } from './agyProfile';
import { linkAgyProfile } from './agyProfileLinks';

// Integracion contra el CLI REAL de agy por ACP (consume suscripcion: 4 turnos cortos con el modelo mas barato).
// No corre en `pnpm test`; solo con MAGE_E2E_AGY=1 (el mismo recorrido contra el servidor falso SI corre siempre:
// agyAcpSession.integration.test.ts). Recorre el motor de produccion (AgyAdapter + AgentSession) con el PERFIL PROPIO
// de la suscripcion y en el modo que pregunta (`default`): un comando que pide permiso y se permite, una edicion que
// pide permiso y escribe en el cwd SIN regla `write_file` en el perfil, interrumpir otro turno a mitad
// (`session/cancel`, el proceso sigue vivo) y, en un proceso NUEVO, `session/load` de la misma conversacion, que
// conserva el contexto, con una imagen como bloque. La casa que se enlaza es FALSA (temporal): la config real de agy
// no se toca (hash antes y despues).
const RUN = process.env.MAGE_E2E_AGY === '1';
const MODEL = 'gemini-3.8-flash-low';
const TURN_TIMEOUT_MS = 180_000;
const COMMAND = 'echo plum > plum.txt';
// PNG de 1x1 rojo.
const RED_PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

// Medido: agy deja un proceso suyo con la carpeta abierta un rato despues de morir la sesion (EPERM al
// borrarla). Es del temporal del SO: si no se puede borrar ya, se avisa y se deja.
function removeLater(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch (err) {
    console.warn(`No se pudo borrar ${dir} todavia (${err instanceof Error ? err.message : String(err)}): queda en el temporal`);
  }
}

// Huella de la config REAL de agy (settings del CLI y ~/.gemini/config).
function realConfigFingerprint(): string {
  const hashes: string[] = [];
  const walk = (target: string): void => {
    if (!existsSync(target)) return;
    if (statSync(target).isDirectory()) {
      for (const entry of readdirSync(target)) walk(join(target, entry));
      return;
    }
    hashes.push(`${target}:${createHash('sha256').update(readFileSync(target)).digest('hex')}`);
  };
  [join(homedir(), '.gemini', 'antigravity-cli', 'settings.json'), join(homedir(), '.gemini', 'config')].forEach(walk);
  return createHash('sha256').update(hashes.sort().join('\n')).digest('hex');
}

// Lo mismo que hace main (prepareAgyProfile en index.ts) con una casa falsa y sin reglas del usuario.
function prepareProfile(fakeHome: string) {
  const links = new LinkService(defaultLinkDeps((level, message) => console.warn(`[${level}] ${message}`)));
  return (profileDir: string, mode: AgyProfileMode): void => {
    mkdirSync(profileDir, { recursive: true });
    const profile = realpathSync.native(profileDir);
    linkAgyProfile(
      {
        links,
        isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
        mkdir: (path) => mkdirSync(path, { recursive: true }),
        rename: renameSync,
        readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
        writeFile: (path, content) => writeFileSync(path, content, 'utf8'),
        now: () => Date.now(),
        log: (level, message) => console.warn(`[${level}] ${message}`),
      },
      { profileDir: profile, home: fakeHome, paths: agyLinkedPaths([], process.platform === 'win32') },
    );
    const settings = agyProfileSettings({ mode, profileDir: profile });
    writeAgyProfileSettings({ mkdir: (path) => mkdirSync(path, { recursive: true }), writeFile: (path, text) => writeFileSync(path, text, 'utf8') }, profile, settings);
  };
}

interface E2eDirs {
  readonly root: string;
  readonly cwd: string;
  readonly fakeHome: string;
  readonly profileDir: string;
}

// Eventos de UNA sesion, con espera por numero de `result` y cada tarjeta de permiso contestada con «Permitir».
class E2eLog {
  readonly events: MageEvent[] = [];
  session: AgentSession | null = null;
  private waiter: { readonly count: number; readonly resolve: () => void } | null = null;

  readonly emit = (event: MageEvent): void => {
    this.events.push(event);
    // Fuera del emit: AgentSession todavia esta procesando la linea que trajo la tarjeta.
    if (event.kind === 'permission_request') queueMicrotask(() => this.session?.answerPermission(event.request.requestId, { behavior: 'allow' }));
    if (this.waiter !== null && this.results() >= this.waiter.count) this.waiter.resolve();
  };

  waitResults(count: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.results() >= count) resolve();
      else this.waiter = { count, resolve };
    });
  }

  ofKind<K extends MageEvent['kind']>(kind: K): Array<Extract<MageEvent, { kind: K }>> {
    return this.events.filter((event): event is Extract<MageEvent, { kind: K }> => event.kind === kind);
  }

  text(): string {
    return this.ofKind('stream_delta').map((event) => event.text).join('');
  }

  private results(): number {
    return this.ofKind('result').length;
  }
}

function e2eDirs(): E2eDirs {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-agy-e2e-')));
  const dirs = { root, cwd: join(root, 'ws'), fakeHome: join(root, 'home'), profileDir: join(root, 'agy-profile') };
  [dirs.cwd, join(dirs.fakeHome, '.gemini', 'config')].forEach((dir) => mkdirSync(dir, { recursive: true }));
  writeFileSync(join(dirs.cwd, 'nota.txt'), 'uno', 'utf8');
  return dirs;
}

// Sesion de agy real con el perfil de la suscripcion; con `conversationId`, un proceso nuevo que hace `session/load`.
function e2eSession(dirs: E2eDirs, log: E2eLog, conversationId?: string): AgentSession {
  const session = new AgentSession({
    adapter: new AgyAdapter({ resolveApiAccount: () => null, subscriptionProfileDir: () => dirs.profileDir, prepareProfile: prepareProfile(dirs.fakeHome) }),
    params: { sessionId: 'e2e', accountDir: '', model: MODEL, cwd: dirs.cwd, ...(conversationId === undefined ? {} : { conversationId, resume: true }) },
    emit: log.emit,
  });
  log.session = session;
  return session;
}

// Proceso 1, en el modo que pregunta: comando con permiso, edicion con permiso e interrumpir a mitad.
async function firstProcessTurns(session: AgentSession, log: E2eLog): Promise<void> {
  session.sendUserMessage(`Remember the word PLUM. Use the run_command tool to run exactly this command and nothing else: ${COMMAND}. Then reply with exactly: OK`);
  await log.waitResults(1);
  session.sendUserMessage('Overwrite the file nota.txt in the current folder so that its whole content is exactly: dos. Then reply with exactly: OK');
  await log.waitResults(2);
  session.sendUserMessage('Count from 1 to 300, one number per line, no other text.');
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  session.interrupt();
  await log.waitResults(3);
}

function expectFirstProcess(log: E2eLog, dirs: E2eDirs): void {
  expect(log.ofKind('permission_request').length).toBeGreaterThanOrEqual(2); // el comando y la edicion preguntaron
  expect(existsSync(join(dirs.cwd, 'plum.txt'))).toBe(true);
  expect(readFileSync(join(dirs.cwd, 'nota.txt'), 'utf8').trim()).toBe('dos'); // escribe en el cwd sin regla write_file
  expect(log.ofKind('result')[2]?.result.subtype).toBe('interrupted');
  expect(log.ofKind('session_init')).toHaveLength(1); // interrumpir no relanza
  expectUsagePerTurn(log.events);
}

describe('AgentSession + AgyAdapter por ACP (integracion, agy real)', () => {
  it.skipIf(!RUN)(
    'acp_perfilDeSuscripcion_permisosEdicionCancelarYReanudarConImagen',
    async () => {
      const before = realConfigFingerprint();
      const dirs = e2eDirs();
      const first = new E2eLog();
      const second = new E2eLog();
      const session = e2eSession(dirs, first);
      let resumed: AgentSession | null = null;
      try {
        session.start();
        await firstProcessTurns(session, first);
        expectFirstProcess(first, dirs);
        const conversationId = first.ofKind('session_init')[0]?.sessionId ?? '';
        session.stop();
        resumed = e2eSession(dirs, second, conversationId);
        resumed.start();
        resumed.sendUserMessage('What word did I ask you to remember, and what color is this image? Two words.', [{ mediaType: 'image/png', data: RED_PIXEL_PNG }]);
        await second.waitResults(1);

        expect(second.ofKind('session_init')[0]?.sessionId).toBe(conversationId); // session/load de la misma conversacion
        expect(second.text().toUpperCase()).toContain('PLUM');
        expect(second.text().toLowerCase()).toContain('red');
        expectUsagePerTurn(second.events);
        expect(readdirSync(join(dirs.profileDir, '.gemini', 'antigravity-cli', 'conversations')).length).toBeGreaterThan(0); // en el perfil, no en el real
        expect(new LinkService(defaultLinkDeps(() => undefined)).classifyLink(join(dirs.profileDir, '.gemini', 'config'))).toBe('link');
        expect(realConfigFingerprint()).toBe(before);
      } finally {
        session.stop();
        resumed?.stop();
        removeLater(dirs.root);
      }
    },
    TURN_TIMEOUT_MS * 4,
  );
});

// Cada turno terminado trae su uso, POR TURNO tal como lo da agy.
function expectUsagePerTurn(events: readonly MageEvent[]): void {
  const done = events.flatMap((e) => (e.kind === 'result' && e.result.subtype !== 'interrupted' ? [e.result] : []));
  for (const result of done) expect(result.usage?.inputTokens ?? 0).toBeGreaterThan(0);
}
