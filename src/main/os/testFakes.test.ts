import { describe, expect, it } from 'vitest';
import { testFakesFrom } from './testFakes';

const ALL_SET: NodeJS.ProcessEnv = {
  MAGE_GH_FAKE: '1',
  MAGE_MCP_FAKE_CLI: '1',
  MAGE_MCP_FAKE_SOURCES: 'D:\\fake\\sources',
  MAGE_AGY_USAGE_FAKE: 'D:\\fake\\usage.txt',
  MAGE_SKIP_MODEL_PROBE: '1',
};

describe('testFakesFrom', () => {
  it('sinEmpaquetar_conLasVariables_activaTodosLosFalsos', () => {
    expect(testFakesFrom(false, ALL_SET)).toEqual({
      ghFake: true,
      mcpFakeCli: true,
      mcpFakeSourcesDir: 'D:\\fake\\sources',
      agyUsageFakeFile: 'D:\\fake\\usage.txt',
      skipModelProbe: true,
    });
  });

  it('empaquetada_conLasVariables_noActivaNingunFalso', () => {
    expect(testFakesFrom(true, ALL_SET)).toEqual({
      ghFake: false,
      mcpFakeCli: false,
      mcpFakeSourcesDir: null,
      agyUsageFakeFile: null,
      skipModelProbe: false,
    });
  });

  it.each([false, true])('empaquetada_%s_sinVariables_noActivaNingunFalso', (isPackaged) => {
    expect(testFakesFrom(isPackaged, {})).toEqual({
      ghFake: false,
      mcpFakeCli: false,
      mcpFakeSourcesDir: null,
      agyUsageFakeFile: null,
      skipModelProbe: false,
    });
  });

  it('sinEmpaquetar_variablesVaciasOConOtroValor_noActivaNingunFalso', () => {
    const env = { MAGE_GH_FAKE: '0', MAGE_MCP_FAKE_CLI: 'true', MAGE_MCP_FAKE_SOURCES: '', MAGE_AGY_USAGE_FAKE: '', MAGE_SKIP_MODEL_PROBE: '' };
    expect(testFakesFrom(false, env)).toEqual({
      ghFake: false,
      mcpFakeCli: false,
      mcpFakeSourcesDir: null,
      agyUsageFakeFile: null,
      skipModelProbe: false,
    });
  });
});
