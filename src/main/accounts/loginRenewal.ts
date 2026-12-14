import type { AccountLoginState, RefreshLoginOutcome } from '@shared/accounts';
import type { LogLevel } from '@shared/debug';
import { describeErrorForAuthLog } from '../debug/authLog';
import type { RenewResult } from './tokenRefreshService';

// Único camino con el que Mage renueva la sesión de una cuenta de Claude por suscripción: al leerla caducada
// (detección) y con «Refrescar sesión» (botón). Renueva el refresh grant de `TokenRefreshService`, el mismo que usan
// el uso, la voz y los artifacts, con una sola renovación en vuelo por cuenta. El arranque de una sesión no pasa por
// aquí: lo renueva su CLI, y un segundo renovador a la vez gastaría un refresh token de un solo uso.
// Ver docs/arquitectura/cuentas.md#renovar-sesión

// Con el token a punto de caducar se renueva igual: saltarlo dejaría la cuenta caducada nada más soltar el botón.
export const REFRESH_SKIP_MARGIN_MS = 5 * 60 * 1000;
// Plazo entre dos renovaciones automáticas de la misma cuenta (la que falla por red se reintenta pasado este plazo).
export const AUTO_RETRY_MS = 5 * 60 * 1000;

export type RenewalTrigger = 'detected' | 'button';

export interface LoginRenewalDeps {
  // Estado del fichero de credenciales de la cuenta, leído en el momento.
  readonly readLoginState: (configDir: string) => AccountLoginState;
  readonly renew: (configDir: string) => Promise<RenewResult>;
  readonly now: () => number;
  readonly log: (level: LogLevel, message: string) => void;
  // Estado efectivo tras un intento: a `auth.log` y a todas las ventanas.
  readonly publish: (configDir: string, state: AccountLoginState) => void;
  readonly enabled: boolean;
}

const TRIGGER_LABEL: Readonly<Record<RenewalTrigger, string>> = { detected: 'caducada al leerla', button: 'botón Refrescar sesión' };
const RESULT_LABEL: Readonly<Record<RenewResult['kind'], string>> = {
  renewed: 'renovada',
  rejected: 'rechazada por el servidor',
  unavailable: 'sin conexión con el servidor',
  'no-refresh-token': 'sin refresh token',
};
const OUTCOME_OF_RESULT: Readonly<Record<RenewResult['kind'], RefreshLoginOutcome>> = { renewed: 'renewed', rejected: 'rejected', unavailable: 'unavailable', 'no-refresh-token': 'no-session' };
const SKIP_LABEL: Readonly<Partial<Record<RefreshLoginOutcome, string>>> = { fresh: 'saltada: vigente en disco', 'no-session': 'saltada: sin sesión en disco', off: 'saltada: renovación desactivada' };

// ¿Se salta la renovación sin tocar la red? PURO. null = hay que renovar.
export function decideRefreshSkip(state: AccountLoginState, now: number, enabled: boolean): RefreshLoginOutcome | null {
  if (state.loginStatus === 'logged_out') return 'no-session';
  if (state.loginStatus === 'logged_in' && expiresBeyondMargin(state.expiresAt, now)) return 'fresh';
  if (!enabled) return 'off';
  return null;
}

function expiresBeyondMargin(expiresAt: number | null, now: number): boolean {
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt - now > REFRESH_SKIP_MARGIN_MS;
}

export class LoginRenewal {
  // Huella del fichero cuyo refresh token rechazó el servidor (su `expiresAt`): mientras no cambie, la cuenta no tiene
  // sesión aunque el disco diga `expired`. Solo en memoria: un reinicio vuelve a intentarlo una vez.
  private readonly rejectedFingerprint = new Map<string, number | null>();
  private readonly lastAutoAttempt = new Map<string, number>();

  constructor(private readonly deps: LoginRenewalDeps) {}

  async refresh(configDir: string, trigger: RenewalTrigger): Promise<RefreshLoginOutcome> {
    if (typeof configDir !== 'string' || configDir.trim().length === 0) {
      throw new Error(`Cuenta inválida al renovar la sesión: ${JSON.stringify(configDir)}`);
    }
    const before = this.effectiveState(configDir, this.deps.readLoginState(configDir));
    const skip = decideRefreshSkip(before, this.deps.now(), this.deps.enabled);
    if (skip !== null) {
      this.logAttempt({ configDir, trigger, before, step: SKIP_LABEL[skip] ?? skip, after: before }, 'info');
      return skip;
    }
    const result = await this.deps.renew(configDir);
    const after = this.settle(configDir, result);
    this.logAttempt({ configDir, trigger, before, step: RESULT_LABEL[result.kind], after }, result.kind === 'renewed' ? 'info' : 'warn');
    this.deps.publish(configDir, after);
    return OUTCOME_OF_RESULT[result.kind];
  }

  // Estado efectivo de una cuenta leída del disco; si está caducada, lanza una renovación en segundo plano (como mucho
  // una cada `AUTO_RETRY_MS`). Una rechazada no se reintenta sola: su estado efectivo ya es `logged_out`.
  observe(configDir: string, disk: AccountLoginState): AccountLoginState {
    const effective = this.effectiveState(configDir, disk);
    if (this.shouldAutoRenew(configDir, effective)) this.startAutoRenewal(configDir);
    return effective;
  }

  private shouldAutoRenew(configDir: string, effective: AccountLoginState): boolean {
    if (!this.deps.enabled || effective.loginStatus !== 'expired') return false;
    const last = this.lastAutoAttempt.get(configDir);
    return last === undefined || this.deps.now() - last >= AUTO_RETRY_MS;
  }

  private startAutoRenewal(configDir: string): void {
    this.lastAutoAttempt.set(configDir, this.deps.now());
    void this.refresh(configDir, 'detected').catch((err: unknown) => {
      this.deps.log('warn', `No se pudo renovar la sesión de ${configDir}: ${describeErrorForAuthLog(err)}`);
    });
  }

  // Relee el disco tras el intento y apunta o borra la huella de rechazo. Solo se apunta sobre un fichero caducado:
  // si entretanto otra instalación dejó una sesión vigente, esa no es la rechazada.
  private settle(configDir: string, result: RenewResult): AccountLoginState {
    const disk = this.deps.readLoginState(configDir);
    if (result.kind === 'rejected' && disk.loginStatus === 'expired') this.rejectedFingerprint.set(configDir, disk.expiresAt);
    if (result.kind === 'renewed') this.rejectedFingerprint.delete(configDir);
    return this.effectiveState(configDir, disk);
  }

  private effectiveState(configDir: string, disk: AccountLoginState): AccountLoginState {
    if (!this.rejectedFingerprint.has(configDir)) return disk;
    if (this.rejectedFingerprint.get(configDir) === disk.expiresAt) return { loginStatus: 'logged_out', expiresAt: disk.expiresAt };
    this.rejectedFingerprint.delete(configDir);
    return disk;
  }

  private logAttempt(line: { readonly configDir: string; readonly trigger: RenewalTrigger; readonly before: AccountLoginState; readonly step: string; readonly after: AccountLoginState }, level: LogLevel): void {
    this.deps.log(level, `Renovar sesión de ${line.configDir} (${TRIGGER_LABEL[line.trigger]}): antes ${line.before.loginStatus}, ${line.step}, después ${line.after.loginStatus}`);
  }
}
