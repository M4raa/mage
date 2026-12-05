import { describe, expect, it } from 'vitest';
import { parseAgyPlugins, parseCodexPlugins } from './providerPlugins';

// Salidas medidas con el binario real: `agy plugin list --json` (agy 1.5.24, 2026-12-05, plugins locales instalados en un
// HOME desechable: un plugin de Claude convertido, con todos sus componentes, y otro desactivado) y
// `codex plugin list --json` (Codex 0.164.0, 2026-12-05).
const AGY_LIST = `[
  {
    "name": "vg-completo",
    "enabled": true,
    "version": "0.0.1",
    "source": "claude-code",
    "path": "C:\\\\perfil\\\\.gemini\\\\config\\\\plugins\\\\vg-completo",
    "skills": ["vg-completo-cmd-saluda"],
    "agents": ["revisor"],
    "mcpServers": ["eco"],
    "hooks": ["vg-completo"]
  },
  {
    "name": "vg-medida",
    "enabled": false,
    "version": "1.2.3",
    "source": "claude-code",
    "path": "C:\\\\perfil\\\\.gemini\\\\config\\\\plugins\\\\vg-medida",
    "skills": ["hola"]
  }
]`;

const CODEX_LIST = `{
  "installed": [
    {
      "pluginId": "documents@openai-primary-runtime",
      "name": "documents",
      "marketplaceName": "openai-primary-runtime",
      "version": "26.1118.11504",
      "installed": true,
      "enabled": true,
      "source": { "source": "local", "path": "C:\\\\runtime\\\\plugins\\\\documents" },
      "marketplaceSource": { "sourceType": "local", "source": "C:\\\\runtime" },
      "installPolicy": "AVAILABLE",
      "authPolicy": "ON_USE"
    },
    {
      "pluginId": "pages@openai-curated-remote",
      "name": "pages",
      "marketplaceName": "openai-curated-remote",
      "version": "0.1.26",
      "installed": true,
      "enabled": false,
      "source": { "source": "remote", "id": "plugin_connector_1p_x" },
      "installPolicy": "INSTALLED_BY_DEFAULT",
      "authPolicy": "ON_USE"
    }
  ],
  "available": []
}`;

describe('parseAgyPlugins', () => {
  it('parseAgyPlugins_salidaMedida_devuelveCadaPluginConSusComponentes', () => {
    const plugins = parseAgyPlugins(AGY_LIST);

    expect(plugins).toHaveLength(2);
    expect(plugins[0]).toEqual({
      id: 'vg-completo',
      name: 'vg-completo',
      version: '0.0.1',
      enabled: true,
      source: 'claude-code',
      marketplace: null,
      components: [
        { kind: 'skills', names: ['vg-completo-cmd-saluda'] },
        { kind: 'agents', names: ['revisor'] },
        { kind: 'mcpServers', names: ['eco'] },
        { kind: 'hooks', names: ['vg-completo'] },
      ],
    });
  });

  it('parseAgyPlugins_pluginDesactivadoSoloConSkills_loMarcaYOmiteLosComponentesAusentes', () => {
    const second = parseAgyPlugins(AGY_LIST)[1];

    expect(second?.enabled).toBe(false);
    expect(second?.components).toEqual([{ kind: 'skills', names: ['hola'] }]);
  });

  it('parseAgyPlugins_sinPlugins_devuelveVacio', () => {
    expect(parseAgyPlugins('[]')).toEqual([]);
  });

  it('parseAgyPlugins_camposQueFaltanOSobran_toleraYUsaNull', () => {
    const plugins = parseAgyPlugins('[{"name":"x","campoNuevo":{"a":1}}]');

    expect(plugins).toEqual([{ id: 'x', name: 'x', version: null, enabled: null, source: null, marketplace: null, components: [] }]);
  });

  it.each([['no es json'], ['{"name":"x"}'], ['']])('parseAgyPlugins_salidaQueNoEsUnaLista_%j_lanzaConLoRecibido', (raw) => {
    expect(() => parseAgyPlugins(raw)).toThrow(raw === '' ? '""' : JSON.stringify(raw.slice(0, 80)));
  });

  it('parseAgyPlugins_entradaSinNombre_lanzaEnVezDeOmitirla', () => {
    expect(() => parseAgyPlugins('[{"enabled":true}]')).toThrow('name');
  });
});

describe('parseCodexPlugins', () => {
  it('parseCodexPlugins_salidaMedida_devuelveLosInstalados', () => {
    const plugins = parseCodexPlugins(CODEX_LIST);

    expect(plugins).toEqual([
      { id: 'documents@openai-primary-runtime', name: 'documents', version: '26.1118.11504', enabled: true, source: 'local', marketplace: 'openai-primary-runtime', components: [] },
      { id: 'pages@openai-curated-remote', name: 'pages', version: '0.1.26', enabled: false, source: 'remote', marketplace: 'openai-curated-remote', components: [] },
    ]);
  });

  it('parseCodexPlugins_sinPlugins_devuelveVacio', () => {
    expect(parseCodexPlugins('{"installed":[],"available":[]}')).toEqual([]);
  });

  it('parseCodexPlugins_noListaLosDisponiblesSinInstalar', () => {
    const raw = '{"installed":[],"available":[{"pluginId":"otro@m","name":"otro","marketplaceName":"m","installed":false,"enabled":false}]}';

    expect(parseCodexPlugins(raw)).toEqual([]);
  });

  it('parseCodexPlugins_sinIdYSinMarketplace_componeElIdConLoQueHay', () => {
    const plugins = parseCodexPlugins('{"installed":[{"name":"solo"}]}');

    expect(plugins[0]).toMatchObject({ id: 'solo', name: 'solo', marketplace: null, enabled: null });
  });

  it.each([['no es json'], ['[]'], ['{"installed":3}']])('parseCodexPlugins_formaInesperada_%j_lanza', (raw) => {
    expect(() => parseCodexPlugins(raw)).toThrow();
  });
});
