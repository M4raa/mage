import { SUBAGENT_STATUS } from './engineBlocks';
import { describe, expect, it } from 'vitest';
import type { TranscriptEntry } from '@shared/transcripts';
import type { Block } from './types';
import { nativeIdOf, transcriptToBlocks } from './transcriptToBlocks';
import { panelEntries } from './planReferences';
import { makeEntry } from '@testing/transcriptEntry';

// Construye una entrada normalizada minima: solo `kind`, `index`, `raw` (y lo que se sobrescriba)
// importan aqui. Los dos campos sobrescribibles van en un objeto en vez de como parametros sueltos:
// son opcionales y del mismo "tipo de dato" (metadatos de la linea), no una lista posicional.
type EntryOverrides = Partial<Pick<TranscriptEntry, 'timestampMs' | 'isMeta'>>;

function entry(kind: string, raw: unknown, index: number, over: EntryOverrides = {}): TranscriptEntry {
  return makeEntry({ kind, raw, index, ...over });
}

const userMsg = (text: string, index: number): TranscriptEntry =>
  entry('user', { type: 'user', message: { role: 'user', content: text } }, index);

const assistantText = (text: string, index: number): TranscriptEntry =>
  entry('assistant', { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } }, index);

const assistantToolUse = (id: string, name: string, input: Record<string, unknown>, index: number): TranscriptEntry =>
  entry('assistant', { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } }, index);

const toolResult = (toolUseId: string, output: string, index: number, extra: Record<string, unknown> = {}): TranscriptEntry =>
  entry(
    'user',
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: output }] }, ...extra },
    index,
  );

// --- Tres entradas REALES de una transcripción ---------
//
// Copiadas con su forma exacta: el mensaje único con [text, image], el aviso `isMeta` de la imagen pegada (la
// «segunda burbuja Tú») y el `<system-reminder>`. Lo que importa aquí es la FORMA, así que la imagen va con un PNG
// mínimo real en vez de los 34 KB del original; las líneas completas (con su base64 de verdad) viven en
// `src/main/transcripts/fixtures/meta-and-image.jsonl`, que leen `normalize.test.ts` y `pnpm verify:gui` (esa es la
// que necesita que el `data:` decodifique de verdad).
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const IMAGE_PASTE_TEXT = String.raw`[Image: source: C:\Users\usuario\.claude-p\image-cache\9253933c-a6b0-4c70-84a5-e92f45c8adb4\2.png]`;
const SYSTEM_REMINDER_TEXT =
  '<system-reminder>\nThe user named this session "Mage". This may indicate the session\'s focus or intent.\n</system-reminder>';

// Entrada 5: un SOLO mensaje del usuario con texto + imagen, y SIN campo `isMeta` (no lo trae).
const userTextAndImage = (index: number, mediaType = 'image/png', data = TINY_PNG_BASE64): TranscriptEntry =>
  entry(
    'user',
    {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'he hecho:' },
          { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
        ],
      },
    },
    index,
  );

describe('nativeIdOf', () => {
  it('nativeIdOf_codexPrefix_stripped', () => {
    expect(nativeIdOf('codex-item-7')).toBe('item-7');
  });

  it('nativeIdOf_claudeUuid_unchanged', () => {
    expect(nativeIdOf('9253933c-a6b0')).toBe('9253933c-a6b0');
  });

  it('nativeIdOf_null_null', () => {
    expect(nativeIdOf(null)).toBeNull();
  });
});

describe('transcriptToBlocks', () => {
  it('transcriptToBlocks_userEntry_carriesNativeId', () => {
    const blocks = transcriptToBlocks([userMsg('hola', 3)]);

    expect(blocks[0]).toMatchObject({ kind: 'user', nativeId: 'u3' });
  });

  it('mensajeUsuario_generaBloqueUser', () => {
    const blocks = transcriptToBlocks([userMsg('hola', 0)]);

    expect(blocks).toEqual([{ kind: 'user', id: 'tb-0-0', text: 'hola', time: '', attachments: [], nativeId: 'u0' }]);
  });

  it('transcriptToBlocks_assistantErrorRateLimit_lineaDeSistema', () => {
    // Al reabrir, el aviso persistido del CLI no es una burbuja del agente.
    const raw = {
      type: 'assistant',
      error: 'rate_limit',
      message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your session limit · resets 3pm" }] },
    };

    const blocks = transcriptToBlocks([entry('assistant', raw, 4)]);

    expect(blocks).toEqual([
      { kind: 'system', id: 'tb-4-0', text: 'Límite de uso alcanzado', tip: "You've hit your session limit · resets 3pm" },
    ]);
  });

  it('transcriptToBlocks_apiErrorMessage_errorBlockNotAgent', () => {
    const raw = {
      type: 'assistant',
      isApiErrorMessage: true,
      error: 'authentication_failed',
      message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'Invalid API key · Fix external API key' }] },
    };

    const blocks = transcriptToBlocks([entry('assistant', raw, 5)]);

    expect(blocks).toEqual([{ kind: 'error', id: 'tb-5-0', message: 'Error de la API: Invalid API key · Fix external API key' }]);
  });

  // El nombre del campo persistido no está medido: se aceptan `apiError` y `api_error`.
  it.each(['apiError', 'api_error'])('transcriptToBlocks_mediaRemoved_bloqueSystem (%s)', (field) => {
    const raw = {
      type: 'assistant',
      isApiErrorMessage: true,
      error: 'invalid_request',
      [field]: 'media_removed',
      message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: a document in the conversation could not be processed and was removed.' }] },
    };

    const blocks = transcriptToBlocks([entry('assistant', raw, 7)]);

    expect(blocks).toEqual([
      { kind: 'system', id: 'tb-7-0', text: 'Claude no pudo leer un adjunto y lo quitó; el turno sigue sin él' },
    ]);
  });

  it('transcriptToBlocks_rateLimitWithApiErrorFlag_stillSystemLine', () => {
    const raw = {
      type: 'assistant',
      error: 'rate_limit',
      isApiErrorMessage: true,
      message: { role: 'assistant', content: [{ type: 'text', text: "You've hit your session limit · resets 3pm" }] },
    };

    const blocks = transcriptToBlocks([entry('assistant', raw, 4)]);

    expect(blocks).toEqual([
      { kind: 'system', id: 'tb-4-0', text: 'Límite de uso alcanzado', tip: "You've hit your session limit · resets 3pm" },
    ]);
  });

  it('transcriptToBlocks_apiErrorFlagFalse_agentText', () => {
    const raw = { type: 'assistant', isApiErrorMessage: false, message: { role: 'assistant', content: [{ type: 'text', text: 'hola' }] } };

    const blocks = transcriptToBlocks([entry('assistant', raw, 6)]);

    expect(blocks[0]).toEqual({ kind: 'agent', id: 'tb-6-0', runs: [{ code: false, text: 'hola' }], streaming: false });
  });

  it('textoAsistente_generaBloqueAgentNoStreaming', () => {
    const blocks = transcriptToBlocks([assistantText('respuesta', 1)]);

    expect(blocks[0]).toEqual({ kind: 'agent', id: 'tb-1-0', runs: [{ code: false, text: 'respuesta' }], streaming: false });
  });

  it('transcriptToBlocks_exitPlanMode_planText', () => {
    const blocks = transcriptToBlocks([assistantToolUse('tp1', 'ExitPlanMode', { plan: '## 3.4 Identidad' }, 2)]);

    expect(blocks[0]).toMatchObject({ kind: 'tool', tool: 'ExitPlanMode', planText: '## 3.4 Identidad' });
  });

  it('toolUseYSuResult_emparejaYRellenaElBloqueTool', () => {
    const blocks = transcriptToBlocks([
      assistantToolUse('tu1', 'Bash', { command: 'ls -la' }, 2),
      toolResult('tu1', 'total 0', 3),
    ]);

    expect(blocks).toHaveLength(1);
    const tool = blocks[0] as Extract<(typeof blocks)[number], { kind: 'tool' }>;
    expect(tool.kind).toBe('tool');
    expect(tool.tool).toBe('Bash');
    expect(tool.command).toContain('ls -la');
    expect(tool.meta).toBe('ok');
    expect(tool.output).toEqual([{ code: false, text: 'total 0' }]);
  });

  it('toolResultDeFichero_poneContenidoYRuta', () => {
    const blocks = transcriptToBlocks([
      assistantToolUse('tu9', 'Write', { file_path: '/p/a.ts' }, 4),
      toolResult('tu9', 'ok', 5, { toolUseResult: { filePath: '/p/a.ts', content: 'line1\nline2' } }),
    ]);

    const tool = blocks[0] as Extract<(typeof blocks)[number], { kind: 'tool' }>;
    expect(tool.filePath).toBe('/p/a.ts');
    expect(tool.writtenContent).toEqual(['line1', 'line2']);
  });

  it('toolResultHuerfano_seIgnoraSinCrear', () => {
    const blocks = transcriptToBlocks([toolResult('desconocido', 'x', 0)]);

    expect(blocks).toHaveLength(0);
  });

  it('metadataYUnknown_seIgnoran', () => {
    const blocks = transcriptToBlocks([entry('mode', { type: 'mode' }, 0), entry('file-history-snapshot', {}, 1)]);

    expect(blocks).toHaveLength(0);
  });

  it('conversacionCompleta_mantieneElOrden', () => {
    const blocks = transcriptToBlocks([
      userMsg('haz X', 0),
      assistantText('voy a mirar', 1),
      assistantToolUse('t1', 'Bash', { command: 'ls' }, 2),
      toolResult('t1', 'salida', 3),
      assistantText('hecho', 4),
    ]);

    expect(blocks.map((b) => b.kind)).toEqual(['user', 'agent', 'tool', 'agent']);
  });

  it('timestamp_seFormateaComoHoraSiViene', () => {
    const withTs = entry('user', { type: 'user', message: { role: 'user', content: 'hi' } }, 0, { timestampMs: 1_700_000_000_000 });
    const block = transcriptToBlocks([withTs])[0] as Extract<Block, { kind: 'user' }>;

    expect(block.time).toMatch(/^\d{2}:\d{2}$/);
  });

  it('timestamp_mensajesDeUsuarioYModelo_guardanLaMarcaDeLaEntrada', () => {
    const at = 1_700_000_000_000;
    const user = entry('user', { type: 'user', message: { role: 'user', content: 'hi' } }, 0, { timestampMs: at });
    const reply = entry('assistant', { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hola' }] } }, 1, { timestampMs: at + 5_000 });

    const blocks = transcriptToBlocks([user, reply]);

    expect(blocks.map((b) => (b.kind === 'user' || b.kind === 'agent' ? b.atMs : null))).toEqual([at, at + 5_000]);
  });

  it('timestamp_entradaSinMarca_elBloqueNoLlevaHora', () => {
    const blocks = transcriptToBlocks([assistantText('hola', 0)]);

    expect((blocks[0] as Extract<Block, { kind: 'agent' }>).atMs).toBeUndefined();
  });
});

// --- 2.12.3: las entradas que el CLI inyecta para su contabilidad no son conversacion ---------------

describe('transcriptToBlocks — filtro isMeta', () => {
  it('transcriptToBlocks_entradaIsMetaTrue_seDescarta', () => {
    const blocks = transcriptToBlocks([entry('user', { type: 'user', message: { role: 'user', content: 'oculto' } }, 0, { isMeta: true })]);

    expect(blocks).toHaveLength(0);
  });

  it('transcriptToBlocks_entradaIsMetaFalse_siSeMuestra', () => {
    // MEDIDO: el campo aparece explicitamente como `false` en transcripciones reales. Un filtro "por
    // ausencia de false" o un `!== false` mal escrito esconderia mensajes reales del usuario.
    const blocks = transcriptToBlocks([entry('user', { type: 'user', message: { role: 'user', content: 'visible' } }, 0, { isMeta: false })]);

    expect(blocks).toHaveLength(1);
  });

  it('transcriptToBlocks_entradaSinCampoIsMeta_siSeMuestra', () => {
    const blocks = transcriptToBlocks([userMsg('visible', 0)]);

    expect(blocks).toHaveLength(1);
  });

  it('transcriptToBlocks_avisoDeImagenPegadaConIsMeta_noGeneraSegundaBurbuja', () => {
    // El sintoma exacto de img_6: el mensaje del usuario y, debajo, una segunda burbuja "Tú" con la
    // ruta del image-cache.
    const blocks = transcriptToBlocks([
      userTextAndImage(5),
      entry('user', { type: 'user', message: { role: 'user', content: [{ type: 'text', text: IMAGE_PASTE_TEXT }] } }, 12, { isMeta: true }),
    ]);

    expect(blocks).toHaveLength(1);
    expect(JSON.stringify(blocks)).not.toContain('[Image: source:');
  });

  it('transcriptToBlocks_systemReminderConIsMeta_noGeneraBurbuja', () => {
    // img_10: el recordatorio interno del CLI pintado como si lo hubiera escrito el usuario.
    const blocks = transcriptToBlocks([
      entry('user', { type: 'user', message: { role: 'user', content: SYSTEM_REMINDER_TEXT } }, 61, { isMeta: true }),
    ]);

    expect(blocks).toHaveLength(0);
  });

  it('transcriptToBlocks_asistenteConIsMeta_seDescarta', () => {
    // El filtro es de la ENTRADA, no del `kind`: si el CLI marcase una linea assistant como meta,
    // tampoco es conversacion.
    const blocks = transcriptToBlocks([entry('assistant', { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x' }] } }, 0, { isMeta: true })]);

    expect(blocks).toHaveLength(0);
  });
});

// --- 2.12.1 (mitad de pintar): la imagen viaja con el texto en el MISMO bloque ----------------------

describe('transcriptToBlocks — adjuntos de imagen', () => {
  it('transcriptToBlocks_mensajeConTextoEImagen_generaUnSoloBloqueConAdjunto', () => {
    const blocks = transcriptToBlocks([userTextAndImage(5)]);

    expect(blocks).toEqual([
      {
        kind: 'user',
        id: 'tb-5-0',
        text: 'he hecho:',
        time: '',
        attachments: [{ mediaType: 'image/png', data: TINY_PNG_BASE64 }],
        nativeId: 'u5',
      },
    ]);
  });

  it('transcriptToBlocks_mensajeSoloConImagen_generaBloqueVisible', () => {
    const soloImagen = entry(
      'user',
      { type: 'user', message: { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: TINY_PNG_BASE64 } }] } },
      7,
    );

    const blocks = transcriptToBlocks([soloImagen]);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'user', text: '', attachments: [{ mediaType: 'image/webp' }] });
  });

  it('transcriptToBlocks_imagenConMediaTypeNoSoportado_descartaElAdjuntoYConservaElTexto', () => {
    const blocks = transcriptToBlocks([userTextAndImage(5, 'image/tiff')]);

    expect(blocks[0]).toEqual({ kind: 'user', id: 'tb-5-0', text: 'he hecho:', time: '', attachments: [], nativeId: 'u5' });
  });

  it('transcriptToBlocks_bloqueImageSinSourceBase64_noLanza', () => {
    const sinBase64 = entry(
      'user',
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'mira' }, { type: 'image', source: { type: 'url', url: 'https://x/y.png' } }] } },
      8,
    );

    expect(() => transcriptToBlocks([sinBase64])).not.toThrow();
    expect(transcriptToBlocks([sinBase64])[0]).toMatchObject({ text: 'mira', attachments: [] });
  });
});

// --- 2.5: subagentes, pensamiento y avisos del CLI al reanudar -------------------------------------

describe('transcriptToBlocks — subagentes, pensamiento y lineas de sistema', () => {
  it('transcriptToBlocks_taskConSuResultado_generaBloqueSubagentConAgentId', () => {
    const blocks = transcriptToBlocks([
      assistantToolUse('tu1', 'Task', { subagent_type: 'Explore', description: 'buscar' }, 0),
      entry(
        'user',
        {
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'listo' }] },
          toolUseResult: { agentId: 'agent-7', status: 'completed' },
        },
        1,
      ),
    ]);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'subagent',
      agentType: 'Explore',
      description: 'buscar',
      agentId: 'agent-7',
      status: SUBAGENT_STATUS.completed,
    });
  });

  // Forma medida en el CLI 2.1.284 (spike `--subagent-bg`).
  const launched = (index: number): TranscriptEntry =>
    entry(
      'user',
      {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ab25 (internal ID)' }] }] },
        toolUseResult: { isAsync: true, status: 'async_launched', agentId: 'ab25', resolvedModel: 'claude-haiku-4-5' },
      },
      index,
    );
  const notice =
    '<task-notification>\n<task-id>ab25</task-id>\n<tool-use-id>tu1</tool-use-id>\n<status>completed</status>\n<summary>Agent "A" finished</summary>\n' +
    '<usage><subagent_tokens>19906</subagent_tokens><tool_uses>2</tool_uses><duration_ms>1422</duration_ms></usage>\n</task-notification>';

  it('transcriptToBlocks_asyncLaunchedSinNotificacion_sigueEnSegundoPlano', () => {
    const blocks = transcriptToBlocks([assistantToolUse('tu1', 'Agent', { subagent_type: 'general-purpose', description: 'A' }, 0), launched(1)]);

    expect(blocks[0]).toMatchObject({ kind: 'subagent', agentId: 'ab25', status: SUBAGENT_STATUS.background, model: 'claude-haiku-4-5' });
  });

  it('transcriptToBlocks_notificacionTarea_cierraSubagente', () => {
    const blocks = transcriptToBlocks([
      assistantToolUse('tu1', 'Agent', { subagent_type: 'general-purpose', description: 'A' }, 0),
      launched(1),
      userMsg(notice, 2),
    ]);

    expect(blocks[0]).toMatchObject({ status: SUBAGENT_STATUS.completed, tokens: 19906, toolUses: 2, elapsedMs: 1422 });
    expect(blocks[1]).toMatchObject({ kind: 'system', text: 'Tarea en segundo plano: Agent "A" finished' });
  });

  it('transcriptToBlocks_notificacionComoAdjuntoEnCola_cierraSubagenteSinLinea', () => {
    // Con el turno principal en marcha, el CLI guarda el aviso como adjunto `queued_command`.
    const queued = entry('attachment', { type: 'attachment', attachment: { type: 'queued_command', prompt: notice } }, 2);

    const blocks = transcriptToBlocks([assistantToolUse('tu1', 'Agent', { description: 'A' }, 0), launched(1), queued]);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ status: SUBAGENT_STATUS.completed, tokens: 19906 });
  });

  it('transcriptToBlocks_bloqueThinkingVacio_generaBloqueThinkingSinTexto', () => {
    // MEDIDO: el CLI persiste los bloques `thinking` con texto vacio (solo su firma).
    const raw = {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'abc' }, { type: 'text', text: 'listo' }] },
    };

    const blocks = transcriptToBlocks([entry('assistant', raw, 3)]);

    expect(blocks[0]).toMatchObject({ kind: 'thinking', runs: [], streaming: false });
    expect(blocks[1]).toMatchObject({ kind: 'agent' });
  });

  it('transcriptToBlocks_lineaSystemCompactBoundary_generaLineaDeSistema', () => {
    // Antes las lineas `system` se tiraban enteras y un /compact DESAPARECIA al reanudar.
    const raw = { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto' } };

    const blocks = transcriptToBlocks([entry('system', raw, 4)]);

    expect(blocks).toEqual([{ kind: 'system', id: 'tb-4-0', text: 'Contexto compactado (automática)' }]);
  });

  it('transcriptToBlocks_lineaSystemDeOtroSubtype_noEnsuciaElHilo', () => {
    const blocks = transcriptToBlocks([entry('system', { type: 'system', subtype: 'stop_hook_summary' }, 5)]);

    expect(blocks).toEqual([]);
  });

  it('transcriptToBlocks_toolNormal_llevaSuClase', () => {
    const blocks = transcriptToBlocks([assistantToolUse('tu2', 'Read', { file_path: 'a.ts' }, 6)]);

    expect(blocks[0]).toMatchObject({ kind: 'tool', toolClass: 'read', isError: false, diff: null });
  });
});

// El CLI persiste sus bloques `thinking` vacios (medido: solo la firma). Mage guarda el texto aparte y casan POR LA COLA (`@shared/thinkingBlocks`).
describe('transcriptToBlocks — pensamientos guardados por Mage', () => {
  const conPensamiento = (index: number): TranscriptEntry =>
    entry('assistant', { message: { content: [{ type: 'thinking', thinking: '', signature: 'firma' }, { type: 'text', text: 'hola' }] } }, index);

  it('transcriptToBlocks_conPensamientosGuardados_losPoneEnOrden', () => {
    const blocks = transcriptToBlocks([conPensamiento(0), conPensamiento(1)], ['primero', 'segundo']);
    const pensamientos = blocks.filter((b) => b.kind === 'thinking');

    expect(pensamientos.map((b) => b.runs.map((r) => r.text).join(''))).toEqual(['primero', 'segundo']);
  });

  it('transcriptToBlocks_sinPensamientosGuardados_dejaElBloqueVacioComoAntes', () => {
    // Conversaciones anteriores a que Mage los guardara: el bloque sigue estando (el agente penso), solo
    // que sin cuerpo.
    const blocks = transcriptToBlocks([conPensamiento(0)]);
    const [pensamiento] = blocks.filter((b) => b.kind === 'thinking');

    expect(pensamiento?.runs).toEqual([]);
  });

  it('transcriptToBlocks_conMenosGuardadosQueBloques_rellenaLosUltimos', () => {
    // Puede pasar de verdad: una conversacion que ya existia y a la que se le añaden turnos nuevos.
    const blocks = transcriptToBlocks([conPensamiento(0), conPensamiento(1)], ['solo uno']);
    const pensamientos = blocks.filter((b) => b.kind === 'thinking');

    expect(pensamientos[0]?.runs).toEqual([]);
    expect(pensamientos[1]?.runs.map((r) => r.text).join('')).toBe('solo uno');
  });

  it('transcriptToBlocks_conMasGuardadosQueBloques_usaLosUltimos', () => {
    const blocks = transcriptToBlocks([conPensamiento(0)], ['viejo', 'nuevo']);
    const [pensamiento] = blocks.filter((b) => b.kind === 'thinking');

    expect(pensamiento?.runs.map((r) => r.text).join('')).toBe('nuevo');
  });
});

// --- Envoltorios de sistema: formas reales del CLI 2.1.283 ---------------------------
describe('transcriptToBlocks — envoltorios de sistema', () => {
  const RENAME = '<command-name>/rename</command-name>\n            <command-message>rename</command-message>\n            <command-args>REVISION-MAGE</command-args>';
  const localCommand = (content: string, index: number): TranscriptEntry =>
    entry('system', { type: 'system', subtype: 'local_command', content }, index);

  it('transcriptToBlocks_caveatYReminderNoMeta_noPintanNada', () => {
    const blocks = transcriptToBlocks([
      userMsg('<local-command-caveat>Caveat: no respondas</local-command-caveat>', 0),
      userMsg('<system-reminder>contexto</system-reminder>', 1),
    ]);

    expect(blocks).toEqual([]);
  });

  it('transcriptToBlocks_comandoDeUsuario_quedaComoBloqueUser', () => {
    // El chip lo pinta BlockChat: el bloque conserva el texto para que el render lo clasifique.
    const blocks = transcriptToBlocks([userMsg(RENAME, 0)]);

    expect(blocks.map((b) => b.kind)).toEqual(['user']);
  });

  it('transcriptToBlocks_salidaDeComandoSinComando_commandOutputSinNombre', () => {
    const blocks = transcriptToBlocks([userMsg('<local-command-stdout>Login successful</local-command-stdout>', 0)]);

    expect(blocks).toEqual([{ kind: 'command-output', id: 'tb-0-0', command: null, text: 'Login successful' }]);
  });

  // El mismo bloque que en directo, con el nombre del comando que la precede.
  it('transcriptToBlocks_localCommandMultilinea_commandOutput', () => {
    const table = '## Context Usage\n| Category | Tokens |\n|---|---|\n| Messages | 12 |';
    const blocks = transcriptToBlocks([
      localCommand('<command-name>/context</command-name>\n<command-message>context</command-message>\n<command-args></command-args>', 0),
      localCommand(`<local-command-stdout>${table}</local-command-stdout>`, 1),
    ]);

    expect(blocks[1]).toEqual({ kind: 'command-output', id: 'tb-1-0', command: 'context', text: table });
  });

  it('transcriptToBlocks_salidaVacia_noPintaNada', () => {
    expect(transcriptToBlocks([userMsg('<local-command-stdout></local-command-stdout>', 0)])).toEqual([]);
  });

  it('transcriptToBlocks_localCommandDelCliInteractivo_chipYSalida', () => {
    const blocks = transcriptToBlocks([
      localCommand(RENAME, 0),
      localCommand('<local-command-stdout>Session renamed to: REVISION-MAGE</local-command-stdout>', 1),
    ]);

    expect(blocks.map((b) => b.kind)).toEqual(['user', 'command-output']);
    expect(blocks[1]).toMatchObject({ command: 'rename', text: 'Session renamed to: REVISION-MAGE' });
  });

  it('transcriptToBlocks_notificacionDeTarea_esLineaConSuResumen', () => {
    const blocks = transcriptToBlocks([userMsg('<task-notification>\n<summary>Agent "x" finished</summary>\n</task-notification>', 0)]);

    expect(blocks).toEqual([{ kind: 'system', id: 'tb-0-0', text: 'Tarea en segundo plano: Agent "x" finished' }]);
  });
});

// Un mensaje con las imágenes intercaladas (cada una detrás de su token) se reabre con el texto ORIGINAL (los bloques
// de texto juntados) y las miniaturas en su orden.
describe('transcriptToBlocks — imagenes intercaladas', () => {
  it('transcriptToBlocks_imagenesIntercaladas_reconstruyeElTextoYLasMiniaturas', () => {
    const png = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } });
    const raw = {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'compara [Imagen 1]' }, png('A'), { type: 'text', text: ' con [Imagen 2]' }, png('B')] },
    };

    const [block] = transcriptToBlocks([entry('user', raw, 0)]);

    expect(block).toMatchObject({ kind: 'user', text: 'compara [Imagen 1] con [Imagen 2]' });
    expect(block?.kind === 'user' ? block.attachments.map((a) => a.data) : []).toEqual(['A', 'B']);
  });
});

describe('transcriptToBlocks — bloque document', () => {
  it('transcriptToBlocks_userDocumentBlock_keepsText', () => {
    const withPdf = entry(
      'user',
      {
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'lee el pdf' },
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERg==' } },
          ],
        },
      },
      7,
    );

    const blocks = transcriptToBlocks([withPdf]);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: 'user', text: 'lee el pdf' });
  });
});

// Líneas con la forma que emite main al reabrir una conversación de agy (sus herramientas nativas ya traducidas).
describe('hilo de agy reabierto', () => {
  it('panelEntries_hiloDeAgyReabierto_listaLeidoCreadoYEditado', () => {
    const entries = [
      userMsg('Lee c, edita a y crea b', 0),
      assistantToolUse('call1', 'Read', { file_path: 'C:/proyecto/c.txt' }, 1),
      toolResult('call1', 'tres', 2),
      assistantToolUse('call2', 'Edit', { file_path: 'C:/proyecto/a.txt', old_string: 'uno', new_string: 'dos' }, 3),
      toolResult('call2', 'ok', 4),
      assistantToolUse('call3', 'Write', { file_path: 'C:/proyecto/b.txt', content: 'nuevo' }, 5),
      toolResult('call3', 'ok', 6),
    ];

    const listed = panelEntries(transcriptToBlocks(entries), 'C:/proyecto').map((entry) => (entry.kind === 'file' ? `${entry.section}:${entry.docId}` : entry.docId));

    expect(listed).toEqual(['created:C:/proyecto/b.txt', 'edited:C:/proyecto/a.txt', 'read:C:/proyecto/c.txt']);
  });
});
