import { describe, expect, it, vi } from 'vitest';
import type { AgentCliStatus, ClaudeCliStatus } from '@shared/ipc';
import { AgentDetector, checkAgentCli, detectAgents, localProbeUrls, type AgentDetectionDeps } from './agentDetection';

const CLAUDE_OK: ClaudeCliStatus = { state: 'ok', path: 'C:\\Users\\ana\\.local\\bin\\claude.exe', source: 'native', version: '2.1.335' };
const MISSING = { state: 'missing' } as const;
const OLLAMA = { label: 'Ollama', baseUrl: 'http://localhost:11434/v1' };
const LMSTUDIO = { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1' };

function deps(overrides: Partial<AgentDetectionDeps> = {}): AgentDetectionDeps {
  return {
    claude: { status: () => Promise.resolve(MISSING), recheck: () => Promise.resolve(MISSING) },
    checkAgy: () => Promise.resolve<AgentCliStatus>(MISSING),
    checkCodex: () => Promise.resolve<AgentCliStatus>(MISSING),
    hasCustomProviders: () => false,
    localProbeTargets: [OLLAMA, LMSTUDIO],
    listModels: () => Promise.reject(new Error('fetch failed')),
    ...overrides,
  };
}

describe('detectAgents', () => {
  it('detectAgents_conClaudeOk_noSondeaServidoresLocales', async () => {
    const listModels = vi.fn();

    const detection = await detectAgents(deps({ claude: { status: () => Promise.resolve(CLAUDE_OK), recheck: vi.fn() }, listModels }));

    expect(detection).toEqual({ claude: CLAUDE_OK, agy: MISSING, codex: MISSING, localServers: null });
    expect(listModels).not.toHaveBeenCalled();
  });

  it('detectAgents_conProveedorPropio_noSondeaServidoresLocales', async () => {
    const listModels = vi.fn();

    const detection = await detectAgents(deps({ hasCustomProviders: () => true, listModels }));

    expect(detection.localServers).toBeNull();
    expect(listModels).not.toHaveBeenCalled();
  });

  it('detectAgents_sinNinguna_sondeaLasUrlConocidas', async () => {
    const listModels = vi.fn(() => Promise.reject(new Error('fetch failed')));

    const detection = await detectAgents(deps({ listModels }));

    expect(listModels.mock.calls).toEqual([[OLLAMA.baseUrl], [LMSTUDIO.baseUrl]]);
    expect(detection.localServers).toEqual([]);
  });

  it('detectAgents_servidorQueListaModelos_apareceConSusModelos', async () => {
    const listModels = (baseUrl: string): Promise<readonly string[]> =>
      baseUrl === OLLAMA.baseUrl ? Promise.resolve(['qwen2.5-coder', 'llama3']) : Promise.reject(new Error('fetch failed'));

    const detection = await detectAgents(deps({ listModels }));

    expect(detection.localServers).toEqual([{ ...OLLAMA, models: ['qwen2.5-coder', 'llama3'] }]);
  });

  it('detectAgents_servidorSinModelosOCaido_noAparece', async () => {
    const listModels = (baseUrl: string): Promise<readonly string[]> =>
      baseUrl === OLLAMA.baseUrl ? Promise.resolve([]) : Promise.reject(new DOMException('timeout', 'TimeoutError'));

    const detection = await detectAgents(deps({ listModels }));

    expect(detection.localServers).toEqual([]);
  });

  it('detectAgents_agyVersionFalla_broken', async () => {
    const checkAgy = (): Promise<AgentCliStatus> =>
      checkAgentCli({
        find: () => 'agy.exe',
        spawnCommand: (args) => ({ command: 'agy.exe', args, env: {} }),
        run: () => Promise.reject(new Error('Command failed: agy.exe --version')),
      });

    const detection = await detectAgents(deps({ checkAgy }));

    expect(detection.agy).toEqual({ state: 'broken', path: 'agy.exe', detail: 'Command failed: agy.exe --version' });
  });

  it('detectAgents_recheck_vuelveAMedirLasCuatro', async () => {
    const claude = { status: vi.fn(() => Promise.resolve<ClaudeCliStatus>(MISSING)), recheck: vi.fn(() => Promise.resolve(CLAUDE_OK)) };
    const checkAgy = vi.fn(() => Promise.resolve<AgentCliStatus>(MISSING));
    const checkCodex = vi.fn(() => Promise.resolve<AgentCliStatus>(MISSING));
    const listModels = vi.fn(() => Promise.reject(new Error('fetch failed')));
    const detector = new AgentDetector(deps({ claude, checkAgy, checkCodex, listModels }));

    await detector.detect();
    await detector.detect();
    const rechecked = await detector.recheck();

    expect(claude.status).toHaveBeenCalledOnce();
    expect(claude.recheck).toHaveBeenCalledOnce();
    expect(checkAgy).toHaveBeenCalledTimes(2);
    expect(checkCodex).toHaveBeenCalledTimes(2);
    expect(listModels).toHaveBeenCalledTimes(2);
    expect(rechecked.claude).toEqual(CLAUDE_OK);
  });
});

describe('checkAgentCli', () => {
  it('checkAgentCli_sinBinario_missingSinLanzarNada', async () => {
    const spawnCommand = vi.fn();

    const status = await checkAgentCli({ find: () => null, spawnCommand, run: vi.fn() });

    expect(status).toEqual(MISSING);
    expect(spawnCommand).not.toHaveBeenCalled();
  });

  it('checkAgentCli_scriptFalso_lanzaLaOrdenConVersion', async () => {
    const run = vi.fn(() => Promise.resolve('9.9.9 (fake)\n'));

    const status = await checkAgentCli({ find: () => 'fake.mjs', spawnCommand: (args) => ({ command: 'electron.exe', args: ['fake.mjs', ...args], env: { ELECTRON_RUN_AS_NODE: '1' } }), run });

    expect(status).toEqual({ state: 'ok', path: 'fake.mjs', version: '9.9.9' });
    expect(run).toHaveBeenCalledWith({ command: 'electron.exe', args: ['fake.mjs', '--version'], env: { ELECTRON_RUN_AS_NODE: '1' } });
  });
});

describe('localProbeUrls', () => {
  it('localProbeUrls_sinVariable_lasDeLasPlantillas', () => {
    expect(localProbeUrls(false, undefined)).toEqual([OLLAMA, LMSTUDIO]);
  });

  it('localProbeUrls_variableSinEmpaquetar_sustituyeLasConocidas', () => {
    expect(localProbeUrls(false, ' http://127.0.0.1:5123/v1 ,,http://localhost:11434/v1')).toEqual([
      { label: '127.0.0.1:5123', baseUrl: 'http://127.0.0.1:5123/v1' },
      OLLAMA,
    ]);
  });

  it('localProbeUrls_empaquetada_ignoraLaVariable', () => {
    expect(localProbeUrls(true, 'http://127.0.0.1:5123/v1')).toEqual([OLLAMA, LMSTUDIO]);
  });
});
