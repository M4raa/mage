import { describe, expect, it } from 'vitest';
import { buildAboutInfo, thirdPartyNoticesUrl } from './aboutService';

const VERSIONS = { app: '0.1.9', electron: '34.5.8', chromium: '132.0.0.0', node: '20.18.1' };

describe('thirdPartyNoticesUrl', () => {
  it('thirdPartyNoticesUrl_empaquetada_apuntaAlTagDeSuVersion', () => {
    expect(thirdPartyNoticesUrl('0.1.9', true)).toBe('https://github.com/M4raa/mage/blob/v0.1.9/THIRD-PARTY-NOTICES.md');
  });

  it('thirdPartyNoticesUrl_sinEmpaquetar_apuntaAMain', () => {
    expect(thirdPartyNoticesUrl('0.1.9', false)).toBe('https://github.com/M4raa/mage/blob/main/THIRD-PARTY-NOTICES.md');
  });

  it.each(['', ' ', 'v0.1.9', '0.1.9/../x'])('thirdPartyNoticesUrl_versionQueNoEsSemver_%j_lanza', (version) => {
    expect(() => thirdPartyNoticesUrl(version, true)).toThrow(JSON.stringify(version));
  });
});

describe('buildAboutInfo', () => {
  it('buildAboutInfo_versionesYEnlaceDeLicencias', () => {
    expect(buildAboutInfo(VERSIONS, true)).toEqual({ versions: VERSIONS, licensesUrl: 'https://github.com/M4raa/mage/blob/v0.1.9/THIRD-PARTY-NOTICES.md' });
  });
});
