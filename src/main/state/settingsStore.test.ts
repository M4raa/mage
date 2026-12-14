import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_FOLDER_NAME_MAX, DEFAULT_APP_SETTINGS, DEFAULT_DELEGATION, DEFAULT_KEEP_ALIVE } from '@shared/settings';
import type { AppSettings } from '@shared/settings';
import { SettingsStore, type SettingsStoreDeps } from './settingsStore';

const VALID: AppSettings = {
  version: 1,
  notificationRules: [{ id: 'r1', label: 'Deploy', pattern: 'deploy (ok|listo)', enabled: true }],
  chatProjects: [],
  pinnedConversations: [],
  pinnedProjects: [],
  projectOrder: [],
  collapsedProjects: [],
  collapsedBranches: [],
  archivedConversations: [],
  theme: 'light',
  accountAvatarsPlacement: 'top',
  separatorContrast: 'normal',
  dockDefaultsVersion: 0,
  widgetEnabled: true,
  scheduledTasksKeepAwake: false,
  mageMcpEnabled: true,
  backgroundOpacity: 80,
  importedThemes: [{ id: 'ovsx:acme.dark', label: 'Acme Dark', type: 'dark', tokens: { '--color-mg-window': '#101010' } }],
  activeThemeId: 'ovsx:acme.dark',
  defaultModelByProvider: { claude: 'opus', gemini: 'gemini-2.5-pro' },
  defaultPermissionMode: 'auto',
  keybindingOverrides: [{ actionId: 'app.toggleSidebar', keys: 'CmdOrCtrl+Shift+B' }],
  customProviders: [
    { id: 'custom:ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', hasApiKey: false, models: [{ id: 'llama3', label: 'llama3' }] },
  ],
  trustedFolders: ['C:/sourcecode/mage'],
  distrustedFolders: [],
  scratchRetention: '30d',
  settingsProviderFilter: 'codex',
  closeBehavior: 'background',
  runningTabClose: 'stop',
  newConversationFolder: 'lastProject',
  onboardingCompletedVersion: 1,
  lastSeenReleaseNotesVersion: '0.1.1',
  uiScale: 110,
  defaultProvider: 'claude',
  accentByAccount: { 'C:/Users/u/.claude-p': 3 },
  aliasByAccount: { 'C:/cuentas/.claude-p': 'Personal' },
  planPriceMicroUsdByAccount: { 'C:/cuentas/.claude-p': 200_000_000 },
  weeklyWarnPctByAccount: { 'C:/cuentas/.claude-p': 60 },
  adminMode: true,
  hiddenAccounts: ['C:/cuentas/.claude-x'],
  accountLayout: [
    { kind: 'account', accountId: 'C:/cuentas/.claude-p' },
    { kind: 'folder', folderId: 'f1', name: 'Trabajo', accountIds: ['C:/cuentas/.claude-x'] },
  ],
  claudeAiConnectorsOff: ['C:/Users/u/.claude-p'],
  hostPermissionAnswers: false,
  linksOpenExternally: false,
  ghNoticeDismissed: true,
  autoArchiveOnPrClose: true,
  agyCommandRules: { allow: ['git status'], deny: ['rm -rf build'] },
  codexAlwaysRules: { 'C:\\Users\\u\\.codex': { allow: ['npm test', 'edit(C:\\repo)'], deny: [] } },
  runtimeShell: 'powershell',
  runtimeToolAccess: { 'custom:lm': [{ model: '*', allow: null, deny: ['Bash'] }] },
  keepAlive: { subscriptionEnabled: false, apiKeyEnabled: true, minContextTokens: 50_000, maxPauseHours: 4 },
  idleCloseMinutes: 45,
  delegation: DEFAULT_DELEGATION,
};

function deps(overrides: Partial<SettingsStoreDeps> = {}): SettingsStoreDeps {
  return {
    filePath: '/data/app-settings.json',
    exists: () => true,
    readFile: () => JSON.stringify(VALID),
    writeFile: vi.fn(),
    removeFile: () => undefined,
    rename: vi.fn(),
    tempSuffix: () => 'suf',
    ...overrides,
  };
}

describe('SettingsStore.load', () => {
  it('load_sinReglasDeAgy_caeANingunaRegla', () => {
    // Un fichero sin ellas no concede nada.
    const { agyCommandRules: _reglas, ...previo } = VALID;

    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load();

    expect(loaded.agyCommandRules).toEqual({ allow: [], deny: [] });
  });

  it('load_sinReglasDeCodex_caeANingunaRegla', () => {
    const { codexAlwaysRules: _reglas, ...previo } = VALID;

    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load();

    expect(loaded.codexAlwaysRules).toEqual({});
  });

  it('load_reglasDeCodexConUnaCuentaBasura_conservaLasDemas', () => {
    const codexAlwaysRules = { ...VALID.codexAlwaysRules, rota: { allow: 'npm test' } };

    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, codexAlwaysRules }) })).load();

    expect(loaded.codexAlwaysRules).toEqual({ ...VALID.codexAlwaysRules, rota: { allow: [], deny: [] } });
    expect(loaded.runtimeShell).toBe(VALID.runtimeShell);
  });

  it('load_reglasDeCodexValidas_lasConserva', () => {
    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify(VALID) })).load();

    expect(loaded.codexAlwaysRules).toEqual(VALID.codexAlwaysRules);
  });

  // Las carpetas extra del perfil de agy ya no existen: un fichero antiguo que las trae se lee igual y las olvida.
  it('load_conCarpetasDeAgyAntiguas_seLeeYLasOlvida', () => {
    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, agyLinkedPaths: ['.aws'] }) })).load();

    expect(loaded.agyCommandRules).toEqual(VALID.agyCommandRules);
    expect('agyLinkedPaths' in loaded).toBe(false);
  });

  it('load_runtimeShellAusenteOInvalido_caeAAuto', () => {
    // Un fichero sin el campo no lo trae; uno editado a mano puede traer cualquier cosa.
    const { runtimeShell: _shell, ...previo } = VALID;

    const sinCampo = new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load();
    const invalido = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, runtimeShell: 'cmd' }) })).load();

    expect([sinCampo.runtimeShell, invalido.runtimeShell]).toEqual(['auto', 'auto']);
  });

  it('load_sinRunningTabClose_ask', () => {
    // Un fichero sin el ajuste: se pregunta, que es lo seguro.
    const { runningTabClose: _ausente, ...previo } = VALID;

    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load();

    expect(loaded.runningTabClose).toBe('ask');
  });

  it('load_runningTabCloseBasura_ask', () => {
    const file = JSON.stringify({ ...VALID, runningTabClose: 'quit' });

    expect(new SettingsStore(deps({ readFile: () => file })).load().runningTabClose).toBe('ask');
  });

  it('load_runningTabCloseValido_loConserva', () => {
    expect(new SettingsStore(deps()).load().runningTabClose).toBe('stop');
  });

  it('load_accentByAccountFueraDeRango_caeAVacio', () => {
    // Un indice que no es un acento del tema no se pinta; la cuenta vuelve al de su posicion.
    const file = JSON.stringify({ ...VALID, accentByAccount: { 'C:/Users/u/.claude-p': 9 } });

    expect(new SettingsStore(deps({ readFile: () => file })).load().accentByAccount).toEqual({});
  });

  it('parse_weeklyWarnPctByAccount_valid_keeps', () => {
    expect(new SettingsStore(deps()).load().weeklyWarnPctByAccount).toEqual({ 'C:/cuentas/.claude-p': 60 });
  });

  it.each([5, 101, 70.5, '70'])('parse_weeklyWarnPctByAccount_outOfRange_discardsOnlyThatAccount_%s', (value) => {
    // Un tope fuera de 10..100 o no entero devuelve esa cuenta al 70 %; las demás conservan el suyo.
    const file = JSON.stringify({ ...VALID, weeklyWarnPctByAccount: { 'C:/cuentas/.claude-p': value, 'C:/cuentas/.claude-q': 80 } });

    expect(new SettingsStore(deps({ readFile: () => file })).load().weeklyWarnPctByAccount).toEqual({ 'C:/cuentas/.claude-q': 80 });
  });

  it('parse_weeklyWarnPctByAccount_absent_defaultsEmpty', () => {
    const { weeklyWarnPctByAccount: _ausente, ...previo } = VALID;

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load().weeklyWarnPctByAccount).toEqual({});
  });

  it('load_sinLastSeenReleaseNotesVersion_caeAVacio', () => {
    // Un fichero sin el campo: '' es «nunca se guardo».
    const { lastSeenReleaseNotesVersion: _ausente, ...previo } = VALID;

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load().lastSeenReleaseNotesVersion).toBe('');
  });

  it('load_lastSeenReleaseNotesVersionNoTexto_caeAVacio', () => {
    const file = JSON.stringify({ ...VALID, lastSeenReleaseNotesVersion: 12 });

    expect(new SettingsStore(deps({ readFile: () => file })).load().lastSeenReleaseNotesVersion).toBe('');
  });

  it('load_uiLanguage_ausenteOBasuraQuedaAusenteYElegidoSeConserva', () => {
    // Ausente es «sin preferencia» (hereda la inicial o sigue al sistema); no se confunde con «Sistema» elegido.
    const leer = (extra: object) => new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, ...extra }) })).load().uiLanguage;

    expect([leer({}), leer({ uiLanguage: 'fr' }), leer({ uiLanguage: 'system' }), leer({ uiLanguage: 'en' })]).toEqual([undefined, undefined, 'system', 'en']);
  });

  it('load_sinAccentByAccount_caeAVacio', () => {
    const { accentByAccount: _ausente, ...previo } = VALID;

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(previo) })).load().accentByAccount).toEqual({});
  });

  it('load_idleCloseMinutesBasura_treinta', () => {
    const basura = { ...VALID, idleCloseMinutes: 'nunca' };

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(basura) })).load().idleCloseMinutes).toBe(30);
  });

  it('load_idleCloseMinutesAusente_treinta', () => {
    const { idleCloseMinutes: _omitted, ...legacy } = VALID;

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(legacy) })).load().idleCloseMinutes).toBe(30);
  });

  it('settingsStore_legacyFileWithoutKeepAlive_loadsDefaults', () => {
    const { keepAlive: _omitted, ...legacy } = VALID;

    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(legacy) })).load().keepAlive).toEqual(DEFAULT_KEEP_ALIVE);
  });

  it('settingsStore_keepAliveOutOfRange_fallsBackToDefault', () => {
    const outOfRange = { ...VALID, keepAlive: { subscriptionEnabled: false, apiKeyEnabled: 'si', minContextTokens: 5_000_000, maxPauseHours: 0 } };

    const loaded = new SettingsStore(deps({ readFile: () => JSON.stringify(outOfRange) })).load().keepAlive;

    expect(loaded).toEqual({ ...DEFAULT_KEEP_ALIVE, subscriptionEnabled: false });
  });

  describe('delegation (U10)', () => {
    const loadDepth = (delegation: unknown): number => {
      const { delegation: _omitted, ...rest } = VALID;
      const file = delegation === undefined ? rest : { ...rest, delegation };
      return new SettingsStore(deps({ readFile: () => JSON.stringify(file) })).load().delegation.maxDepth;
    };

    it('load_noDelegation_defaultsTo3', () => {
      expect(loadDepth(undefined)).toBe(3);
    });
    it('load_depth0_defaultsTo3', () => {
      expect(loadDepth({ maxDepth: 0 })).toBe(3);
    });
    it('load_depth6_defaultsTo3', () => {
      expect(loadDepth({ maxDepth: 6 })).toBe(3);
    });
    it('load_depth5_kept', () => {
      expect(loadDepth({ maxDepth: 5 })).toBe(5);
    });
  });

  it('load_ficheroValido_devuelveLaConfiguracion', () => {
    expect(new SettingsStore(deps()).load()).toEqual(VALID);
  });

  it('load_ficheroAusente_devuelveDefaults', () => {
    const store = new SettingsStore(deps({ exists: () => false }));

    expect(store.load()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('load_proyectosPersistidosConReglasYAplicacion', () => {
    const project = { id: 'p1', name: 'Python', instructions: 'Experto en Python', cwd: 'C:/apps/Python', sessionIds: ['s1'] };
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, chatProjects: [project] }) }));
    expect(store.load().chatProjects).toEqual([project]);
  });

  it('load_conversacionesFijadasYArchivadas_sePersisten', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, pinnedConversations: ['a'], archivedConversations: ['b', 'c'] }) }));
    expect(store.load().pinnedConversations).toEqual(['a']);
    expect(store.load().archivedConversations).toEqual(['b', 'c']);
  });

  it('load_conversacionesFijadasInvalidas_descartaSoloLoQueNoEsLista', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, pinnedConversations: 'x', archivedConversations: ['ok', ''] }) }));
    expect(store.load().pinnedConversations).toEqual([]);
    expect(store.load().archivedConversations).toEqual(['ok']);
  });

  it('load_proyectosFijados_sePersistenYSoloSeDescartanLosInvalidos', () => {
    const valid = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, pinnedProjects: ['p1', 'p2'] }) }));
    const invalid = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, pinnedProjects: ['p1', ''] }) }));
    const withoutField = Object.fromEntries(Object.entries(VALID).filter(([key]) => key !== 'pinnedProjects'));
    const missing = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutField) }));

    expect(valid.load().pinnedProjects).toEqual(['p1', 'p2']);
    expect(invalid.load().pinnedProjects).toEqual(['p1']);
    expect(missing.load().pinnedProjects).toEqual([]);
  });

  it('save_proyectosFijados_seEscribenYSeLeenDeVuelta', () => {
    let disk = '';
    const store = new SettingsStore(deps({ readFile: () => disk, writeFile: (_path, text) => { disk = text; } }));

    store.save({ ...store.load(), pinnedProjects: ['p9'] });

    expect(new SettingsStore(deps({ readFile: () => disk })).load().pinnedProjects).toEqual(['p9']);
  });

  it('load_projectOrderValidoEInvalido_conservaLosValidosEnSuOrden', () => {
    const valido = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, projectOrder: ['p:1', 'd:c:/x'] }) }));
    const invalido = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, projectOrder: ['p:2', '', 'p:1'] }) }));

    expect(valido.load().projectOrder).toEqual(['p:1', 'd:c:/x']);
    expect(invalido.load().projectOrder).toEqual(['p:2', 'p:1']);
  });

  it('collapsedProjects_missing_defaultsToEmpty', () => {
    const { collapsedProjects: _omitted, ...withoutKey } = VALID;
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutKey) }));

    expect(store.load().collapsedProjects).toEqual([]);
  });

  it('collapsedProjects_garbage_dropsOnlyTheBadKey', () => {
    const notAnArray = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, collapsedProjects: 'p:1' }) }));
    const emptyKey = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, collapsedProjects: ['p:1', ''] }) }));

    expect(notAnArray.load().collapsedProjects).toEqual([]);
    expect(emptyKey.load().collapsedProjects).toEqual(['p:1']);
  });

  it('collapsedBranches_missing_defaultsToEmpty', () => {
    const { collapsedBranches: _omitted, ...withoutKey } = VALID;
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutKey) }));

    expect(store.load().collapsedBranches).toEqual([]);
  });

  it('collapsedBranches_garbage_dropsOnlyTheBadId', () => {
    const notAnArray = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, collapsedBranches: 'madre' }) }));
    const emptyId = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, collapsedBranches: ['madre', ''] }) }));

    expect(notAnArray.load().collapsedBranches).toEqual([]);
    expect(emptyId.load().collapsedBranches).toEqual(['madre']);
  });

  it('collapsedProjects_valid_roundTrips', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, collapsedProjects: ['p:1', 'd:c:/x'] }) }));

    expect(store.load().collapsedProjects).toEqual(['p:1', 'd:c:/x']);
  });

  it('load_jsonCorrupto_devuelveDefaults', () => {
    const store = new SettingsStore(deps({ readFile: () => '{no es json' }));

    expect(store.load()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('load_formaInvalida_devuelveDefaults', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 'x', notificationRules: 3 }) }));

    expect(store.load()).toEqual(DEFAULT_APP_SETTINGS);
  });

  it('load_camposExtra_losIgnoraYDevuelveLoConocido', () => {
    const withExtra = { ...VALID, futuro: true };
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withExtra) }));

    expect(store.load()).toEqual(VALID);
  });

  it('load_sinTheme_caeADark', () => {
    // Fichero antiguo (sin la clave theme): .catch rellena 'dark' sin invalidar el resto.
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [] }) }));

    expect(store.load().theme).toBe('dark');
  });

  it('load_themeInvalido_caeADark', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'neon' }) }));

    expect(store.load().theme).toBe('dark');
  });

  it('load_themeValido_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'system' }) }));

    expect(store.load().theme).toBe('system');
  });

  it('parseSettings_avatarsPlacementInvalid_defaultsTop', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, accountAvatarsPlacement: 'bottom' }) }));

    expect(store.load().accountAvatarsPlacement).toBe('top');
  });

  it('parseSettings_avatarsPlacementRail_isKept', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, accountAvatarsPlacement: 'rail' }) }));

    expect(store.load().accountAvatarsPlacement).toBe('rail');
  });

  it('parseSettings_separatorContrastInvalid_defaultsNormal', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, separatorContrast: 'loud' }) }));

    expect(store.load().separatorContrast).toBe('normal');
  });

  it('parseSettings_separatorContrastStrong_isKept', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, separatorContrast: 'strong' }) }));

    expect(store.load().separatorContrast).toBe('strong');
  });

  it('parseSettings_dockDefaultsVersionInvalid_defaultsZero', () => {
    for (const bad of [-1, 1.5, 'x', null]) {
      const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, dockDefaultsVersion: bad }) }));

      expect(store.load().dockDefaultsVersion).toBe(0);
    }
  });

  it('parseSettings_dockDefaultsVersionValid_isKept', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, dockDefaultsVersion: 1 }) }));

    expect(store.load().dockDefaultsVersion).toBe(1);
  });

  it('load_modoPorDefectoValido_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, defaultPermissionMode: 'plan' }) }));

    expect(store.load().defaultPermissionMode).toBe('plan');
  });

  it('load_modoPorDefectoOmitirPermisos_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, defaultPermissionMode: 'bypassPermissions' }) }));

    expect(store.load().defaultPermissionMode).toBe('bypassPermissions');
  });

  it('load_modoPorDefectoInvalidoOAusente_caeAVacio', () => {
    for (const bad of ['dontAsk', 7, null]) {
      const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, defaultPermissionMode: bad }) }));

      expect(store.load().defaultPermissionMode).toBe('');
    }
    const { defaultPermissionMode: _omitted, ...withoutMode } = VALID;
    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(withoutMode) })).load().defaultPermissionMode).toBe('');
  });

  it('load_sinWidgetEnabled_caeAFalse', () => {
    // Fichero antiguo (sin la clave widgetEnabled): .catch rellena false sin invalidar el resto.
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    expect(store.load().widgetEnabled).toBe(false);
  });

  it('load_sinScheduledTasksKeepAwake_false', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    expect(store.load().scheduledTasksKeepAwake).toBe(false);
  });

  it('load_sinMageMcpEnabled_caeAFalse', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    expect(store.load().mageMcpEnabled).toBe(false);
  });

  it('load_mageMcpEnabledValido_seConserva', () => {
    expect(new SettingsStore(deps({ readFile: () => JSON.stringify(VALID) })).load().mageMcpEnabled).toBe(true);
  });

  it('load_widgetEnabledValido_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', widgetEnabled: true }) }));

    expect(store.load().widgetEnabled).toBe(true);
  });

  it('load_sinTemasImportados_caeAVaciosYNull', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    const loaded = store.load();
    expect(loaded.importedThemes).toEqual([]);
    expect(loaded.activeThemeId).toBeNull();
  });

  it('load_temaImportadoValido_seConserva', () => {
    const imported = { id: 'ovsx:acme.dark', label: 'Acme Dark', type: 'dark', tokens: { '--color-mg-window': '#101010' } };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', importedThemes: [imported], activeThemeId: 'ovsx:acme.dark' }) }),
    );

    const loaded = store.load();
    expect(loaded.importedThemes).toEqual([imported]);
    expect(loaded.activeThemeId).toBe('ovsx:acme.dark');
  });

  it('load_temaImportadoConTokenColors_losConserva', () => {
    const imported = {
      id: 'ovsx:acme.dark',
      label: 'Acme Dark',
      type: 'dark',
      tokens: {},
      tokenColors: [{ scope: ['comment'], settings: { foreground: '#6a9955', fontStyle: 'italic' } }],
    };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', importedThemes: [imported] }) }),
    );

    expect(store.load().importedThemes[0]?.tokenColors).toEqual(imported.tokenColors);
  });

  it('load_tokenColorsInvalidos_conservaElTemaSinEllos', () => {
    // Solo se pierde el resaltado del codigo (cae al tema base); el tema importado sigue aplicandose.
    const imported = { id: 'ovsx:acme.dark', label: 'Acme Dark', type: 'dark', tokens: {}, tokenColors: 'no-es-un-array' };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', importedThemes: [imported] }) }),
    );

    const loaded = store.load();
    expect(loaded.importedThemes).toHaveLength(1);
    expect(loaded.importedThemes[0]?.tokenColors).toEqual([]);
  });

  it('load_temaSinTokenColors_losDejaAusentes', () => {
    const imported = { id: 'ovsx:acme.dark', label: 'Acme Dark', type: 'dark', tokens: {} };
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, importedThemes: [imported] }) }));

    expect(store.load().importedThemes[0]).toEqual(imported);
    expect('tokenColors' in (store.load().importedThemes[0] ?? {})).toBe(false);
  });

  it('load_sinKeybindingOverrides_caeAVacio', () => {
    // Fichero sin la clave: queda [] sin invalidar el resto.
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    expect(store.load().keybindingOverrides).toEqual([]);
  });

  it('load_keybindingOverrideValido_seConserva', () => {
    const override = { actionId: 'app.openSettings', keys: 'CmdOrCtrl+K' };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', keybindingOverrides: [override] }) }),
    );

    expect(store.load().keybindingOverrides).toEqual([override]);
  });

  it('load_keybindingOverrideSinCombinacion_seConservaComoNullJuntoALosDeTexto', () => {
    // `keys: null` es «sin combinación», distinto de no tener override (la de serie).
    const overrides = [
      { actionId: 'conversation.new', keys: null },
      { actionId: 'app.toggleSidebar', keys: 'CmdOrCtrl+N' },
    ];
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', keybindingOverrides: overrides }) }),
    );

    expect(store.load().keybindingOverrides).toEqual(overrides);
  });

  it('load_keybindingOverrideFormaInvalida_seDescartaSoloEseYSeConservanLosDemas', () => {
    // Un override sin `keys` (o con un valor de una versión posterior) ya no se lleva por delante los demás.
    const good = { actionId: 'app.openSettings', keys: 'CmdOrCtrl+K' };
    const store = new SettingsStore(
      deps({
        readFile: () =>
          JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', keybindingOverrides: [{ actionId: 'x' }, good, { actionId: 'y', keys: ['K'] }] }),
      }),
    );

    expect(store.load().keybindingOverrides).toEqual([good]);
  });

  it('load_keybindingOverrideConActionIdYaInexistente_seConservaTalCual', () => {
    // La resolucion (renderer) es quien decide ignorarlo; el store solo valida FORMA, no semantica.
    const override = { actionId: 'accion.eliminada.en.una.version.futura', keys: 'CmdOrCtrl+Z' };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', keybindingOverrides: [override] }) }),
    );

    expect(store.load().keybindingOverrides).toEqual([override]);
  });

  it('load_sinCustomProviders_caeAVacio', () => {
    // Fichero sin la clave: queda [] y el resto de la config sobrevive.
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark' }) }));

    expect(store.load().customProviders).toEqual([]);
    expect(store.load().theme).toBe('dark');
  });

  it('load_customProviderValido_seConserva', () => {
    const provider = {
      id: 'custom:lm-studio',
      label: 'LM Studio',
      baseUrl: 'http://192.168.1.9:1234/v1',
      hasApiKey: true,
      models: [{ id: 'local-model', label: 'Local' }],
    };
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', customProviders: [provider] }) }),
    );

    expect(store.load().customProviders).toEqual([provider]);
  });

  it('load_customProviderConVentanaYHerramientas_lasConservaYDescartaLasRaras', () => {
    // Opcionales: un valor raro se descarta sin tirar el proveedor.
    const base = { id: 'custom:lm', label: 'LM', baseUrl: 'http://h:1/v1', hasApiKey: false, models: [] };
    const store = new SettingsStore(
      deps({
        readFile: () =>
          JSON.stringify({ version: 1, notificationRules: [], customProviders: [{ ...base, contextWindow: 8192, supportsTools: false }, { ...base, id: 'custom:b', contextWindow: -1, supportsTools: 'si' }] }),
      }),
    );

    const [first, second] = store.load().customProviders;

    expect(first).toMatchObject({ contextWindow: 8192, supportsTools: false });
    expect(second?.contextWindow).toBeUndefined();
    expect(second?.supportsTools).toBeUndefined();
  });

  it('load_customProviderFormaInvalida_seDescarta', () => {
    // Un proveedor sin baseUrl se descarta; si era el único, queda [].
    const store = new SettingsStore(
      deps({
        readFile: () =>
          JSON.stringify({ version: 1, notificationRules: [], theme: 'dark', customProviders: [{ id: 'x', label: 'X', models: [] }] }),
      }),
    );

    expect(store.load().customProviders).toEqual([]);
  });
});

describe('SettingsStore.save', () => {
  it('save_estadoValido_escribeTmpYRenombra', () => {
    const writeFile = vi.fn();
    const rename = vi.fn();
    new SettingsStore(deps({ writeFile, rename })).save(VALID);

    expect(writeFile).toHaveBeenCalledWith('/data/app-settings.json.suf.tmp', JSON.stringify(VALID, null, 2));
    expect(rename).toHaveBeenCalledWith('/data/app-settings.json.suf.tmp', '/data/app-settings.json');
  });

  it('save_dosEscriturasConcurrentes_usanTemporalesDistintos', () => {
    const writes: string[] = [];
    let call = 0;
    const store = (): SettingsStore =>
      new SettingsStore(deps({ tempSuffix: () => `uuid-${++call}`, writeFile: (path) => writes.push(path) }));

    store().save(VALID);
    store().save(VALID);

    expect(new Set(writes).size).toBe(2);
  });

  it('save_estadoInvalido_lanzaSinEscribir', () => {
    const writeFile = vi.fn();
    const store = new SettingsStore(deps({ writeFile }));

    expect(() => store.save({ ...VALID, version: 'x' } as unknown as AppSettings)).toThrow(/invalida/i);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe('SettingsStore — listas tolerantes por elemento', () => {
  const PROJECT = { id: 'p1', name: 'P', instructions: '', cwd: null, sessionIds: [] };
  const LIST_CASES: readonly [field: keyof AppSettings, good: unknown, bad: unknown][] = [
    ['chatProjects', PROJECT, { ...PROJECT, id: '' }],
    ['pinnedConversations', 'c1', ''],
    ['pinnedProjects', 'p1', 7],
    ['projectOrder', 'p:1', null],
    ['collapsedProjects', 'p:1', ''],
    ['collapsedBranches', 'c1', {}],
    ['archivedConversations', 'c1', ''],
    ['importedThemes', VALID.importedThemes[0], { id: 'x' }],
    ['keybindingOverrides', { actionId: 'app.openSettings', keys: 'CmdOrCtrl+K' }, { actionId: 'app.openSettings', keys: 5 }],
    ['customProviders', VALID.customProviders[0], { id: 'x' }],
    ['trustedFolders', 'C:/a', ''],
    ['distrustedFolders', 'C:/b', ''],
    ['hiddenAccounts', 'C:/x', 3],
    ['claudeAiConnectorsOff', 'C:/x', ''],
  ];

  it.each(LIST_CASES)('load_%s_conUnElementoMalo_conservaLosBuenosYElRestoDeAjustes', (field, good, bad) => {
    // Arrange
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, [field]: [good, bad, good] }), warn: vi.fn() }));
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded[field]).toEqual([good, good]);
    expect(loaded.theme).toBe('light');
  });

  it('load_elementoDescartado_avisaConElCampoYCuantosSinDatosDelUsuario', () => {
    // Arrange
    const warn = vi.fn();
    const overrides = [{ actionId: 'accion.secreta', keys: 9 }, { actionId: 'otra.secreta', keys: {} }, { actionId: 'app.openSettings', keys: 'K' }];
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, keybindingOverrides: overrides }), warn }));
    // Act
    store.load();
    // Assert
    expect(warn).toHaveBeenCalledOnce();
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain('keybindingOverrides');
    expect(message).toContain('2');
    expect(message).not.toMatch(/secreta|\/data\//);
  });

  it('load_ficheroValido_noAvisa', () => {
    // Arrange
    const warn = vi.fn();
    const store = new SettingsStore(deps({ warn }));
    // Act
    store.load();
    // Assert
    expect(warn).not.toHaveBeenCalled();
  });

  it('load_desconfianzaQueNoSeEntiende_olvidaTambienLasConfianzas', () => {
    // Arrange: la desconfianza perdida podría ser de una carpeta que cuelga de una confiada.
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ ...VALID, trustedFolders: ['C:/repo'], distrustedFolders: ['C:/repo/ajeno', 42] }), warn: vi.fn() }),
    );
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded.trustedFolders).toEqual([]);
    expect(loaded.distrustedFolders).toEqual(['C:/repo/ajeno']);
  });

  it('load_confianzaQueNoSeEntiende_conservaLasDemasYLasDesconfianzas', () => {
    // Arrange
    const store = new SettingsStore(
      deps({ readFile: () => JSON.stringify({ ...VALID, trustedFolders: ['C:/repo', ''], distrustedFolders: ['C:/repo/ajeno'] }), warn: vi.fn() }),
    );
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded.trustedFolders).toEqual(['C:/repo']);
    expect(loaded.distrustedFolders).toEqual(['C:/repo/ajeno']);
  });

  it('save_listaConUnElementoMalo_escribeLosBuenos', () => {
    // Arrange
    let disk = '';
    const store = new SettingsStore(deps({ readFile: () => disk, writeFile: (_path, text) => { disk = text; }, warn: vi.fn() }));
    const settings = { ...VALID, hiddenAccounts: ['C:/x', ''] } as AppSettings;
    // Act
    store.save(settings);
    // Assert
    expect(JSON.parse(disk).hiddenAccounts).toEqual(['C:/x']);
  });
});

describe('SettingsStore — un valor malo en cualquier lista', () => {
  const CODEX_ACCOUNT = 'C:\\Users\\u\\.codex';
  // Todas las listas, también las internas, con al menos un elemento.
  const FULL: AppSettings = {
    ...VALID,
    chatProjects: [{ id: 'p1', name: 'P', instructions: '', cwd: null, sessionIds: ['s1'] }],
    pinnedConversations: ['c1'],
    pinnedProjects: ['p1'],
    projectOrder: ['p:1'],
    collapsedProjects: ['p:1'],
    collapsedBranches: ['c1'],
    archivedConversations: ['c2'],
    importedThemes: [
      { id: 'ovsx:acme.dark', label: 'Acme Dark', type: 'dark', tokens: {}, tokenColors: [{ scope: 'comment', settings: { foreground: '#6a9955' } }] },
    ],
    runtimeToolAccess: { 'custom:lm': [{ model: '*', allow: null, deny: ['Bash'] }, { model: 'qwen', allow: ['Read'], deny: [] }] },
  };
  // Ruta a la lista separada por `/` (las claves de cuenta llevan puntos). `distrustedFolders` tiene su propio caso:
  // descartar una desconfianza olvida también las confianzas.
  const ONE_BAD_VALUE: readonly [path: string, bad: unknown][] = [
    ['notificationRules', { id: 'r2', label: 'x', pattern: 7, enabled: true }],
    ['chatProjects', { id: '' }],
    ['chatProjects/0/sessionIds', ''],
    ['pinnedConversations', 7],
    ['pinnedProjects', ''],
    ['projectOrder', null],
    ['collapsedProjects', ''],
    ['collapsedBranches', {}],
    ['archivedConversations', ''],
    ['importedThemes', { id: 'x' }],
    ['importedThemes/0/tokenColors', { settings: 3 }],
    ['keybindingOverrides', { actionId: 'app.openSettings', keys: 5 }],
    ['customProviders', { id: 'x' }],
    ['customProviders/0/models', { id: '' }],
    ['trustedFolders', ''],
    ['hiddenAccounts', 3],
    ['claudeAiConnectorsOff', ''],
    ['agyCommandRules/allow', ''],
    [`codexAlwaysRules/${CODEX_ACCOUNT}/allow`, 5],
    ['runtimeToolAccess/custom:lm', { model: '' }],
    ['runtimeToolAccess/custom:lm/0/deny', ''],
    ['runtimeToolAccess/custom:lm/1/allow', null],
  ];

  function withBadValue(path: string, bad: unknown): unknown {
    const copy: unknown = structuredClone(FULL);
    const target = path.split('/').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], copy);
    (target as unknown[]).push(bad);
    return copy;
  }

  function loadFile(content: unknown, warn = vi.fn()): AppSettings {
    return new SettingsStore(deps({ readFile: () => JSON.stringify(content), warn })).load();
  }

  it.each(ONE_BAD_VALUE)('load_%s_conUnValorMalo_conservaTodosLosDemasAjustes', (path, bad) => {
    // Arrange
    const warn = vi.fn();
    // Act
    const loaded = loadFile(withBadValue(path, bad), warn);
    // Assert
    expect(loaded).toEqual(FULL);
    expect(warn).toHaveBeenCalledOnce();
  });

  // Mapas por cuenta o proveedor: una entrada con la clave vacía o un valor que no casa. `FULL` ya trae una entrada
  // válida en cada uno.
  const ONE_BAD_ENTRY: readonly [field: string, key: string, bad: unknown][] = [
    ['defaultModelByProvider', 'codex', 7],
    ['defaultModelByProvider', '', 'gpt-5'],
    ['accentByAccount', 'C:/Users/u/.claude-q', 99],
    ['aliasByAccount', 'C:/cuentas/.claude-q', '   '],
    ['planPriceMicroUsdByAccount', 'C:/cuentas/.claude-q', -1],
    ['weeklyWarnPctByAccount', 'C:/cuentas/.claude-q', 5],
    ['weeklyWarnPctByAccount', '', 80],
    ['codexAlwaysRules', '', { allow: ['ls'], deny: [] }],
  ];
  const MAP_FIELDS = [...new Set(ONE_BAD_ENTRY.map(([field]) => field))];

  it.each(ONE_BAD_ENTRY)('load_%s_conUnaEntradaMala_%j_conservaTodosLosDemasAjustes', (field, key, bad) => {
    // Arrange
    const warn = vi.fn();
    const maps = FULL as unknown as Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    // Act
    const loaded = loadFile({ ...FULL, [field]: { ...maps[field], [key]: bad } }, warn);
    // Assert
    expect(loaded).toEqual(FULL);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(`[settings] ${field}: descartados 1 elementos que no se entienden`);
  });

  it.each(MAP_FIELDS.flatMap((field) => [[field, null], [field, 'texto'], [field, ['x']]] as const))(
    'load_%s_queNoEsUnObjeto_%j_caeAVacioYAvisa',
    (field, bad) => {
      // Arrange
      const warn = vi.fn();
      // Act
      const loaded = loadFile({ ...FULL, [field]: bad }, warn);
      // Assert
      expect(loaded).toEqual({ ...FULL, [field]: {} });
      expect(warn).toHaveBeenCalledOnce();
    },
  );

  it('load_codexAlwaysRules_conUnaCuentaDeClaveVacia_conservaLasReglasDeLasDemasCuentas', () => {
    // Arrange: antes, la clave vacía tiraba el mapa entero y todas las cuentas se quedaban sin sus reglas.
    const codexAlwaysRules = { a: { allow: ['npm test'], deny: ['rm -rf x'] }, '': { allow: ['ls'], deny: [] }, b: { allow: ['ls'], deny: [] } };
    // Act
    const loaded = loadFile({ ...VALID, codexAlwaysRules });
    // Assert
    expect(loaded.codexAlwaysRules).toEqual({ a: { allow: ['npm test'], deny: ['rm -rf x'] }, b: { allow: ['ls'], deny: [] } });
  });

  it('load_notificationRules_conUnaReglaQueNoSeEntiende_soloSeDescartaEsa', () => {
    // Arrange
    const notificationRules = [...VALID.notificationRules, { id: 'r2', label: 'Mal', pattern: null, enabled: true }];
    // Act
    const loaded = loadFile({ ...VALID, notificationRules });
    // Assert
    expect(loaded.notificationRules).toEqual(VALID.notificationRules);
    expect(loaded).toEqual(VALID);
  });

  it('load_sinNotificationRules_caeAVacioYConservaElResto', () => {
    // Arrange
    const { notificationRules: _rules, ...previous } = VALID;
    // Act
    const loaded = loadFile(previous);
    // Assert
    expect(loaded).toEqual({ ...VALID, notificationRules: [] });
  });

  it('load_agyConUnaDenegacionQueNoSeEntiende_olvidaLasPermitidas', () => {
    // Arrange: la denegación perdida podría ser una herramienta exacta bajo un comodín permitido.
    const agyCommandRules = { allow: ['mcp(github/*)'], deny: ['mcp(github/delete_repo)', 42] };
    // Act
    const loaded = loadFile({ ...VALID, agyCommandRules });
    // Assert
    expect(loaded.agyCommandRules).toEqual({ allow: [], deny: ['mcp(github/delete_repo)'] });
    expect(loaded.theme).toBe(VALID.theme);
  });

  it('load_codexConUnaDenegacionQueNoSeEntiende_olvidaSoloLasPermitidasDeEsaCuenta', () => {
    // Arrange
    const codexAlwaysRules = { a: { allow: ['npm test'], deny: ['rm -rf x', null] }, b: { allow: ['ls'], deny: [] } };
    // Act
    const loaded = loadFile({ ...VALID, codexAlwaysRules });
    // Assert
    expect(loaded.codexAlwaysRules).toEqual({ a: { allow: [], deny: ['rm -rf x'] }, b: { allow: ['ls'], deny: [] } });
  });

  it('load_accesoAHerramientasConConcedidasQueNoSeEntienden_restringeEnVezDeConceder', () => {
    // Arrange: `allow` restringe (solo vale lo concedido); sin lista legible no se concede nada.
    const runtimeToolAccess = {
      'custom:lm': [
        { model: 'qwen', allow: ['Read', 3], deny: [] },
        { model: 'llama', allow: 'Read', deny: ['Bash'] },
        { model: 'phi', deny: ['Bash'] },
      ],
    };
    // Act
    const loaded = loadFile({ ...VALID, runtimeToolAccess });
    // Assert
    expect(loaded.runtimeToolAccess).toEqual({
      'custom:lm': [
        { model: 'qwen', allow: ['Read'], deny: [] },
        { model: 'llama', allow: [], deny: ['Bash'] },
        { model: 'phi', allow: [], deny: ['Bash'] },
      ],
    });
  });

  it('load_variasListasInternasDelMismoCampo_avisaUnaVezConLaSuma', () => {
    // Arrange
    const warn = vi.fn();
    const runtimeToolAccess = { a: [{ model: '*', allow: null, deny: ['Bash', ''] }], b: [{ model: '*', allow: null, deny: [7] }] };
    // Act
    loadFile({ ...VALID, runtimeToolAccess }, warn);
    // Assert
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/runtimeToolAccess: descartados 2 /);
  });
});

describe('SettingsStore — ajuste de Artifact retirado', () => {
  it('load_campoArtifactViejo_seIgnoraSinError', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, artifactEnabled: true }) }));

    expect('artifactEnabled' in store.load()).toBe(false);
  });
});

describe('SettingsStore — filtro por proveedor de Ajustes', () => {
  it('load_filtroGuardado_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, settingsProviderFilter: 'agy' }) }));

    expect(store.load().settingsProviderFilter).toBe('agy');
  });

  it('load_sinCampo_caeATodos', () => {
    const { settingsProviderFilter: _omitted, ...withoutField } = VALID;
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutField) }));

    expect(store.load().settingsProviderFilter).toBe('all');
  });

  it.each(['gemini', '', 7, null])('load_filtroBasura_%j_caeATodos', (garbage) => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, settingsProviderFilter: garbage }) }));

    expect(store.load().settingsProviderFilter).toBe('all');
  });
});

describe('SettingsStore — permisos desde la terminal', () => {
  it('load_sinCampoHostPermissionAnswers_apagado', () => {
    const { hostPermissionAnswers: _omitted, ...withoutField } = VALID;
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutField) }));

    expect(store.load().hostPermissionAnswers).toBe(false);
  });

  it('load_hostPermissionAnswersBasura_apagado', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, hostPermissionAnswers: 'sí' }) }));

    expect(store.load().hostPermissionAnswers).toBe(false);
  });

  it('load_hostPermissionAnswersEncendido_seConserva', () => {
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, hostPermissionAnswers: true }) }));

    expect(store.load().hostPermissionAnswers).toBe(true);
  });
});

describe('SettingsStore — orden de la barra de cuentas', () => {
  const ACCOUNT = { kind: 'account', accountId: 'C:/a' };
  const FOLDER = { kind: 'folder', folderId: 'f1', name: '  Trabajo  ', accountIds: ['C:/b', 'C:/c'] };

  it('load_accountLayoutConElementoRoto_descartaSoloEse', () => {
    // Arrange
    const warn = vi.fn();
    const layout = [ACCOUNT, { kind: 'account', accountId: '' }, { kind: 'otra' }, FOLDER];
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, accountLayout: layout }), warn }));
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded.accountLayout).toEqual([ACCOUNT, { ...FOLDER, name: 'Trabajo' }]);
    expect(loaded.theme).toBe('light');
    expect(String(warn.mock.calls[0]?.[0])).toContain('accountLayout');
  });

  it('load_accountLayoutAusente_listaVacia', () => {
    // Arrange
    const { accountLayout: _omitted, ...withoutField } = VALID;
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify(withoutField) }));
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded.accountLayout).toEqual([]);
  });

  it('load_nombreDeCarpetaMasLargoQueElTope_descartaLaCarpeta', () => {
    // Arrange
    const tooLong = { ...FOLDER, name: 'x'.repeat(ACCOUNT_FOLDER_NAME_MAX + 1) };
    const store = new SettingsStore(deps({ readFile: () => JSON.stringify({ ...VALID, accountLayout: [ACCOUNT, tooLong] }), warn: vi.fn() }));
    // Act
    const loaded = store.load();
    // Assert
    expect(loaded.accountLayout).toEqual([ACCOUNT]);
  });
});
