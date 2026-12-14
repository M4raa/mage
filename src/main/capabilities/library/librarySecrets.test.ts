import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { librarySecretId } from './librarySecrets';

const KEY = { packageId: 'exa-mcp', engine: 'claude' as const, accountDir: resolve('/Users/Ana/.claude') };

describe('librarySecretId', () => {
  it('librarySecretId_mayusculasWindows_mismoId', () => {
    // Arrange
    const lower = { ...KEY, accountDir: resolve('/users/ana/.claude') };
    // Act / Assert
    expect(librarySecretId(KEY, 'EXA_API_KEY', true)).toBe(librarySecretId(lower, 'EXA_API_KEY', true));
    expect(librarySecretId(KEY, 'EXA_API_KEY', false)).not.toBe(librarySecretId(lower, 'EXA_API_KEY', false));
  });

  it('librarySecretId_cuentaOMotorDistinto_idDistinto', () => {
    // Arrange
    const other = { ...KEY, accountDir: resolve('/Users/Ana/.claude-b') };
    // Act / Assert
    expect(librarySecretId(other, 'N', false)).not.toBe(librarySecretId(KEY, 'N', false));
    expect(librarySecretId({ ...KEY, engine: 'codex' }, 'N', false)).not.toBe(librarySecretId(KEY, 'N', false));
    expect(librarySecretId(KEY, 'N', false)).toMatch(/^library\|claude\|[0-9a-f]{16}\|exa-mcp\|N$/);
  });
});
