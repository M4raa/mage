import { describe, expect, it } from 'vitest';
import type { ProviderProbeResult } from '@shared/ipc';
import type { CustomProvider } from '@shared/providers';
import type { ProviderEntry } from '../../models';
import type { ProbeState } from './providerProbeStore';
import { editDraftFor, endpointDraftFor, hasSavedApiKey, isProviderListed, modelLabelFor, offeredModels, parseEndpointExtras } from './providersModel';

const CLI: ProviderEntry = { id: 'codex', label: 'Codex', kind: 'cli', baseUrl: null, models: [{ id: 'declared', label: 'Declarado' }], custom: false, effortLevels: [] };
const OWN: ProviderEntry = { id: 'custom:ollama', label: 'Ollama', kind: 'http', baseUrl: 'http://localhost:11434/v1', models: [{ id: 'llama3', label: 'llama3' }], custom: true, effortLevels: [] };
const SAVED: CustomProvider = { id: 'custom:ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', hasApiKey: true, models: [{ id: 'llama3', label: 'llama3' }, { id: 'mistral', label: 'mistral' }], contextWindow: 32_768, supportsTools: false };

const settled = (endpoint: string | null, models: ProviderProbeResult['models'] = null): ProbeState => ({
  loading: false,
  failure: null,
  result: { kind: 'cli', endpoint, models, error: null },
});

describe('isProviderListed', () => {
  it('isProviderListed_builtInNotFound_isHidden', () => {
    expect(isProviderListed(CLI, settled(null))).toBe(false);
  });

  it('isProviderListed_builtInFound_isShown', () => {
    expect(isProviderListed(CLI, settled('/usr/bin/codex'))).toBe(true);
  });

  it('isProviderListed_builtInStillProbing_isShownUntilItResolves', () => {
    expect(isProviderListed(CLI, { loading: true, result: null, failure: null })).toBe(true);
    expect(isProviderListed(CLI, null)).toBe(true);
  });

  it('isProviderListed_customEndpointDown_isNeverHidden', () => {
    expect(isProviderListed(OWN, settled(null))).toBe(true);
    expect(isProviderListed(OWN, { loading: false, result: null, failure: 'IPC roto' })).toBe(true);
  });
});

describe('offeredModels', () => {
  it('offeredModels_probedList_winsOverDeclared', () => {
    const probed = [{ id: 'gpt', label: 'GPT' }];

    expect(offeredModels(CLI, { kind: 'cli', endpoint: '/x', models: probed, error: null })).toBe(probed);
  });

  it('offeredModels_noProbeOrEmptyList_fallsBackToDeclared', () => {
    expect(offeredModels(CLI, null)).toBe(CLI.models);
    expect(offeredModels(CLI, { kind: 'cli', endpoint: '/x', models: [], error: null })).toBe(CLI.models);
    expect(offeredModels(CLI, { kind: 'cli', endpoint: '/x', models: null, error: null })).toBe(CLI.models);
  });
});

describe('modelLabelFor', () => {
  const models = [{ id: 'opus', label: 'Opus 5.5' }];

  it('modelLabelFor_emptyId_returnsNull', () => {
    expect(modelLabelFor(models, '')).toBeNull();
  });

  it('modelLabelFor_knownId_returnsItsLabel', () => {
    expect(modelLabelFor(models, 'opus')).toBe('Opus 5.5');
  });

  it('modelLabelFor_unknownId_returnsTheRawId', () => {
    expect(modelLabelFor(models, 'modelo-viejo')).toBe('modelo-viejo');
  });
});

describe('hasSavedApiKey', () => {
  it('hasSavedApiKey_customWithKey_true', () => {
    expect(hasSavedApiKey(OWN, [SAVED])).toBe(true);
  });

  it('hasSavedApiKey_builtInOrUnknown_false', () => {
    expect(hasSavedApiKey(CLI, [SAVED])).toBe(false);
    expect(hasSavedApiKey(OWN, [])).toBe(false);
  });
});

describe('editDraftFor', () => {
  it('editDraftFor_savedProvider_carriesWindowAndTools', () => {
    const draft = editDraftFor(OWN, [SAVED]);

    expect(draft.models).toBe('llama3, mistral');
    expect(draft.contextWindow).toBe('32768');
    expect(draft.supportsTools).toBe('no');
    expect(draft.apiKey).toBe('');
  });

  it('editDraftFor_notSaved_buildsFromTheEntry', () => {
    const draft = editDraftFor(OWN, []);

    expect(draft.label).toBe('Ollama');
    expect(draft.baseUrl).toBe('http://localhost:11434/v1');
    expect(draft.models).toBe('llama3');
  });
});

describe('endpointDraftFor', () => {
  const saved = { defaults: { 'custom:ollama': 'mistral' }, toolAccess: { 'custom:ollama': [{ model: '*', allow: null, deny: ['Bash'] }] } };

  it('endpointDraftFor_savedEndpoint_carriesItsDefaultModelAndToolAccess', () => {
    const draft = endpointDraftFor(OWN, [SAVED], saved);

    expect(draft.label).toBe('Ollama');
    expect(draft.defaultModel).toBe('mistral');
    expect(draft.toolAccess).toBe('*: -Bash');
  });

  it('endpointDraftFor_newEndpoint_startsEmpty', () => {
    const draft = endpointDraftFor(null, [SAVED], saved);

    expect(draft.label).toBe('');
    expect(draft.defaultModel).toBe('');
    expect(draft.toolAccess).toBe('');
  });

  it('endpointDraftFor_cliEntry_startsEmpty', () => {
    expect(endpointDraftFor(CLI, [SAVED], saved).defaultModel).toBe('');
  });
});

describe('parseEndpointExtras', () => {
  it('parseEndpointExtras_validToolAccess_returnsItsRules', () => {
    const extras = parseEndpointExtras({ defaultModel: 'llama3', toolAccess: 'qwen: Read, Glob' });

    expect(extras).toEqual({ ok: true, defaultModel: 'llama3', rules: [{ model: 'qwen', allow: ['Read', 'Glob'], deny: [] }] });
  });

  it('parseEndpointExtras_emptyToolAccess_returnsNoRules', () => {
    expect(parseEndpointExtras({ defaultModel: '', toolAccess: '' })).toEqual({ ok: true, defaultModel: '', rules: [] });
  });

  it('parseEndpointExtras_lineWithoutModel_returnsItsErrors', () => {
    const extras = parseEndpointExtras({ defaultModel: '', toolAccess: 'Read, Glob' });

    expect(extras.ok).toBe(false);
    expect(extras.ok === false && extras.errors.length).toBe(1);
  });
});
