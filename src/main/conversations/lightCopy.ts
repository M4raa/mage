import type { NeutralConversation, NeutralItem, NeutralToolItem } from '@shared/neutralConversation';
import { CHARS_PER_TOKEN, estimateTokens } from '../runtime/contextBudget';

// Copia ligera de una conversación: en vez de mandar la conversación entera al destino, se le manda un resumen
// ESTRUCTURAL (sin modelo, determinista) con los últimos turnos completos, y la conversación entera queda en una
// transcripción Markdown a la que el resumen remite por líneas. Lo recibe el MODELO: no se traduce.
// ver docs/arquitectura/conversaciones.md#copia-ligera

// Turnos del final que van completos en el resumen: el contexto inmediato con el que el agente sigue.
export const LIGHT_COPY_FULL_TURNS = 2;
// Respuesta con la que se cierra el primer mensaje de la copia: los CLI reanudan una conversación que alterna usuario y
// agente (medido así en sus escritores), no una que termina en un mensaje del usuario.
export const LIGHT_COPY_ACK = 'Entendido: tengo el resumen y la ruta de la transcripción completa. Sigo desde aquí.';

const SUMMARY_LINE_MAX_CHARS = 200;
const FILES_PER_TURN_MAX = 8;
const MIN_FENCE = 3;
// Claves de la entrada de una herramienta que nombran un fichero (Claude, Codex y el runtime propio).
const FILE_INPUT_KEYS = ['file_path', 'path', 'notebook_path', 'filePath'] as const;

export interface LightCopyHeader {
  readonly title: string;
  readonly sourceProvider: string;
  readonly sourceAccount: string;
  readonly copiedAtMs: number;
  readonly transcriptPath: string;
  // La transcripción cae fuera de la carpeta de trabajo de la conversación: según su modo de permisos, el agente
  // puede no poder leerla.
  readonly transcriptOutsideCwd: boolean;
}

export interface LightCopyDocuments {
  readonly transcript: string;
  readonly summary: string;
  readonly turns: number;
}

interface Turn {
  readonly number: number;
  readonly user: string | null;
  readonly items: readonly NeutralItem[];
}

interface RenderedTurn {
  readonly turn: Turn;
  readonly lines: readonly string[];
  readonly start: number;
  readonly end: number;
}

export function buildLightCopy(conversation: NeutralConversation, header: LightCopyHeader): LightCopyDocuments {
  const turns = splitTurns(conversation.items);
  const transcriptLines = transcriptHead(header, turns.length);
  const rendered: RenderedTurn[] = [];
  for (const turn of turns) {
    const lines = renderTurn(turn);
    transcriptLines.push('');
    rendered.push({ turn, lines, start: transcriptLines.length + 1, end: transcriptLines.length + lines.length });
    transcriptLines.push(...lines);
  }
  return { transcript: transcriptLines.join('\n') + '\n', summary: summaryText(header, rendered), turns: turns.length };
}

// Lo que costaría mandar la conversación entera (la migración completa): textos, entradas y salidas, a caracteres por token.
export function estimateFullTokens(conversation: NeutralConversation): number {
  let chars = 0;
  for (const item of conversation.items) {
    chars += item.kind === 'tool' ? item.name.length + JSON.stringify(item.input).length + item.output.length : item.text.length;
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

export function estimateLightTokens(documents: LightCopyDocuments): number {
  return estimateTokens(documents.summary) + estimateTokens(LIGHT_COPY_ACK);
}

// Un turno empieza en cada mensaje del usuario; lo que el agente diga antes del primero es un turno sin pregunta.
function splitTurns(items: readonly NeutralItem[]): Turn[] {
  const turns: { user: string | null; items: NeutralItem[] }[] = [];
  for (const item of items) {
    const current = turns.at(-1);
    if (item.kind === 'user' || current === undefined) turns.push({ user: item.kind === 'user' ? item.text : null, items: [] });
    turns.at(-1)!.items.push(item);
  }
  return turns.map((turn, index) => ({ number: index + 1, ...turn }));
}

function transcriptHead(header: LightCopyHeader, turns: number): string[] {
  return [`# Transcripción: «${oneLine(header.title)}»`, '', `${originLine(header)} ${turnCount(turns)}.`];
}

function originLine(header: LightCopyHeader): string {
  return `Conversación original con ${header.sourceProvider} (cuenta «${oneLine(header.sourceAccount)}»), copiada el ${utcStamp(header.copiedAtMs)};`;
}

function turnCount(turns: number): string {
  return turns === 1 ? '1 turno' : `${turns} turnos`;
}

function utcStamp(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

// Las líneas de un turno, tal cual van en la transcripción (y en el resumen, los últimos completos).
function renderTurn(turn: Turn): string[] {
  const lines = [`## Turno ${turn.number}`];
  for (const item of turn.items) {
    lines.push('', ...renderItem(item));
  }
  return lines;
}

function renderItem(item: NeutralItem): string[] {
  if (item.kind === 'tool') return renderTool(item);
  return [item.kind === 'user' ? '### Usuario' : '### Agente', '', ...textLines(item.text)];
}

function renderTool(item: NeutralToolItem): string[] {
  const title = `### Herramienta ${item.name}${item.isError ? ' (con error)' : ''}`;
  return [title, '', 'Entrada:', '', ...fenced(JSON.stringify(item.input, null, 2), 'json'), '', 'Salida:', '', ...fenced(item.output, '')];
}

// Un bloque que no se puede cerrar desde dentro: la valla es más larga que cualquier racha de comillas del contenido.
function fenced(text: string, language: string): string[] {
  const longestRun = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(Math.max(MIN_FENCE, longestRun + 1));
  return [`${fence}${language}`, ...textLines(text), fence];
}

// Un solo separador de línea (`\n`), para que el número de línea sea el mismo en cualquier lector.
function textLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clip(text: string): string {
  const line = oneLine(text);
  return line.length <= SUMMARY_LINE_MAX_CHARS ? line : `${line.slice(0, SUMMARY_LINE_MAX_CHARS)}…`;
}

function summaryText(header: LightCopyHeader, rendered: readonly RenderedTurn[]): string {
  const full = rendered.slice(-LIGHT_COPY_FULL_TURNS);
  const sections = [
    summaryHead(header, rendered.length, full.length),
    ['## Resumen por turno', ...rendered.flatMap((entry) => ['', ...turnDigest(entry)])].join('\n'),
  ];
  if (full.length > 0) sections.push([`## Últimos turnos, completos`, ...full.flatMap((entry) => ['', ...entry.lines])].join('\n'));
  return sections.join('\n\n') + '\n';
}

function summaryHead(header: LightCopyHeader, turns: number, fullTurns: number): string {
  const lines = [
    `# Copia ligera de «${oneLine(header.title)}»`,
    '',
    `Esta conversación continúa otra. ${originLine(header)} ${turnCount(turns)}; los ${fullTurns} últimos van completos al final.`,
    'No tienes la conversación entera: aquí va un resumen por turno. La transcripción completa (usuario, agente y herramientas con sus salidas íntegras) está en:',
    header.transcriptPath,
    'Cada turno del resumen dice en qué líneas de ese fichero está. Cuando necesites un detalle, lee esas líneas con tus herramientas de ficheros en vez de suponerlo.',
  ];
  if (header.transcriptOutsideCwd) {
    lines.push('Ese fichero está fuera de la carpeta de trabajo de esta conversación. Si tu modo de permisos no te deja leerlo, dilo y propón al usuario copiarlo a la carpeta de la conversación.');
  }
  return lines.join('\n');
}

function turnDigest({ turn, start, end }: RenderedTurn): string[] {
  const tools = turn.items.filter((item): item is NeutralToolItem => item.kind === 'tool');
  const lines = [
    `Turno ${turn.number} (transcripción, líneas ${start}–${end})`,
    `- Usuario: ${turn.user === null ? '(sin mensaje)' : clip(turn.user)}`,
    `- Agente: ${agentEssence(turn.items)}`,
  ];
  if (tools.length > 0) lines.push(`- Herramientas: ${toolCounts(tools)}`);
  const files = filesOf(tools);
  if (files.length > 0) lines.push(`- Ficheros: ${files}`);
  return lines;
}

// Lo esencial de lo que respondió: la primera frase de su último texto del turno (la conclusión, no el «voy a mirar»).
function agentEssence(items: readonly NeutralItem[]): string {
  const last = items.findLast((item) => item.kind === 'assistant');
  if (last === undefined || last.kind !== 'assistant') return '(sin texto)';
  const text = oneLine(last.text);
  const sentence = /^.*?[.!?](?=\s|$)/u.exec(text)?.[0] ?? text;
  return clip(sentence);
}

function toolCounts(tools: readonly NeutralToolItem[]): string {
  const counts = new Map<string, number>();
  for (const tool of tools) counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
  const errors = tools.filter((tool) => tool.isError).length;
  const listed = [...counts].map(([name, count]) => `${name} ×${count}`).join(', ');
  return errors === 0 ? listed : `${listed} (${errors} con error)`;
}

function filesOf(tools: readonly NeutralToolItem[]): string {
  const files = new Set<string>();
  for (const tool of tools) {
    for (const key of FILE_INPUT_KEYS) {
      const value = tool.input[key];
      if (typeof value === 'string' && value.length > 0) files.add(value);
    }
  }
  const listed = [...files];
  const shown = listed.slice(0, FILES_PER_TURN_MAX).join(', ');
  return listed.length > FILES_PER_TURN_MAX ? `${shown} y ${listed.length - FILES_PER_TURN_MAX} más` : shown;
}
