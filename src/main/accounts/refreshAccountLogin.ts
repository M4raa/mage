import type { LoginStatus } from '@shared/accounts';
import type { LogLevel } from '@shared/debug';
import type { ProviderModel } from '@shared/providers';

// «Refrescar sesión» de una cuenta de Claude por suscripción: quien renueva el token es su CLI, al arrancar el sondeo
// de modelos. Antes se relee el disco: si otra instalación ya dejó una sesión vigente, no hace falta lanzar el CLI.
// Cada intento deja una línea en `auth.log` con el estado antes y después.

export interface LoginDiskState {
  readonly status: LoginStatus;
  // Caducidad (epoch ms) del token según el fichero; null si falta.
  readonly expiresAt: number | null;
}

export interface RefreshAccountLoginDeps {
  // Estado del login según el fichero de credenciales de la cuenta, leído en el momento.
  readonly readLoginState: (configDir: string) => LoginDiskState;
  readonly now: () => number;
  // Sondeo de modelos del CLI: null si no respondió; lanza si no se pudo ni lanzar.
  readonly probeModels: (configDir: string) => Promise<readonly ProviderModel[] | null>;
  readonly log: (level: LogLevel, message: string) => void;
}

// Margen con el que una sesión cuenta como vigente para saltarse el CLI: con el token a punto de caducar, el CLI lo
// renovaría de todos modos, y saltarlo dejaría la cuenta caducada nada más soltar el botón.
export const REFRESH_SKIP_MARGIN_MS = 5 * 60 * 1000;
const SKIP_MARGIN_MINUTES = REFRESH_SKIP_MARGIN_MS / 60_000;

// Devuelve los modelos del sondeo (para la caché), o null si no hubo sondeo o no respondió. Un fallo del sondeo se
// anota y se relanza: le llega al renderer como antes.
export async function refreshAccountLogin(deps: RefreshAccountLoginDeps, configDir: string): Promise<readonly ProviderModel[] | null> {
  const state = deps.readLoginState(configDir);
  const verdict = judgeDiskSession(state, deps.now());
  const before = verdict.reason === null ? state.status : `${state.status} (${verdict.reason})`;
  const line = (step: string): string => `Refrescar sesión de ${configDir}: antes ${before}, ${step}, después ${statusAfter(deps, configDir)}`;
  if (verdict.fresh) {
    deps.log('info', line('saltado: vigente en disco'));
    return null;
  }
  let models: readonly ProviderModel[] | null;
  try {
    models = await deps.probeModels(configDir);
  } catch (err) {
    deps.log('warn', line(`sondeo fallido: ${errorText(err)}`));
    throw err;
  }
  if (models === null) deps.log('warn', line('sondeo fallido: el CLI no respondió'));
  else deps.log('info', line(`sondeo con ${models.length} modelos`));
  return models;
}

// ¿Vale la sesión del disco para no lanzar el CLI? Solo con `logged_in` y una caducidad legible y más allá del margen.
// `reason` explica en el log por qué NO se salta una sesión que el disco da por vigente (sin la fecha cruda).
function judgeDiskSession(state: LoginDiskState, now: number): { readonly fresh: boolean; readonly reason: string | null } {
  if (state.status !== 'logged_in') return { fresh: false, reason: null };
  const { expiresAt } = state;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return { fresh: false, reason: 'sin caducidad legible' };
  if (expiresAt - now <= REFRESH_SKIP_MARGIN_MS) return { fresh: false, reason: `caduca en menos de ${SKIP_MARGIN_MINUTES} min` };
  return { fresh: true, reason: null };
}

// Estado tras el intento. Si ya no se puede leer (la cuenta se borró entretanto), la línea lo dice en vez de tapar el
// resultado del sondeo con ese error.
function statusAfter(deps: RefreshAccountLoginDeps, configDir: string): string {
  try {
    return deps.readLoginState(configDir).status;
  } catch (err) {
    return `ilegible (${errorText(err)})`;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
