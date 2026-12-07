import { describe, expect, it } from 'vitest';
import { BLOCKED_AGENT_ENV_VARS, TEST_VOICE_URL_ENV, scrubAgentEnv } from '../os/agentEnv';
import { REAL_VOICE_BASE_URL, decideVoiceEndpoint } from './voiceEndpoint';

const unpackaged = { isPackaged: false, testHome: undefined } as const;
const inTestHome = { isPackaged: false, testHome: 'C:\\home-de-prueba' } as const;

describe('decideVoiceEndpoint', () => {
  it('decideVoiceEndpoint_testLoopbackSinEmpaquetarConHomeDePrueba_test', () => {
    const decision = decideVoiceEndpoint({ ...inTestHome, value: 'ws://127.0.0.1:4321' });
    expect(decision).toEqual({ endpoint: { kind: 'test', url: 'ws://127.0.0.1:4321' } });
  });

  it('decideVoiceEndpoint_urlDePruebasSinHomeDePrueba_realEIgnorada', () => {
    const decision = decideVoiceEndpoint({ ...unpackaged, value: 'ws://127.0.0.1:4321' });
    expect(decision.endpoint).toEqual({ kind: 'real', url: REAL_VOICE_BASE_URL });
    expect(decision.ignored).toBe('not_test_home');
  });

  it('decideVoiceEndpoint_urlDePruebasConHomeVacio_realEIgnorada', () => {
    const decision = decideVoiceEndpoint({ isPackaged: false, testHome: '  ', value: 'ws://127.0.0.1:4321' });
    expect(decision.endpoint).toEqual({ kind: 'real', url: REAL_VOICE_BASE_URL });
    expect(decision.ignored).toBe('not_test_home');
  });

  it('decideVoiceEndpoint_localhostYIpv6_tambienSonLoopback', () => {
    expect(decideVoiceEndpoint({ ...inTestHome, value: 'ws://localhost:1234' }).endpoint.kind).toBe('test');
    expect(decideVoiceEndpoint({ ...inTestHome, value: 'ws://[::1]:1234' }).endpoint.kind).toBe('test');
  });

  it('decideVoiceEndpoint_empaquetada_ignoraYAvisa', () => {
    const decision = decideVoiceEndpoint({ value: 'ws://127.0.0.1:4321', isPackaged: true, testHome: undefined });
    expect(decision.endpoint).toEqual({ kind: 'real', url: REAL_VOICE_BASE_URL });
    expect(decision.ignored).toBe('packaged');
  });

  it('decideVoiceEndpoint_noLoopback_ignora', () => {
    const decision = decideVoiceEndpoint({ ...unpackaged, value: 'ws://example.com:80' });
    expect(decision.endpoint).toEqual({ kind: 'real', url: REAL_VOICE_BASE_URL });
    expect(decision.ignored).toBe('not_loopback');
  });

  it('decideVoiceEndpoint_esquemaNoWs_ignora', () => {
    expect(decideVoiceEndpoint({ ...unpackaged, value: 'http://127.0.0.1:4321' }).ignored).toBe('not_loopback');
    expect(decideVoiceEndpoint({ ...unpackaged, value: 'wss://127.0.0.1:4321' }).ignored).toBe('not_loopback');
    expect(decideVoiceEndpoint({ ...unpackaged, value: 'esto no es una url' }).ignored).toBe('not_loopback');
  });

  it('decideVoiceEndpoint_homeDePruebaSinUrl_cerrado', () => {
    expect(decideVoiceEndpoint({ value: undefined, isPackaged: false, testHome: 'C:\\home-de-prueba' })).toEqual({ endpoint: { kind: 'closed' } });
  });

  it('decideVoiceEndpoint_homeDePruebaConUrlIgnorada_cerrado', () => {
    const decision = decideVoiceEndpoint({ value: 'ws://example.com', isPackaged: false, testHome: 'C:\\home-de-prueba' });
    expect(decision.endpoint).toEqual({ kind: 'closed' });
    expect(decision.ignored).toBe('not_loopback');
  });

  it('decideVoiceEndpoint_sinNada_real', () => {
    expect(decideVoiceEndpoint({ ...unpackaged, value: undefined })).toEqual({ endpoint: { kind: 'real', url: REAL_VOICE_BASE_URL } });
    expect(decideVoiceEndpoint({ ...unpackaged, value: '  ' }).endpoint.kind).toBe('real');
  });
});

describe('MAGE_TEST_VOICE_URL', () => {
  it('scrubAgentEnv_urlDeVozDePrueba_laBorra', () => {
    expect(BLOCKED_AGENT_ENV_VARS).toContain(TEST_VOICE_URL_ENV);
    const env = scrubAgentEnv({ [TEST_VOICE_URL_ENV]: 'ws://127.0.0.1:1', PATH: '/usr/bin' });
    expect(env[TEST_VOICE_URL_ENV]).toBeUndefined();
    expect(env.PATH).toBe('/usr/bin');
  });
});
