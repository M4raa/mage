import { describe, expect, it } from 'vitest';
import { accountNeedsLogin } from './accountRecovery';

const claude = { isMain: false, loginStatus: 'expired', providerId: 'claude', apiBilled: false } as const;

describe('accountNeedsLogin', () => {
  it('accountNeedsLogin_loggedOut_true', () => {
    expect(accountNeedsLogin({ ...claude, loginStatus: 'logged_out' })).toBe(true);
  });

  it('accountNeedsLogin_expired_false', () => {
    expect(accountNeedsLogin(claude)).toBe(false);
  });

  it('accountNeedsLogin_loggedIn_false', () => {
    expect(accountNeedsLogin({ ...claude, loginStatus: 'logged_in' })).toBe(false);
  });

  it('accountNeedsLogin_codexLoggedOut_true', () => {
    const codex = { ...claude, providerId: 'codex', loginStatus: 'logged_out' } as const;

    expect(accountNeedsLogin(codex)).toBe(true);
  });
});
