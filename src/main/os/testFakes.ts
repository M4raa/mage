import { testOnlyEnv } from './testOnlyEnv';

// Los falsos en proceso que verify:gui activa por variable de entorno. Se deciden una vez, al arrancar main.
export interface TestFakes {
  readonly ghFake: boolean;
  readonly mcpFakeCli: boolean;
  readonly mcpFakeSourcesDir: string | null;
  readonly agyUsageFakeFile: string | null;
  readonly skipModelProbe: boolean;
  // Capturas de la documentación: la ventana con el título y la marca de la app empaquetada, sin «(dev)».
  readonly productionBrand: boolean;
}

const nonEmpty = (value: string | undefined): string | null => (value === undefined || value.length === 0 ? null : value);

export function testFakesFrom(isPackaged: boolean, env: NodeJS.ProcessEnv): TestFakes {
  const value = (name: string): string | undefined => testOnlyEnv(isPackaged, env[name]);
  return {
    ghFake: value('MAGE_GH_FAKE') === '1',
    mcpFakeCli: value('MAGE_MCP_FAKE_CLI') === '1',
    mcpFakeSourcesDir: nonEmpty(value('MAGE_MCP_FAKE_SOURCES')),
    agyUsageFakeFile: nonEmpty(value('MAGE_AGY_USAGE_FAKE')),
    skipModelProbe: value('MAGE_SKIP_MODEL_PROBE') === '1',
    productionBrand: value('MAGE_TEST_PRODUCTION_BRAND') === '1',
  };
}
