import { describe, expect, it } from 'vitest';
import type { AgentDetection } from '@shared/ipc';
import type { CustomProvider } from '@shared/providers';
import { DEFAULT_APP_SETTINGS, ONBOARDING_VERSION, clampUiScale, UI_SCALE_MAX, UI_SCALE_MIN } from '@shared/settings';
import type { AppSettings } from '@shared/settings';
import { agentRows, hasUsableAgent, readyAgentNames, stepAfter, stepBefore, welcomeMode, welcomeSteps, type WelcomeModeInput } from './onboarding';

const NONE: AgentDetection = { claude: { state: 'missing' }, agy: { state: 'missing' }, codex: { state: 'missing' }, localServers: [] };
const CLAUDE_OK: AgentDetection = { ...NONE, claude: { state: 'ok', path: 'C:\\Users\\ana\\.local\\bin\\claude.exe', source: 'native', version: '2.1.335' }, localServers: null };
const OLLAMA: CustomProvider = { id: 'custom:ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', hasApiKey: false, models: [{ id: 'qwen', label: 'qwen' }] };

function settings(overrides: Partial<AppSettings> = {}): AppSettings {
  return { ...DEFAULT_APP_SETTINGS, ...overrides };
}

function input(overrides: Partial<WelcomeModeInput> = {}): WelcomeModeInput {
  return { settings: settings({ onboardingCompletedVersion: ONBOARDING_VERSION }), settingsLoaded: true, detection: CLAUDE_OK, isMainWindow: true, settingsOpen: false, ...overrides };
}

describe('welcomeMode', () => {
  it('welcomeMode_ajustesSinCargar_hidden', () => {
    expect(welcomeMode(input({ settings: settings(), settingsLoaded: false }))).toBe('hidden');
  });

  it('welcomeMode_noCompletada_full', () => {
    expect(welcomeMode(input({ settings: settings({ onboardingCompletedVersion: 0 }) }))).toBe('full');
  });

  it('welcomeMode_noCompletadaSinDeteccion_full', () => {
    expect(welcomeMode(input({ settings: settings(), detection: null }))).toBe('full');
  });

  it('welcomeMode_completadaConIa_hidden', () => {
    expect(welcomeMode(input())).toBe('hidden');
  });

  it('welcomeMode_completadaSinIa_agents', () => {
    expect(welcomeMode(input({ detection: NONE }))).toBe('agents');
  });

  it('welcomeMode_detectionNula_hidden', () => {
    expect(welcomeMode(input({ detection: null }))).toBe('hidden');
  });

  it('welcomeMode_ventanaSecundaria_hidden', () => {
    expect(welcomeMode(input({ detection: NONE, isMainWindow: false }))).toBe('hidden');
    expect(welcomeMode(input({ settings: settings(), isMainWindow: false }))).toBe('hidden');
  });

  it('welcomeMode_ajustesAbiertos_hidden', () => {
    expect(welcomeMode(input({ detection: NONE, settingsOpen: true }))).toBe('hidden');
    expect(welcomeMode(input({ settings: settings(), settingsOpen: true }))).toBe('hidden');
  });
});

describe('hasUsableAgent', () => {
  it('hasUsableAgent_soloProveedorPropio_true', () => {
    expect(hasUsableAgent(NONE, [OLLAMA])).toBe(true);
  });

  it('hasUsableAgent_sinDeteccion_soloCuentanLosProveedores', () => {
    expect([hasUsableAgent(null, []), hasUsableAgent(null, [OLLAMA])]).toEqual([false, true]);
  });

  it('hasUsableAgent_servidorLocalSinDarDeAlta_false', () => {
    expect(hasUsableAgent({ ...NONE, localServers: [{ label: 'Ollama', baseUrl: OLLAMA.baseUrl, models: ['qwen'] }] }, [])).toBe(false);
  });

  it('hasUsableAgent_claudeBroken_false', () => {
    expect(hasUsableAgent({ ...NONE, claude: { state: 'broken', path: 'claude.exe', source: 'npm', detail: 'sin versión' } }, [])).toBe(false);
  });

  it('hasUsableAgent_codexOk_true', () => {
    expect(hasUsableAgent({ ...NONE, codex: { state: 'ok', path: 'codex.exe', version: '0.164.0' } }, [])).toBe(true);
  });
});

describe('agentRows', () => {
  it('agentRows_ningunaWindows_comandosPowershell', () => {
    const rows = agentRows(NONE, [], 'Win32');

    expect(rows.map((row) => (row.kind === 'cli' ? row.id : 'local'))).toEqual(['claude', 'agy', 'codex', 'local']);
    for (const row of rows) {
      if (row.kind === 'cli') expect(row.command).toContain('irm https://');
    }
    expect(rows[3]).toMatchObject({ kind: 'local', providers: [], servers: [] });
  });

  it('agentRows_claudeOkYAgyRoto_versionOrigenYMotivo', () => {
    const rows = agentRows({ ...CLAUDE_OK, agy: { state: 'broken', path: 'agy.exe', detail: 'ETIMEDOUT' } }, [OLLAMA], 'MacIntel');

    expect(rows[0]).toMatchObject({ state: 'ok', version: '2.1.335', source: 'native', command: 'curl -fsSL https://claude.ai/install.sh | bash' });
    expect(rows[1]).toMatchObject({ state: 'broken', path: 'agy.exe', detail: 'ETIMEDOUT', source: null });
    expect(rows[3]).toMatchObject({ kind: 'local', providers: ['Ollama'], servers: null });
  });
});

describe('welcomeSteps', () => {
  it('welcomeSteps_full_bienvenidaIasListo', () => {
    expect(welcomeSteps('full')).toEqual(['welcome', 'agents', 'done']);
  });

  it('welcomeSteps_agents_soloIas', () => {
    expect(welcomeSteps('agents')).toEqual(['agents']);
  });

  it('stepAfterYStepBefore_enLosExtremos_null', () => {
    const steps = welcomeSteps('full');

    expect(stepAfter(steps, 'welcome')).toBe('agents');
    expect(stepAfter(steps, 'done')).toBeNull();
    expect(stepBefore(steps, 'agents')).toBe('welcome');
    expect(stepBefore(steps, 'welcome')).toBeNull();
    expect(stepBefore(welcomeSteps('agents'), 'agents')).toBeNull();
  });
});

describe('readyAgentNames', () => {
  it('readyAgentNames_clisOkYProveedores_enOrden', () => {
    expect(readyAgentNames(CLAUDE_OK, [OLLAMA])).toEqual(['Claude Code', 'Ollama']);
    expect(readyAgentNames(null, [])).toEqual([]);
  });
});

describe('clampUiScale', () => {
  it('clampUiScale_fueraDeRangoOBasura_seAcotaAlRangoUtil', () => {
    expect(clampUiScale(500)).toBe(UI_SCALE_MAX);
    expect(clampUiScale(10)).toBe(UI_SCALE_MIN);
    expect(clampUiScale(112.4)).toBe(112);
    expect(clampUiScale(Number.NaN)).toBe(100);
  });
});
