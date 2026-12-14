import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AgentSessionDeps } from './agentSession';
import type { ManagedSession } from './sessionManager';
import type { ProviderAdapter } from './providerAdapter';
import { createSessionFor, type SessionBase, type SessionFactoryDeps } from './sessionFactory';

const BASE = { params: { sessionId: 's', accountDir: '/a', model: 'm', cwd: '/p' }, emit: () => undefined } as SessionBase;
const RUNTIME = { kind: 'runtime' } as unknown as ManagedSession;
const AGENT = { kind: 'agent' } as unknown as ManagedSession;

function deps() {
  const buildAdapter = vi.fn((_provider: string) => ({}) as ProviderAdapter);
  const buildRuntime = vi.fn(() => RUNTIME);
  const factory: SessionFactoryDeps = { buildAdapter, buildRuntime, createAgentSession: () => AGENT };
  return { factory, buildAdapter, buildRuntime };
}

describe('createSessionFor', () => {
  it('create_cliProviders_neverUseRuntime', () => {
    const { factory, buildRuntime, buildAdapter } = deps();

    const sessions = ['claude', 'agy', 'codex'].map((provider) => createSessionFor(provider, BASE, factory));

    expect(sessions).toEqual([AGENT, AGENT, AGENT]);
    expect(buildRuntime).not.toHaveBeenCalled();
    expect(buildAdapter.mock.calls.map(([provider]) => provider)).toEqual(['claude', 'agy', 'codex']);
  });

  it('create_soloClaude_recibeSiHayTranscripcionEnSuCuentaYCwd', () => {
    const seen: AgentSessionDeps[] = [];
    const checked: string[] = [];
    const factory: SessionFactoryDeps = {
      ...deps().factory,
      createAgentSession: (agentDeps) => { seen.push(agentDeps); return AGENT; },
      fileExists: (path) => { checked.push(path); return true; },
    };

    for (const provider of ['claude', 'agy', 'codex']) createSessionFor(provider, BASE, factory);

    expect(seen.map((d) => d.hasPersistedConversation !== undefined)).toEqual([true, false, false]);
    expect(seen[0]!.hasPersistedConversation!({ ...BASE.params, sessionId: 'otro' })).toBe(true);
    expect(checked).toEqual([join('/a', 'projects', '-p', 'otro.jsonl')]);
  });

  it('create_custom_usesRuntime', () => {
    const { factory } = deps();

    expect(createSessionFor('custom:ollama', BASE, factory)).toBe(RUNTIME);
  });

  it('create_retiredCloudBuiltIns_throwWithoutFallingIntoTheRuntime', () => {
    // `openai` y `gemini` no tienen runtime y nunca caen al propio.
    const { factory, buildRuntime } = deps();

    expect(() => createSessionFor('openai', BASE, factory)).toThrow(/openai/);
    expect(buildRuntime).not.toHaveBeenCalled();
  });

  it('create_unknownProvider_throwsWithProvider', () => {
    const { factory } = deps();

    expect(() => createSessionFor('desconocido', BASE, factory)).toThrow(/desconocido/);
  });
});
