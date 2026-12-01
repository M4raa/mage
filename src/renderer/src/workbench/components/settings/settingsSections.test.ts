import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS, SETTINGS_SECTIONS, accountProblems, initialSection, isMcpProblem, mcpProblems, providerProblems, sectionByKey, type AccountAttentionView, type McpProblemView, type ProviderProbeView } from './settingsSections';

const mcpRow = (tone: McpProblemView['tone'], disabled = false): McpProblemView => ({ tone, disabled });

describe('mcpProblems', () => {
  it('mcpProblems_errorAndAuth_countsBothRed', () => {
    expect(mcpProblems([mcpRow('error'), mcpRow('attention'), mcpRow('ok')])).toEqual({ count: 2, tone: 'err' });
  });

  it('mcpProblems_onlyAuth_countsWarn', () => {
    expect(mcpProblems([mcpRow('attention'), mcpRow('attention'), mcpRow('idle')])).toEqual({ count: 2, tone: 'warn' });
  });

  it('mcpProblems_disabledFailing_ignored', () => {
    expect(mcpProblems([mcpRow('error', true), mcpRow('attention', true)])).toBeNull();
  });

  it('mcpProblems_noRows_null', () => {
    expect(mcpProblems([])).toBeNull();
  });

  it('isMcpProblem_okOrIdle_false', () => {
    expect([isMcpProblem(mcpRow('ok')), isMcpProblem(mcpRow('idle'))]).toEqual([false, false]);
  });
});

describe('initialSection', () => {
  it('initialSection_requestedExists_returnsIt', () => {
    expect(initialSection('keybindings')).toBe('keybindings');
    expect(initialSection('window')).toBe('window');
  });

  it('initialSection_unknownOrNull_returnsConversations', () => {
    // `storage`, `widget` y `library` son ids que ya no existen: caen en la primera sección, no rompen.
    expect(initialSection('storage')).toBe('conversations');
    expect(initialSection('widget')).toBe('conversations');
    expect(initialSection('library')).toBe('conversations');
    expect(initialSection('no-existe')).toBe('conversations');
    expect(initialSection('')).toBe('conversations');
    expect(initialSection(null)).toBe('conversations');
    expect(initialSection(undefined)).toBe('conversations');
  });
});

const settled = (kind: 'cli' | 'http', endpoint: string | null, error: unknown = null, failure: string | null = null): ProviderProbeView => ({
  kind,
  probe: { loading: false, failure, result: { kind, endpoint, models: null, error: error as never } },
});

describe('providerProblems', () => {
  it('providerProblems_cliNotFound_countsOne', () => {
    const probes = [settled('cli', '/usr/bin/claude'), settled('cli', null)];

    expect(providerProblems(probes)).toBe(1);
  });

  it('providerProblems_endpointFailure_countsOne', () => {
    const withResultError = settled('http', 'http://127.0.0.1:9/v1/models', { key: 'settings.providers.listFailed' });
    const withIpcFailure: ProviderProbeView = { kind: 'http', probe: { loading: false, result: null, failure: 'IPC roto' } };

    expect(providerProblems([withResultError])).toBe(1);
    expect(providerProblems([withIpcFailure])).toBe(1);
    expect(providerProblems([withResultError, withIpcFailure, settled('http', 'http://localhost:11434/v1/models')])).toBe(2);
  });

  it('providerProblems_loadingProbe_countsZero', () => {
    const loading: ProviderProbeView = { kind: 'http', probe: { loading: true, result: null, failure: null } };
    const unprobed: ProviderProbeView = { kind: 'cli', probe: null };

    expect(providerProblems([loading, unprobed])).toBe(0);
  });

  it('providerProblems_noProbes_zero', () => {
    expect(providerProblems([])).toBe(0);
  });

  it('providerProblems_cliWithCatalogNotice_isNotAProblem', () => {
    // Claude y Codex dicen en `error` que su catálogo aún no se sondeó: es información, no un fallo.
    expect(providerProblems([settled('cli', '/usr/bin/claude', { key: 'settings.providers.claudeCatalogPending' })])).toBe(0);
  });
});

const subscription = (loginStatus: AccountAttentionView['loginStatus']): AccountAttentionView => ({ loginStatus, apiBilled: false });

describe('accountProblems', () => {
  it('accountProblems_expiredSubscription_countsOne', () => {
    expect(accountProblems([subscription('expired'), subscription('logged_in')])).toBe(1);
  });

  it('accountProblems_loggedOutSubscription_countsOne', () => {
    expect(accountProblems([subscription('logged_out')])).toBe(1);
  });

  it('accountProblems_apiAccountLoggedOut_countsZero', () => {
    // Una cuenta de clave de API nunca inicia sesión: su `loginStatus` no dice nada de ella.
    expect(accountProblems([{ loginStatus: 'logged_out', apiBilled: true }])).toBe(0);
  });

  it('accountProblems_empty_zero', () => {
    expect(accountProblems([])).toBe(0);
  });
});

describe('SETTINGS_SECTIONS', () => {
  it('settingsSections_accounts_sitsRightBeforeProvidersInAgents', () => {
    const keys = SETTINGS_SECTIONS.map((section) => section.key);
    const accounts = sectionByKey('accounts');

    expect(accounts.group).toBe('settings.groups.agents');
    expect(keys.indexOf('accounts') + 1).toBe(keys.indexOf('providers'));
  });

  it('settingsGroups_everySectionHasKnownGroup_inNavOrder', () => {
    const groupIndexes = SETTINGS_SECTIONS.map((section) => SETTINGS_GROUPS.indexOf(section.group));

    expect(groupIndexes).not.toContain(-1);
    // Los grupos van seguidos y en el orden de SETTINGS_GROUPS: las flechas recorren la lista plana.
    expect(groupIndexes).toEqual([...groupIndexes].sort((a, b) => a - b));
    expect(new Set(groupIndexes).size).toBe(SETTINGS_GROUPS.length);
  });

  it('sectionKeys_areUnique_noDuplicates', () => {
    const keys = SETTINGS_SECTIONS.map((section) => section.key);

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('sectionByKey_everyKey_returnsItsSection', () => {
    for (const section of SETTINGS_SECTIONS) expect(sectionByKey(section.key)).toBe(section);
  });

  it('settingsSections_storageWidgetAndLibrary_areGone', () => {
    const keys: readonly string[] = SETTINGS_SECTIONS.map((section) => section.key);

    expect(keys).toContain('conversations');
    expect(keys).toContain('window');
    expect(keys).not.toContain('storage');
    expect(keys).not.toContain('widget');
    expect(keys).not.toContain('library');
  });
});
