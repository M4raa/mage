import { describe, expect, it, vi } from 'vitest';
import { createTranslator } from '@shared/i18n/translator';
import type { ClaudeCliStatus } from '@shared/ipc';
import { claudeCliRowText, cliNoticeModel, createClaudeCliStore } from './claudeCliNotice';

const t = createTranslator('es');
const OK: ClaudeCliStatus = { state: 'ok', path: 'C:\\Users\\ana\\.local\\bin\\claude.exe', source: 'native', version: '2.1.335' };
const BROKEN: ClaudeCliStatus = { state: 'broken', path: 'C:\\npm\\claude.exe', source: 'npm', detail: 'spawn EACCES' };

describe('cliNoticeModel', () => {
  it('cliNoticeModel_windows_comandoPowershell', () => {
    const model = cliNoticeModel({ state: 'missing' }, 'Win32', t);

    expect(model?.command).toBe('irm https://claude.ai/install.ps1 | iex');
    expect(model?.title).toBe(t('chat.claudeCli.missingTitle'));
  });

  it('cliNoticeModel_macos_comandoCurl', () => {
    expect(cliNoticeModel({ state: 'missing' }, 'MacIntel', t)?.command).toBe('curl -fsSL https://claude.ai/install.sh | bash');
  });

  it('cliNoticeModel_linux_comandoCurl', () => {
    expect(cliNoticeModel({ state: 'missing' }, 'Linux x86_64', t)?.command).toBe('curl -fsSL https://claude.ai/install.sh | bash');
  });

  it('cliNoticeModel_ok_sinAviso', () => {
    expect(cliNoticeModel(OK, 'Win32', t)).toBeNull();
  });

  it('cliNoticeModel_sinMedir_sinAviso', () => {
    expect(cliNoticeModel(null, 'Win32', t)).toBeNull();
  });

  it('cliNoticeModel_broken_tituloNoRespondeConRutaYMotivo', () => {
    const model = cliNoticeModel(BROKEN, 'Win32', t);

    expect(model?.title).toBe(t('chat.claudeCli.brokenTitle'));
    expect(model?.text).toContain('C:\\npm\\claude.exe');
    expect(model?.text).toContain('spawn EACCES');
  });
});

describe('claudeCliRowText', () => {
  it('claudeCliRowText_ok_rutaVersionYOrigenTraducido', () => {
    expect(claudeCliRowText(OK, t)).toBe(`${OK.path} · 2.1.335 · ${t('settings.accounts.claudeCli.source.native')}`);
  });

  it('claudeCliRowText_missingYBroken_loDicen', () => {
    expect(claudeCliRowText({ state: 'missing' }, t)).toBe(t('settings.accounts.claudeCli.missing'));
    expect(claudeCliRowText(BROKEN, t)).toContain('spawn EACCES');
  });
});

describe('createClaudeCliStore', () => {
  it('load_variasPestanas_preguntaAMainUnaVez', async () => {
    const getClaudeCliStatus = vi.fn().mockResolvedValue({ state: 'missing' });
    const store = createClaudeCliStore({ getClaudeCliStatus, recheckClaudeCli: vi.fn() });

    await Promise.all([store.getState().load(), store.getState().load()]);

    expect(getClaudeCliStatus).toHaveBeenCalledOnce();
    expect(store.getState().status).toEqual({ state: 'missing' });
  });

  it('load_falla_rechazaYPermiteReintentar', async () => {
    const getClaudeCliStatus = vi.fn().mockRejectedValueOnce(new Error('ipc')).mockResolvedValueOnce(OK);
    const store = createClaudeCliStore({ getClaudeCliStatus, recheckClaudeCli: vi.fn() });

    await expect(store.getState().load()).rejects.toThrow('ipc');
    await store.getState().load();

    expect(store.getState().status).toEqual(OK);
  });

  it('recheck_trasInstalar_pasaAOkYQuitaElChecking', async () => {
    const store = createClaudeCliStore({ getClaudeCliStatus: vi.fn().mockResolvedValue({ state: 'missing' }), recheckClaudeCli: vi.fn().mockResolvedValue(OK) });
    await store.getState().load();

    await store.getState().recheck();

    expect(store.getState().status).toEqual(OK);
    expect(store.getState().checking).toBe(false);
  });
});
