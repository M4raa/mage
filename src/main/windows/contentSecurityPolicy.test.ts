import { describe, expect, it } from 'vitest';
import { appliesContentSecurityPolicy, contentSecurityPolicy } from './contentSecurityPolicy';

function directive(policy: string, name: string): string | undefined {
  return policy.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
}

describe('contentSecurityPolicy', () => {
  it('contentSecurityPolicy_prod_mageFileOnlyInImgAndFrame', () => {
    const policy = contentSecurityPolicy(false);

    expect(directive(policy, 'img-src')).toBe("img-src 'self' data: mage-file:");
    expect(directive(policy, 'frame-src')).toBe('frame-src mage-file:');
    // El esquema de ficheros no se cuela en ninguna otra directiva (nunca scripts ni conexiones).
    expect(policy.match(/mage-file:/g)).toHaveLength(2);
  });

  it('contentSecurityPolicy_prod_staysStrictOnScriptsAndConnections', () => {
    const policy = contentSecurityPolicy(false);

    expect(directive(policy, 'script-src')).toBe("script-src 'self'");
    expect(directive(policy, 'connect-src')).toBe("connect-src 'self'");
    expect(policy).not.toContain('unsafe-eval');
  });

  it('contentSecurityPolicy_dev_keepsHmrAndMageFile', () => {
    const policy = contentSecurityPolicy(true);

    expect(directive(policy, 'script-src')).toBe("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(directive(policy, 'connect-src')).toBe("connect-src 'self' ws: http: https:");
    expect(directive(policy, 'img-src')).toBe("img-src 'self' data: mage-file:");
    expect(directive(policy, 'frame-src')).toBe('frame-src mage-file:');
  });
});

describe('appliesContentSecurityPolicy', () => {
  it.each(['file:///C:/app/index.html', 'http://localhost:5173/', 'https://example.com/x'])('appliesContentSecurityPolicy_%s_true', (url) => {
    expect(appliesContentSecurityPolicy(url)).toBe(true);
  });

  it.each(['mage-file://v/tok', 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'])('appliesContentSecurityPolicy_%s_false', (url) => {
    // La respuesta del esquema lleva su propia política y el visor de PDF necesita la suya: pisarlas lo rompe.
    expect(appliesContentSecurityPolicy(url)).toBe(false);
  });
});
