import { create } from 'zustand';
import type { ClaudeCliSource, ClaudeCliStatus } from '@shared/ipc';
import type { Translate } from '@shared/i18n/translator';

// Comandos oficiales de instalación de Claude Code. Mage los enseña para copiarlos; nunca los ejecuta.
const INSTALL_COMMAND_WINDOWS = 'irm https://claude.ai/install.ps1 | iex';
const INSTALL_COMMAND_POSIX = 'curl -fsSL https://claude.ai/install.sh | bash';

// `platform` es `navigator.platform` ('Win32', 'MacIntel', 'Linux x86_64').
export function installCommandFor(platform: string): string {
  return platform.toLowerCase().startsWith('win') ? INSTALL_COMMAND_WINDOWS : INSTALL_COMMAND_POSIX;
}

export interface CliNoticeModel {
  readonly title: string;
  readonly text: string;
  readonly command: string;
}

// Aviso encima del prompt de una pestaña de Claude; null = nada que avisar (instalado o aún sin medir).
export function cliNoticeModel(status: ClaudeCliStatus | null, platform: string, t: Translate): CliNoticeModel | null {
  if (status === null || status.state === 'ok') return null;
  const command = installCommandFor(platform);
  if (status.state === 'missing') return { title: t('chat.claudeCli.missingTitle'), text: t('chat.claudeCli.missingText'), command };
  return { title: t('chat.claudeCli.brokenTitle'), text: t('chat.claudeCli.brokenText', { path: status.path, detail: status.detail }), command };
}

const SOURCE_KEYS = {
  native: 'settings.accounts.claudeCli.source.native',
  npm: 'settings.accounts.claudeCli.source.npm',
  override: 'settings.accounts.claudeCli.source.override',
  path: 'settings.accounts.claudeCli.source.path',
} as const satisfies Record<ClaudeCliSource, string>;

// Ajustes › Cuentas: qué binario usa Mage, qué versión y de dónde sale.
export function claudeCliRowText(status: ClaudeCliStatus, t: Translate): string {
  if (status.state === 'missing') return t('settings.accounts.claudeCli.missing');
  if (status.state === 'broken') return t('settings.accounts.claudeCli.broken', { detail: status.detail });
  return t('settings.accounts.claudeCli.value', { path: status.path, version: status.version, source: t(SOURCE_KEYS[status.source]) });
}

export interface ClaudeCliApi {
  readonly getClaudeCliStatus: () => Promise<ClaudeCliStatus>;
  readonly recheckClaudeCli: () => Promise<ClaudeCliStatus>;
}

interface ClaudeCliState {
  readonly status: ClaudeCliStatus | null;
  readonly checking: boolean;
  // Pide el estado a main una vez (main lo mide al arrancar); las pestañas y Ajustes comparten la respuesta.
  load: () => Promise<void>;
  recheck: () => Promise<void>;
}

export function createClaudeCliStore(api: ClaudeCliApi) {
  let first: Promise<void> | null = null;
  return create<ClaudeCliState>((set) => ({
    status: null,
    checking: false,
    load: () => {
      first ??= api.getClaudeCliStatus().then(
        (status) => set({ status }),
        (err: unknown) => {
          first = null;
          throw err;
        },
      );
      return first;
    },
    recheck: async () => {
      set({ checking: true });
      try {
        set({ status: await api.recheckClaudeCli() });
      } finally {
        set({ checking: false });
      }
    },
  }));
}

export const useClaudeCliStore = createClaudeCliStore({
  getClaudeCliStatus: () => window.mage.getClaudeCliStatus(),
  recheckClaudeCli: () => window.mage.recheckClaudeCli(),
});
