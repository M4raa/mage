import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acpMcpToolName,
  acpMcpToolOf,
  describeValue,
  fromAcpMode,
  MAX_DESCRIBED_CHARS,
  normalizeAcpPath,
  normalizeAcpUpdate,
  permissionOutcome,
  permissionRequestOf,
  sessionSetupOf,
  THOUGHT_LEVEL_CONFIG,
  toAcpMode,
  turnResultOf,
} from './acpProtocol';
import { classifyRpcMessage } from './jsonRpc';

// Mensajes medidos en agy 1.5.19, proyectados y redactados (sin ids de sesion ni rutas reales).
interface Fixture {
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: { readonly update?: unknown; readonly toolCall?: Record<string, unknown>; readonly options?: unknown };
  readonly result?: unknown;
}

function fixture(name: string): Fixture {
  return JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'acp', `${name}.json`), 'utf8')) as Fixture;
}

const EXECUTE_CALL = fixture('request-permission-execute').params?.toolCall ?? {};
const EDIT_CALL = fixture('request-permission-edit').params?.toolCall ?? {};
const NATIVE_NOTE = 'C:\\proyecto\\nota.txt';

const ALLOW_DENY_OPTIONS = [
  { optionId: 'yes-1', name: 'Allow', kind: 'allow_once' },
  { optionId: 'no-1', name: 'Deny', kind: 'reject_once' },
];

describe('normalizeAcpUpdate', () => {
  it('normalizeAcpUpdate_agentMessageChunk_emitsStreamDelta', () => {
    const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hola' } };

    expect(normalizeAcpUpdate(update)).toEqual([{ kind: 'stream_delta', text: 'hola' }]);
    expect(normalizeAcpUpdate({ ...update, content: { type: 'text', text: '' } })).toEqual([]);
  });

  it('normalizeAcpUpdate_agentThoughtChunk_emitsThinkingDelta', () => {
    const update = { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'pienso' } };

    expect(normalizeAcpUpdate(update)).toEqual([{ kind: 'thinking_delta', text: 'pienso' }]);
  });

  it('normalizeAcpUpdate_toolCallExecute_emitsBashToolUseWithCommandLine', () => {
    const update = { ...EXECUTE_CALL, status: 'in_progress' };

    expect(normalizeAcpUpdate(update)).toEqual([
      { kind: 'tool_use', tool: { toolUseId: 'call_0001', toolName: 'Bash', input: { command: 'echo mage-acp-ok', description: 'Echo mage-acp-ok' } } },
    ]);
  });

  it('normalizeAcpUpdate_toolCallEdit_emitsWriteToolUseWithNativePath', () => {
    const update = { sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'write_file', kind: 'edit', args: { Content: 'dos' }, locations: [{ path: '/C:/proyecto/nota.txt' }] };
    const withOld = { ...update, content: [{ type: 'diff', path: '/C:/proyecto/nota.txt', oldText: 'uno', newText: 'dos' }] };

    expect(normalizeAcpUpdate(update)).toEqual([{ kind: 'tool_use', tool: { toolUseId: 'c1', toolName: 'Write', input: { file_path: NATIVE_NOTE, content: 'dos' } } }]);
    // Con `oldText` en el diff es una edicion, no una escritura entera.
    expect(normalizeAcpUpdate(withOld)).toMatchObject([{ tool: { toolName: 'Edit', input: { file_path: NATIVE_NOTE, old_string: 'uno', new_string: 'dos' } } }]);
  });

  // Medido en 1.5.29: `edit_file` llega sin diff en su `tool_call`; sus argumentos nativos dan la edicion completa.
  it('normalizeAcpUpdate_toolCallEditFileSinDiff_editConOldYNew', () => {
    const update = fixture('tool-call-edit-file').params?.update;

    expect(normalizeAcpUpdate(update)).toEqual([
      { kind: 'tool_use', tool: { toolUseId: 'call_0004', toolName: 'Edit', input: { file_path: 'C:\\proyecto\\a.txt', old_string: 'uno', new_string: 'dos' } } },
    ]);
  });

  it('normalizeAcpUpdate_toolCallUpdatePending_emitsNothing', () => {
    expect(normalizeAcpUpdate({ ...EXECUTE_CALL, sessionUpdate: 'tool_call_update', status: 'pending' })).toEqual([]);
    expect(normalizeAcpUpdate({ ...EXECUTE_CALL, sessionUpdate: 'tool_call_update', status: 'in_progress' })).toEqual([]);
  });

  it('normalizeAcpUpdate_toolCallUpdateCompleted_emitsToolResultWithOutput', () => {
    const done = { ...EXECUTE_CALL, sessionUpdate: 'tool_call_update', status: 'completed' };
    const withOutput = { ...done, rawOutput: { output: 'hola\n', exit_code: 0 } };
    const onlyContent = { ...done, rawOutput: {}, content: [{ type: 'content', content: { type: 'text', text: 'desde content' } }] };

    expect(normalizeAcpUpdate(withOutput)).toEqual([{ kind: 'tool_result', result: { toolUseId: 'call_0001', isError: false, output: 'hola\n', durationMs: null } }]);
    expect(normalizeAcpUpdate(onlyContent)).toMatchObject([{ result: { isError: false, output: 'desde content' } }]);
  });

  it('normalizeAcpUpdate_toolCallUpdateCompletedDiff_emitsDiffSummary', () => {
    const update = fixture('tool-call-update-completed-edit').params?.update;

    expect(normalizeAcpUpdate(update)).toEqual([
      { kind: 'tool_result', result: { toolUseId: 'call_0002', isError: false, output: `${NATIVE_NOTE}: 1 líneas → 1 líneas`, durationMs: null } },
    ]);
  });

  it('normalizeAcpUpdate_toolCallUpdateFailed_emitsErrorToolResult', () => {
    const update = { ...EDIT_CALL, sessionUpdate: 'tool_call_update', status: 'failed', rawOutput: 'user denied permission for write_file' };

    expect(normalizeAcpUpdate(update)).toEqual([
      { kind: 'tool_result', result: { toolUseId: 'call_0002', isError: true, output: 'user denied permission for write_file', durationMs: null } },
    ]);
  });

  it('normalizeAcpUpdate_toolCallWithoutId_throwsWithValue', () => {
    const update = { sessionUpdate: 'tool_call', name: 'run_command', kind: 'execute' };

    expect(() => normalizeAcpUpdate(update)).toThrow('"name":"run_command"');
  });

  it('normalizeAcpUpdate_usageUpdate_emitsContextUsage', () => {
    const update = fixture('usage-update').params?.update;

    const events = normalizeAcpUpdate(update);

    expect(events).toMatchObject([{ kind: 'context_usage', usage: { totalTokens: 15007, maxTokens: 1048576, categories: [] } }]);
    const percentage = events[0]?.kind === 'context_usage' ? events[0].usage.percentage : -1;
    expect(percentage).toBeCloseTo(1.4313, 3);
  });

  it('normalizeAcpUpdate_usageUpdateZero_emitsNothing', () => {
    expect(normalizeAcpUpdate({ sessionUpdate: 'usage_update', used: 0, size: 1048576 })).toEqual([]);
    expect(normalizeAcpUpdate({ sessionUpdate: 'usage_update', used: 10, size: 0 })).toEqual([]);
    expect(normalizeAcpUpdate({ sessionUpdate: 'usage_update', used: -5, size: 100 })).toEqual([]);
  });

  it('normalizeAcpUpdate_currentModeUpdate_emitsPermissionModeInMageName', () => {
    expect(normalizeAcpUpdate({ sessionUpdate: 'current_mode_update', currentModeId: 'accept-edits' })).toEqual([{ kind: 'permission_mode', mode: 'acceptEdits' }]);
    expect(normalizeAcpUpdate({ sessionUpdate: 'current_mode_update', currentModeId: 'otro' })).toEqual([{ kind: 'permission_mode', mode: 'otro' }]);
    expect(normalizeAcpUpdate({ sessionUpdate: 'current_mode_update' })).toEqual([]);
  });

  it('normalizeAcpUpdate_availableCommands_emitsCommandsAndDropsMalformed', () => {
    const update = {
      sessionUpdate: 'available_commands_update',
      availableCommands: [{ name: 'help', description: 'Ayuda', input: { hint: 'tema' } }, { name: 'x' }, { description: 'sin nombre' }, 'texto'],
    };

    expect(normalizeAcpUpdate(update)).toEqual([
      {
        kind: 'commands_available',
        commands: [
          { name: 'help', description: 'Ayuda', argumentHint: 'tema', aliases: [] },
          { name: 'x', description: '', argumentHint: null, aliases: [] },
        ],
      },
    ]);
  });

  it('normalizeAcpUpdate_sessionInfoAndUserChunkAndUnknown_emitNothing', () => {
    const config = fixture('set-model-config-update').params?.update;
    const quiet = [
      { sessionUpdate: 'session_info_update', title: 'x' },
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hola' } },
      { sessionUpdate: 'plan', entries: [] },
      { sessionUpdate: 'algo_nuevo' },
      config,
      null,
      'texto',
    ];

    for (const update of quiet) expect(normalizeAcpUpdate(update)).toEqual([]);
  });
});

// Los modos que ofrece agy salen de `session/new.modes.availableModes`, con los ids de Mage y en su orden: `auto` solo
// viene donde funciona el sandbox de terminal de agy (medido en 1.5.24; en Windows anterior a 11 24H2 no viene).
describe('sessionSetupOf: modos', () => {
  const setup = fixture('session-new').result as { readonly modes: { readonly availableModes: readonly Record<string, unknown>[] } };

  it('sessionSetupOf_modosMedidos_idsDeMage', () => {
    expect(sessionSetupOf(setup).permissionModes).toEqual(['default', 'acceptEdits', 'auto', 'plan']);
  });

  it('sessionSetupOf_sinAuto_noLoOfrece', () => {
    const modes = { availableModes: setup.modes.availableModes.filter((mode) => mode.id !== 'auto') };

    expect(sessionSetupOf({ ...setup, modes }).permissionModes).toEqual(['default', 'acceptEdits', 'plan']);
  });

  it('sessionSetupOf_modoDesconocido_seDescarta', () => {
    const modes = { availableModes: [{ id: 'yolo', name: 'Yolo' }, { id: 'plan', name: 'Plan' }, { name: 'sin id' }] };

    expect(sessionSetupOf({ ...setup, modes }).permissionModes).toEqual(['plan']);
  });

  it.each([undefined, 'basura', { availableModes: 'x' }])('sessionSetupOf_sinListaDeModos_null_%#', (modes) => {
    expect(sessionSetupOf({ ...setup, modes }).permissionModes).toBeNull();
  });
});

describe('acpMcpToolOf', () => {
  it.each([
    ['servidor de la sesión', 'mcp_mage_mage_list_sessions', ['mage', 'otro'], { server: 'mage', tool: 'mage_list_sessions' }],
    ['servidor con guion', 'mcp_mi-srv_buscar', ['mi-srv'], { server: 'mi-srv', tool: 'buscar' }],
    ['servidor que no es de la sesión', 'mcp_ajeno_x', ['mage'], null],
    ['ambiguo entre dos servidores', 'mcp_a_b_c', ['a', 'a_b'], null],
    ['sin herramienta', 'mcp_mage_', ['mage'], null],
    ['no es MCP', 'Bash', ['mage'], null],
  ] as const)('acpMcpToolOf_%s', (_case, name, servers, expected) => {
    expect(acpMcpToolOf(name, servers)).toEqual(expected);
  });

  it('acpMcpToolName_inversaDeAcpMcpToolOf', () => {
    expect(acpMcpToolOf(acpMcpToolName('mage', 'mage_send'), ['mage'])).toEqual({ server: 'mage', tool: 'mage_send' });
  });
});

describe('permissionRequestOf', () => {
  // «Siempre» guarda la linea exacta en las reglas de agy (la regla que se enseña en el aviso).
  it('permissionRequestOf_execute_buildsBashCardWithSessionAndAlwaysScopes', () => {
    const request = fixture('request-permission-execute');

    expect(permissionRequestOf(request.id ?? '', request.params)).toEqual({
      requestId: 'agy-1',
      toolUseId: 'call_0001',
      toolName: 'Bash',
      input: { command: 'echo mage-acp-ok', description: 'Echo mage-acp-ok' },
      description: 'echo mage-acp-ok',
      displayName: null,
      requiresUserInteraction: false,
      allowScopes: ['session', 'always'],
      rule: 'echo mage-acp-ok',
    });
  });

  // Una linea que no vale como regla (varias lineas, o que empieza por `regex:` o `mcp(`) no ofrece «Siempre».
  it.each(['echo uno\necho dos', 'regex:.*', 'mcp(srv/x)'])('permissionRequestOf_commandNotValidAsRule_onlySessionScope_%#', (command) => {
    const params = fixture('request-permission-execute').params as Record<string, unknown>;
    const toolCall = { ...(params.toolCall as Record<string, unknown>), args: { CommandLine: command }, rawInput: { CommandLine: command } };

    const request = permissionRequestOf('9', { ...params, toolCall });

    expect(request.allowScopes).toEqual(['session']);
    expect(request.rule).toBeUndefined();
  });

  it('permissionRequestOf_read_onlySessionScope', () => {
    const request = fixture('request-permission-read');

    expect(permissionRequestOf(request.id ?? '', request.params)).toMatchObject({ toolName: 'Read', allowScopes: ['session'] });
  });

  it('permissionRequestOf_editWithDiff_buildsWriteCardWithNewText', () => {
    const request = fixture('request-permission-edit');

    expect(permissionRequestOf(request.id ?? '', request.params)).toMatchObject({
      toolUseId: 'call_0002',
      toolName: 'Write',
      input: { file_path: NATIVE_NOTE, content: 'dos' },
      description: 'File nota.txt',
    });
  });

  it('permissionRequestOf_editFile_edit', () => {
    const params = fixture('request-permission-edit').params as Record<string, unknown>;
    const toolCall = (fixture('tool-call-edit-file').params?.update ?? {}) as Record<string, unknown>;

    const request = permissionRequestOf('3', { ...params, toolCall: { ...toolCall, status: 'pending' } });

    expect(request).toMatchObject({ toolName: 'Edit', input: { file_path: 'C:\\proyecto\\a.txt', old_string: 'uno', new_string: 'dos' }, allowScopes: ['session'] });
  });

  it('permissionRequestOf_stringId_prefixesRequestId', () => {
    const params = fixture('request-permission-execute').params;

    expect(permissionRequestOf('abc', params).requestId).toBe('agy-abc');
    expect(permissionRequestOf(7, params).requestId).toBe('agy-7');
  });
});

describe('permissionOutcome', () => {
  it('permissionOutcome_allow_selectsAllowOnceOptionId', () => {
    const expected = { outcome: { outcome: 'selected', optionId: 'yes-1' } };

    expect(permissionOutcome(ALLOW_DENY_OPTIONS, { behavior: 'allow' })).toEqual(expected);
    // «Esta sesión» la recuerda el adapter: hacia agy sigue siendo una concesión de esta vez.
    expect(permissionOutcome(ALLOW_DENY_OPTIONS, { behavior: 'allow', scope: 'session' })).toEqual(expected);
  });

  it('permissionOutcome_deny_selectsRejectOnceOptionId', () => {
    expect(permissionOutcome(ALLOW_DENY_OPTIONS, { behavior: 'deny', message: 'no' })).toEqual({ outcome: { outcome: 'selected', optionId: 'no-1' } });
  });

  // ACP no tiene «siempre»: hacia agy es `allow_once`; lo duradero lo guarda y lo aplica Mage.
  it('permissionOutcome_always_selectsAllowOnceOptionId', () => {
    expect(permissionOutcome(ALLOW_DENY_OPTIONS, { behavior: 'allow', scope: 'always' })).toEqual({ outcome: { outcome: 'selected', optionId: 'yes-1' } });
  });

  it('permissionOutcome_noMatchingOption_throwsWithOptions', () => {
    const options = [{ optionId: 'x', name: 'X', kind: 'allow_always' }];

    expect(() => permissionOutcome(options, { behavior: 'allow' })).toThrow('allow_always');
    expect(() => permissionOutcome('nada', { behavior: 'deny', message: 'no' })).toThrow('nada');
  });
});

describe('turnResultOf', () => {
  it('turnResultOf_endTurnMeasured_mapsUsagePerTurn', () => {
    const response = fixture('prompt-result').result;

    expect(turnResultOf(response)).toEqual([
      {
        kind: 'result',
        result: {
          isError: false,
          subtype: 'success',
          numTurns: null,
          usage: { inputTokens: 14976, outputTokens: 31, totalTokens: 15007, thinkingTokens: 29, cacheReadTokens: 0 },
        },
      },
    ]);
  });

  it('turnResultOf_cancelled_isInterruptedNotError', () => {
    expect(turnResultOf({ stopReason: 'cancelled' })).toEqual([{ kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: null } }]);
  });

  it('turnResultOf_maxTokens_isErrorWithNotice', () => {
    expect(turnResultOf({ stopReason: 'max_tokens' })).toEqual([
      { kind: 'error', localized: { key: 'events.agy.turnStopped', values: { reason: 'max_tokens' } } },
      { kind: 'result', result: { isError: true, subtype: 'max_tokens', numTurns: null } },
    ]);
  });

  it('turnResultOf_missingUsage_omitsUsage', () => {
    const [result] = turnResultOf({ stopReason: 'end_turn' });

    expect(result).toEqual({ kind: 'result', result: { isError: false, subtype: 'success', numTurns: null } });
    expect(result?.kind === 'result' && 'usage' in result.result).toBe(false);
  });

  it('turnResultOf_negativeTokens_rejected', () => {
    expect(() => turnResultOf({ stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: -1, totalTokens: 9 } })).toThrow('-1');
  });
});

describe('normalizeAcpPath', () => {
  it('normalizeAcpPath_slashDrive_returnsNative', () => {
    expect(normalizeAcpPath('/C:/proyecto/nota.txt')).toBe(NATIVE_NOTE);
  });

  it('normalizeAcpPath_forwardSlashDrive_returnsNative', () => {
    expect(normalizeAcpPath('C:/proyecto/nota.txt')).toBe(NATIVE_NOTE);
    expect(normalizeAcpPath(NATIVE_NOTE)).toBe(NATIVE_NOTE);
  });

  it('normalizeAcpPath_posixPath_unchanged', () => {
    expect(normalizeAcpPath('/home/yo/nota.txt')).toBe('/home/yo/nota.txt');
    expect(normalizeAcpPath('relativa/nota.txt')).toBe('relativa/nota.txt');
  });
});

describe('permission modes', () => {
  it('toAcpMode_eachMageMode_mapsAndBypassThrows', () => {
    expect(toAcpMode('default')).toBe('default');
    expect(toAcpMode('acceptEdits')).toBe('accept-edits');
    expect(toAcpMode('auto')).toBe('auto');
    expect(toAcpMode('plan')).toBe('plan');
    expect(() => toAcpMode('bypassPermissions')).toThrow('bypassPermissions');
    expect(() => toAcpMode('inventado')).toThrow('inventado');
  });

  it('fromAcpMode_unknown_returnsValueUnchanged', () => {
    expect(fromAcpMode('accept-edits')).toBe('acceptEdits');
    expect(fromAcpMode('plan')).toBe('plan');
    expect(fromAcpMode('desconocido')).toBe('desconocido');
  });
});

describe('classifyRpcMessage', () => {
  it('classifyRpcMessage_requestResponseNotification_classified', () => {
    const request = fixture('request-permission-execute');
    const response = fixture('initialize');
    const notification = fixture('usage-update');

    expect(classifyRpcMessage(request)).toMatchObject({ kind: 'request', id: '1', method: 'session/request_permission' });
    expect(classifyRpcMessage(response)).toMatchObject({ kind: 'response', id: 1 });
    expect(classifyRpcMessage(notification)).toMatchObject({ kind: 'notification', method: 'session/update' });
    expect(classifyRpcMessage({ jsonrpc: '2.0', id: 3, error: { code: -32601, message: 'x' } })).toEqual({ kind: 'response', id: 3, error: { code: -32601, message: 'x' } });
    for (const junk of ['texto', null, [], {}, { jsonrpc: '2.0', id: null, result: {} }]) expect(classifyRpcMessage(junk)).toBeNull();
  });
});

// Lo comparte el adapter: una sola definicion.
describe('describeValue', () => {
  it('describeValue_longValue_truncatedToMaxDescribedChars', () => {
    const described = describeValue({ text: 'x'.repeat(MAX_DESCRIBED_CHARS * 2) });

    expect(described).toHaveLength(MAX_DESCRIBED_CHARS);
    expect(described.startsWith('{"text":"xxx')).toBe(true);
  });

  it('describeValue_undefined_describedAsText', () => {
    expect(describeValue(undefined)).toBe('undefined');
  });

  it('thoughtLevelConfig_isTheMeasuredConfigId', () => {
    expect(THOUGHT_LEVEL_CONFIG).toBe('thought_level');
  });
});
