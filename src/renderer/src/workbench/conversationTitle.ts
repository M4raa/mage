import type { TranscriptEntry } from '@shared/transcripts';
import type { Translate } from '@shared/i18n/translator';
import { isPlaceholderTitle } from '@shared/conversationTitle';
import { classifySystemWrapper } from '@shared/systemWrappers';
import { t } from '../i18n/uiLanguage';
import { quoteTitleSource } from './quotedMessage';

// Título de una conversación: las pestañas nuevas arrancan SIN título elegido ('') y se auto-titulan con el primer
// prompt del usuario. Módulo PURO (sin DOM ni store).

// Longitud maxima del titulo derivado; mas largo se recorta con puntos suspensivos.
const MAX_TITLE_LENGTH = 60;

// Deriva un titulo a partir del primer prompt: primera linea no vacia, recortada. Un texto vacio
// (o solo espacios/saltos) devuelve '' (sin titulo: se pinta con `tabs.untitled`, ver `displayTitle`).
export function deriveTitleFromPrompt(text: string): string {
  // Una ejecución de tarea programada empieza por `<scheduled-task name="…">`: su título es el nombre de la tarea.
  const wrapper = classifySystemWrapper(text);
  // La respuesta de una subsesión no es un prompt: sin título, antes que la etiqueta del envoltorio.
  if (wrapper.kind === 'mage-session-result') return '';
  const source = wrapper.kind === 'scheduled-task' && wrapper.name.length > 0 ? wrapper.name : quoteTitleSource(text);
  const firstLine = source.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0) ?? '';
  if (firstLine.length === 0) return '';
  if (firstLine.length <= MAX_TITLE_LENGTH) return firstLine;
  return `${firstLine.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

// Lo que se PINTA de un título: el vacío y los marcadores antiguos salen como `tabs.untitled`.
export function displayTitle(title: string, translate: Translate = t): string {
  return isPlaceholderTitle(title) ? translate('tabs.untitled') : title;
}

// ¿Es un comando «/» tecleado (`/rename x`, `/context`)? No titula la pestaña y se pinta como chip. El nombre no
// admite otra `/`, así que una ruta (`/src/app.ts falla`) sigue siendo un prompt.
const SLASH_COMMAND_TEXT = /^\/[A-Za-z][\w:.-]*(?:\s|$)/;

export function isSlashCommandText(text: string): boolean {
  return SLASH_COMMAND_TEXT.test(text.trim());
}

// Nombre que dejó un `/rename`. Manda su salida, medida en el CLI 2.1.284 («Session renamed to: X»), porque es lo que
// el CLI aplicó de verdad (y lo único que hay sin argumentos, cuando lo genera él). Los argumentos solo cuentan si no
// hubo salida: una salida que no es esa (un error) no renombra.
const RENAMED_TO = /^Session renamed to: (.+)$/m;

export function renamedTitleFrom(output: { readonly args: string; readonly text: string }): string | null {
  const fromText = RENAMED_TO.exec(output.text)?.[1]?.trim() ?? '';
  if (fromText.length > 0) return fromText;
  const args = output.args.trim();
  return output.text.trim().length === 0 && args.length > 0 ? args : null;
}

// Nombre de un `/rename <nombre>` TECLEADO: la pestaña lo toma al instante y el CLI lo recibe por el `/rename`
// silencioso de siempre. null si no es un `/rename` con nombre en una sola línea (`/rename` a secas sigue yendo
// al CLI, que genera uno).
export function typedRenameTitle(text: string): string | null {
  const match = /^\/rename[ \t]+(\S[^\n]*)$/.exec(text.trim());
  return match?.[1]?.trim() ?? null;
}

// El nombre que la conversacion tiene en el CLI: el ULTIMO `custom-title` (el que le dio el usuario, en Mage o en el
// CLI) y, sin ninguno, el ULTIMO `ai-title` (el que genero el CLI). Es la misma preferencia que la lista. El CLI
// re-añade las lineas y la que vale es la ultima, asi que se recorre hacia atras. null si no hay ninguna.
export function latestCliTitle(entries: readonly TranscriptEntry[]): string | null {
  return latestTitleField(entries, 'custom-title', 'customTitle') ?? latestTitleField(entries, 'ai-title', 'aiTitle');
}

function latestTitleField(entries: readonly TranscriptEntry[], kind: string, field: string): string | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry === undefined || entry.kind !== kind) continue;
    const title = stringField(entry.raw, field);
    if (title.length > 0) return title;
  }
  return null;
}

function stringField(raw: unknown, field: string): string {
  if (typeof raw !== 'object' || raw === null) return '';
  const value = (raw as Record<string, unknown>)[field];
  return typeof value === 'string' ? value.trim() : '';
}
