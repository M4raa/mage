import { describe, expect, it } from 'vitest';
import type { NotificationRule } from '@shared/settings';
import { nextRuleId, validatePattern, validateRuleDraft } from './notificationRulesModel';

const rule = (id: string): NotificationRule => ({ id, label: id, pattern: 'x', enabled: true });

describe('nextRuleId', () => {
  it('nextRuleId_gapsAndForeignIds_returnsMaxPlusOne', () => {
    expect(nextRuleId([rule('rule1'), rule('rule7'), rule('rule3'), rule('custom'), rule('rule-9')])).toBe('rule8');
  });

  it('nextRuleId_noRules_returnsRule1', () => {
    expect(nextRuleId([])).toBe('rule1');
  });
});

describe('validatePattern', () => {
  it('validatePattern_invalidRegex_returnsMessage', () => {
    const message = validatePattern('deploy (ok');
    expect(typeof message).toBe('string');
    expect(message?.length).toBeGreaterThan(0);
  });

  it('validatePattern_empty_returnsNull', () => {
    expect(validatePattern('')).toBeNull();
  });

  it('validatePattern_validRegex_returnsNull', () => {
    expect(validatePattern('deploy (ok|listo)')).toBeNull();
  });
});

describe('validateRuleDraft', () => {
  it('validateRuleDraft_blankName_reportsNameMissing', () => {
    expect(validateRuleDraft({ label: '   ', pattern: 'x', enabled: true })).toEqual({ code: 'nameMissing' });
  });

  it('validateRuleDraft_blankPattern_reportsPatternMissing', () => {
    expect(validateRuleDraft({ label: 'Aviso', pattern: '', enabled: true })).toEqual({ code: 'patternMissing' });
  });

  it('validateRuleDraft_brokenPattern_reportsReasonAndWinsOverName', () => {
    const error = validateRuleDraft({ label: 'Aviso', pattern: '(', enabled: true });
    expect(error?.code).toBe('patternInvalid');
    expect(error !== null && 'reason' in error && error.reason.length > 0).toBe(true);
  });

  it('validateRuleDraft_completeDraft_returnsNull', () => {
    expect(validateRuleDraft({ label: 'Aviso', pattern: 'a|b', enabled: false })).toBeNull();
  });
});
