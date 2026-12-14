import { describe, expect, it } from 'vitest';
import { t } from '../../i18n/uiLanguage';
import { permissionReasonText } from './permissionReason';

describe('permissionReasonText', () => {
  it('permissionReasonText_ruleFlagSettings_mageRule', () => {
    expect(permissionReasonText({ type: 'rule', ruleSource: 'flagSettings' }, t)).toBe(t('chat.permission.reason.mageRule'));
  });

  it('permissionReasonText_ruleUserSettings_userRule', () => {
    expect(permissionReasonText({ type: 'rule', ruleSource: 'userSettings' }, t)).toBe(t('chat.permission.reason.userRule'));
  });

  it('permissionReasonText_ruleUnknownSource_namesTheSource', () => {
    expect(permissionReasonText({ type: 'rule', ruleSource: 'cliArg' }, t)).toBe(t('chat.permission.reason.otherRule', { source: 'cliArg' }));
  });

  it('permissionReasonText_hook_hookText', () => {
    expect(permissionReasonText({ type: 'hook' }, t)).toBe(t('chat.permission.reason.hook'));
  });

  it('permissionReasonText_unknownType_genericWithType', () => {
    expect(permissionReasonText({ type: 'asyncAgent' }, t)).toBe(t('chat.permission.reason.other', { type: 'asyncAgent' }));
  });

  it('permissionReasonText_withMultilineDetail_firstLineInParentheses', () => {
    // Arrange
    const reason = { type: 'safetyCheck', text: 'Claude requested permissions to write to C:\\repo\\a.txt\nsegunda línea' };
    // Act
    const text = permissionReasonText(reason, t);
    // Assert
    expect(text).toBe(t('chat.permission.reason.withDetail', { reason: t('chat.permission.reason.safetyCheck'), detail: 'Claude requested permissions to write to C:\\repo\\a.txt' }));
  });

  it('permissionReasonText_undefined_null', () => {
    expect(permissionReasonText(undefined, t)).toBeNull();
  });
});
