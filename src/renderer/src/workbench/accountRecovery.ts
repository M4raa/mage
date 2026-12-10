import type { Account } from './types';

// ¿Hay que avisar de que la cuenta no tiene sesión? Solo sin sesión, de cualquier proveedor: con el token de acceso
// caducado no, porque main la renueva sola al leerla (y una rechazada por el servidor ya llega como `logged_out`).
// PURO: testable sin React.
export function accountNeedsLogin(account: Pick<Account, 'loginStatus'>): boolean {
  return account.loginStatus === 'logged_out';
}
