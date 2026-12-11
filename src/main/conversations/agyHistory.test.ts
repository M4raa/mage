import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AgyHistoryService, agyStepsToLines, agyTitleOf, agyWorkspaceOf, type AgyStep, type AgyStore } from './agyHistory';

// Codificador protobuf mínimo para construir pasos sintéticos con la forma medida en agy 1.2.14 / 1.3.1.
const bytes = (...parts: number[][]): number[] => parts.flat();
function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  return [...out, rest];
}
const text = (field: number, value: string): number[] => {
  const data = [...new TextEncoder().encode(value)];
  return bytes(varint(field * 8 + 2), varint(data.length), data);
};
const message = (field: number, ...inner: number[][]): number[] => {
  const data = inner.flat();
  return bytes(varint(field * 8 + 2), varint(data.length), data);
};
const number = (field: number, value: number): number[] => bytes(varint(field * 8), varint(value));
const step = (index: number, stepType: number, ...fields: number[][]): AgyStep => ({ index, stepType, payload: Uint8Array.from([...number(1, stepType), ...fields.flat()]) });

const meta = (extra: number[][] = []): number[] => message(5, message(1, number(1, 1790853405)), ...extra);
const userStep = (index: number, value: string): AgyStep => step(index, 14, meta(), message(19, text(2, value), message(12, message(1), text(12, 'file:///C:/proyecto'))));
const modelStep = (index: number, value: string | null): AgyStep => step(index, 15, meta(), message(20, ...(value === null ? [text(6, 'bot-1')] : [text(1, value)])));
const toolStep = (index: number, type: number, name: string, args: string, output: string): AgyStep =>
  step(index, type, meta([message(4, text(1, `call${index}`), text(2, name), text(3, args))]), message(14, text(3, output)));

const STEPS = [
  userStep(0, 'Lista el proyecto\ny luego resume'),
  modelStep(1, null),
  toolStep(2, 9, 'list_dir', '{"DirectoryPath":"C:\\\\proyecto","toolAction":"Listando","toolSummary":"List"}', 'a.txt\nb.txt'),
  modelStep(3, 'Hay dos ficheros.'),
  step(4, 101, meta(), message(114, text(1, '[Message] aviso del sistema'))),
];

describe('agyStepsToLines', () => {
  const lines = agyStepsToLines(STEPS);

  it('agyStepsToLines_pasosMedidos_usuarioHerramientaYRespuesta', () => {
    expect(lines.map((l) => l.type)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(lines[0]).toMatchObject({ message: { content: 'Lista el proyecto\ny luego resume' } });
    expect(lines[3]).toMatchObject({ message: { content: [{ type: 'text', text: 'Hay dos ficheros.' }] } });
  });

  it('agyStepsToLines_pasoDeHerramienta_emparejaLlamadaYSalidaYQuitaCamposDePresentacion', () => {
    const useBlock = (lines[1] as { message: { content: Record<string, unknown>[] } }).message.content[0]!;
    const resultBlock = (lines[2] as { message: { content: Record<string, unknown>[] } }).message.content[0]!;

    expect(useBlock).toEqual({ type: 'tool_use', id: 'call2', name: 'list_dir', input: { DirectoryPath: 'C:\\proyecto' } });
    expect(resultBlock).toMatchObject({ type: 'tool_result', tool_use_id: 'call2', content: 'a.txt\nb.txt' });
  });

  it('agyStepsToLines_respuestaSinTextoYAvisosDelSistema_noSalen', () => {
    expect(JSON.stringify(lines)).not.toContain('aviso del sistema');
    expect(lines.filter((l) => l.type === 'assistant').length).toBe(2);
  });

  it('agyStepsToLines_payloadQueNoEsProtobuf_seIgnora', () => {
    expect(agyStepsToLines([{ index: 0, stepType: 14, payload: Uint8Array.from([0xff, 0xff, 0xff]) }])).toEqual([]);
  });

  // Pasos de tipo 132 con los nombres y argumentos medidos en agy 1.5.29.
  it('agyStepsToLines_pasosNativos15_toolUseCanonicos', () => {
    const native = agyStepsToLines([
      toolStep(0, 132, 'read_file', '{"Path":"C:\\\\proyecto\\\\a.txt","StartLine":1,"EndLine":3,"toolSummary":"Leer"}', 'uno'),
      toolStep(1, 132, 'write_file', '{"Content":"nuevo","Overwrite":true,"Path":"C:\\\\proyecto\\\\b.txt"}', 'ok'),
      toolStep(2, 132, 'edit_file', '{"Path":"/C:/proyecto/a.txt","Replacement":"dos","Target":"uno"}', 'ok'),
      toolStep(3, 132, 'run_command', '{"CommandLine":"dir","WaitMsBeforeAsync":5000,"toolSummary":"Listar"}', 'a.txt'),
    ]);
    const uses = native.filter((l) => l.type === 'assistant').map((l) => (l as { message: { content: Record<string, unknown>[] } }).message.content[0]);

    expect(uses).toEqual([
      { type: 'tool_use', id: 'call0', name: 'Read', input: { file_path: 'C:\\proyecto\\a.txt' } },
      { type: 'tool_use', id: 'call1', name: 'Write', input: { file_path: 'C:\\proyecto\\b.txt', content: 'nuevo' } },
      { type: 'tool_use', id: 'call2', name: 'Edit', input: { file_path: 'C:\\proyecto\\a.txt', old_string: 'uno', new_string: 'dos' } },
      { type: 'tool_use', id: 'call3', name: 'Bash', input: { command: 'dir', description: 'Listar' } },
    ]);
    expect(native.filter((l) => l.type === 'user')).toHaveLength(4);
  });

  it('agyStepsToLines_herramientaSinTraduccion_conservaNombreNativo', () => {
    const [use] = agyStepsToLines([
      toolStep(0, 132, 'update_steps', '{"Steps":["a"],"toolAction":"x"}', ''),
      toolStep(1, 132, 'edit_file', 'no es json', ''),
    ]).filter((l) => l.type === 'assistant');
    const broken = agyStepsToLines([toolStep(1, 132, 'edit_file', 'no es json', '')])[0];

    expect(use).toMatchObject({ message: { content: [{ type: 'tool_use', name: 'update_steps', input: { Steps: ['a'] } }] } });
    expect(broken).toMatchObject({ message: { content: [{ type: 'tool_use', name: 'edit_file', input: { arguments: 'no es json' } }] } });
  });

  it('agyStepsToLines_pasoDeHerramientaSinMetadatos_seIgnora', () => {
    expect(agyStepsToLines([step(0, 9, meta(), message(14, text(3, 'x')))])).toEqual([]);
  });
});

describe('título y carpeta', () => {
  it('agyTitleOf_primeraEntradaDeUsuario_primeraLineaAcotada', () => {
    expect(agyTitleOf(STEPS)).toBe('Lista el proyecto');
    expect(agyTitleOf([])).toBe('');
  });

  it('agyWorkspaceOf_uriDeArchivo_rutaDelSistema', () => {
    expect(agyWorkspaceOf(STEPS)).toMatch(/proyecto$/);
    expect(agyWorkspaceOf([modelStep(0, 'x')])).toBe('');
  });
});

describe('AgyHistoryService', () => {
  const PROFILE = join('C:', 'perfil');
  const DB = join(PROFILE, '.gemini', 'antigravity-cli', 'conversations', 'aaaa-1111.db');
  const SUMMARIES = join(PROFILE, '.gemini', 'antigravity-cli', 'conversation_summaries.db');
  const store = (steps: AgyStep[], onRead?: () => void): AgyStore => ({
    exists: (path) => path === DB || DB.startsWith(path),
    listDir: () => ['aaaa-1111.db', 'vieja.pb'],
    stat: () => ({ mtimeMs: 5, sizeBytes: 100 }),
    readSteps: () => steps,
    readFirstUserStep: () => {
      onRead?.();
      return steps.find((s) => s.stepType === 14) ?? null;
    },
    readSummaryTitles: () => new Map(),
  });
  const withSummaries = (titles: ReadonlyMap<string, string> | (() => never)): AgyStore => ({
    ...store(STEPS),
    exists: (path) => path === DB || path === SUMMARIES || DB.startsWith(path),
    readSummaryTitles: typeof titles === 'function' ? titles : () => titles,
  });

  it('list_baseConEntradaDeUsuario_resumenConProveedorAgy', () => {
    const [first, ...rest] = new AgyHistoryService(store(STEPS), vi.fn()).list(PROFILE, 'cfg');

    expect(rest).toEqual([]);
    expect(first).toMatchObject({ sessionId: 'aaaa-1111', configDir: 'cfg', title: 'Lista el proyecto', providerId: 'agy' });
  });

  it('list_baseSinEntradaDeUsuario_noSale', () => {
    expect(new AgyHistoryService(store([modelStep(0, 'x')]), vi.fn()).list(PROFILE, 'cfg')).toEqual([]);
  });

  it('list_segundaLlamadaSinCambios_usaLaCache', () => {
    let reads = 0;
    const service = new AgyHistoryService(store(STEPS, () => { reads += 1; }), vi.fn());

    service.list(PROFILE, 'cfg');
    service.list(PROFILE, 'cfg');

    expect(reads).toBe(1);
  });

  it('list_perfilVacio_lanza', () => {
    expect(() => new AgyHistoryService(store(STEPS), vi.fn()).list(' ', 'cfg')).toThrow('Perfil de agy vacio');
  });

  it('list_conTituloEnSummaries_loUsa', () => {
    const long = `  ${'y'.repeat(200)}  `;
    const service = new AgyHistoryService(withSummaries(new Map([['aaaa-1111', 'Título de agy']])), vi.fn());
    const trimmed = new AgyHistoryService(withSummaries(new Map([['aaaa-1111', long]])), vi.fn());

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Título de agy');
    expect(trimmed.list(PROFILE, 'cfg')[0]?.title).toBe('y'.repeat(80));
  });

  it('list_sinFilaEnSummaries_usaElPrimerPaso', () => {
    const service = new AgyHistoryService(withSummaries(new Map([['otra-conversacion', 'Ajeno']])), vi.fn());

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Lista el proyecto');
  });

  it('list_sinBaseDeSummaries_comoHoy', () => {
    const readSummaryTitles = vi.fn(() => new Map([['aaaa-1111', 'No debe leerse']]));
    const service = new AgyHistoryService({ ...store(STEPS), readSummaryTitles }, vi.fn());

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Lista el proyecto');
    expect(readSummaryTitles).not.toHaveBeenCalled();
  });

  it('list_baseDeSummariesQueLanza_avisaYSigue', () => {
    const log = vi.fn();
    const service = new AgyHistoryService(withSummaries(() => { throw new Error('database is locked'); }), log);

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Lista el proyecto');
    service.list(PROFILE, 'cfg');
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ file: SUMMARIES, error: 'database is locked' }));
  });

  it('list_tituloDeSummaries_noPisaLaCachePorConversacion', () => {
    let titles = new Map([['aaaa-1111', 'Uno']]);
    const service = new AgyHistoryService({ ...withSummaries(new Map()), readSummaryTitles: () => titles }, vi.fn());

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Uno');
    titles = new Map([['aaaa-1111', 'Dos']]);

    expect(service.list(PROFILE, 'cfg')[0]?.title).toBe('Dos');
  });

  it('findDb_idValidoYExistente_ruta_idConSeparadores_lanza', () => {
    const service = new AgyHistoryService(store(STEPS), vi.fn());

    expect(service.findDb(PROFILE, 'aaaa-1111')).toBe(DB);
    expect(service.findDb(PROFILE, 'otra')).toBeNull();
    expect(() => service.findDb(PROFILE, '..\\x')).toThrow('no valido');
  });

  it('list_conPerfilExterno_sumaLasDelUsuarioSinRepetirIdsYMagePrimero', () => {
    const EXTERNAL = join('C:', 'real');
    const files: Record<string, string[]> = {
      [join(PROFILE, '.gemini', 'antigravity-cli', 'conversations')]: ['aaaa-1111.db'],
      [join(EXTERNAL, '.gemini', 'antigravity-cli', 'conversations')]: ['aaaa-1111.db', 'bbbb-2222.db'],
    };
    const service = new AgyHistoryService({ ...store(STEPS), exists: (path) => path in files, listDir: (path) => files[path] ?? [] }, vi.fn());

    const ids = service.list(PROFILE, 'cfg', [EXTERNAL]).map((summary) => summary.sessionId).sort();

    expect(ids).toEqual(['aaaa-1111', 'bbbb-2222']);
  });

  it('findDb_soloEnElPerfilExterno_loEncuentraYElDeMageGana', () => {
    const EXTERNAL = join('C:', 'real');
    const own = join(PROFILE, '.gemini', 'antigravity-cli', 'conversations', 'x-1.db');
    const outside = join(EXTERNAL, '.gemini', 'antigravity-cli', 'conversations', 'x-1.db');
    const onlyOutside = new AgyHistoryService({ ...store(STEPS), exists: (path) => path === outside }, vi.fn());
    const both = new AgyHistoryService({ ...store(STEPS), exists: (path) => path === outside || path === own }, vi.fn());

    expect(onlyOutside.findDb(PROFILE, 'x-1', [EXTERNAL])).toBe(outside);
    expect(onlyOutside.findDb(PROFILE, 'x-1')).toBeNull();
    expect(both.findDb(PROFILE, 'x-1', [EXTERNAL])).toBe(own);
  });

  it('ensureInProfile_conversacionDelUsuario_laCopiaAlPerfilDeMageUnaSolaVez', () => {
    const EXTERNAL = join('C:', 'real');
    const outside = join(EXTERNAL, '.gemini', 'antigravity-cli', 'conversations', 'x-1.db');
    const own = join(PROFILE, '.gemini', 'antigravity-cli', 'conversations', 'x-1.db');
    const copied: string[][] = [];
    let present = false;
    const service = new AgyHistoryService({ ...store(STEPS), exists: (path) => path === outside || (present && path === own) }, vi.fn());
    const copy = (from: string, to: string): void => { copied.push([from, to]); present = true; };

    service.ensureInProfile(PROFILE, [EXTERNAL], 'x-1', copy);
    service.ensureInProfile(PROFILE, [EXTERNAL], 'x-1', copy);

    expect(copied).toEqual([[outside, own]]);
  });

  it('ensureInProfile_conversacionInexistente_noCopiaNada', () => {
    const copied: string[] = [];

    new AgyHistoryService({ ...store(STEPS), exists: () => false }, vi.fn()).ensureInProfile(PROFILE, ['C:\real'], 'x-1', (from) => copied.push(from));

    expect(copied).toEqual([]);
  });
});
