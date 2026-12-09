import { existsSync } from 'node:fs';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID, runsOnMageRuntime } from '@shared/providers';
import { AgentSession, type AgentSessionDeps } from './agentSession';
import type { LaunchParams, ProviderAdapter } from './providerAdapter';
import type { ManagedSession } from './sessionManager';
import { resolveTranscriptPath } from '../transcripts/transcriptPath';

// Que runtime ejecuta cada proveedor: el proveedor decide, y uno sin runtime conocido falla aqui en vez de caer en otro.
//   - claude, agy, codex: su CLI real sobre `AgentSession`.
//   - custom:* (endpoints OpenAI-compatibles del usuario): el runtime propio de Mage.
// Un fabricante con CLI nunca va por el runtime: es la guarda de que reescribir el motor no abre otra via de facturacion.

export type SessionBase = Pick<AgentSessionDeps, 'params' | 'emit' | 'log'>;

export interface SessionFactoryDeps {
  readonly buildAdapter: (provider: string) => ProviderAdapter;
  readonly buildRuntime: (provider: string, base: SessionBase) => ManagedSession;
  readonly prepareCwd?: AgentSessionDeps['prepareCwd'];
  readonly createAgentSession?: (deps: AgentSessionDeps) => ManagedSession;
  readonly fileExists?: (path: string) => boolean;
}

const CLI_PROVIDERS: readonly string[] = [CLAUDE_PROVIDER_ID, AGY_PROVIDER_ID, CODEX_PROVIDER_ID];

export function createSessionFor(provider: string, base: SessionBase, deps: SessionFactoryDeps): ManagedSession {
  const createAgent = deps.createAgentSession ?? ((agentDeps: AgentSessionDeps) => new AgentSession(agentDeps));
  if (CLI_PROVIDERS.includes(provider)) {
    return createAgent({
      ...base,
      adapter: deps.buildAdapter(provider),
      ...(deps.prepareCwd === undefined ? {} : { prepareCwd: deps.prepareCwd }),
      ...(provider === CLAUDE_PROVIDER_ID ? { hasPersistedConversation: claudeTranscriptExists(deps.fileExists ?? existsSync) } : {}),
    });
  }
  if (runsOnMageRuntime(provider)) return deps.buildRuntime(provider, base);
  throw new Error(`Proveedor sin runtime: ${JSON.stringify(provider)}`);
}

// Claude reanuda por el id de Mage: su conversacion existe si esta su transcripcion bajo la cuenta y el cwd de arranque.
function claudeTranscriptExists(fileExists: (path: string) => boolean): (params: LaunchParams) => boolean {
  return (params) => fileExists(resolveTranscriptPath(params.accountDir, params.cwd, params.sessionId));
}
