import type { AgentCliStatus, AgentDetection, ClaudeCliStatus, LocalServer } from '@shared/ipc';
import { PROVIDER_TEMPLATES } from '@shared/providers';
import type { AgentSpawnCommand } from './agentBinaryResolver';
import { checkCliHealth } from './claudeCliStatus';
import { testOnlyEnv } from './testOnlyEnv';

// Qué IAs hay en el equipo: Claude Code, agy, Codex y, solo si no hay ninguna otra, un servidor local en los puertos
// conocidos. La bienvenida de Mage la usa para exigir al menos una.

// Un servidor local que no contesta en este plazo se da por apagado: el sondeo no puede retrasar la bienvenida.
export const LOCAL_SERVER_PROBE_TIMEOUT_MS = 1_500;

export interface LocalProbeTarget {
  readonly label: string;
  readonly baseUrl: string;
}

// Los puertos conocidos (las plantillas de Ollama y LM Studio); sin empaquetar, `MAGE_LOCAL_AI_PROBE_URLS` (URLs separadas
// por comas) los sustituye para probar sin un servidor real.
export function localProbeUrls(isPackaged: boolean, envValue: string | undefined): readonly LocalProbeTarget[] {
  const override = testOnlyEnv(isPackaged, envValue);
  if (override === undefined || override.trim().length === 0) {
    return PROVIDER_TEMPLATES.map((template) => ({ label: template.label, baseUrl: template.baseUrl }));
  }
  return override
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url.length > 0)
    .map((baseUrl) => ({ label: labelForUrl(baseUrl), baseUrl }));
}

// La etiqueta de la plantilla con esa URL; si no es de ninguna, su host y puerto.
function labelForUrl(baseUrl: string): string {
  const template = PROVIDER_TEMPLATES.find((candidate) => candidate.baseUrl === baseUrl);
  if (template !== undefined) return template.label;
  return URL.canParse(baseUrl) ? new URL(baseUrl).host : baseUrl;
}

export interface AgentCliCheckDeps {
  // Ruta del binario, o null si no está.
  readonly find: () => string | null;
  // Cómo lanzar `<cli> <args>` (un override `.mjs` se lanza con el Node de Electron).
  readonly spawnCommand: (args: readonly string[]) => AgentSpawnCommand;
  // stdout de la orden, con el entorno ya saneado más el de la orden; rechaza si falla o se pasa de plazo.
  readonly run: (command: AgentSpawnCommand) => Promise<string>;
}

// Salud de agy o Codex: la misma regla que Claude.
export function checkAgentCli(deps: AgentCliCheckDeps): Promise<AgentCliStatus> {
  return checkCliHealth({
    find: () => {
      const path = deps.find();
      return path === null ? null : { path };
    },
    runVersion: () => deps.run(deps.spawnCommand(['--version'])),
  });
}

export interface AgentDetectionDeps {
  readonly claude: { readonly status: () => Promise<ClaudeCliStatus>; readonly recheck: () => Promise<ClaudeCliStatus> };
  readonly checkAgy: () => Promise<AgentCliStatus>;
  readonly checkCodex: () => Promise<AgentCliStatus>;
  readonly hasCustomProviders: () => boolean;
  readonly localProbeTargets: readonly LocalProbeTarget[];
  // Ids de `GET <baseUrl>/models`, con su propio plazo; rechaza si el servidor no contesta.
  readonly listModels: (baseUrl: string) => Promise<readonly string[]>;
}

// `recheck` vuelve a medir Claude; sin él se usa la medida que ya hizo (o está haciendo) el arranque.
export async function detectAgents(deps: AgentDetectionDeps, recheck = false): Promise<AgentDetection> {
  const [claude, agy, codex] = await Promise.all([recheck ? deps.claude.recheck() : deps.claude.status(), deps.checkAgy(), deps.checkCodex()]);
  const anyCliOk = [claude, agy, codex].some((status) => status.state === 'ok');
  const localServers = anyCliOk || deps.hasCustomProviders() ? null : await probeLocalServers(deps);
  return { claude, agy, codex, localServers };
}

// Un servidor caído o que no lista ningún modelo no se ofrece: no hay nada que dar de alta.
async function probeLocalServers(deps: AgentDetectionDeps): Promise<readonly LocalServer[]> {
  const results = await Promise.allSettled(deps.localProbeTargets.map((target) => deps.listModels(target.baseUrl)));
  const servers: LocalServer[] = [];
  results.forEach((result, index) => {
    const target = deps.localProbeTargets[index];
    if (target === undefined || result.status === 'rejected' || result.value.length === 0) return;
    servers.push({ label: target.label, baseUrl: target.baseUrl, models: result.value });
  });
  return servers;
}

// La medida cacheada para la IPC: la primera la lanza y las siguientes la comparten; `recheck` mide de nuevo las cuatro.
export class AgentDetector {
  private pending: Promise<AgentDetection> | null = null;

  constructor(private readonly deps: AgentDetectionDeps) {}

  detect(): Promise<AgentDetection> {
    this.pending ??= this.measure(false);
    return this.pending;
  }

  recheck(): Promise<AgentDetection> {
    this.pending = this.measure(true);
    return this.pending;
  }

  // Una medida que lanza no se queda cacheada: la siguiente petición vuelve a medir.
  private measure(recheck: boolean): Promise<AgentDetection> {
    const measuring = detectAgents(this.deps, recheck);
    measuring.catch(() => {
      if (this.pending === measuring) this.pending = null;
    });
    return measuring;
  }
}
