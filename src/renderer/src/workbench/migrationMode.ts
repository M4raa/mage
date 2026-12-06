import type { MigrationMode } from '@shared/conversations';

// Por encima de este coste, migrar completa sale caro y la copia ligera viene marcada; el usuario puede cambiarlo.
export const LIGHT_DEFAULT_ABOVE_TOKENS = 500_000;

// Sin estimación (pendiente o fallida) se propone la completa: no hay cifra con la que justificar perder historial.
export function defaultMigrationMode(fullTokens: number | null): MigrationMode {
  return fullTokens !== null && fullTokens > LIGHT_DEFAULT_ABOVE_TOKENS ? 'light' : 'full';
}
