import { describe, expect, it } from 'vitest';
import { modelsUrl } from '@shared/providers';
import { renderLocalized, type LocalizedText } from '@shared/i18n/localizedText';
import { createTranslator } from '@shared/i18n/translator';
import { parseAgyModelsOutput, parseOpenAiModels, probeProvider, type ProbeDeps } from './providerProbe';

// El motivo del sondeo como lo pinta el renderer en castellano.
const shown = (error: LocalizedText | null): string | null => (error === null ? null : renderLocalized(createTranslator('es'), error));

// Deps de sondeo con todo apagado; cada test enciende SOLO lo que mide.
function deps(overrides: Partial<ProbeDeps> = {}): ProbeDeps {
  return {
    findClaudeBinary: () => null,
    findAgyBinary: () => null,
    findCodexBinary: () => null,
    runCli: () => Promise.reject(new Error('runCli no esperado')),
    fetchJson: () => Promise.reject(new Error('fetchJson no esperado')),
    env: {},
    loadClaudeModels: () => [],
    readCustomApiKey: () => '',
    readClaudeVersion: () => null,
    readCliVersion: () => Promise.resolve(null),
    ...overrides,
  };
}

describe('parseAgyModelsOutput', () => {
  // Salida REAL medida el 2026-09-18 con `agy models` (1.1.x) contra la cuenta del usuario.
  const REAL_OUTPUT = [
    'Fetching available models...',
    'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
    'claude-opus-4-6-thinking\tClaude Opus 4.6 (Thinking)',
    '',
  ].join('\n');

  it('parseAgyModelsOutput_salidaReal_devuelveIdYEtiquetaSinLaCabecera', () => {
    const models = parseAgyModelsOutput(REAL_OUTPUT);

    expect(models).toEqual([
      { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
      { id: 'claude-opus-4-6-thinking', label: 'Claude Opus 4.6 (Thinking)' },
    ]);
  });

  it('parseAgyModelsOutput_lineaSinEtiqueta_usaElIdComoEtiqueta', () => {
    expect(parseAgyModelsOutput('solo-id\t   ')).toEqual([{ id: 'solo-id', label: 'solo-id' }]);
  });

  it('parseAgyModelsOutput_salidaVacia_devuelveListaVacia', () => {
    expect(parseAgyModelsOutput('')).toEqual([]);
  });
});

describe('parseOpenAiModels', () => {
  it('parseOpenAiModels_respuestaOpenAi_devuelveUnModeloPorId', () => {
    const body = { object: 'list', data: [{ id: 'llama3' }, { id: 'mistral' }] };

    expect(parseOpenAiModels(body)).toEqual([
      { id: 'llama3', label: 'llama3' },
      { id: 'mistral', label: 'mistral' },
    ]);
  });

  it('parseOpenAiModels_sinCampoData_lanzaConLoRecibido', () => {
    expect(() => parseOpenAiModels({ modelos: [] })).toThrow(/\{"modelos":\[\]\}/);
  });

  it('parseOpenAiModels_dataVacia_devuelveListaVacia', () => {
    expect(parseOpenAiModels({ data: [] })).toEqual([]);
  });
});

describe('probeProvider', () => {
  it('probeProvider_idVacio_lanzaConElValorRecibido', async () => {
    await expect(probeProvider({ providerId: '  ', baseUrl: null }, deps())).rejects.toThrow(/"  "/);
  });

  it('probeProvider_claudeConCatalogoSondeado_devuelveSusModelos', async () => {
    // El catalogo sale del `initialize` del CLI, que main cachea por cuenta.
    const models = [{ id: 'opus', label: 'Opus 5.5' }];
    const result = await probeProvider(
      { providerId: 'claude', baseUrl: null },
      deps({ findClaudeBinary: () => '/home/u/.local/bin/claude', loadClaudeModels: () => models }),
    );

    expect(result).toEqual({ kind: 'cli', endpoint: '/home/u/.local/bin/claude', models, error: null });
  });

  it('probeProvider_claudeInstalado_devuelveLaRutaYLaListaCurada', async () => {
    const result = await probeProvider(
      { providerId: 'claude', baseUrl: null },
      deps({ findClaudeBinary: () => '/home/u/.local/bin/claude' }),
    );

    expect(result.kind).toBe('cli');
    expect(result.endpoint).toBe('/home/u/.local/bin/claude');
    expect(result.models).toBeNull();
    expect(shown(result.error)).toMatch(/Todavía no se ha sondeado/);
  });

  it('probeProvider_agyInstalado_listaLosModelosQueDiceElCli', async () => {
    const result = await probeProvider(
      { providerId: 'agy', baseUrl: null },
      deps({
        findAgyBinary: () => 'C:/agy.exe',
        runCli: (bin, args) =>
          bin === 'C:/agy.exe' && args[0] === 'models'
            ? Promise.resolve('Fetching available models...\nm1\tModelo 1\n')
            : Promise.reject(new Error(`llamada inesperada: ${bin} ${args.join(' ')}`)),
      }),
    );

    expect(result.models).toEqual([{ id: 'm1', label: 'Modelo 1' }]);
    expect(result.error).toBeNull();
  });

  it('probeProvider_claudeConVersion_laDevuelve', async () => {
    const result = await probeProvider(
      { providerId: 'claude', baseUrl: null },
      deps({ findClaudeBinary: () => '/bin/claude', readClaudeVersion: () => '2.1.319' }),
    );

    expect(result.version).toBe('2.1.319');
  });

  it('probeProvider_agyFallaElListado_conservaLaVersion', async () => {
    const result = await probeProvider(
      { providerId: 'agy', baseUrl: null },
      deps({ findAgyBinary: () => 'agy', runCli: () => Promise.reject(new Error('sin login')), readCliVersion: () => Promise.resolve('1.5.20') }),
    );

    expect(result.models).toBeNull();
    expect(result.version).toBe('1.5.20');
  });

  it('probeProvider_agyNoInstalado_noLanzaYExplicaComoInstalarlo', async () => {
    const result = await probeProvider({ providerId: 'agy', baseUrl: null }, deps());

    expect(result.endpoint).toBeNull();
    expect(result.models).toBeNull();
    expect(shown(result.error)).toMatch(/agy install/);
  });

  it('probeProvider_agyFallaElCli_devuelveElMotivoEnVezDeInventarLista', async () => {
    const result = await probeProvider(
      { providerId: 'agy', baseUrl: null },
      deps({ findAgyBinary: () => 'agy', runCli: () => Promise.reject(new Error('sin login')) }),
    );

    expect(result.models).toBeNull();
    expect(shown(result.error)).toBe('No se pudo listar: sin login');
  });

  it('probeProvider_agyFallaElCli_errorEsLaFraseConElDetalleAjeno', async () => {
    const result = await probeProvider(
      { providerId: 'agy', baseUrl: null },
      deps({ findAgyBinary: () => 'agy', runCli: () => Promise.reject(new Error('sin login')) }),
    );

    expect(result.error?.key).toBe('settings.providers.listFailed');
    expect(result.error?.parts?.detail).toEqual({ key: 'events.detailOnly', values: { detail: 'sin login' } });
  });

  it('probeProvider_proveedorDelUsuario_consultaSuEndpointDeModelos', async () => {
    const seen: string[] = [];
    const result = await probeProvider(
      { providerId: 'custom:ollama', baseUrl: 'http://localhost:11434/v1' },
      deps({
        fetchJson: (url) => {
          seen.push(url);
          return Promise.resolve({ data: [{ id: 'llama3' }] });
        },
      }),
    );

    expect(seen).toEqual(['http://localhost:11434/v1/models']);
    expect(result.kind).toBe('http');
    expect(result.models).toEqual([{ id: 'llama3', label: 'llama3' }]);
  });

  it('probeProvider_retiradoDelGateway_noTieneEndpoint', async () => {
    // `openai` no es de serie: sin URL base no hay nada que sondear.
    const result = await probeProvider({ providerId: 'openai', baseUrl: null }, deps());

    expect(result.models).toBeNull();
    expect(shown(result.error)).toMatch(/URL base/);
  });

  it('probeProvider_proveedorSinUrlBase_claveYProveedorEntreComillas', async () => {
    const result = await probeProvider({ providerId: 'custom:sin-url', baseUrl: '  ' }, deps());

    expect(result.error).toEqual({ key: 'settings.providers.baseUrlMissing', values: { provider: '"custom:sin-url"' } });
  });

  it('probeProvider_proveedorDelUsuarioConClave_laSacaDeLaBovedaPorSuId', async () => {
    // La clave no viaja en la peticion: main la lee de la boveda con el id del proveedor.
    const asked: string[] = [];
    let usedKey = '';
    await probeProvider(
      { providerId: 'custom:remoto', baseUrl: 'https://remoto.example/v1' },
      deps({
        readCustomApiKey: (id) => {
          asked.push(id);
          return ' sk-boveda ';
        },
        fetchJson: (_url, apiKey) => {
          usedKey = apiKey;
          return Promise.resolve({ data: [] });
        },
      }),
    );

    expect(asked).toEqual(['custom:remoto']);
    expect(usedKey).toBe('sk-boveda');
  });

  it('probeProvider_endpointCaido_devuelveElMotivoYLaUrlSondeada', async () => {
    const result = await probeProvider(
      { providerId: 'custom:ollama', baseUrl: 'http://localhost:11434/v1' },
      deps({ fetchJson: () => Promise.reject(new Error('fetch failed')) }),
    );

    expect(result.endpoint).toBe('http://localhost:11434/v1');
    expect(shown(result.error)).toBe('No se pudo listar: fetch failed');
  });
});

describe('modelsUrl', () => {
  it('modelsUrl_conV1_cuelgaModelsDeLaMismaRaiz', () => {
    expect(modelsUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1/models');
  });

  it('modelsUrl_sinRuta_asumeV1', () => {
    expect(modelsUrl('http://192.168.1.5:1234')).toBe('http://192.168.1.5:1234/v1/models');
  });

  it('modelsUrl_urlPegadaHastaChatCompletions_recortaYUsaLaRaiz', () => {
    expect(modelsUrl('https://host/v1/chat/completions')).toBe('https://host/v1/models');
  });

  it('modelsUrl_rutaExplicitaDeGemini_seRespeta', () => {
    expect(modelsUrl('https://generativelanguage.googleapis.com/v1beta/openai')).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/models',
    );
  });
});

// Codex (CLI de OpenAI). Detectado el 2026-09-18 en la maquina del usuario con codex-cli 0.144.4.
describe('probeProvider — codex', () => {
  it('codexInstalado_devuelveSuRutaYQueElCatalogoLoPideLaSesion', async () => {
    const bin = 'C:\Users\quien\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe';

    const result = await probeProvider({ providerId: 'codex', baseUrl: null }, deps({ findCodexBinary: () => bin }));

    expect(result.kind).toBe('cli');
    expect(result.endpoint).toBe(bin);
    // El catalogo lo pide cada sesion (`model/list`): Ajustes no lanza el app-server. No es un fallo:
    // la UI lo distingue por el endpoint, que no es null.
    expect(result.models).toBeNull();
    expect(shown(result.error)).toContain('model/list');
  });

  it('probeProvider_codexInstalado_devuelveLaVersionDeSuVersionFlag', async () => {
    const seen: string[] = [];

    const result = await probeProvider(
      { providerId: 'codex', baseUrl: null },
      deps({ findCodexBinary: () => '/bin/codex', readCliVersion: (bin) => (seen.push(bin), Promise.resolve('0.164.0')) }),
    );

    expect(seen).toEqual(['/bin/codex']);
    expect(result.version).toBe('0.164.0');
  });

  it('probeProvider_codexSinVersion_laFilaSaleSinElla', async () => {
    const result = await probeProvider(
      { providerId: 'codex', baseUrl: null },
      deps({ findCodexBinary: () => '/bin/codex', readCliVersion: () => Promise.reject(new Error('timeout')) }),
    );

    expect(result.endpoint).toBe('/bin/codex');
    expect('version' in result).toBe(false);
  });

  it('probeProvider_codexNoInstalado_noPreguntaLaVersion', async () => {
    const result = await probeProvider(
      { providerId: 'codex', baseUrl: null },
      deps({ readCliVersion: () => Promise.reject(new Error('no esperado')) }),
    );

    expect('version' in result).toBe(false);
  });

  it('codexNoInstalado_endpointNuloParaQueAjustesNoLoListe', async () => {
    const result = await probeProvider({ providerId: 'codex', baseUrl: null }, deps());

    // `endpoint === null` es la senal UNICA con la que Proveedores decide no mostrar un proveedor.
    expect(result.endpoint).toBeNull();
    expect(shown(result.error)).toContain('Codex');
    // La variable de prueba no vale con la app instalada: el aviso no la sugiere.
    expect(shown(result.error)).not.toContain('MAGE_CODEX_BIN');
  });
});
