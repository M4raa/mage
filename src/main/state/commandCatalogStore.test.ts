import { describe, expect, it, vi } from 'vitest';
import type { SlashCommandInfo } from '@shared/events';
import { CommandCatalogStore, type CommandCatalogStoreDeps } from './commandCatalogStore';

const FILE = 'C:\\userData\\command-catalog.json';
const ACCOUNT = 'C:\\Users\\u\\.claude';
const OTHER = 'C:\\Users\\u\\.claude-p';

const COMMANDS: readonly SlashCommandInfo[] = [
  { name: 'compact', description: 'Compacta la conversación', argumentHint: '[instrucciones]', aliases: [] },
  { name: 'mis-skills:utilidades', description: 'Comando de un plugin o skill', argumentHint: null, aliases: ['mis'] },
];

function buildDeps(overrides: Partial<CommandCatalogStoreDeps> = {}): CommandCatalogStoreDeps {
  return {
    filePath: FILE,
    exists: () => true,
    readFile: () => '{}',
    writeFile: () => undefined,
    removeFile: () => undefined,
    rename: () => undefined,
    tempSuffix: () => 'suf',
    ...overrides,
  };
}

// Store con FS en memoria: lo que escribe es lo que lee (el ciclo completo es lo que importa aqui).
function memoryStore(initial = ''): { readonly store: CommandCatalogStore; content: () => string } {
  let content = initial;
  const store = new CommandCatalogStore(
    buildDeps({
      exists: () => content.length > 0,
      readFile: () => content,
      writeFile: (_path, data) => {
        content = data;
      },
    }),
  );
  return { store, content: () => content };
}

describe('CommandCatalogStore.load', () => {
  it('load_ficheroAusente_devuelveCatalogoVacio', () => {
    const store = new CommandCatalogStore(buildDeps({ exists: () => false }));

    expect(store.load(ACCOUNT)).toEqual([]);
  });

  it('load_jsonCorrupto_devuelveVacioSinLanzar', () => {
    const store = new CommandCatalogStore(buildDeps({ readFile: () => '{no es json' }));

    expect(store.load(ACCOUNT)).toEqual([]);
  });

  it('load_versionDesconocida_devuelveVacio', () => {
    // Es cache: una version que no entendemos se descarta entera en vez de interpretarse a medias.
    const file = JSON.stringify({ version: 99, byAccount: { [ACCOUNT]: { measuredAtMs: 1, commands: COMMANDS } } });
    const store = new CommandCatalogStore(buildDeps({ readFile: () => file }));

    expect(store.load(ACCOUNT)).toEqual([]);
  });

  it('load_cuentaSinEntrada_devuelveVacio', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1_700_000_000_000);

    expect(store.load(OTHER)).toEqual([]);
  });
});

describe('CommandCatalogStore.save', () => {
  it('save_cuentaNueva_noPisaLasDemas', () => {
    const { store } = memoryStore();

    store.save(ACCOUNT, COMMANDS, 1_700_000_000_000);
    store.save(OTHER, [COMMANDS[0]!], 1_700_000_000_001);

    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
    expect(store.load(OTHER)).toEqual([COMMANDS[0]]);
  });

  it('save_mismaCuenta_reescribeElCatalogo', () => {
    // Se REESCRIBE, no se fusiona: un plugin desinstalado tiene que desaparecer del popover.
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1);

    store.save(ACCOUNT, [COMMANDS[0]!], 2);

    expect(store.load(ACCOUNT)).toEqual([COMMANDS[0]]);
  });

  it('save_conservaArgumentHintYAliases', () => {
    const { store } = memoryStore();

    store.save(ACCOUNT, COMMANDS, 1);

    expect(store.load(ACCOUNT)[1]).toEqual({
      name: 'mis-skills:utilidades',
      description: 'Comando de un plugin o skill',
      argumentHint: null,
      aliases: ['mis'],
    });
  });

  it('save_configDirVacio_lanzaConElValorRecibido', () => {
    const writeFile = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ writeFile }));

    expect(() => store.save('', COMMANDS, 1)).toThrow(/config dir vacio.*""/i);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('save_formaInvalida_lanzaConElDetalle', () => {
    const writeFile = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ writeFile }));

    expect(() => store.save(ACCOUNT, [{ name: 'x' } as unknown as SlashCommandInfo], 1)).toThrow(/invalido/i);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('save_escribeAtomicamente', () => {
    const writeFile = vi.fn();
    const rename = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ writeFile, rename }));

    store.save(ACCOUNT, COMMANDS, 1);

    expect(writeFile).toHaveBeenCalledWith(`${FILE}.suf.tmp`, expect.stringContaining('compact'));
    expect(rename).toHaveBeenCalledWith(`${FILE}.suf.tmp`, FILE);
  });
});

// P-026 2.4: el catalogo de modelos va en la MISMA entrada por cuenta, y cada mitad se escribe sin pisar
// la otra (los comandos llegan en cada turno; los modelos, tambien del sondeo de arranque).
describe('CommandCatalogStore — carpeta', () => {
  it('save_conCarpeta_loadCwdLaDevuelve', () => {
    const { store } = memoryStore();

    store.save(ACCOUNT, COMMANDS, 1, 'C:\\work\\repo');

    expect(store.loadCwd(ACCOUNT)).toBe('C:\\work\\repo');
  });

  it('save_sinCarpeta_borraLaAnterior', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1, 'C:\\work\\repo');

    store.save(ACCOUNT, COMMANDS, 2);

    expect(store.loadCwd(ACCOUNT)).toBeNull();
  });

  it('loadCwd_cuentaSinEntrada_null', () => {
    expect(memoryStore().store.loadCwd(ACCOUNT)).toBeNull();
  });
});

describe('CommandCatalogStore — modelos', () => {
  const MODELS = [
    { id: 'opus', label: 'Opus 5.5' },
    { id: 'haiku', label: 'Haiku 4.5' },
  ];

  it('loadModels_sinEntrada_vacio', () => {
    expect(memoryStore().store.loadModels(ACCOUNT)).toEqual([]);
  });

  it('saveModels_yLoadModels_cicloCompleto', () => {
    const { store } = memoryStore();

    store.saveModels(ACCOUNT, MODELS, 1);

    expect(store.loadModels(ACCOUNT)).toEqual(MODELS);
    expect(store.load(ACCOUNT)).toEqual([]);
  });

  it('save_deComandos_conservaLosModelos', () => {
    const { store } = memoryStore();
    store.saveModels(ACCOUNT, MODELS, 1);

    store.save(ACCOUNT, COMMANDS, 2);

    expect(store.loadModels(ACCOUNT)).toEqual(MODELS);
    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
  });

  it('saveModels_conservaLosComandosYLasOtrasCuentas', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1);
    store.saveModels(OTHER, [{ id: 'sonnet', label: 'Sonnet 5' }], 1);

    store.saveModels(ACCOUNT, MODELS, 2);

    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
    expect(store.loadModels(OTHER)).toEqual([{ id: 'sonnet', label: 'Sonnet 5' }]);
  });

  it('loadModels_ficheroDeAntesSinModelos_vacioSinDescartarLosComandos', () => {
    const old = JSON.stringify({ version: 1, byAccount: { [ACCOUNT]: { measuredAtMs: 1, commands: COMMANDS } } });
    const { store } = memoryStore(old);

    expect(store.loadModels(ACCOUNT)).toEqual([]);
    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
  });

  it('saveModels_configDirVacio_lanzaConElValor', () => {
    expect(() => memoryStore().store.saveModels('', MODELS, 1)).toThrow(/""/);
  });
});

describe('CommandCatalogStore.removeCommand', () => {
  it('removeCommand_existingName_dropsOnlyThatCommandOfThatAccount', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1, 'C:\\work\\repo');
    store.save(OTHER, COMMANDS, 1);

    store.removeCommand(ACCOUNT, 'compact');

    expect(store.load(ACCOUNT).map((c) => c.name)).toEqual(['mis-skills:utilidades']);
    expect(store.load(OTHER)).toEqual(COMMANDS);
    expect(store.loadCwd(ACCOUNT)).toBe('C:\\work\\repo');
  });

  it('removeCommand_unknownName_doesNotWrite', () => {
    const writeFile = vi.fn();
    const probe = new CommandCatalogStore(buildDeps({ exists: () => true, readFile: () => JSON.stringify({ version: 1, byAccount: { [ACCOUNT]: { measuredAtMs: 1, commands: COMMANDS } } }), writeFile }));

    probe.removeCommand(ACCOUNT, 'no-existe');
    probe.removeCommand(OTHER, 'compact');

    expect(writeFile).not.toHaveBeenCalled();
  });

  it('removeCommand_emptyName_throwsWithValue', () => {
    expect(() => memoryStore().store.removeCommand(ACCOUNT, '')).toThrow(/""/);
  });
});

describe('CommandCatalogStore.addSkill / removeSkill', () => {
  const SKILL: SlashCommandInfo = { name: 'nueva', description: 'Skill nueva (user)', argumentHint: null, aliases: [] };

  it('addSkillToCachedCatalog_anadeSinBorrarElResto', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1, 'C:\\work\\repo');
    store.save(OTHER, COMMANDS, 1);

    store.addSkill(ACCOUNT, SKILL);
    store.addSkill(ACCOUNT, { ...SKILL, description: 'Otra descripción (user)' });

    expect(store.load(ACCOUNT)).toEqual([...COMMANDS, { ...SKILL, description: 'Otra descripción (user)' }]);
    expect(store.load(OTHER)).toEqual(COMMANDS);
    expect(store.loadCwd(ACCOUNT)).toBe('C:\\work\\repo');
  });

  it('addSkillToCachedCatalog_cuentaSinEntrada_noCrea', () => {
    const writeFile = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ exists: () => true, readFile: () => JSON.stringify({ version: 1, byAccount: { [OTHER]: { measuredAtMs: 1, commands: COMMANDS } } }), writeFile }));

    store.addSkill(ACCOUNT, SKILL);

    expect(writeFile).not.toHaveBeenCalled();
  });

  it('removeSkillFromCachedCatalog_laQuita', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, [...COMMANDS, SKILL, { ...SKILL, name: 'renombrada', aliases: ['carpeta'] }], 1);

    const removedByName = store.removeSkill(ACCOUNT, 'nueva');
    const removedByAlias = store.removeSkill(ACCOUNT, 'carpeta');

    expect([removedByName, removedByAlias]).toEqual([['nueva'], ['renombrada']]);
    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
  });

  it('removeSkillFromCachedCatalog_cuentaSinEntrada_noCrea', () => {
    const writeFile = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ exists: () => false, writeFile }));

    expect(store.removeSkill(ACCOUNT, 'nueva')).toEqual([]);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('addSkill_nombreVacio_lanzaConElValor', () => {
    expect(() => memoryStore().store.addSkill(ACCOUNT, { ...SKILL, name: '' })).toThrow(/""/);
  });
});

describe('CommandCatalogStore.forgetAccount', () => {
  it('forgetAccount_quitaLasEntradasDeLaCuentaYConservaLasDemas', () => {
    const { store } = memoryStore();
    store.save(ACCOUNT, COMMANDS, 1);
    store.save(OTHER, COMMANDS, 1);

    store.forgetAccount(OTHER, (key) => key === OTHER);

    expect(store.load(OTHER)).toEqual([]);
    expect(store.load(ACCOUNT)).toEqual(COMMANDS);
  });

  it('forgetAccount_sinFichero_noEscribe', () => {
    const writeFile = vi.fn();
    const store = new CommandCatalogStore(buildDeps({ exists: () => false, writeFile }));

    store.forgetAccount(OTHER, () => true);

    expect(writeFile).not.toHaveBeenCalled();
  });

  it('forgetAccount_configDirVacio_lanza', () => {
    expect(() => memoryStore().store.forgetAccount('', () => true)).toThrow(/""/);
  });
});
