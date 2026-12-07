import { describe, expect, it } from 'vitest';
import type { Account, Tab } from '../types';
import { dictationAvailable } from './dictationAvailability';

type AccountFacts = Pick<Account, 'id' | 'providerId' | 'apiBilled' | 'loginStatus'>;
type TabFacts = Pick<Tab, 'provider' | 'accountId' | 'resolvedConfigDir'>;

const claude: AccountFacts = { id: 'C:\\cfg\\.claude', providerId: 'claude', apiBilled: false, loginStatus: 'logged_in' };
const claudeTab: TabFacts = { provider: 'claude', accountId: claude.id };

describe('dictationAvailable', () => {
  it('dictationAvailable_claudeSuscripcion_true', () => {
    expect(dictationAvailable(claudeTab, [claude])).toBe(true);
  });

  it('dictationAvailable_sesionCaducada_true', () => {
    expect(dictationAvailable(claudeTab, [{ ...claude, loginStatus: 'expired' }])).toBe(true);
  });

  it('dictationAvailable_claudeApiKey_false', () => {
    expect(dictationAvailable(claudeTab, [{ ...claude, apiBilled: true }])).toBe(false);
  });

  it('dictationAvailable_codex_false', () => {
    const codex: AccountFacts = { id: 'C:\\cfg\\.codex', providerId: 'codex', apiBilled: false, loginStatus: 'logged_in' };

    expect(dictationAvailable({ provider: 'codex', accountId: codex.id }, [codex])).toBe(false);
  });

  it('dictationAvailable_agy_false', () => {
    const agy: AccountFacts = { id: 'C:\\cfg\\.agy', providerId: 'agy', apiBilled: false, loginStatus: 'logged_in' };

    expect(dictationAvailable({ provider: 'gemini', accountId: agy.id }, [agy])).toBe(false);
  });

  it('dictationAvailable_runtime_false', () => {
    expect(dictationAvailable({ provider: 'ollama', accountId: claude.id }, [claude])).toBe(false);
  });

  it('dictationAvailable_sinSesion_false', () => {
    expect(dictationAvailable(claudeTab, [{ ...claude, loginStatus: 'logged_out' }])).toBe(false);
  });

  it('dictationAvailable_usaLaCuentaResueltaDeLaPestana', () => {
    const resolved: AccountFacts = { ...claude, id: 'C:\\cfg\\.claude-p' };
    const tab: TabFacts = { ...claudeTab, resolvedConfigDir: resolved.id };

    expect(dictationAvailable(tab, [claude])).toBe(false);
    expect(dictationAvailable(tab, [claude, resolved])).toBe(true);
  });

  it('dictationAvailable_sinPestanaONiCuentaConocida_false', () => {
    expect(dictationAvailable(undefined, [claude])).toBe(false);
    expect(dictationAvailable(claudeTab, [])).toBe(false);
  });
});
