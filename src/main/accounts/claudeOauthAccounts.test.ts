import { describe, expect, it } from 'vitest';
import type { AccountInfo } from '@shared/accounts';
import { claudeOauthAccountDirs } from './claudeOauthAccounts';

function account(overrides: Partial<AccountInfo>): AccountInfo {
  return {
    configDir: '/home/u/.claude', name: '.claude', isMain: true, providerId: 'claude', authKind: 'subscription', email: null, org: null,
    loginStatus: 'logged_in', expiresAt: null, defaultModel: null, ...overrides,
  };
}

describe('claudeOauthAccountDirs', () => {
  it('claudeOauthAccountDirs_soloSuscripcionConSesion', () => {
    // Arrange
    const accounts = [
      account({ configDir: 'sub' }),
      account({ configDir: 'expired', loginStatus: 'expired' }),
      account({ configDir: 'api', authKind: 'api-key' }),
      account({ configDir: 'out', loginStatus: 'logged_out' }),
      account({ configDir: 'codex', providerId: 'codex' }),
      account({ configDir: 'agy', providerId: 'agy' }),
    ];

    // Act
    const dirs = claudeOauthAccountDirs(accounts);

    // Assert
    expect(dirs).toEqual(['sub', 'expired']);
  });

  it('claudeOauthAccountDirs_sinCuentas_vacio', () => {
    expect(claudeOauthAccountDirs([])).toEqual([]);
  });
});
