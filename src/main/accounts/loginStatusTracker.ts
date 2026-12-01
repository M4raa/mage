import type { LoginStatus } from '@shared/accounts';

// Recuerda el último estado de login visto por cuenta y describe solo los CAMBIOS, para que `auth.log` diga cuándo
// pasó una cuenta de vigente a caducada (o a sin sesión) sin una línea por cada relectura. Puro: sin disco ni reloj.

const MS_PER_MINUTE = 60_000;
const UNSEEN = 'sin leer';

export class LoginStatusTracker {
  private readonly last = new Map<string, LoginStatus>();

  // Línea a escribir si el estado de `dir` cambió (la primera observación también cuenta), o null si sigue igual.
  observe(dir: string, status: LoginStatus, expiresAt: number | null, nowMs: number): string | null {
    const previous = this.last.get(dir);
    if (previous === status) return null;
    this.last.set(dir, status);
    return `Login de ${dir}: ${previous ?? UNSEEN} → ${status} (${describeExpiry(expiresAt, nowMs)})`;
  }
}

function describeExpiry(expiresAt: number | null, nowMs: number): string {
  if (expiresAt === null) return 'sin caducidad';
  const minutes = Math.round((expiresAt - nowMs) / MS_PER_MINUTE);
  return minutes >= 0 ? `caduca en ${minutes} min` : `caducó hace ${-minutes} min`;
}
