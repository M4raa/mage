import { EXISTS_DIRS_MAX } from '@shared/ipc';
import { describeError } from './describeError';
import { notify } from './notificationStore';
import { t } from '../i18n/uiLanguage';

export type ExistsDirs = (paths: readonly string[]) => Promise<readonly boolean[]>;

// ¿Se abre la conversación en la carpeta pedida (la de un proyecto)? Si ya no existe, avisa de que se abre en una
// temporal y dice que no. Si la comprobación falla, dice que sí: un fallo de IPC no impide crear la conversación.
export async function usableConversationFolder(cwd: string, existsDirs: ExistsDirs): Promise<boolean> {
  try {
    const [exists] = await existsDirs([cwd]);
    if (exists !== false) return true;
  } catch (err) {
    console.warn('No se pudo comprobar la carpeta de la conversación; se usa tal cual:', describeError(err));
    return true;
  }
  notify({ level: 'info', title: t('notifications.newConversation.folderMissing', { folder: cwd }), source: 'conversation' });
  return false;
}

// ¿Existe cada carpeta? Pregunta a main en trozos de su tope (`EXISTS_DIRS_MAX`), sin repetir rutas, y devuelve la
// respuesta por ruta (una ruta sin respuesta no entra en el mapa). Si falla un trozo, lanza con su error: quien llama
// decide qué enseñar sin la respuesta.
export async function existingDirs(paths: readonly string[], existsDirs: ExistsDirs): Promise<Map<string, boolean>> {
  const unique = [...new Set(paths)];
  const chunks: string[][] = [];
  for (let start = 0; start < unique.length; start += EXISTS_DIRS_MAX) chunks.push(unique.slice(start, start + EXISTS_DIRS_MAX));
  const answers = await Promise.all(chunks.map((chunk) => existsDirs(chunk)));
  const exists = new Map<string, boolean>();
  chunks.forEach((chunk, i) => chunk.forEach((path, j) => {
    const answer = answers[i]?.[j];
    if (typeof answer === 'boolean') exists.set(path, answer);
  }));
  return exists;
}
