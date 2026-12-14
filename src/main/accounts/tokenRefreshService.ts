import type { LogLevel } from '@shared/debug';
import { describeErrorForAuthLog } from '../debug/authLog';
import { buildRefreshBody, toRefreshedOauth, tokenResponseSchema, TOKEN_URL, type ClaudeAiOauth } from './oauthFlow';

// Renovacion del accessToken de una cuenta (refresh grant de OAuth). La usan el panel de Uso, la voz y los artifacts
// al recibir un 401, y `LoginRenewal` al detectar una sesion caducada o al pulsar «Refrescar sesión».
//
// SEGURIDAD: ni el accessToken ni el refreshToken se loguean ni cruzan el IPC. `refresh` devuelve el accessToken
// nuevo, que solo consumen los clientes de main para su header Authorization; `renew` devuelve solo el resultado.
//
// Es un grant de OAuth ejecutado por Mage y una reescritura de credenciales, lo mismo que el login delega en el CLI.
// Se hace aqui porque el CLI no ofrece ningun comando barato que fuerce el refresco: `claude auth status` no lo
// hace (medido).

const HTTP_TIMEOUT_MS = 15_000;

// Respuestas con las que el servidor rechaza el refresh token (OAuth: invalid_grant / invalid_client). Cualquier
// otra (5xx, 429, 403) se trata como «no disponible» y se puede reintentar.
const REJECTED_STATUSES: ReadonlySet<number> = new Set([400, 401]);

export type RenewResult = { readonly kind: 'renewed' } | { readonly kind: 'rejected' } | { readonly kind: 'unavailable' } | { readonly kind: 'no-refresh-token' };

export interface TokenRefreshDeps {
  readonly fetch: typeof fetch;
  // Lee el bloque claudeAiOauth completo de <configDir>/.credentials.json, o null si no hay o no vale.
  readonly readOauthBlock: (configDir: string) => ClaudeAiOauth | null;
  // Escritura atomica del bloque renovado (la misma que usa el login).
  readonly writeOauthBlock: (configDir: string, oauth: ClaudeAiOauth) => void;
  readonly now: () => number;
  readonly log: (level: LogLevel, message: string) => void;
  // Tras escribir un bloque renovado: la interfaz debe enterarse sin esperar a la siguiente lectura.
  readonly onRenewed?: (configDir: string) => void;
}

interface Attempt {
  readonly result: RenewResult;
  readonly accessToken: string | null;
}

type TokenResponse = ReturnType<typeof tokenResponseSchema.parse>;
type PostOutcome = { readonly kind: 'ok'; readonly token: TokenResponse } | { readonly kind: 'rejected' } | { readonly kind: 'unavailable' };

export class TokenRefreshService {
  // Una renovacion en vuelo por cuenta, la pidan `refresh` o `renew`: dos grants contra el mismo refresh token
  // gastarian uno ya rotado (el servidor lo rota en cada renovacion).
  private readonly inFlight = new Map<string, Promise<Attempt>>();

  constructor(private readonly deps: TokenRefreshDeps) {}

  // Devuelve el accessToken nuevo, o null si no se pudo renovar (sin credenciales, red caida, o el
  // servidor rechaza el refresh token porque caduco tambien). Solo lanza con un configDir invalido.
  async refresh(configDir: string): Promise<string | null> {
    return (await this.attempt(configDir)).accessToken;
  }

  // Lo mismo que `refresh`, pero dice por que no se pudo. El resultado nunca lleva el token.
  async renew(configDir: string): Promise<RenewResult> {
    return (await this.attempt(configDir)).result;
  }

  private attempt(configDir: string): Promise<Attempt> {
    if (typeof configDir !== 'string' || configDir.trim().length === 0) {
      return Promise.reject(new Error(`configDir invalido para renovar la sesion: "${configDir}"`));
    }

    const running = this.inFlight.get(configDir);
    if (running !== undefined) return running;

    const attempt = this.runRefresh(configDir).finally(() => this.inFlight.delete(configDir));
    this.inFlight.set(configDir, attempt);
    return attempt;
  }

  private async runRefresh(configDir: string): Promise<Attempt> {
    const previous = this.deps.readOauthBlock(configDir);
    if (previous === null || previous.refreshToken.length === 0) {
      this.deps.log('warn', `No se puede renovar la sesion de ${configDir}: no hay refresh token en el fichero`);
      return failed('no-refresh-token');
    }

    const posted = await this.postRefresh(previous.refreshToken, configDir);
    if (posted.kind !== 'ok') return failed(posted.kind);

    const refreshed = toRefreshedOauth(posted.token, previous, this.deps.now());
    try {
      this.deps.writeOauthBlock(configDir, refreshed);
    } catch (err) {
      // El token nuevo es valido pero no se pudo persistir: no se devuelve, porque usarlo dejaria el
      // fichero con el viejo y el siguiente arranque volveria a fallar sin explicacion.
      this.deps.log('error', `Sesion renovada pero no se pudo escribir en ${configDir}: ${describeErrorForAuthLog(err)}`);
      return failed('unavailable');
    }
    this.deps.log('info', `Sesion renovada para ${configDir}`);
    this.deps.onRenewed?.(configDir);
    return { result: { kind: 'renewed' }, accessToken: refreshed.accessToken };
  }

  // POST del grant. 400/401 es rechazo del refresh token; red, otro !ok o esquema invalido, «no disponible».
  // El cuerpo de la respuesta NUNCA se incluye en la traza: llevaria credenciales.
  private async postRefresh(refreshToken: string, configDir: string): Promise<PostOutcome> {
    try {
      const response = await this.deps.fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(buildRefreshBody(refreshToken)),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!response.ok) {
        const kind = REJECTED_STATUSES.has(response.status) ? 'rejected' : 'unavailable';
        const meaning = kind === 'rejected' ? 'rechazado por el servidor' : 'no disponible';
        this.deps.log('warn', `El refresh de ${configDir} respondio ${response.status} ${response.statusText}: ${meaning}`);
        return { kind };
      }
      const parsed = tokenResponseSchema.safeParse(await response.json());
      if (!parsed.success) {
        this.deps.log('warn', `El refresh de ${configDir} devolvio una respuesta que no valida el esquema`);
        return { kind: 'unavailable' };
      }
      return { kind: 'ok', token: parsed.data };
    } catch (err) {
      this.deps.log('warn', `Fallo de red al renovar la sesion de ${configDir}: ${describeErrorForAuthLog(err)}`);
      return { kind: 'unavailable' };
    }
  }
}

function failed(kind: Exclude<RenewResult['kind'], 'renewed'>): Attempt {
  return { result: { kind }, accessToken: null };
}

