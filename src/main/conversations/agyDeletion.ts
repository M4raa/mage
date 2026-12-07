import { localized, UserFacingError } from '@shared/i18n/localizedText';

export interface AgyDeletionDeps {
  // `AgyHistoryService.findDb`: busca primero en el perfil y después en los ajenos.
  readonly findDb: (profileDir: string, sessionId: string, externalDirs: readonly string[]) => string | null;
  // `agy conversations clean` con el perfil de la cuenta como casa; lanza si agy falla.
  readonly clean: (profileDir: string, sessionId: string) => Promise<void>;
}

// Las banderas van antes del id (agy lee sus banderas hasta el primer argumento sin guion).
export function agyConversationCleanArgs(sessionId: string): readonly string[] {
  return ['conversations', 'clean', '--yes', sessionId];
}

// Borra una conversación de agy con el propio agy: el formato (la base, su resumen y los subagentes) es suyo. Solo se
// borra del perfil de la cuenta; la del perfil real del usuario se lee y se enseña, pero Mage no la borra. Que ya no
// exista es éxito, como al borrar una de Claude.
export async function deleteAgyConversation(deps: AgyDeletionDeps, profileDir: string, externalDirs: readonly string[], sessionId: string): Promise<void> {
  if (sessionId.startsWith('-')) throw new Error(`sessionId de agy no valido (parece una bandera): ${JSON.stringify(sessionId)}`);
  if (deps.findDb(profileDir, sessionId, []) === null) {
    const foreign = deps.findDb(profileDir, sessionId, externalDirs);
    if (foreign !== null) throw new UserFacingError(localized('errors.conversations.agyForeignProfile', { sessionId, path: foreign }));
    return;
  }
  await deps.clean(profileDir, sessionId);
  if (deps.findDb(profileDir, sessionId, []) !== null) throw new Error(`agy no borro la conversacion ${sessionId} del perfil ${profileDir}`);
}
