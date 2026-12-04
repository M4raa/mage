// Jump list de Windows (recientes y cuentas mas usadas). Modulo puro: `main/index.ts` recoge los datos,
// llama aqui y pasa el resultado a `app.setJumpList`.

import { isPlaceholderTitle } from '@shared/conversationTitle';
import type { Translate } from '@shared/i18n/translator';

// Forma de los items que acepta Electron (solo tareas), declarada aqui para no importar `electron`.
export interface JumpListTask {
  readonly type: 'task';
  readonly program: string;
  readonly args: string;
  readonly title: string;
  readonly description: string;
}

export interface JumpListCategory {
  readonly type: 'custom';
  readonly name: string;
  readonly items: readonly JumpListTask[];
}

export interface JumpListAccount {
  readonly configDir: string;
  readonly alias: string;
}

export interface JumpListConversation {
  readonly sessionId: string;
  readonly title: string;
  readonly accountDir: string;
  readonly updatedAtMs: number;
}

export interface JumpListSource {
  readonly accounts: readonly JumpListAccount[];
  readonly conversations: readonly JumpListConversation[];
  // `accountId` de cada pestaña abierta o persistida: la señal de «cuenta mas usada».
  readonly tabAccountIds: readonly string[];
}

// Banderas con las que la jump list relanza Mage: la instancia unica hace que ese proceso mande su argv a la viva.
export const JUMP_LIST_ACCOUNT_FLAG = '--mage-account=';
export const JUMP_LIST_SESSION_FLAG = '--mage-session=';

const MAX_RECENT_CONVERSATIONS = 8;
const MAX_ACCOUNTS = 5;
const MAX_TITLE_CHARS = 60;

export interface JumpListRequest {
  readonly accountDir: string;
  // Ausente: abrir una conversacion nueva en esa cuenta.
  readonly sessionId?: string;
}

// Relee la peticion desde el argv. `null` si no hay bandera nuestra o si viene una sesion sin cuenta.
export function parseJumpListArgs(argv: readonly string[]): JumpListRequest | null {
  const accountDir = valueOfFlag(argv, JUMP_LIST_ACCOUNT_FLAG);
  if (accountDir === null) return null;
  const sessionId = valueOfFlag(argv, JUMP_LIST_SESSION_FLAG);
  return sessionId === null ? { accountDir } : { accountDir, sessionId };
}

function valueOfFlag(argv: readonly string[], flag: string): string | null {
  const found = argv.find((arg) => arg.startsWith(flag));
  if (found === undefined) return null;
  const value = found.slice(flag.length).trim();
  return value.length === 0 ? null : value;
}

// Cuentas ordenadas por uso (nº de pestañas) y, a igualdad, por su orden de descubrimiento.
export function accountsByUsage(
  accounts: readonly JumpListAccount[],
  tabAccountIds: readonly string[],
): readonly JumpListAccount[] {
  const usage = new Map<string, number>();
  for (const id of tabAccountIds) usage.set(id, (usage.get(id) ?? 0) + 1);
  return accounts
    .map((account, index) => ({ account, index, uses: usage.get(account.configDir) ?? 0 }))
    .sort((a, b) => (b.uses - a.uses) || (a.index - b.index))
    .map((entry) => entry.account);
}

// Las dos categorias de la jump list; las vacias se omiten (devolver [] borra la lista entera).
export function buildJumpListCategories(source: JumpListSource, program: string, translate: Translate): readonly JumpListCategory[] {
  const categories: JumpListCategory[] = [];

  const recent = [...source.conversations]
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, MAX_RECENT_CONVERSATIONS);
  if (recent.length > 0) {
    categories.push({
      type: 'custom',
      name: translate('tray.jumpList.recent'),
      items: recent.map((conversation) => ({
        type: 'task',
        program,
        args: `${quoted(JUMP_LIST_ACCOUNT_FLAG, conversation.accountDir)} ${quoted(JUMP_LIST_SESSION_FLAG, conversation.sessionId)}`,
        title: shortenTitle(conversation.title, translate),
        description: translate('tray.jumpList.openConversation'),
      })),
    });
  }

  const accounts = accountsByUsage(source.accounts, source.tabAccountIds).slice(0, MAX_ACCOUNTS);
  if (accounts.length > 0) {
    categories.push({
      type: 'custom',
      name: translate('tray.jumpList.accounts'),
      items: accounts.map((account) => ({
        type: 'task',
        program,
        args: quoted(JUMP_LIST_ACCOUNT_FLAG, account.configDir),
        title: shortenLabel(account.alias),
        description: translate('tray.jumpList.newConversationIn', { alias: account.alias }),
      })),
    });
  }

  return categories;
}

// `--flag=valor` con el valor entrecomillado: sin comillas Windows parte en varios los configDir y titulos con espacios.
function quoted(flag: string, value: string): string {
  return `${flag}"${value.replace(/"/g, '')}"`;
}

// Título de una conversación: sin título se llama igual que su pestaña.
function shortenTitle(text: string, translate: Translate): string {
  if (isPlaceholderTitle(text)) return translate('tabs.untitled');
  return shortenLabel(text);
}

// Alias de una cuenta (nunca vacío): aplana espacios y recorta.
function shortenLabel(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= MAX_TITLE_CHARS ? flat : `${flat.slice(0, MAX_TITLE_CHARS - 1)}…`;
}
