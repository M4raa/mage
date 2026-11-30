import type { LoginStatus } from '@shared/accounts';
import type { LogLevel } from '@shared/debug';
import type { ProviderModel } from '@shared/providers';

// «Refrescar sesión» de una cuenta de Claude por suscripción: quien renueva el token es su CLI, al arrancar el sondeo
// de modelos. Antes se relee el disco: si otra instalación ya dejó una sesión vigente, no hace falta lanzar el CLI.
// Cada intento deja una línea en `auth.log` con el estado antes y después.

export interface RefreshAccountLoginDeps {
  // Estado del login según el fichero de credenciales de la cuenta, leído en el momento.
  readonly readLoginStatus: (configDir: string) => LoginStatus;
  // Sondeo de modelos del CLI: null si no respondió; lanza si no se pudo ni lanzar.
  readonly probeModels: (configDir: string) => Promise<readonly ProviderModel[] | null>;
  readonly log: (level: LogLevel, message: string) => void;
}

// Devuelve los modelos del sondeo (para la caché), o null si no hubo sondeo o no respondió. Un fallo del sondeo se
// anota y se relanza: le llega al renderer como antes.
export async function refreshAccountLogin(deps: RefreshAccountLoginDeps, configDir: string): Promise<readonly ProviderModel[] | null> {
  const before = deps.readLoginStatus(configDir);
  const line = (step: string): string => `Refrescar sesión de ${configDir}: antes ${before}, ${step}, después ${statusAfter(deps, configDir)}`;
  if (before === 'logged_in') {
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

// Estado tras el intento. Si ya no se puede leer (la cuenta se borró entretanto), la línea lo dice en vez de tapar el
// resultado del sondeo con ese error.
function statusAfter(deps: RefreshAccountLoginDeps, configDir: string): string {
  try {
    return deps.readLoginStatus(configDir);
  } catch (err) {
    return `ilegible (${errorText(err)})`;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
