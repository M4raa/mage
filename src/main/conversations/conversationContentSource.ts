import { createReadStream } from 'node:fs';
import { adaptCodexLine } from '@shared/codexTranscript';
import type { ContentSearchTarget } from '@shared/conversationSearch';
import type { ContentSource, SearchableMessage } from './conversationContentIndex';
import { neutralFromLines } from './neutralReader';

// De dónde sale el texto buscable de cada CLI. Es el que el lateral ya sabe leer (las mismas líneas con forma de transcripción
// de Claude que usa la migración), quedándose solo con lo que dijeron el usuario y el modelo: ni las herramientas, ni el
// pensamiento, ni los envoltorios del sistema. La ruta de cada conversación la resuelve main por la cuenta y el id (nunca
// llega del renderer) y todo el acceso a disco llega inyectado.

export interface ContentSourceDeps {
  // null: el fichero ya no existe.
  readonly claudeFile: (target: ContentSearchTarget) => string | null;
  readonly codexRollout: (target: ContentSearchTarget) => string | null;
  readonly agyDb: (target: ContentSearchTarget) => string | null;
  readonly openLines: (path: string) => AsyncIterable<string>;
  readonly readRolloutText: (path: string) => string;
  readonly readAgyLines: (dbPath: string) => readonly unknown[];
}

// Las líneas de un fichero de texto, de una en una. Un error del disco (el fichero desapareció, lo bloquea otro proceso)
// llega a quien itera; `readline` no lo hace con el del flujo que lee.
export async function* fileLines(path: string): AsyncGenerator<string> {
  let carry = '';
  for await (const chunk of createReadStream(path, { encoding: 'utf8' })) {
    const parts = `${carry}${chunk as string}`.split('\n');
    carry = parts.pop() ?? '';
    yield* parts;
  }
  if (carry.length > 0) yield carry;
}

// Líneas que se convierten de una vez: una transcripción de decenas de MB no se tiene entera como objetos.
const LINES_PER_BATCH = 200;

function messagesOf(lines: readonly unknown[]): SearchableMessage[] {
  return neutralFromLines(lines, { cwd: '', title: '' }).items.flatMap((item): SearchableMessage[] =>
    item.kind === 'user' || item.kind === 'assistant' ? [{ role: item.kind, text: item.text }] : [],
  );
}

// Una línea en blanco o a medias (el CLI estaba escribiendo) no es conversación todavía: se salta y se sigue con el resto.
function parseJsonLine(line: string): unknown {
  if (line.trim().length === 0) return undefined;
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

async function claudeMessages(lines: AsyncIterable<string>): Promise<SearchableMessage[]> {
  const messages: SearchableMessage[] = [];
  let batch: unknown[] = [];
  for await (const line of lines) {
    const parsed = parseJsonLine(line);
    if (parsed !== undefined) batch.push(parsed);
    if (batch.length < LINES_PER_BATCH) continue;
    messages.push(...messagesOf(batch));
    batch = [];
  }
  messages.push(...messagesOf(batch));
  return messages;
}

function codexMessages(rollout: string): SearchableMessage[] {
  const lines = rollout.split('\n').map(parseJsonLine).filter((parsed) => parsed !== undefined).map(adaptCodexLine);
  return messagesOf(lines);
}

export function createContentSource(deps: ContentSourceDeps): ContentSource {
  return {
    readMessages: async (target) => {
      if (target.provider === 'codex') {
        const rollout = deps.codexRollout(target);
        return rollout === null ? null : codexMessages(deps.readRolloutText(rollout));
      }
      if (target.provider === 'agy') {
        const db = deps.agyDb(target);
        return db === null ? null : messagesOf(deps.readAgyLines(db));
      }
      const file = deps.claudeFile(target);
      return file === null ? null : claudeMessages(deps.openLines(file));
    },
  };
}
