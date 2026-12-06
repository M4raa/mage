import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DESIGN_ACCOUNTS, DESIGN_CODEX, DESIGN_PROJECTS, DESIGN_SESSION_IDS, DESIGN_SHOT_NAMES, LONG_ANSWER, designExecutionOrder, designShotFileName, initDesignRepos, longConversationBlocks,
  parseDesignShotsArg, productionBrandIssue, seedDesignBinaries, seedDesignCommandCatalog, seedDesignHome, seedDesignMcp, seedDesignPlugins, seedDesignProjects, seedDesignProviderAccounts, sidebarRows, toolsConversationBlocks, writeContextTranscript,
} from './designShots.mjs';

describe('productionBrandIssue', () => {
  const PRODUCTION = { titleBarText: '', documentTitle: 'Mage', logoLabel: 'Ajustes de Mage' };

  it('productionBrandIssue_barraSinDevYLogoConMage_devuelveNull', () => {
    expect(productionBrandIssue(PRODUCTION)).toBeNull();
  });

  it('productionBrandIssue_barraConDev_loDiceConElTexto', () => {
    expect(productionBrandIssue({ ...PRODUCTION, titleBarText: 'Mage (dev)' })).toContain('Mage (dev)');
  });

  it('productionBrandIssue_tituloDelDocumentoConDev_loDice', () => {
    expect(productionBrandIssue({ ...PRODUCTION, documentTitle: 'Mage (dev)' })).toContain('Mage (dev)');
  });

  it.each(['', null, 'Ajustes'])('productionBrandIssue_logoSinMage_loDice (%s)', (logoLabel) => {
    expect(productionBrandIssue({ ...PRODUCTION, logoLabel })).toContain(JSON.stringify(logoLabel));
  });
});

describe('parseDesignShotsArg', () => {
  it('parseDesignShotsArg_sinFlag_devuelveNull', () => {
    expect(parseDesignShotsArg(['--keep'])).toBeNull();
  });

  it('parseDesignShotsArg_flagSolo_devuelveLasVeintinueve', () => {
    expect(parseDesignShotsArg(['--design-shots'])).toEqual(Array.from({ length: 29 }, (_, i) => i + 1));
  });

  it('parseDesignShotsArg_conLista_devuelveEsosNumeros', () => {
    expect(parseDesignShotsArg(['--design-shots=03, 05'])).toEqual([3, 5]);
  });

  it.each(['--design-shots=0', '--design-shots=30', '--design-shots=a', '--design-shots='])('parseDesignShotsArg_valorFueraDeRango_lanzaConElValor (%s)', (arg) => {
    expect(() => parseDesignShotsArg([arg])).toThrow(arg);
  });
});

describe('designShotFileName', () => {
  it('designShotFileName_numerosValidos_sonUnicosYOrdenados', () => {
    const files = DESIGN_SHOT_NAMES.map((_, i) => designShotFileName(i + 1));
    expect(new Set(files).size).toBe(29);
    expect(files[0]).toBe('01-principal-chat.png');
    expect(files[19]).toBe('20-widget.png');
    expect(files[28]).toBe('29-nuevo-chat-recientes.png');
    expect([...files].sort()).toEqual(files);
  });

  it('DESIGN_SHOT_NAMES_incluyeLasPantallasDeLaDocumentacion', () => {
    expect(DESIGN_SHOT_NAMES.slice(20)).toEqual([
      'asistente-motor', 'anadir-cuenta', 'factura-api', 'buscar-contenido', 'puente-instrucciones',
      'permitir-siempre', 'plugins', 'conflicto-atajos', 'nuevo-chat-recientes',
    ]);
  });

  it.each([0, 30, 1.5, Number.NaN])('designShotFileName_numeroInvalido_lanza (%s)', (value) => {
    expect(() => designShotFileName(value)).toThrow('Número de captura no válido');
  });
});

describe('seedDesignPlugins', () => {
  it('seedDesignPlugins_instalaYActivaLosPluginsConLoQueTraen', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'design-plugins-'));
    try {
      const ids = seedDesignPlugins(home);
      const accountDir = path.join(home, DESIGN_ACCOUNTS.personal.dir);
      const installed = JSON.parse(fs.readFileSync(path.join(accountDir, 'plugins', 'installed_plugins.json'), 'utf-8'));
      const settings = JSON.parse(fs.readFileSync(path.join(accountDir, 'settings.json'), 'utf-8'));
      expect(ids.length).toBeGreaterThan(0);
      expect(Object.keys(installed.plugins).sort()).toEqual([...ids].sort());
      for (const id of ids) {
        const [install] = installed.plugins[id];
        expect(install.scope).toBe('user');
        expect(install.installPath.startsWith(accountDir + path.sep)).toBe(true);
        expect(fs.existsSync(path.join(install.installPath, '.claude-plugin', 'plugin.json'))).toBe(true);
        expect(settings.enabledPlugins[id]).toBe(true);
      }
      const first = installed.plugins[ids[0]][0].installPath;
      expect(fs.readdirSync(path.join(first, 'skills')).length).toBeGreaterThan(0);
      expect(fs.readdirSync(path.join(first, 'commands')).length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('seedDesignPlugins_homeRelativo_lanzaConElValor', () => {
    expect(() => seedDesignPlugins('relativo')).toThrow('relativo');
  });
});

describe('seedDesignProviderAccounts', () => {
  it('seedDesignProviderAccounts_registraLaCuentaDeCodexDelHome', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-registry-'));
    try {
      const home = path.join(root, 'home');
      const codexHome = seedDesignProviderAccounts({ userDataDir: root, home });
      const registry = JSON.parse(fs.readFileSync(path.join(root, 'provider-accounts.json'), 'utf-8'));
      expect(codexHome).toBe(path.join(home, DESIGN_CODEX.dir));
      expect(fs.statSync(codexHome).isDirectory()).toBe(true);
      expect(registry).toEqual({ version: 1, accounts: [{ providerId: 'codex', authKind: 'subscription', name: DESIGN_CODEX.alias, home: codexHome }] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('designExecutionOrder', () => {
  it('designExecutionOrder_conLaDividida_laDejaLaUltima', () => {
    expect(designExecutionOrder([1, 2, 3, 20])).toEqual([1, 3, 20, 2]);
  });

  it('designExecutionOrder_sinDividida_ordenaYQuitaRepetidas', () => {
    expect(designExecutionOrder([5, 3, 5])).toEqual([3, 5]);
  });
});

describe('seedDesignBinaries', () => {
  it.each([
    ['win32', ['.local', 'bin', 'claude.exe'], 'codex.exe', 'agy.exe'],
    ['linux', ['.local', 'bin', 'claude'], 'codex', 'agy'],
  ])('seedDesignBinaries_%s_creaLosTresCliDentroDelHome', (platform, claudeParts, codexName, agyName) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'design-bin-'));
    try {
      const env = seedDesignBinaries(home, platform);
      expect(Object.keys(env).sort()).toEqual(['MAGE_AGY_BIN', 'MAGE_CLAUDE_BIN', 'MAGE_CODEX_BIN']);
      expect(env.MAGE_CLAUDE_BIN).toBe(path.join(home, ...claudeParts));
      expect(path.basename(env.MAGE_CODEX_BIN)).toBe(codexName);
      expect(path.basename(env.MAGE_AGY_BIN)).toBe(agyName);
      for (const file of Object.values(env)) {
        expect(file.startsWith(home + path.sep)).toBe(true);
        expect(fs.existsSync(file)).toBe(true);
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('seedDesignBinaries_homeRelativo_lanzaConElValor', () => {
    expect(() => seedDesignBinaries('relativo', 'win32')).toThrow('relativo');
  });
});

describe('datos de prueba', () => {
  it('seedDesignHome_homeRelativo_lanzaConElValor', () => {
    expect(() => seedDesignHome('relativo')).toThrow('relativo');
  });

  it('seedDesignHome_escribeLasDosCuentasConCorreoDeExampleCom', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'design-home-'));
    try {
      seedDesignHome(home);
      const main = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf-8'));
      const work = JSON.parse(fs.readFileSync(path.join(home, DESIGN_ACCOUNTS.work.dir, '.claude.json'), 'utf-8'));
      expect(main.oauthAccount.emailAddress.endsWith('example.com')).toBe(true);
      expect(work.oauthAccount.emailAddress.endsWith('example.com')).toBe(true);
      expect(fs.existsSync(path.join(home, DESIGN_ACCOUNTS.work.dir, '.credentials.json'))).toBe(true);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it('seedDesignProjects_creaLasTresCarpetas', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-projects-'));
    try {
      const projects = seedDesignProjects(root);
      expect(Object.keys(projects)).toEqual([...DESIGN_PROJECTS]);
      for (const dir of Object.values(projects)) expect(fs.statSync(dir).isDirectory()).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('initDesignRepos_porProyecto_iniciaEnMainYHaceUnCommit', () => {
    const calls = [];
    initDesignRepos({ a: '/p/a', b: '/p/b' }, (args, cwd) => calls.push([cwd, args[0] === '-c' ? 'commit' : args[0]]));
    expect(calls).toEqual([['/p/a', 'init'], ['/p/a', 'add'], ['/p/a', 'commit'], ['/p/b', 'init'], ['/p/b', 'add'], ['/p/b', 'commit']]);
  });

  it('initDesignRepos_siGitFalla_propagaElError', () => {
    expect(() => initDesignRepos({ a: '/p/a' }, () => { throw new Error('git roto'); })).toThrow('git roto');
  });

  it('seedDesignCommandCatalog_escribeSkillsYCatalogoDeLasDosCuentas', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-catalog-'));
    try {
      const home = path.join(root, 'home');
      const count = seedDesignCommandCatalog({ userDataDir: root, home });
      const catalog = JSON.parse(fs.readFileSync(path.join(root, 'command-catalog.json'), 'utf-8'));
      expect(count).toBe(2);
      expect(Object.keys(catalog.byAccount)).toHaveLength(2);
      expect(JSON.stringify(catalog)).not.toMatch(/verify|vg-/);
      const skill = Object.values(catalog.byAccount)[0].commands.find((command) => command.name === 'revisar-pr');
      expect(skill.description.endsWith(' (user)')).toBe(true);
      expect(fs.existsSync(path.join(home, DESIGN_ACCOUNTS.work.dir, 'skills', 'revisar-pr', 'SKILL.md'))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('seedDesignMcp_escribeConfiguracionesSinServidores', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-mcp-'));
    try {
      seedDesignMcp({ userDataDir: root, fakeSourcesDir: path.join(root, 'fake') });
      const common = JSON.parse(fs.readFileSync(path.join(root, 'shared-config', 'mcp-common.json'), 'utf-8'));
      const desktop = JSON.parse(fs.readFileSync(path.join(root, 'fake', 'Claude', 'claude_desktop_config.json'), 'utf-8'));
      expect(common.mcpServers).toEqual({});
      expect(desktop.mcpServers).toEqual({});
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('writeContextTranscript_ocho_escribeLineasSinTextoConUsoCreciente', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'design-transcript-'));
    try {
      writeContextTranscript({ accountDir: root, cwd: '/p/api-pagos', sessionId: DESIGN_SESSION_IDS.tools, nowMs: 1_000_000_000 });
      const file = path.join(root, 'projects', '-p-api-pagos', `${DESIGN_SESSION_IDS.tools}.jsonl`);
      const lines = fs.readFileSync(file, 'utf-8').trim().split('\n').map((line) => JSON.parse(line));
      const usages = lines.filter((line) => line.type === 'assistant').map((line) => line.message.usage);
      const context = usages.map((u) => u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens);
      expect(lines).toHaveLength(8);
      expect(lines.every((line) => line.message.content.length === 0)).toBe(true);
      expect([...context].sort((a, b) => a - b)).toEqual(context);
      expect(usages.every((u) => Number.isInteger(u.output_tokens))).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('LONG_ANSWER_tieneEncabezadoListaCodigoYTabla', () => {
    expect(LONG_ANSWER).toMatch(/^## /m);
    expect(LONG_ANSWER).toMatch(/^1\. /m);
    expect(LONG_ANSWER).toContain('```ts');
    expect(LONG_ANSWER).toContain('|---|');
  });

  it('bloques_noLlevanTextoDePruebaNiIdsDelHarness', () => {
    const text = JSON.stringify([...longConversationBlocks(), ...toolsConversationBlocks(path.join(os.tmpdir(), 'api-pagos'))]);
    expect(text).not.toMatch(/vg-|hola|prueba/i);
  });

  it('sidebarRows_repartePorProyectoYDejaDosSinProyecto', () => {
    const projects = { 'tienda-web': '/p/tienda-web', 'api-pagos': '/p/api-pagos', 'docs-internas': '/p/docs-internas' };
    const rows = sidebarRows({ accountIds: ['a', 'b'], projects, scratchDir: '/tmp/scratch', nowMs: 1_000_000_000 });
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.item.cwd.startsWith('/tmp/scratch'))).toHaveLength(2);
    expect(rows.every((row) => row.item.updatedAtMs <= 1_000_000_000)).toBe(true);
  });

  it('sidebarRows_cadaFilaLlevaLaCarpetaDeSuCuentaYLaDeCodexLaSuya', () => {
    const projects = { 'tienda-web': '/p/tienda-web', 'api-pagos': '/p/api-pagos', 'docs-internas': '/p/docs-internas' };
    const rows = sidebarRows({ accountIds: ['a', 'b', 'c'], projects, scratchDir: '/tmp/scratch', nowMs: 1_000_000_000 });
    expect(rows.every((row) => row.item.configDir === row.accountId)).toBe(true);
    expect(rows.filter((row) => row.item.providerId === 'codex').map((row) => row.accountId)).toEqual(['c']);
  });
});
