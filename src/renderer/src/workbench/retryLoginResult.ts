import type { LoginStatus } from '@shared/accounts';

// Línea bajo los botones de sesión tras «Volver a comprobar». `checked` es el estado que dejó la última relectura (null
// si aún no se ha pulsado); solo vale mientras la cuenta siga en ese estado: una comprobación hecha con la sesión
// vigente no dice nada de la caducidad de después.
export function retryLoginResultKey(current: LoginStatus, checked: LoginStatus | null): 'accountsUsage.retryLoginNoSession' | 'accountsUsage.retryLoginStillExpired' | null {
  if (checked !== current) return null;
  if (current === 'logged_out') return 'accountsUsage.retryLoginNoSession';
  if (current === 'expired') return 'accountsUsage.retryLoginStillExpired';
  return null;
}
