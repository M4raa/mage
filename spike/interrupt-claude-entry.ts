// Spike: cuándo atiende `claude` un `interrupt` según el momento en que llega, con el código REAL de Mage
// (ClaudeAdapter) contra el CLI real y un servidor Anthropic FALSO (sin cuota, clave falsa). Lo empaqueta y lo lanza
// `interrupt-claude.mjs`. Tres momentos: junto al mensaje (antes del `init`), tras el `init` y con el turno ya
// generando texto.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { ClaudeAdapter, BASE_ARGS } from '../src/main/engine/claudeAdapter';
import { claudeResolverDeps, resolveClaudeBinary as resolveClaudeBinaryWith } from '../src/main/os/claudeBinaryResolver';

// Un spike corre sin empaquetar: vale MAGE_CLAUDE_BIN.
const resolveClaudeBinary = (): string => resolveClaudeBinaryWith(claudeResolverDeps(false));
import { scrubAgentEnv } from '../src/main/os/agentEnv';
import type { MageEvent } from '@shared/events';
// @ts-expect-error servidor falso en JS, sin tipos
import { startFakeAnthropic } from '../scripts/fake-anthropic-messages.mjs';

const MODEL = 'claude-haiku-4-5';
const FAKE_API_KEY = 'sk-ant-fake-mage-spike';
const POLL_MS = 20;
const WAIT_MS = 60_000;
const SETTLE_MS = 8000;
const SLOW_TURN_MS = 4000;

type Raw = Record<string, any>;
interface Mark { readonly at: number; readonly label: string }
interface CaseSpec { readonly name: string; readonly interruptWhen: 'withMessage' | 'afterInit' | 'afterFirstDelta' }

const isInit = (raw: Raw): boolean => raw.type === 'system' && raw.subtype === 'init';
const isDelta = (raw: Raw): boolean => raw.type === 'stream_event' && raw.event?.type === 'content_block_delta';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const describe = (raw: Raw): string => `${raw.type}${raw.subtype === undefined ? '' : `/${raw.subtype}`}`;

class ClaudeProcess {
  readonly adapter = new ClaudeAdapter();
  readonly raws: Raw[] = [];
  readonly marks: Mark[] = [];
  readonly events: MageEvent[] = [];
  private readonly child: ChildProcessWithoutNullStreams;
  readonly t0 = Date.now();

  constructor(cwd: string, cfg: string, fakeUrl: string) {
    const args = [...BASE_ARGS, '--session-id', randomUUID(), '--model', MODEL, '--permission-mode', 'acceptEdits'];
    const env = { ...scrubAgentEnv(process.env), CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: fakeUrl, ANTHROPIC_API_KEY: FAKE_API_KEY };
    this.child = spawn(resolveClaudeBinary(), args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.stderr.resume();
    createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line));
  }

  mark(label: string): void {
    this.marks.push({ at: Date.now() - this.t0, label });
  }

  write(payload: unknown): void {
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  async waitFor(found: (raw: Raw) => boolean, timeoutMs: number = WAIT_MS): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (!this.raws.some(found)) {
      if (Date.now() > deadline) return false;
      await sleep(POLL_MS);
    }
    return true;
  }

  results(): Raw[] {
    return this.raws.filter((raw) => raw.type === 'result');
  }

  close(): void {
    if (this.child.exitCode === null && this.child.pid !== undefined) process.kill(this.child.pid);
  }

  private receive(line: string): void {
    let raw: Raw;
    try {
      raw = JSON.parse(line) as Raw;
    } catch {
      return;
    }
    this.raws.push(raw);
    for (const event of this.adapter.normalize(raw)) this.events.push(event);
    if (raw.type === 'control_request' && raw.request?.subtype === 'hook_callback') this.write(this.adapter.encodeHookResponse(String(raw.request_id)));
    if (['system', 'result', 'control_response'].includes(raw.type) && raw.subtype !== 'hook_started' && raw.subtype !== 'hook_response') this.mark(describe(raw));
    if (isDelta(raw) && !this.marks.some((m) => m.label === 'first_delta')) this.mark('first_delta');
  }
}

async function runCase(spec: CaseSpec): Promise<Record<string, unknown>> {
  const root = mkdtempSync(join(tmpdir(), 'mage-interrupt-claude-'));
  const cwd = join(root, 'w');
  const cfg = join(root, 'cfg');
  mkdirSync(cwd);
  mkdirSync(cfg);
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }));
  const fake = await startFakeAnthropic({ cwd });
  const proc = new ClaudeProcess(cwd, cfg, fake.url);
  try {
    proc.write(proc.adapter.encodeInitialize());
    proc.write(proc.adapter.encodeUserMessage('SLOW'));
    proc.mark('message_sent');
    if (spec.interruptWhen === 'afterInit') await proc.waitFor(isInit);
    if (spec.interruptWhen === 'afterFirstDelta') await proc.waitFor(isDelta);
    proc.write(proc.adapter.encodeInterrupt());
    proc.mark('interrupt_sent');
    const gotResult = await proc.waitFor((raw) => raw.type === 'result', SLOW_TURN_MS + SETTLE_MS);
    if (gotResult) proc.mark('result_seen');
    await sleep(SETTLE_MS / 2);
    const results = proc.results().map((r) => ({ subtype: r.subtype, is_error: r.is_error, terminal_reason: r.terminal_reason, stop_reason: r.stop_reason, errors: r.errors }));
    return { name: spec.name, marks: proc.marks, results, textTurnRan: proc.raws.some((raw) => raw.type === 'assistant'), peticionesAlFalso: fake.requests.length };
  } finally {
    proc.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

// Un turno que acaba solo: lo que el adapter saca del `result` y de cualquier evento de error.
async function runCompleteTurn(prompt: string): Promise<Record<string, unknown>> {
  const root = mkdtempSync(join(tmpdir(), 'mage-interrupt-claude-'));
  const cwd = join(root, 'w');
  const cfg = join(root, 'cfg');
  mkdirSync(cwd);
  mkdirSync(cfg);
  writeFileSync(join(cfg, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }));
  const fake = await startFakeAnthropic({ cwd });
  const proc = new ClaudeProcess(cwd, cfg, fake.url);
  try {
    proc.write(proc.adapter.encodeInitialize());
    proc.write(proc.adapter.encodeUserMessage(prompt));
    await proc.waitFor((raw) => raw.type === 'result', SLOW_TURN_MS + SETTLE_MS);
    await sleep(1500);
    const rawResult = proc.raws.find((raw) => raw.type === 'result');
    const interesting = proc.events.filter((event) => ['result', 'error', 'rate_limit'].includes(event.kind));
    return { prompt, rawResult: { subtype: rawResult?.subtype, is_error: rawResult?.is_error, stop_reason: rawResult?.stop_reason, terminal_reason: rawResult?.terminal_reason }, eventos: interesting.map((event) => (event.kind === 'result' ? { kind: event.kind, isError: event.result.isError, subtype: event.result.subtype } : { kind: event.kind })) };
  } finally {
    proc.close();
    await fake.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

export async function runComplete(): Promise<Record<string, unknown>> {
  return { completos: [await runCompleteTurn('ECO hola'), await runCompleteTurn('SLOW')] };
}

export function claudeBinary(): string {
  return resolveClaudeBinary();
}

export async function run(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown>[] = [];
  for (const spec of [
    { name: 'junto-al-mensaje', interruptWhen: 'withMessage' },
    { name: 'tras-el-init', interruptWhen: 'afterInit' },
    { name: 'con-el-turno-generando', interruptWhen: 'afterFirstDelta' },
  ] as const) out.push(await runCase(spec));
  return { casos: out };
}
