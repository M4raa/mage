// Cómo se instala cada IA: el comando oficial de su fabricante por SO y su guía. Mage los enseña para copiarlos; nunca
// ejecuta un instalador. Una sola tabla para la bienvenida y el aviso de Claude ausente.

export type CliAgentId = 'claude' | 'agy' | 'codex';

interface PerPlatform {
  readonly windows: string;
  readonly posix: string;
}

interface CliInstall {
  readonly command: PerPlatform;
  readonly guide: string;
}

const CLI_INSTALL: Readonly<Record<CliAgentId, CliInstall>> = {
  claude: {
    command: { windows: 'irm https://claude.ai/install.ps1 | iex', posix: 'curl -fsSL https://claude.ai/install.sh | bash' },
    guide: 'https://code.claude.com/docs/en/setup',
  },
  agy: {
    command: { windows: 'irm https://antigravity.google/cli/install.ps1 | iex', posix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' },
    guide: 'https://antigravity.google/docs/getting-started?tab=cli',
  },
  codex: {
    command: { windows: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"', posix: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' },
    guide: 'https://github.com/openai/codex',
  },
};

// Una IA local no tiene comando: se instala el servidor desde su web.
const OLLAMA_GUIDE: PerPlatform = { windows: 'https://docs.ollama.com/windows', posix: 'https://ollama.com/download' };
const LM_STUDIO_GUIDE = 'https://lmstudio.ai/docs/developer/core/server';

export interface LocalAiGuide {
  readonly label: string;
  readonly url: string;
}

// `platform` es `navigator.platform` ('Win32', 'MacIntel', 'Linux x86_64').
function isWindows(platform: string): boolean {
  return platform.toLowerCase().startsWith('win');
}

// null = esa IA no se instala con un comando (la local).
export function installCommand(agent: CliAgentId, platform: string): string;
export function installCommand(agent: CliAgentId | 'local', platform: string): string | null;
export function installCommand(agent: CliAgentId | 'local', platform: string): string | null {
  if (agent === 'local') return null;
  const { command } = CLI_INSTALL[agent];
  return isWindows(platform) ? command.windows : command.posix;
}

export function installGuide(agent: CliAgentId): string {
  return CLI_INSTALL[agent].guide;
}

export function localAiGuides(platform: string): readonly LocalAiGuide[] {
  return [
    { label: 'Ollama', url: isWindows(platform) ? OLLAMA_GUIDE.windows : OLLAMA_GUIDE.posix },
    { label: 'LM Studio', url: LM_STUDIO_GUIDE },
  ];
}
