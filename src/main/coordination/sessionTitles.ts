import { CLAUDE_PROVIDER_ID } from '@shared/providers';
import type { EngineRequest } from '../engine/providerAdapter';
import type { EngineResponse } from './sessionCoordinator';

// Nombres de las conversaciones de Claude que decide main: renombrar una viva por el control `rename_session`
// (escribe `custom-title`, sin modelo). Todo lo de fuera (petición al motor, ids) entra por `deps`.

export const SESSION_TITLE_TIMEOUT_MS = 30_000;

export interface SessionTitlesDeps {
  readonly request: (sessionId: string, request: EngineRequest, timeoutMs: number) => Promise<EngineResponse>;
  // Proveedor de una sesión viva (lanza si no se sigue).
  readonly providerOf: (sessionId: string) => string;
  // Id de la conversación para el CLI (null si aún no se conoce: entonces vale el de la sesión).
  readonly nativeIdOf: (sessionId: string) => string | null;
}

export class SessionTitles {
  constructor(private readonly deps: SessionTitlesDeps) {}

  // Renombra la conversación viva por el control del CLI. Lanza con el motivo si el CLI lo rechaza.
  async rename(sessionId: string, title: string): Promise<void> {
    const provider = this.deps.providerOf(sessionId);
    if (provider !== CLAUDE_PROVIDER_ID) throw new Error(`Solo se renombra por el CLI una sesión de Claude (recibido: ${provider})`);
    const nativeSessionId = this.deps.nativeIdOf(sessionId) ?? sessionId;
    const response = await this.deps.request(sessionId, { kind: 'rename_session', title, nativeSessionId }, SESSION_TITLE_TIMEOUT_MS);
    if (!response.ok) throw new Error(`El CLI rechazó rename_session (${sessionId}): ${response.error ?? 'sin motivo'}`);
  }
}
