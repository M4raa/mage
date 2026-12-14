import { ACCOUNT_FOLDER_NAME_MAX, type AccountLayoutItem } from '@shared/settings';
import type { DropZone } from './dragGeometry';
import { resolveDropBeforeId } from './panels/panelLayoutOps';

// Orden y carpetas de la barra de cuentas (`AppSettings.accountLayout`). Puro: sin React ni store. Un elemento se nombra
// por su clave: `a:<accountId>` para una cuenta suelta y `f:<folderId>` para una carpeta. Toda operación devuelve un
// layout nuevo y normalizado: cada cuenta en un solo sitio (el primero) y sin carpetas vacías. Ver
// docs/arquitectura/cuentas.md#orden-de-la-barra-de-cuentas.

export type AccountLayout = readonly AccountLayoutItem[];

interface LayoutAccount {
  readonly id: string;
}

// Lo que se pinta: cuentas sueltas y carpetas con sus cuentas visibles.
export type HomeItem<A extends LayoutAccount> =
  | { readonly kind: 'account'; readonly account: A }
  | { readonly kind: 'folder'; readonly folderId: string; readonly name: string; readonly accounts: readonly A[] };

const ACCOUNT_KEY_PREFIX = 'a:';
const FOLDER_KEY_PREFIX = 'f:';

export const accountKey = (accountId: string): string => `${ACCOUNT_KEY_PREFIX}${accountId}`;
export const folderKey = (folderId: string): string => `${FOLDER_KEY_PREFIX}${folderId}`;

export function layoutItemKey(item: AccountLayoutItem): string {
  return item.kind === 'account' ? accountKey(item.accountId) : folderKey(item.folderId);
}

export function homeItemKey<A extends LayoutAccount>(item: HomeItem<A>): string {
  return item.kind === 'account' ? accountKey(item.account.id) : folderKey(item.folderId);
}

// Un id que no es de ninguna cuenta conocida se ignora sin borrarlo del ajuste; una cuenta repetida sale en su primer
// sitio; una conocida que no está en el ajuste va al final en el orden de `accounts`. Las ocultas no salen, tampoco
// dentro de una carpeta, salvo la activa; una carpeta sin ninguna visible no se pinta.
export function resolveAccountLayout<A extends LayoutAccount>(
  layout: AccountLayout,
  accounts: readonly A[],
  hidden: readonly string[],
  activeAccountId: string,
): readonly HomeItem<A>[] {
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const hiddenSet = new Set(hidden);
  const placed = new Set<string>();
  const take = (accountId: string): A | null => {
    const account = byId.get(accountId);
    if (account === undefined || placed.has(accountId)) return null;
    placed.add(accountId);
    return accountId === activeAccountId || !hiddenSet.has(accountId) ? account : null;
  };
  const items: HomeItem<A>[] = [];
  for (const item of layout) {
    if (item.kind === 'account') {
      const account = take(item.accountId);
      if (account !== null) items.push({ kind: 'account', account });
      continue;
    }
    const inFolder = item.accountIds.map(take).filter((account): account is A => account !== null);
    if (inFolder.length > 0) items.push({ kind: 'folder', folderId: item.folderId, name: item.name, accounts: inFolder });
  }
  for (const account of accounts) {
    const loose = take(account.id);
    if (loose !== null) items.push({ kind: 'account', account: loose });
  }
  return items;
}

// El layout con todas las cuentas conocidas en su sitio: las que faltan, al final en el orden de `accounts`. Se llama
// antes de cualquier operación para que una cuenta nueva no se pierda al reordenar.
export function materializeLayout(layout: AccountLayout, accounts: readonly LayoutAccount[]): AccountLayout {
  const normalized = normalizeLayout(layout);
  const present = new Set(normalized.flatMap(accountIdsOf));
  const missing = accounts.filter((account) => !present.has(account.id)).map((account) => looseAccount(account.id));
  return missing.length === 0 ? normalized : [...normalized, ...missing];
}

// Mueve un elemento suelto (cuenta o carpeta) justo antes de `beforeKey`; con null, al final.
export function moveLayoutItem(layout: AccountLayout, key: string, beforeKey: string | null): AccountLayout {
  const item = requireTopLevel(layout, key, 'moveLayoutItem');
  if (beforeKey !== null) requireTopLevel(layout, beforeKey, 'moveLayoutItem');
  if (beforeKey === key) return normalizeLayout(layout);
  const rest = layout.filter((other) => layoutItemKey(other) !== key);
  return normalizeLayout(insertBefore(rest, item, beforeKey));
}

// Paso de teclado de un elemento entre los que se ven (`keys`, en su orden): -1 a la izquierda/arriba, 1 a la
// derecha/abajo. Devuelve el `beforeKey` para `moveLayoutItem`, o undefined si ya está en ese extremo.
export function stepBeforeKey(keys: readonly string[], key: string, direction: -1 | 1): string | null | undefined {
  const at = keys.indexOf(key);
  if (at === -1) throw new Error(`stepBeforeKey: la clave "${key}" no está entre las visibles`);
  if (direction === -1) return at === 0 ? undefined : keys[at - 1];
  if (at === keys.length - 1) return undefined;
  return keys[at + 2] ?? null;
}

// La cuenta suelta pasa a ser una carpeta de una sola cuenta, en su mismo sitio.
export function createFolder(layout: AccountLayout, accountId: string, folderId: string, name: string): AccountLayout {
  const item = requireTopLevel(layout, accountKey(accountId), 'createFolder');
  requireNewFolderId(layout, folderId, 'createFolder');
  const folder = folderItem(folderId, requireFolderName(name, 'createFolder'), [accountId]);
  return normalizeLayout(layout.map((other) => (other === item ? folder : other)));
}

// Suelta una cuenta (suelta o de otra carpeta) sobre `targetKey`. Sobre una cuenta suelta: carpeta nueva [destino,
// arrastrada] en el sitio del destino, con `folderId` y `name`. Sobre una carpeta: la arrastrada se añade al final.
// Una carpeta nunca entra en otra.
export function mergeIntoFolder(layout: AccountLayout, draggedKey: string, targetKey: string, folderId: string, name: string): AccountLayout {
  if (!draggedKey.startsWith(ACCOUNT_KEY_PREFIX)) throw new Error(`mergeIntoFolder: solo una cuenta entra en una carpeta, no "${draggedKey}"`);
  if (draggedKey === targetKey) throw new Error(`mergeIntoFolder: la cuenta "${draggedKey}" no puede caer sobre sí misma`);
  const draggedId = draggedKey.slice(ACCOUNT_KEY_PREFIX.length);
  const target = requireTopLevel(layout, targetKey, 'mergeIntoFolder');
  const without = withoutAccount(layout, draggedId, 'mergeIntoFolder');
  if (target.kind === 'folder') {
    const grown = (other: AccountLayoutItem): AccountLayoutItem =>
      other.kind === 'folder' && other.folderId === target.folderId ? { ...other, accountIds: [...other.accountIds, draggedId] } : other;
    return normalizeLayout(without.map(grown));
  }
  requireNewFolderId(layout, folderId, 'mergeIntoFolder');
  const folder = folderItem(folderId, requireFolderName(name, 'mergeIntoFolder'), [target.accountId, draggedId]);
  return normalizeLayout(without.map((other) => (other.kind === 'account' && other.accountId === target.accountId ? folder : other)));
}

// Saca una cuenta de su carpeta y la deja suelta antes de `beforeKey` (null = al final). Una carpeta que se queda vacía
// desaparece; con una sola cuenta sigue.
export function removeFromFolder(layout: AccountLayout, folderId: string, accountId: string, beforeKey: string | null): AccountLayout {
  const folder = requireFolder(layout, folderId, 'removeFromFolder');
  if (!folder.accountIds.includes(accountId)) throw new Error(`removeFromFolder: la cuenta "${accountId}" no está en la carpeta "${folderId}"`);
  if (beforeKey !== null) requireTopLevel(layout, beforeKey, 'removeFromFolder');
  const shrunk = layout.map((other) => (other === folder ? { ...folder, accountIds: folder.accountIds.filter((id) => id !== accountId) } : other));
  return normalizeLayout(insertBefore(shrunk, looseAccount(accountId), beforeKey));
}

export function renameFolder(layout: AccountLayout, folderId: string, name: string): AccountLayout {
  const folder = requireFolder(layout, folderId, 'renameFolder');
  const trimmed = requireFolderName(name, 'renameFolder');
  return normalizeLayout(layout.map((other) => (other === folder ? { ...folder, name: trimmed } : other)));
}

// Deshace la carpeta: sus cuentas quedan sueltas en su sitio y en su orden.
export function dissolveFolder(layout: AccountLayout, folderId: string): AccountLayout {
  const folder = requireFolder(layout, folderId, 'dissolveFolder');
  return normalizeLayout(layout.flatMap((other) => (other === folder ? folder.accountIds.map(looseAccount) : [other])));
}

// Nombre de una carpeta nueva: el del proveedor si todas sus cuentas son del mismo; si no, `fallback`. Si ya hay una
// carpeta con ese nombre, « 2», « 3»…
export function defaultFolderName(
  accounts: readonly { readonly providerId: string }[],
  existingNames: readonly string[],
  providerLabel: (providerId: string) => string,
  fallback: string,
): string {
  const providers = new Set(accounts.map((account) => account.providerId));
  const [only] = providers;
  const base = providers.size === 1 && only !== undefined ? providerLabel(only) : fallback;
  const taken = new Set(existingNames);
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base} ${suffix}`)) suffix += 1;
  return `${base} ${suffix}`;
}

// Lo que hace una suelta sobre un elemento de la barra: reordenar a un lado suyo o meter en carpeta.
export type DropAction =
  | { readonly kind: 'move'; readonly targetKey: string; readonly before: boolean }
  | { readonly kind: 'merge'; readonly targetKey: string };

// Una cuenta en el centro de otro elemento entra en carpeta; una carpeta nunca entra en otra, así que en el centro
// reordena por la mitad (`beforeHalf`). Sobre sí mismo, nada.
export function dropActionFor(draggedKey: string, targetKey: string, zone: DropZone, beforeHalf: boolean): DropAction | null {
  if (draggedKey === targetKey) return null;
  if (zone !== 'merge') return { kind: 'move', targetKey, before: zone === 'before' };
  if (draggedKey.startsWith(ACCOUNT_KEY_PREFIX)) return { kind: 'merge', targetKey };
  return { kind: 'move', targetKey, before: beforeHalf };
}

export interface AccountDrop {
  readonly keys: readonly string[]; // las claves de la barra, en su orden
  readonly draggedKey: string;
  readonly action: DropAction | null; // null: en un hueco, que es «al final»
}

// Id y nombre de la carpeta que nacería de la suelta; el nombre depende de las cuentas que entran.
export interface NewFolder {
  readonly folderId: string;
  readonly nameFor: (accountIds: readonly string[]) => string;
}

// El layout tras soltar. Una cuenta que viene de una carpeta (un mosaico de la carpeta abierta) sale de ella al sitio
// de la suelta; soltada en el centro de su propia carpeta no cambia nada.
export function layoutAfterDrop(layout: AccountLayout, drop: AccountDrop, newFolder: NewFolder): AccountLayout {
  const { draggedKey, action } = drop;
  const draggedId = draggedKey.startsWith(ACCOUNT_KEY_PREFIX) ? draggedKey.slice(ACCOUNT_KEY_PREFIX.length) : null;
  const from = draggedId === null ? undefined : layout.find((item): item is FolderItem => item.kind === 'folder' && item.accountIds.includes(draggedId));
  if (action?.kind === 'merge') {
    if (draggedId === null) throw new Error(`layoutAfterDrop: solo una cuenta entra en una carpeta, no "${draggedKey}"`);
    if (from !== undefined && folderKey(from.folderId) === action.targetKey) return layout;
    const target = requireTopLevel(layout, action.targetKey, 'layoutAfterDrop');
    const name = target.kind === 'folder' ? target.name : newFolder.nameFor([target.accountId, draggedId]);
    return mergeIntoFolder(layout, draggedKey, action.targetKey, newFolder.folderId, name);
  }
  const beforeKey = action === null ? null : resolveDropBeforeId(drop.keys, action.targetKey, action.before);
  if (from === undefined || draggedId === null) return moveLayoutItem(layout, draggedKey, beforeKey);
  return removeFromFolder(layout, from.folderId, draggedId, beforeKey);
}

type FolderItem = Extract<AccountLayoutItem, { kind: 'folder' }>;

function looseAccount(accountId: string): AccountLayoutItem {
  return { kind: 'account', accountId };
}

function folderItem(folderId: string, name: string, accountIds: readonly string[]): FolderItem {
  return { kind: 'folder', folderId, name, accountIds };
}

function accountIdsOf(item: AccountLayoutItem): readonly string[] {
  return item.kind === 'account' ? [item.accountId] : item.accountIds;
}

// Cada cuenta y cada carpeta en su primer sitio; las carpetas que se quedan vacías desaparecen.
function normalizeLayout(layout: AccountLayout): AccountLayout {
  const seenAccounts = new Set<string>();
  const seenFolders = new Set<string>();
  const firstTime = (accountId: string): boolean => {
    if (seenAccounts.has(accountId)) return false;
    seenAccounts.add(accountId);
    return true;
  };
  const result: AccountLayoutItem[] = [];
  for (const item of layout) {
    if (item.kind === 'account') {
      if (firstTime(item.accountId)) result.push(item);
      continue;
    }
    if (seenFolders.has(item.folderId)) continue;
    seenFolders.add(item.folderId);
    const accountIds = item.accountIds.filter(firstTime);
    if (accountIds.length > 0) result.push(accountIds.length === item.accountIds.length ? item : { ...item, accountIds });
  }
  return result;
}

function insertBefore(layout: AccountLayout, item: AccountLayoutItem, beforeKey: string | null): AccountLayout {
  const at = beforeKey === null ? -1 : layout.findIndex((other) => layoutItemKey(other) === beforeKey);
  if (at === -1) return [...layout, item];
  return [...layout.slice(0, at), item, ...layout.slice(at)];
}

function requireTopLevel(layout: AccountLayout, key: string, operation: string): AccountLayoutItem {
  const item = layout.find((other) => layoutItemKey(other) === key);
  if (item === undefined) throw new Error(`${operation}: no hay ningún elemento con la clave "${key}"`);
  return item;
}

function requireFolder(layout: AccountLayout, folderId: string, operation: string): FolderItem {
  const item = requireTopLevel(layout, folderKey(folderId), operation);
  if (item.kind !== 'folder') throw new Error(`${operation}: "${folderId}" no es una carpeta`);
  return item;
}

function requireNewFolderId(layout: AccountLayout, folderId: string, operation: string): void {
  if (folderId.length === 0) throw new Error(`${operation}: el id de carpeta no puede estar vacío`);
  if (layout.some((item) => item.kind === 'folder' && item.folderId === folderId)) {
    throw new Error(`${operation}: ya hay una carpeta con el id "${folderId}"`);
  }
}

function requireFolderName(name: string, operation: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > ACCOUNT_FOLDER_NAME_MAX) {
    throw new Error(`${operation}: el nombre de carpeta "${name}" debe tener de 1 a ${ACCOUNT_FOLDER_NAME_MAX} caracteres`);
  }
  return trimmed;
}

// La cuenta fuera de donde esté: suelta o dentro de una carpeta.
function withoutAccount(layout: AccountLayout, accountId: string, operation: string): AccountLayout {
  if (!layout.some((item) => accountIdsOf(item).includes(accountId))) {
    throw new Error(`${operation}: no hay ninguna cuenta "${accountId}" en el layout`);
  }
  return layout.flatMap((item): AccountLayoutItem[] => {
    if (item.kind === 'account') return item.accountId === accountId ? [] : [item];
    return [{ ...item, accountIds: item.accountIds.filter((id) => id !== accountId) }];
  });
}
