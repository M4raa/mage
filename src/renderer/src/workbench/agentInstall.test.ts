import { describe, expect, it } from 'vitest';
import { installCommand, installGuide, localAiGuides, type CliAgentId } from './agentInstall';

const CLI_AGENTS: readonly CliAgentId[] = ['claude', 'agy', 'codex'];

describe('agentInstall', () => {
  it.each(CLI_AGENTS)('installCommand_windows_powershellOficial (%s)', (agent) => {
    expect(installCommand(agent, 'Win32')).toMatch(/irm https:\/\/[^ ]+\/install\.ps1 \| iex/);
  });

  it.each(CLI_AGENTS)('installCommand_posix_curlOficial (%s)', (agent) => {
    for (const platform of ['MacIntel', 'Linux x86_64']) expect(installCommand(agent, platform)).toMatch(/^curl -fsSL https:\/\/[^ ]+\/install\.sh \| (ba)?sh$/);
  });

  it('installCommand_claude_elNativoQueYaEnseñabaElAviso', () => {
    expect(installCommand('claude', 'Win32')).toBe('irm https://claude.ai/install.ps1 | iex');
    expect(installCommand('claude', 'MacIntel')).toBe('curl -fsSL https://claude.ai/install.sh | bash');
  });

  it('installCommand_iaLocal_null', () => {
    expect(installCommand('local', 'Win32')).toBeNull();
    expect(installCommand('local', 'Linux x86_64')).toBeNull();
  });

  it('installGuide_cadaIa_urlHttps', () => {
    const urls = [...CLI_AGENTS.map(installGuide), ...localAiGuides('Win32').map((guide) => guide.url), ...localAiGuides('MacIntel').map((guide) => guide.url)];

    for (const url of urls) expect(new URL(url).protocol).toBe('https:');
  });

  it('localAiGuides_windows_laGuiaDeOllamaParaWindows', () => {
    expect(localAiGuides('Win32')[0]?.url).toBe('https://docs.ollama.com/windows');
    expect(localAiGuides('MacIntel')[0]?.url).toBe('https://ollama.com/download');
  });
});
