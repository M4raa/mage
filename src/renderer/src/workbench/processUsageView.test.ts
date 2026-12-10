import { describe, expect, it } from 'vitest';
import { cpuFractionDigits, shouldSampleProcessUsage } from './processUsageView';

describe('shouldSampleProcessUsage', () => {
  it('shouldSampleProcessUsage_documentoOculto_false', () => {
    expect(shouldSampleProcessUsage({ mounted: true, documentVisible: false, sessionId: 's1' })).toBe(false);
  });

  it('shouldSampleProcessUsage_sinSesion_false', () => {
    expect(shouldSampleProcessUsage({ mounted: true, documentVisible: true, sessionId: undefined })).toBe(false);
    expect(shouldSampleProcessUsage({ mounted: true, documentVisible: true, sessionId: '' })).toBe(false);
  });

  it('shouldSampleProcessUsage_desmontada_false', () => {
    expect(shouldSampleProcessUsage({ mounted: false, documentVisible: true, sessionId: 's1' })).toBe(false);
  });

  it('shouldSampleProcessUsage_todoVisible_true', () => {
    expect(shouldSampleProcessUsage({ mounted: true, documentVisible: true, sessionId: 's1' })).toBe(true);
  });
});

describe('cpuFractionDigits', () => {
  it('cpuFractionDigits_porDebajoDeDiez_unDecimal', () => {
    expect(cpuFractionDigits(0)).toBe(1);
    expect(cpuFractionDigits(9.99)).toBe(1);
  });

  it('cpuFractionDigits_diezOMas_entero', () => {
    expect(cpuFractionDigits(10)).toBe(0);
    expect(cpuFractionDigits(100)).toBe(0);
  });
});
