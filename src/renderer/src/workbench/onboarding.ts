import type { AgentCliStatus, AgentDetection, ClaudeCliSource, ClaudeCliStatus, LocalServer } from '@shared/ipc';
import type { CustomProvider } from '@shared/providers';
import { ONBOARDING_VERSION } from '@shared/settings';
import type { AppSettings } from '@shared/settings';
import type { InstallTask, InstallTaskResult } from '@shared/installOptions';
import type { Account } from './types';
import { installCommand, installGuide, localAiGuides, type CliAgentId, type LocalAiGuide } from './agentInstall';

// Lógica PURA de la bienvenida de Mage. Sin DOM y sin IPC: se prueba en Vitest; la pantalla (WelcomeFlow.tsx) solo
// pinta lo que sale de aquí.

// 'full' = la bienvenida entera (primer arranque o «Volver a verlo»); 'agents' = solo «Tus IAs», porque no queda
// ninguna IA utilizable.
export type WelcomeMode = 'hidden' | 'full' | 'agents';
export type WelcomeStep = 'welcome' | 'options' | 'agents' | 'preparing' | 'done';

export interface WelcomeModeInput {
  readonly settings: AppSettings;
  readonly settingsLoaded: boolean;
  readonly detection: AgentDetection | null;
  readonly isMainWindow: boolean;
  readonly settingsOpen: boolean;
}

// Solo con los ajustes reales ya cargados: con los de serie (versión 0) la app parecería una instalación nueva. Con
// Ajustes abierto no se tapa (se llega a él desde «Usar un servidor…»); al cerrarlo, la compuerta vuelve si sigue sin
// IA. Sin la detección aún, el workbench no se tapa esperándola.
export function welcomeMode(input: WelcomeModeInput): WelcomeMode {
  if (!input.settingsLoaded || !input.isMainWindow || input.settingsOpen) return 'hidden';
  if (input.settings.onboardingCompletedVersion < ONBOARDING_VERSION) return 'full';
  if (input.detection === null) return 'hidden';
  return hasUsableAgent(input.detection, input.settings.customProviders) ? 'hidden' : 'agents';
}

// Un proveedor propio dado de alta cuenta sin sondearlo (si está caído, lo dirá el chat); un servidor local detectado
// pero sin dar de alta, no. Sin la detección aún, solo cuentan los proveedores propios.
export function hasUsableAgent(detection: AgentDetection | null, customProviders: readonly CustomProvider[]): boolean {
  return readyCliAgents(detection).length > 0 || customProviders.length > 0;
}

export function welcomeSteps(mode: WelcomeMode): readonly WelcomeStep[] {
  if (mode === 'full') return ['welcome', 'options', 'agents', 'preparing', 'done'];
  if (mode === 'agents') return ['agents'];
  return [];
}

// Paso siguiente/anterior dentro de los del modo, o null en los extremos.
export function stepAfter(steps: readonly WelcomeStep[], step: WelcomeStep): WelcomeStep | null {
  const index = steps.indexOf(step);
  return index < 0 ? null : (steps[index + 1] ?? null);
}

export function stepBefore(steps: readonly WelcomeStep[], step: WelcomeStep): WelcomeStep | null {
  const index = steps.indexOf(step);
  return index <= 0 ? null : (steps[index - 1] ?? null);
}

// Nombres de producto: no se traducen.
export const CLI_AGENT_NAMES: Readonly<Record<CliAgentId, string>> = {
  claude: 'Claude Code',
  agy: 'Gemini · Antigravity',
  codex: 'Codex',
};

const CLI_AGENT_ORDER: readonly CliAgentId[] = ['claude', 'agy', 'codex'];

export interface CliAgentRow {
  readonly kind: 'cli';
  readonly id: CliAgentId;
  readonly name: string;
  readonly state: 'ok' | 'missing' | 'broken';
  readonly path: string | null;
  readonly version: string | null;
  readonly source: ClaudeCliSource | null; // solo Claude dice de dónde sale
  readonly detail: string | null; // el motivo de un binario roto
  readonly command: string;
  readonly guide: string;
}

export interface LocalAgentRow {
  readonly kind: 'local';
  readonly providers: readonly string[]; // etiquetas de los proveedores propios dados de alta
  readonly servers: readonly LocalServer[] | null; // null = no se sondeó
  readonly guides: readonly LocalAiGuide[];
}

export type AgentRow = CliAgentRow | LocalAgentRow;

// Una fila por IA, en el orden de la maqueta, con su estado medido y cómo instalarla en este SO.
export function agentRows(detection: AgentDetection, customProviders: readonly CustomProvider[], platform: string): readonly AgentRow[] {
  const cliRows = CLI_AGENT_ORDER.map((id): CliAgentRow => cliRow(id, detection[id], platform));
  const localRow: LocalAgentRow = {
    kind: 'local',
    providers: customProviders.map((provider) => provider.label),
    servers: detection.localServers,
    guides: localAiGuides(platform),
  };
  return [...cliRows, localRow];
}

function cliRow(id: CliAgentId, status: AgentCliStatus | ClaudeCliStatus, platform: string): CliAgentRow {
  const base = { kind: 'cli', id, name: CLI_AGENT_NAMES[id], command: installCommand(id, platform), guide: installGuide(id) } as const;
  const source: ClaudeCliSource | null = 'source' in status ? status.source : null;
  if (status.state === 'missing') return { ...base, state: 'missing', path: null, version: null, source: null, detail: null };
  if (status.state === 'broken') return { ...base, state: 'broken', path: status.path, version: null, source, detail: status.detail };
  return { ...base, state: 'ok', path: status.path, version: status.version, source, detail: null };
}

function readyCliAgents(detection: AgentDetection | null): readonly CliAgentId[] {
  if (detection === null) return [];
  return CLI_AGENT_ORDER.filter((id) => detection[id].state === 'ok');
}

export type PreparingRowState = 'pending' | 'running' | 'ok' | 'failed';

export interface PreparingRow extends InstallTask {
  readonly state: PreparingRowState;
  readonly ms: number | null;
  readonly error: string | null;
}

export interface PreparingView {
  readonly rows: readonly PreparingRow[];
  readonly done: number;
  readonly total: number;
  // Todas contestadas, salieran o no: un fallo se enseña en su fila y no impide seguir.
  readonly finished: boolean;
  readonly nothingToPrepare: boolean;
}

// «Preparando»: las tareas en orden con lo que ha contestado main hasta ahora; la primera sin contestar está en marcha.
export function preparingRows(tasks: readonly InstallTask[], results: readonly InstallTaskResult[]): PreparingView {
  const rows = tasks.map((task, index): PreparingRow => {
    const result = results[index];
    if (result === undefined) return { ...task, state: index === results.length ? 'running' : 'pending', ms: null, error: null };
    return { ...task, state: result.ok ? 'ok' : 'failed', ms: result.ms, error: result.error ?? null };
  });
  const done = Math.min(results.length, tasks.length);
  return { rows, done, total: tasks.length, finished: done === tasks.length, nothingToPrepare: tasks.length === 0 };
}

// «Terminal: mage chat» en el paso final solo si el PATH se puso de verdad.
export function pathWasAdded(results: readonly InstallTaskResult[]): boolean {
  return results.some((result) => result.id === 'path' && result.enable && result.ok);
}

// Con Claude por defecto hace falta una cuenta suya con sesión (o con clave de API) para la primera conversación.
export function needsClaudeAccount(defaultProvider: string, accounts: readonly Pick<Account, 'providerId' | 'loginStatus' | 'apiBilled'>[]): boolean {
  if (defaultProvider !== 'claude') return false;
  return !accounts.some((account) => account.providerId === 'claude' && (account.loginStatus === 'logged_in' || account.apiBilled));
}

// Las IAs con las que se puede trabajar ya, para el paso final: los CLI en `ok` y los proveedores propios.
export function readyAgentNames(detection: AgentDetection | null, customProviders: readonly CustomProvider[]): readonly string[] {
  const cli = readyCliAgents(detection).map((id) => CLI_AGENT_NAMES[id]);
  return [...cli, ...customProviders.map((provider) => provider.label)];
}
