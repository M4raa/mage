import { describe, expect, it } from 'vitest';
import type { AccountPoliciesView } from '@shared/capabilities';
import { entryValueKey, orgSummary, pickClaudeAccount, policyLabelKey } from './capabilitiesModel';

const EMPTY_POLICIES: AccountPoliciesView = {
  state: 'absent',
  restrictions: [],
  defaults: [],
  complianceTaints: [],
  monitoringNotice: null,
  extra: [],
  remoteState: 'absent',
  remote: [],
};

describe('orgSummary', () => {
  it('orgSummary_threeOfSixBlocked_countsBlockedAndFixed', () => {
    const restrictions = ['a', 'b', 'c', 'd', 'e', 'f'].map((name, index) => ({ name, allowed: index >= 3 }));
    const policies: AccountPoliciesView = {
      ...EMPTY_POLICIES,
      state: 'ok',
      restrictions,
      defaults: [{ name: 'remote_control_at_startup', value: 'false' }],
      remoteState: 'ok',
      remote: [{ name: 'channelsEnabled', value: 'true' }, { name: 'otro', value: 'x' }],
    };

    expect(orgSummary({ policies })).toEqual({ blocked: 3, total: 6, fixed: 3 });
  });

  it('orgSummary_noPolicies_null', () => {
    expect(orgSummary({ policies: EMPTY_POLICIES })).toBeNull();
  });

  it('orgSummary_unreadableFiles_null', () => {
    expect(orgSummary({ policies: { ...EMPTY_POLICIES, state: 'unreadable', remoteState: 'unreadable' } })).toBeNull();
  });

  it('orgSummary_onlyServerSettings_zeroOfZeroAndFixed', () => {
    const policies: AccountPoliciesView = { ...EMPTY_POLICIES, remoteState: 'ok', remote: [{ name: 'channelsEnabled', value: 'true' }] };

    expect(orgSummary({ policies })).toEqual({ blocked: 0, total: 0, fixed: 1 });
  });
});

describe('pickClaudeAccount', () => {
  it('pickClaudeAccount_elegidaExiste_esa', () => {
    expect(pickClaudeAccount(['/a', '/b'], '/b', '/a')).toBe('/b');
  });

  it('pickClaudeAccount_sinElegirActivaEsClaude_laActiva', () => {
    expect(pickClaudeAccount(['/a', '/b'], null, '/b')).toBe('/b');
  });

  it('pickClaudeAccount_activaNoEsClaude_laPrimera', () => {
    expect(pickClaudeAccount(['/a', '/b'], null, '/codex')).toBe('/a');
  });

  it('pickClaudeAccount_sinCuentas_null', () => {
    expect(pickClaudeAccount([], null, '/a')).toBeNull();
  });
});

describe('policyLabelKey', () => {
  it('policyLabelKey_conocida_suClave', () => {
    expect(policyLabelKey('allow_routines')).toBe('capabilities.org.policy.allowRoutines');
  });

  it('policyLabelKey_desconocida_null', () => {
    expect(policyLabelKey('allow_cobalt_plinth')).toBeNull();
  });
});

describe('entryValueKey', () => {
  it('entryValueKey_true_activado', () => {
    expect(entryValueKey('true')).toBe('capabilities.org.state.on');
  });

  it('entryValueKey_texto_null', () => {
    expect(entryValueKey('hola')).toBeNull();
  });
});
