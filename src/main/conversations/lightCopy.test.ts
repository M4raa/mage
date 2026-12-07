import { describe, expect, it } from 'vitest';
import type { NeutralConversation, NeutralItem } from '@shared/neutralConversation';
import { buildLightCopy, estimateFullTokens, estimateLightTokens, LIGHT_COPY_ACK, LIGHT_COPY_FULL_TURNS, type LightCopyHeader } from './lightCopy';

const HEADER: LightCopyHeader = {
  title: 'Arreglar el login',
  sourceProvider: 'Claude',
  sourceAccount: 'Trabajo',
  copiedAtMs: Date.parse('2026-12-05T09:30:00Z'),
  transcriptPath: 'C:\\datos\\Mage\\copias\\abc.md',
  transcriptOutsideCwd: true,
};

const user = (text: string): NeutralItem => ({ kind: 'user', text, atMs: null });
const agent = (text: string): NeutralItem => ({ kind: 'assistant', text, atMs: null });
const tool = (id: string, name: string, input: Record<string, unknown>, output: string, isError = false): NeutralItem => ({ kind: 'tool', id, name, input, output, isError, atMs: null });

// Turno n: pregunta, una lectura con salida grande y reconocible, y la respuesta.
function turn(n: number): NeutralItem[] {
  return [
    user(`Pregunta ${n}: revisa el fichero ${n}`),
    tool(`t${n}`, 'Read', { file_path: `src/f${n}.ts` }, `SALIDA-${n} `.repeat(200)),
    agent(`Respuesta ${n}. Detalle que no va en el resumen.`),
  ];
}

function conversationOf(items: readonly NeutralItem[]): NeutralConversation {
  return { cwd: 'C:\\proyecto', title: HEADER.title, items };
}

// Las referencias «líneas X–Y» del resumen, por número de turno.
function referencesOf(summary: string): Map<number, { start: number; end: number }> {
  const found = new Map<number, { start: number; end: number }>();
  for (const match of summary.matchAll(/^Turno (\d+) \(transcripción, líneas (\d+)–(\d+)\)$/gmu)) {
    found.set(Number(match[1]), { start: Number(match[2]), end: Number(match[3]) });
  }
  return found;
}

describe('buildLightCopy', () => {
  it('buildLightCopy_variosTurnos_cadaReferenciaApuntaASusLineasDeLaTranscripcion', () => {
    const items = [1, 2, 3, 4].flatMap(turn);

    const copy = buildLightCopy(conversationOf(items), HEADER);

    const lines = copy.transcript.split('\n');
    const refs = referencesOf(copy.summary);
    expect(copy.turns).toBe(4);
    expect([...refs.keys()]).toEqual([1, 2, 3, 4]);
    for (const [n, { start, end }] of refs) {
      expect(lines[start - 1]).toBe(`## Turno ${n}`);
      const body = lines.slice(start - 1, end).join('\n');
      expect(body).toContain(`Pregunta ${n}: revisa el fichero ${n}`);
      expect(body).toContain(`Respuesta ${n}.`);
      expect(lines[end - 1]!.length).toBeGreaterThan(0);
      expect(lines[end] === undefined || lines[end] === '').toBe(true);
    }
  });

  it('buildLightCopy_masTurnosQueLosCompletos_soloLosUltimosVanEnteros', () => {
    const items = [1, 2, 3, 4].flatMap(turn);

    const copy = buildLightCopy(conversationOf(items), HEADER);

    expect(LIGHT_COPY_FULL_TURNS).toBe(2);
    expect(copy.summary).not.toContain('SALIDA-1');
    expect(copy.summary).not.toContain('SALIDA-2');
    expect(copy.summary).toContain('SALIDA-3 '.repeat(200).trim());
    expect(copy.summary).toContain('SALIDA-4 '.repeat(200).trim());
    expect(copy.summary).toContain('Detalle que no va en el resumen.');
  });

  it('buildLightCopy_transcripcion_guardaLasSalidasIntegrasYSinRecortar', () => {
    const items = [1, 2, 3].flatMap(turn);

    const copy = buildLightCopy(conversationOf(items), HEADER);

    for (const n of [1, 2, 3]) expect(copy.transcript).toContain(`SALIDA-${n} `.repeat(200).trim());
    expect(copy.transcript).toContain('"file_path": "src/f1.ts"');
  });

  it('buildLightCopy_turno_resumeLoPedidoLaPrimeraFraseHerramientasYFicheros', () => {
    const items = [
      user('Mira los dos ficheros'),
      tool('a', 'Read', { file_path: 'src/a.ts' }, 'uno'),
      tool('b', 'Read', { file_path: 'src/b.ts' }, 'dos'),
      tool('c', 'Bash', { command: 'pnpm test' }, 'falla', true),
      tool('d', 'Read', { file_path: 'src/a.ts' }, 'uno otra vez'),
      agent('Primero miro.'),
      agent('Los dos compilan. El test de b falla por la fecha.'),
    ];

    const copy = buildLightCopy(conversationOf(items), HEADER);

    expect(copy.summary).toContain('- Usuario: Mira los dos ficheros');
    expect(copy.summary).toContain('- Agente: Los dos compilan.');
    expect(copy.summary).toContain('- Herramientas: Read ×3, Bash ×1 (1 con error)');
    expect(copy.summary).toContain('- Ficheros: src/a.ts, src/b.ts');
  });

  it('buildLightCopy_textosLargos_recortaLasLineasDelResumen', () => {
    const long = 'palabra '.repeat(200).trim();
    const items = [user(long), agent(long), ...[2, 3].flatMap(turn)];

    const copy = buildLightCopy(conversationOf(items), HEADER);

    const userLine = copy.summary.split('\n').find((line) => line.startsWith('- Usuario: palabra'))!;
    const agentLine = copy.summary.split('\n').find((line) => line.startsWith('- Agente: palabra'))!;
    expect(userLine.length).toBeLessThan(260);
    expect(userLine.endsWith('…')).toBe(true);
    expect(agentLine.length).toBeLessThan(260);
  });

  it('buildLightCopy_caracteresRaros_noRompenLasLineasNiLosBloques', () => {
    const weird = 'Línea uno\r\nlínea dos\rlínea tres\n## Turno 9\n```js\nconst x = 1;\n```\n😀 ñ \u0000 fin';
    const items = [
      user(weird),
      tool('w', 'Bash', { command: 'cat x' }, 'antes\n````\ndentro\n````\ndespués'),
      agent(weird),
      ...[2, 3].flatMap(turn),
    ];

    const copy = buildLightCopy(conversationOf(items), HEADER);

    const lines = copy.transcript.split('\n');
    expect(copy.transcript).not.toContain('\r');
    for (const [n, { start }] of referencesOf(copy.summary)) expect(lines[start - 1]).toBe(`## Turno ${n}`);
    // La valla que encierra la salida es más larga que cualquier racha de comillas de dentro.
    expect(copy.transcript).toContain('`````\nantes\n````\ndentro\n````\ndespués\n`````');
    expect(copy.transcript).toContain('😀 ñ \u0000 fin');
  });

  it('buildLightCopy_conversacionVacia_cabeceraSinTurnos', () => {
    const copy = buildLightCopy(conversationOf([]), HEADER);

    expect(copy.turns).toBe(0);
    expect(referencesOf(copy.summary).size).toBe(0);
    expect(copy.summary).toContain('0 turnos');
    expect(copy.transcript).toContain('Arreglar el login');
  });

  it('buildLightCopy_unSoloTurno_vaEnElResumenYEntero', () => {
    const copy = buildLightCopy(conversationOf(turn(1)), HEADER);

    expect(copy.turns).toBe(1);
    expect(referencesOf(copy.summary).has(1)).toBe(true);
    expect(copy.summary).toContain('SALIDA-1 '.repeat(200).trim());
    expect(copy.summary).toContain('1 turno;');
  });

  it('buildLightCopy_agenteAntesDelPrimerMensaje_esUnTurnoSinPregunta', () => {
    const items = [agent('Hola, estoy listo.'), ...turn(1)];

    const copy = buildLightCopy(conversationOf(items), HEADER);

    expect(copy.turns).toBe(2);
    expect(copy.summary).toContain('- Usuario: (sin mensaje)');
  });

  it('buildLightCopy_cabecera_llevaTituloProveedorCuentaFechaTurnosYRuta', () => {
    const copy = buildLightCopy(conversationOf([1, 2, 3].flatMap(turn)), HEADER);

    const head = copy.summary.split('## Resumen por turno')[0]!;
    expect(head).toContain('«Arreglar el login»');
    expect(head).toContain('Claude (cuenta «Trabajo»)');
    expect(head).toContain('2026-12-05 09:30 UTC');
    expect(head).toContain('3 turnos;');
    expect(head).toContain(HEADER.transcriptPath);
  });

  it('buildLightCopy_transcripcionFueraDeLaCarpeta_avisaDelModoDePermisos', () => {
    const outside = buildLightCopy(conversationOf(turn(1)), HEADER);
    const inside = buildLightCopy(conversationOf(turn(1)), { ...HEADER, transcriptOutsideCwd: false });

    expect(outside.summary).toContain('modo de permisos');
    expect(inside.summary).not.toContain('modo de permisos');
  });
});

describe('estimaciones', () => {
  it('estimateLightTokens_conversacionConSalidasGrandes_esMenorQueLaCompleta', () => {
    const conversation = conversationOf([1, 2, 3, 4, 5, 6].flatMap(turn));
    const copy = buildLightCopy(conversation, HEADER);

    const full = estimateFullTokens(conversation);
    const light = estimateLightTokens(copy);

    expect(full).toBeGreaterThan(0);
    expect(light).toBeGreaterThan(Math.ceil(LIGHT_COPY_ACK.length / 4));
    expect(light).toBeLessThan(full);
  });

  it('estimateFullTokens_conversacionVacia_esCero', () => {
    expect(estimateFullTokens(conversationOf([]))).toBe(0);
  });

  it('estimateFullTokens_cuatroCaracteresPorToken_cuentaTextosEntradasYSalidas', () => {
    const conversation = conversationOf([user('abcd'), tool('x', 'Read', { a: 1 }, '12345678')]);

    // 'abcd' (4) + 'Read' (4) + '{"a":1}' (7) + '12345678' (8) = 23 caracteres → 6 tokens.
    expect(estimateFullTokens(conversation)).toBe(6);
  });
});
