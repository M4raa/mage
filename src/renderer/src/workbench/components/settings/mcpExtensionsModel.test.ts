import { describe, expect, it, vi } from 'vitest';
import type { McpExtensionView, McpUserConfigField } from '@shared/mcp';
import {
  extensionFormDraft,
  saveExtensionForm,
  validateExtensionConfig,
  validateExtensionScope,
  type ExtensionFormDraft,
  type ExtensionSaveDeps,
} from './mcpExtensionsModel';

const field = (over: Partial<McpUserConfigField>): McpUserConfigField => ({
  key: 'k',
  type: 'string',
  title: 'Clave',
  description: '',
  required: false,
  sensitive: false,
  multiple: false,
  value: null,
  hasValue: false,
  ...over,
});

const extension = (over: Partial<McpExtensionView>): McpExtensionView => ({
  id: 'ext',
  displayName: 'Ext',
  version: '1.0.0',
  description: '',
  author: '',
  platforms: [],
  serverType: 'node',
  enabled: true,
  onlyIn: null,
  fields: [],
  missingRequired: [],
  problem: null,
  providers: ['claude'],
  dir: '/x',
  ...over,
});

const draft = (over: Partial<ExtensionFormDraft>): ExtensionFormDraft => ({ id: 'ext', rev: 0, values: {}, scopeAll: true, scopePicked: [], ...over });

describe('validateExtensionConfig', () => {
  it('validateExtensionConfig_requiredMissing_returnsFieldName', () => {
    const fields = [field({ key: 'a', title: 'Clave API', required: true, sensitive: true })];

    expect(validateExtensionConfig(fields, {})).toBe('Clave API');
  });

  it('validateExtensionConfig_allPresent_null', () => {
    const fields = [field({ key: 'a', title: 'Clave API', required: true, sensitive: true }), field({ key: 'b', title: 'Carpeta', required: true, value: '/datos' })];

    expect(validateExtensionConfig(fields, { a: 'secreto' })).toBeNull();
  });

  it('validateExtensionConfig_sensitiveAlreadySavedAndUntouched_null', () => {
    const fields = [field({ key: 'a', title: 'Clave API', required: true, sensitive: true, hasValue: true })];

    expect(validateExtensionConfig(fields, {})).toBeNull();
  });

  it('validateExtensionConfig_sensitiveSavedButCleared_returnsFieldName', () => {
    const fields = [field({ key: 'a', title: 'Clave API', required: true, sensitive: true, hasValue: true })];

    expect(validateExtensionConfig(fields, { a: '  ' })).toBe('Clave API');
  });

  it('validateExtensionConfig_optionalEmpty_null', () => {
    expect(validateExtensionConfig([field({ key: 'a', required: false })], {})).toBeNull();
  });

  it('validateExtensionConfig_requiredNumberZero_null', () => {
    const fields = [field({ key: 'n', type: 'number', title: 'Puerto', required: true, value: null })];

    expect(validateExtensionConfig(fields, { n: 0 })).toBeNull();
  });

  it('validateExtensionConfig_requiredEmptyList_returnsFieldName', () => {
    const fields = [field({ key: 'l', title: 'Carpetas', required: true, multiple: true, value: ['/a'] })];

    expect(validateExtensionConfig(fields, { l: [] })).toBe('Carpetas');
  });

  it('validateExtensionConfig_requiredBoolean_null', () => {
    const fields = [field({ key: 'b', type: 'boolean', title: 'Activo', required: true, value: false })];

    expect(validateExtensionConfig(fields, {})).toBeNull();
  });

  it('validateExtensionConfig_noFields_null', () => {
    expect(validateExtensionConfig([], {})).toBeNull();
  });
});

describe('validateExtensionScope', () => {
  it('validateExtensionScope_everywhere_null', () => {
    expect(validateExtensionScope(draft({ scopeAll: true }))).toBeNull();
  });

  it('validateExtensionScope_pickedNothing_returnsProblem', () => {
    expect(validateExtensionScope(draft({ scopeAll: false, scopePicked: [] }))).not.toBeNull();
  });

  it('validateExtensionScope_pickedSome_null', () => {
    expect(validateExtensionScope(draft({ scopeAll: false, scopePicked: ['claude'] }))).toBeNull();
  });
});

describe('extensionFormDraft', () => {
  it('extensionFormDraft_noScope_meansEverywhere', () => {
    expect(extensionFormDraft(extension({ id: 'e7', onlyIn: null }), 3)).toEqual({ id: 'e7', rev: 3, values: {}, scopeAll: true, scopePicked: [] });
  });

  it('extensionFormDraft_withScope_keepsPicked', () => {
    expect(extensionFormDraft(extension({ onlyIn: ['claude', 'codex'] }), 0)).toEqual({ id: 'ext', rev: 0, values: {}, scopeAll: false, scopePicked: ['claude', 'codex'] });
  });
});

describe('saveExtensionForm', () => {
  const deps = (saveConfig = vi.fn().mockResolvedValue(undefined)): ExtensionSaveDeps => ({ saveConfig, setOnlyIn: vi.fn().mockResolvedValue(undefined) });

  it('saveExtensionForm_valuesTouchedScopeSame_savesOnlyConfig', async () => {
    const d = deps();

    await saveExtensionForm(d, extension({ id: 'e1', onlyIn: null }), draft({ values: { a: 'x' } }));

    expect(d.saveConfig).toHaveBeenCalledWith({ id: 'e1', values: { a: 'x' } });
    expect(d.setOnlyIn).not.toHaveBeenCalled();
  });

  it('saveExtensionForm_nothingTouched_writesNothing', async () => {
    const d = deps();

    await saveExtensionForm(d, extension({ onlyIn: null }), draft({}));

    expect(d.saveConfig).not.toHaveBeenCalled();
    expect(d.setOnlyIn).not.toHaveBeenCalled();
  });

  it('saveExtensionForm_scopeChanged_savesScope', async () => {
    const d = deps();

    await saveExtensionForm(d, extension({ id: 'e1', onlyIn: null }), draft({ scopeAll: false, scopePicked: ['claude'] }));

    expect(d.setOnlyIn).toHaveBeenCalledWith('e1', ['claude']);
    expect(d.saveConfig).not.toHaveBeenCalled();
  });

  it('saveExtensionForm_scopeBackToEverywhere_savesNull', async () => {
    const d = deps();

    await saveExtensionForm(d, extension({ id: 'e1', onlyIn: ['codex'] }), draft({ scopeAll: true }));

    expect(d.setOnlyIn).toHaveBeenCalledWith('e1', null);
  });

  it('saveExtensionForm_configFails_propagatesAndSkipsScope', async () => {
    const d = deps(vi.fn().mockRejectedValue(new Error('disco lleno')));

    await expect(saveExtensionForm(d, extension({ onlyIn: null }), draft({ values: { a: 'x' }, scopeAll: false, scopePicked: ['claude'] }))).rejects.toThrow('disco lleno');
    expect(d.setOnlyIn).not.toHaveBeenCalled();
  });
});
