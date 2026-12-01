import { z } from 'zod';
import type { MageEvent } from '@shared/events';
import { CLAUDE_PROVIDER_ID, writesClaudeTranscript } from '@shared/providers';
import type { SessionLogFn } from '../engine/agentSession';
import type { EngineRequest } from '../engine/providerAdapter';
import type { EngineResponse } from './sessionCoordinator';

// Nombres de las conversaciones de Claude que decide main. Dos cosas:
//  - Título con sentido: tras el PRIMER turno de una conversación nueva sin nombre, main pide al CLI el control
//    `generate_session_title` (persist: guarda `ai-title`) con el primer mensaje, y anuncia el título a la pestaña.
//    Una vez por conversación: si falla, se anota y no se reintenta.
//  - Renombrar una viva: control `rename_session` (escribe `custom-title`). Un renombrado gana a un título en vuelo.
// Todo lo de fuera (petición al motor, anuncio, ids, log) entra por `deps`.

export const SESSION_TITLE_TIMEOUT_MS = 30_000;
export const TITLE_DESCRIPTION_MAX_CHARS = 2_000;

// Respuesta de `generate_session_title`, medida en 2.1.319: `{ title }`. Tolerante con lo que añada el CLI.
const GENERATED_TITLE_SCHEMA = z.object({ title: z.string() }).passthrough();

export interface SessionTitlesDeps {
  readonly request: (sessionId: string, request: EngineRequest, timeoutMs: number) => Promise<EngineResponse>;
  readonly announce: (sessionId: string, event: MageEvent) => void;
  // Proveedor de una sesión viva (lanza si no se sigue).
  readonly providerOf: (sessionId: string) => string;
  // Id de la conversación para el CLI (null si aún no se conoce: entonces vale el de la sesión).
  readonly nativeIdOf: (sessionId: string) => string | null;
  readonly log: SessionLogFn;
}

// Lo que importa del arranque para saber si la conversación es nueva y sin nombre.
export interface TitleLaunch {
  readonly provider: string;
  readonly resumeSessionId?: string;
  readonly forkFrom?: unknown;
  readonly title?: string;
}

// `waiting`: esperando el primer turno (con el primer mensaje enviado, si ya salió); `requested`: título en vuelo.
type Candidate = { phase: 'waiting'; description: string | null } | { phase: 'requested' };

export class SessionTitles {
  private readonly candidates = new Map<string, Candidate>();

  constructor(private readonly deps: SessionTitlesDeps) {}

  // Una sesión recién creada: solo una conversación de Claude NUEVA y sin nombre espera su título.
  register(sessionId: string, launch: TitleLaunch): void {
    const isNew = (launch.resumeSessionId ?? '').length === 0 && launch.forkFrom === undefined;
    if (launch.provider !== CLAUDE_PROVIDER_ID || !isNew || launch.title !== undefined) return;
    this.candidates.set(sessionId, { phase: 'waiting', description: null });
  }

  // Un envío a la sesión: el primero (hasta su turno) es la descripción.
  onSend(sessionId: string, text: string): void {
    const candidate = this.candidates.get(sessionId);
    if (candidate?.phase !== 'waiting' || candidate.description !== null || text.trim().length === 0) return;
    candidate.description = text.slice(0, TITLE_DESCRIPTION_MAX_CHARS);
  }

  onEvent(sessionId: string, event: MageEvent): void {
    // `/clear` abre otra conversación con otro id: la de antes ya no espera nada.
    if (event.kind === 'conversation_reset') this.forget(sessionId);
    if (event.kind !== 'result') return;
    const candidate = this.candidates.get(sessionId);
    if (candidate?.phase !== 'waiting') return;
    // Un comando local (0 turnos) no es el primer turno: su texto no describe la conversación.
    if (event.result.numTurns === 0 || candidate.description === null) {
      candidate.description = null;
      return;
    }
    this.candidates.set(sessionId, { phase: 'requested' });
    void this.generate(sessionId, candidate.description);
  }

  // Renombra la conversación viva por el control del motor: el CLI de Claude y el runtime propio, que escriben la
  // misma transcripción. Lanza con el motivo si el motor lo rechaza.
  async rename(sessionId: string, title: string): Promise<void> {
    const provider = this.deps.providerOf(sessionId);
    if (!writesClaudeTranscript(provider)) throw new Error(`Solo se renombra por el motor una sesión que escribe la transcripción de Claude (recibido: ${provider})`);
    this.candidates.delete(sessionId);
    const nativeSessionId = this.deps.nativeIdOf(sessionId) ?? sessionId;
    const response = await this.deps.request(sessionId, { kind: 'rename_session', title, nativeSessionId }, SESSION_TITLE_TIMEOUT_MS);
    if (!response.ok) throw new Error(`El CLI rechazó rename_session (${sessionId}): ${response.error ?? 'sin motivo'}`);
  }

  forget(sessionId: string): void {
    this.candidates.delete(sessionId);
  }

  private async generate(sessionId: string, description: string): Promise<void> {
    let title: string;
    try {
      title = titleOf(await this.deps.request(sessionId, { kind: 'generate_session_title', description }, SESSION_TITLE_TIMEOUT_MS));
    } catch (err) {
      this.candidates.delete(sessionId);
      this.deps.log('warn', 'No se pudo generar el título de la conversación', { sessionId, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    // Solo si sigue en vuelo: un renombrado, un `/clear` o el cierre lo dejan sin sentido.
    if (this.candidates.get(sessionId)?.phase !== 'requested') return;
    this.candidates.delete(sessionId);
    this.deps.announce(sessionId, { kind: 'session_title', title });
  }
}

// El título de la respuesta; lanza con lo recibido si no lo hay.
function titleOf(response: EngineResponse): string {
  if (!response.ok) throw new Error(`generate_session_title rechazado: ${response.error ?? 'sin motivo'}`);
  const parsed = GENERATED_TITLE_SCHEMA.safeParse(response.result);
  const title = parsed.success ? parsed.data.title.trim() : '';
  if (title.length === 0) throw new Error(`generate_session_title sin título: ${JSON.stringify(response.result)}`);
  return title;
}
