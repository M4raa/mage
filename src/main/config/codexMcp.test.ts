import { describe, expect, it } from 'vitest';
import { parseCodexAppList } from './codexMcp';

describe('parseCodexAppList', () => {
  it('parseCodexAppList_sinCuenta_vacioYSinCursor', () => {
    expect(parseCodexAppList({ data: [], nextCursor: null })).toEqual({ apps: [], nextCursor: null });
  });

  // Segun el esquema AppInfo de `codex app-server generate-json-schema` 0.144.4 (SIN VERIFICAR con cuenta).
  it('parseCodexAppList_segunElEsquema_camposDeLaVista', () => {
    const result = parseCodexAppList({
      data: [
        { id: 'gdrive', name: 'Google Drive', description: null, isAccessible: true, isEnabled: true, installUrl: null, logoUrl: 'x' },
        { id: 'slack', name: 'Slack', installUrl: 'https://chatgpt.com/apps/slack' },
        { id: '', name: 'roto' },
      ],
      nextCursor: 'c2',
    });

    expect(result.apps).toEqual([
      { id: 'gdrive', name: 'Google Drive', description: '', enabled: true, accessible: true, installUrl: null },
      { id: 'slack', name: 'Slack', description: '', enabled: true, accessible: false, installUrl: 'https://chatgpt.com/apps/slack' },
    ]);
    expect(result.nextCursor).toBe('c2');
  });

  it('parseCodexAppList_sinData_lanza', () => {
    expect(() => parseCodexAppList({ apps: [] })).toThrow(/app\/list/);
  });
});
