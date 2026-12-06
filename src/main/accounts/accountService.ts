import { basename, join } from 'node:path';
import type { AccountInfo, LoginStatus } from '@shared/accounts';
import type { LogLevel } from '@shared/debug';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { AccountLayout } from '../engine/providerAdapter';
import type { LinkService } from '../os/linkService';
import { pathEquals } from '../os/pathUtils';
import { retiredProfileDirOf } from '../conversations/privateConversationsMigration';
import type { OwnerKeyer } from './accountOwnerKey';
import {
  parseCredentialsSide,
  type CredentialsSide,
} from './credentialsConvergence';

// Carpetas que comparten TODAS las cuentas via enlace hacia ~/.claude/<name> (datos comunes).
// `commands` y `agents` tambien: los comandos y subagentes del usuario son suyos en cualquier cuenta. Son directorios,
// asi que el enlace sobrevive al tmp+rename del CLI.
const SHARED_FOLDERS = ['paste-cache', 'plugins', 'projects', 'sessions', 'skills', 'todos', 'commands', 'agents'] as const;
// El antiguo perfil privado enlazaba todo lo comun MENOS `projects` (que era propio).
const LEGACY_LINKED_FOLDERS = SHARED_FOLDERS.filter((folder) => folder !== 'projects');
// Nombre de comando/cuenta valido al crear (letra inicial + letras/numeros/-/_).
export const ACCOUNT_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;
const CREDENTIALS_FILE = '.credentials.json';
const SETTINGS_FILE = 'settings.json';
// Caracteres a escapar para meter el nombre del dir principal dentro de una RegExp.
const REGEXP_SPECIALS = /[.*+?^${}()|[\]\\]/g;

// Deriva el patron de dirs de cuenta del nombre del dir principal: `<main>`, `<main>-<algo>` y `<main><digitos>` (las
// tres formas que crea el CLI). Se deriva y no se declara para que no puedan divergir de lo que `createAccount` sabe crear.
function accountDirPattern(mainDirName: string): RegExp {
  return new RegExp(`^${mainDirName.replace(REGEXP_SPECIALS, '\\$&')}(-.*|\\d*)$`);
}
// Modelo semilla para settings.json de una cuenta nueva (default conceptual de la app).
const DEFAULT_SEED_MODEL = 'sonnet';
// Claves que la semilla hereda del settings.json de la cuenta principal. Sin `enabledPlugins` (y el marketplace de donde
// salen) el CLI no carga las skills de los plugins (medido en 2.1.283: 95 skills frente a 155) y sin `permissions` las
// reglas de la cuenta no valen en las otras.
const INHERITED_SETTINGS_KEYS = ['enabledPlugins', 'extraKnownMarketplaces', 'permissions'] as const;

// Dependencias inyectables (FS, reloj y enlaces).
export interface AccountDeps {
  // Layout de cuentas del proveedor, declarado por su ProviderAdapter.
  readonly layout: AccountLayout;
  readonly homedir: string;
  readonly listHome: () => string[]; // nombres de entradas en HOME
  readonly listDir: (path: string) => string[]; // entradas de un dir (vacio si no existe)
  readonly isDirectory: (path: string) => boolean;
  readonly exists: (path: string) => boolean;
  readonly readJson: (path: string) => unknown; // null si no existe/ilegible/JSON inválido
  readonly mkdir: (path: string) => void;
  readonly writeFile: (path: string, content: string) => void;
  readonly rmrf: (path: string) => void; // borrado recursivo del dir de cuenta (ya sin enlaces)
  // Copia el fichero de credenciales de forma atomica y con permisos restringidos (lo usa `adoptLogin`). Un hard link no
  // sirve: el CLI lo destruye con su propio tmp+rename.
  readonly copyCredentialsFile: (from: string, to: string) => void;
  readonly now: () => number; // reloj inyectado (para clasificar caducidad)
  readonly linkService: LinkService;
  // Log inyectado: la adopcion de credenciales y su direccion tienen que quedar registradas.
  readonly log: (level: LogLevel, message: string) => void;
}

// Descubre, describe y crea cuentas de Claude Code (cada una = un CLAUDE_CONFIG_DIR). Porta la logica
// de reference/accounts-and-usage-reference.js SIN el servidor HTTP ni la funcion de perfil de shell
// (Mage fija CLAUDE_CONFIG_DIR en el env del hijo -> el atajo por-shell es innecesario).
// SEGURIDAD: solo expone email/org/loginStatus/expiresAt/defaultModel; nunca el token, oauthAccount
// completo, userID ni machineID.
export class AccountService {
  private readonly mainDir: string;
  private readonly dirPattern: RegExp;

  constructor(private readonly deps: AccountDeps) {
    const { mainDirName } = deps.layout;
    if (mainDirName.trim().length === 0) {
      throw new Error(`El layout del proveedor no declara mainDirName: ${JSON.stringify(deps.layout)}`);
    }
    this.mainDir = join(deps.homedir, mainDirName);
    this.dirPattern = accountDirPattern(mainDirName);
  }

  // Lista todas las cuentas descubiertas, con la principal primero y el resto por nombre.
  listAccounts(): AccountInfo[] {
    return this.discoverConfigDirs()
      .map((dir) => this.describeAccount(dir))
      .sort(byMainThenName);
  }

  // Crea una cuenta nueva: dir + enlaces a las carpetas compartidas + settings.json semilla.
  createAccount(name: string): AccountInfo {
    const clean = name.trim();
    if (!ACCOUNT_NAME_PATTERN.test(clean)) {
      throw new UserFacingError(localized('errors.accounts.nameInvalid', { name }));
    }
    const dir = join(this.deps.homedir, `${this.deps.layout.mainDirName}-${clean}`);
    if (this.deps.exists(dir)) throw new UserFacingError(localized('errors.accounts.alreadyExists', { path: dir }));

    this.deps.mkdir(dir);
    for (const folder of SHARED_FOLDERS) {
      this.deps.linkService.createDirLink(join(this.mainDir, folder), join(dir, folder));
    }
    this.seedSettings(dir);
    return this.describeAccount(dir);
  }

  // Elimina una cuenta: desenlaza las carpetas compartidas (sin tocar los datos comunes) y borra su directorio entero
  // (login, ajustes y conversaciones). Nunca la principal; debe existir y ser un dir de cuenta bajo HOME. Dos guardas
  // contra perder datos comunes: antes de tocar nada, si una carpeta compartida es un dir real con contenido (el CLI
  // puede convertir un enlace en carpeta real) aborta con la ruta, porque el rmrf se llevaria lo que deberia estar en
  // el comun; y si algun enlace no se pudo quitar, aborta. Incluye los enlaces de un antiguo perfil privado.
  deleteAccount(configDir: string): void {
    if (this.isMainDir(configDir)) {
      throw new Error(`No se puede eliminar la cuenta principal (${this.mainDir}): ${configDir}`);
    }
    if (!this.deps.exists(configDir)) throw new UserFacingError(localized('errors.accounts.notFound', { path: configDir }));
    if (!this.isManagedAccountDir(configDir)) {
      throw new Error(`Ruta de cuenta no valida (debe ser ${this.mainDir}-* bajo HOME): ${configDir}`);
    }

    const linkPaths = [
      ...SHARED_FOLDERS.map((folder) => join(configDir, folder)),
      // Un perfil antiguo que Mage ya no crea pero que sigue en disco con sus enlaces al comun: se
      // desenlazan igual, o el borrado recursivo cruzaria el enlace y se llevaria datos comunes.
      ...LEGACY_LINKED_FOLDERS.map((folder) => join(retiredProfileDirOf(configDir), folder)),
    ];
    this.assertNoPopulatedRealSharedFolder(linkPaths);
    for (const linkPath of linkPaths) {
      this.deps.linkService.removeDirLink(linkPath);
    }
    for (const linkPath of linkPaths) {
      if (this.deps.linkService.classifyLink(linkPath) === 'link') {
        throw new UserFacingError(localized('errors.accounts.unlinkFailed', { path: linkPath }));
      }
    }
    this.deps.rmrf(configDir);
  }

  // Una carpeta que deberia ser un enlace al comun y es un dir real CON contenido: sus datos no estan
  // en el comun, asi que borrarla es perderlos. Vacia se deja pasar (no hay nada que perder).
  private assertNoPopulatedRealSharedFolder(linkPaths: readonly string[]): void {
    for (const path of linkPaths) {
      if (this.deps.linkService.classifyLink(path) !== 'private') continue;
      if (this.deps.listDir(path).length === 0) continue;
      throw new UserFacingError(localized('errors.accounts.realFolderWithData', { path }));
    }
  }

  // Adopta el login de otra cuenta: copia su fichero de credenciales sobre el de `targetConfigDir`. Para quien ya usa
  // Claude Code, su primera cuenta extra en Mage hereda la sesion de `~/.claude` sin login: las dos quedan con la misma
  // identidad de Anthropic y lo que cambia es `projects/` y los ajustes, no quien factura. Se exige que el origen tenga
  // una sesion usable (los dos tokens y un expiresAt valido): copiar un fichero vaciado por el CLI dejaria un login que
  // parece existir y no vale.
  adoptLogin(sourceConfigDir: string, targetConfigDir: string): void {
    const source = sourceConfigDir.trim();
    const target = targetConfigDir.trim();
    if (source.length === 0 || target.length === 0) {
      throw new Error(`Config dir vacio al adoptar login: origen "${sourceConfigDir}", destino "${targetConfigDir}"`);
    }
    if (pathEquals(source, target)) throw new Error(`El origen y el destino son la misma cuenta: ${source}`);
    for (const dir of [source, target]) {
      if (!this.isMainDir(dir) && !this.isManagedAccountDir(dir)) {
        throw new Error(`Ruta de cuenta no valida para adoptar login: ${dir}`);
      }
    }

    const side = this.readCredentialsSide(join(source, CREDENTIALS_FILE));
    if (!side.exists || !side.hasTokens || side.expiresAt === null) {
      throw new UserFacingError(localized('errors.accounts.sourceNoSession', { path: source }));
    }
    this.deps.copyCredentialsFile(join(source, CREDENTIALS_FILE), join(target, CREDENTIALS_FILE));
    this.deps.log('info', `Login adoptado: "${source}" -> "${target}"`);
  }

  // Vuelve a leer del disco el estado de login de una cuenta («Reintentar» y fin de turno). Solo lee el fichero de
  // credenciales: no renueva nada ni habla con ningun endpoint; recoge una sesion que otra instalacion escribio despues.
  readLoginStatus(configDir: string): { status: LoginStatus; expiresAt: number | null } {
    const dir = configDir.trim();
    const known = (this.isMainDir(dir) || this.isManagedAccountDir(dir)) && this.deps.isDirectory(dir);
    if (!known) throw new Error(`Cuenta de Claude desconocida al releer su sesion: ${JSON.stringify(configDir)}`);
    return this.resolveLoginStatus(dir);
  }

  // Clave de dueño de la cuenta (ver accountOwnerKey.ts), o null sin login. El uuid se lee y se resume aquí: no sale.
  ownerKeyOf(dir: string, keyOf: OwnerKeyer): string | null {
    const stateJson = this.deps.readJson(this.statePathOf(dir));
    const uuid = isRecord(stateJson) ? readStringField(stateJson.oauthAccount, 'accountUuid') : null;
    return uuid === null ? null : keyOf(uuid);
  }

  // --- Interno ---

  // Lee un lado del login. Solo saca metadata (existe, expiresAt, si hay tokens); el token en si nunca se copia a memoria.
  private readCredentialsSide(path: string): CredentialsSide {
    const exists = this.deps.exists(path);
    return parseCredentialsSide({ path, exists, json: exists ? this.deps.readJson(path) : null });
  }

  private discoverConfigDirs(): string[] {
    return this.deps
      .listHome()
      .filter((entryName) => this.dirPattern.test(entryName))
      .map((entryName) => join(this.deps.homedir, entryName))
      .filter((dir) => this.deps.isDirectory(dir));
  }

  // La cuenta principal guarda su fichero de estado en HOME raiz; las alternativas dentro del dir.
  private statePathOf(dir: string): string {
    return this.isMainDir(dir) ? join(this.deps.homedir, this.deps.layout.stateFileName) : join(dir, this.deps.layout.stateFileName);
  }

  private describeAccount(dir: string): AccountInfo {
    const isMain = this.isMainDir(dir);
    const account = readOauthAccount(this.deps.readJson(this.statePathOf(dir)));
    const settings = this.deps.readJson(join(dir, SETTINGS_FILE));
    const login = this.resolveLoginStatus(dir);
    return {
      configDir: dir,
      name: basename(dir),
      isMain,
      // Una cuenta de Claude por clave de API tambien es un config dir: la marca la pone el registro de
      // cuentas de proveedor (providerAccounts.ts), que es quien sabe de claves.
      providerId: 'claude',
      authKind: 'subscription',
      email: account.email,
      org: account.org,
      loginStatus: login.status,
      expiresAt: login.expiresAt,
      defaultModel: readStringField(settings, 'model'),
    };
  }

  private resolveLoginStatus(dir: string): { status: LoginStatus; expiresAt: number | null } {
    // Se reutiliza el lector de credenciales (el unico sitio que conoce el formato del fichero): saca metadata, nunca el token.
    const side = this.readCredentialsSide(join(dir, CREDENTIALS_FILE));
    // Sin tokens es sin login aunque el fichero exista: al fallar un refresh el CLI lo deja vacio y darlo por bueno
    // ocultaria el boton de iniciar sesion (el unico camino para recuperar la cuenta).
    if (!side.exists || !side.hasTokens) return { status: 'logged_out', expiresAt: null };
    const { expiresAt } = side;
    if (expiresAt === null) return { status: 'logged_in', expiresAt: null };
    const status: LoginStatus = expiresAt < this.deps.now() ? 'expired' : 'logged_in';
    return { status, expiresAt };
  }

  // Siembra el settings.json de un dir nuevo (cuenta recien creada).
  //
  // Invariante: `writeFile` es una escritura plana (`writeFileSync`), que trunca el fichero in situ y preserva los hard
  // links; un `~/.claude/settings.json` puede estar enlazado entre instalaciones de Claude Code y pasar a tmp+rename «por
  // consistencia» los romperia en silencio. La guarda de abajo (solo escribe si no existe) lo hace seguro.
  // Unica excepcion: la semilla minima antigua de Mage (`{model}` y nada mas), que nadie ha tocado y se completa con lo heredado.
  private seedSettings(dir: string): void {
    const settingsPath = join(dir, SETTINGS_FILE);
    const existing = this.deps.exists(settingsPath) ? this.deps.readJson(settingsPath) : undefined;
    if (existing !== undefined && !isLegacyMinimalSeed(existing)) return;
    const inherited = inheritedSettings(this.deps.readJson(join(this.mainDir, SETTINGS_FILE)));
    if (existing !== undefined && Object.keys(inherited).length === 0) return; // nada que añadir
    const model = isLegacyMinimalSeed(existing) ? existing.model : DEFAULT_SEED_MODEL;
    this.deps.writeFile(settingsPath, JSON.stringify({ model, ...inherited }, null, 2));
  }

  private isMainDir(dir: string): boolean {
    return pathEquals(dir, this.mainDir);
  }

  // Cuenta gestionada: directamente bajo HOME, con nombre de config dir y distinta de la principal.
  private isManagedAccountDir(dir: string): boolean {
    const name = basename(dir);
    return (
      this.dirPattern.test(name) &&
      pathEquals(join(this.deps.homedir, name), dir) &&
      !this.isMainDir(dir)
    );
  }
}

// --- Extraccion segura de campos (nunca lee token/userID/machineID) -----------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readStringField(obj: unknown, key: string): string | null {
  if (!isRecord(obj)) return null;
  const value = obj[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// Extrae SOLO email y org de oauthAccount; ignora deliberadamente userID/organizationUuid/etc.
function readOauthAccount(stateJson: unknown): { email: string | null; org: string | null } {
  if (!isRecord(stateJson) || !isRecord(stateJson.oauthAccount)) {
    return { email: null, org: null };
  }
  const account = stateJson.oauthAccount;
  return {
    email: typeof account.emailAddress === 'string' ? account.emailAddress : null,
    org: typeof account.organizationName === 'string' ? account.organizationName : null,
  };
}

function byMainThenName(a: AccountInfo, b: AccountInfo): number {
  if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
  return a.name.localeCompare(b.name);
}

// Lo que la semilla hereda del settings.json de la principal: solo las claves de INHERITED_SETTINGS_KEYS,
// y solo si son objetos (un escalar no se copia; el CLI valida el resto al leerlo).
function inheritedSettings(mainSettings: unknown): Record<string, unknown> {
  if (!isRecord(mainSettings)) return {};
  const inherited: Record<string, unknown> = {};
  for (const key of INHERITED_SETTINGS_KEYS) {
    if (isRecord(mainSettings[key])) inherited[key] = mainSettings[key];
  }
  return inherited;
}

// La semilla minima antigua de Mage: `{"model": "..."}` y ninguna clave mas.
function isLegacyMinimalSeed(value: unknown): value is { readonly model: string } {
  return isRecord(value) && Object.keys(value).length === 1 && typeof value.model === 'string';
}
