import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  describeStaleWrite,
  writeAtomicIfUnchanged,
  type AtomicWriteDeps,
  type FileSnapshot,
} from '../os/atomicFile';
import { localized, localizedWithParts, renderForLog, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';
import type { McpScope } from '@shared/mcp';
import { ONLY_IN_SERVERS_KEY, scopeOf } from './mcpInventory';
import type { SecretLookup } from './mcpCommonSecrets';
import { mergeServerLists, resolveCommonServers, type ResolvedMcpList } from './mcpResolved';

// Configuracion comun a todas las cuentas: dos ficheros de Mage, fuera de cualquier CLAUDE_CONFIG_DIR
// (`userData/shared-config/`), que el CLI no conoce. Se leen frescos en cada lanzamiento y cada CLI recibe
// su traduccion; nunca se escribe nada dentro del config dir de una cuenta.
// ver docs/arquitectura/sistema.md#configuración-compartida-y-mcp

// mcp-common.json: forma { mcpServers: {...} }, como .mcp.json. Solo se exige el nivel superior (el CLI valida cada servidor).
export interface McpCommonConfig {
  readonly path: string;
  readonly mcpServers: Record<string, unknown>;
  // «Solo en…» de cada comun (clave propia de Mage `mageOnlyIn`). Ausente = en todos.
  readonly onlyIn: Readonly<Record<string, McpScope>>;
}

// settings-common.json: solo hooks y permissions.allow/deny (validado por forma). Esas claves se concatenan entre
// fuentes; cualquier otra (model, statusLine, defaultMode…) se comportaria como override.
export interface SettingsCommonConfig {
  readonly hooks?: Record<string, unknown>;
  readonly permissions?: {
    readonly allow?: readonly string[];
    readonly deny?: readonly string[];
  };
}

export type SharedConfigLogFn = (level: 'warn', message: string) => void;

// Resultado de guardar uno de los dos ficheros. `stale` no lanza: es que alguien mas toco el fichero y el llamante
// necesita el mensaje. `W` es el tipo de los avisos: LocalizedText en mcp-common.json, texto plano en settings-common.json.
export type SaveTextOutcome<W = string> =
  | { readonly status: 'saved'; readonly warnings: readonly W[] }
  | { readonly status: 'stale'; readonly message: LocalizedText };

// Dependencias inyectables. Las de escritura (AtomicWriteDeps + ensureDir) solo las usa el guardado del editor.
export interface SharedConfigDeps extends AtomicWriteDeps {
  readonly ensureDir: (path: string) => void;
  readonly log: SharedConfigLogFn;
}

const HOOKS_FIELD_SCHEMA = z.record(z.string(), z.unknown());
const PERMISSIONS_RULE_LIST_SCHEMA = z.array(z.string());

// Texto con el que arranca el editor si el fichero no existe: JSON valido, para que «Guardar» sin tocar nada no falle.
const EMPTY_JSON_TEXT = '{}';
// mcp-common.json exige {mcpServers:{...}} incluso vacio: «{}» dispararia el aviso de forma invalida en el primer render.
const EMPTY_MCP_COMMON_TEXT = '{"mcpServers": {}}';

// --- Parseo puro (sin FS), compartido por los loaders de disco y el editor ---

export interface McpCommonParseResult {
  readonly value: { readonly mcpServers: Record<string, unknown>; readonly onlyIn: Readonly<Record<string, McpScope>> } | null;
  readonly warnings: readonly LocalizedText[];
}

// Interpreta el texto crudo de mcp-common.json. `value === null` es «inservible» (JSON invalido o sin la forma
// esperada) y `warnings` explica por que, con el tamaño y nunca el mensaje de `JSON.parse`, que cita un trozo del fichero.
export function parseMcpCommonJson(raw: string): McpCommonParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { value: null, warnings: [localized('settings.sharedConfig.commonJsonInvalid', { length: String(raw.length) })] };
  }
  if (!isRecord(parsed) || !isRecord(parsed.mcpServers)) {
    return { value: null, warnings: [localized('settings.sharedConfig.commonWrongShape')] };
  }
  const onlyIn = isRecord(parsed[ONLY_IN_SERVERS_KEY]) ? parsed[ONLY_IN_SERVERS_KEY] : {};
  return { value: { mcpServers: parsed.mcpServers, onlyIn: Object.fromEntries(Object.entries(onlyIn).map(([name, raw]) => [name, scopeOf(raw)])) }, warnings: [] };
}

export interface SettingsCommonParseResult {
  readonly value: SettingsCommonConfig | null;
  readonly warnings: readonly string[];
}

// Interpreta el texto crudo de settings-common.json. `value === null` solo si el JSON es invalido o no es un
// objeto; las claves fuera de hooks/permissions.allow/deny se descartan una a una, cada una con su warning.
export function parseSettingsCommonJson(raw: string): SettingsCommonParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { value: null, warnings: [`JSON inválido: ${describeError(error)}`] };
  }
  if (!isRecord(parsed)) {
    return { value: null, warnings: ['No es un objeto JSON; se ignora entero'] };
  }

  const warnings: string[] = [];
  const result: { hooks?: Record<string, unknown>; permissions?: SettingsCommonConfig['permissions'] } = {};
  for (const key of Object.keys(parsed)) {
    if (key === 'hooks') {
      const hooks = parseHooksField(parsed.hooks, warnings);
      if (hooks !== undefined) result.hooks = hooks;
      continue;
    }
    if (key === 'permissions') {
      const permissions = parsePermissionsField(parsed.permissions, warnings);
      if (permissions !== undefined) result.permissions = permissions;
      continue;
    }
    warnings.push(
      `Clave "${key}" descartada: solo se admiten "hooks" y "permissions.allow/deny" ` +
        '(cualquier otra se comportaria como override sobre lo propio de la cuenta)',
    );
  }
  return { value: result, warnings };
}

function parseHooksField(value: unknown, warnings: string[]): Record<string, unknown> | undefined {
  const result = HOOKS_FIELD_SCHEMA.safeParse(value);
  if (!result.success) {
    warnings.push(`Clave "hooks" invalida; se descarta: ${result.error.message}`);
    return undefined;
  }
  return result.data;
}

function parsePermissionsField(value: unknown, warnings: string[]): SettingsCommonConfig['permissions'] | undefined {
  if (!isRecord(value)) {
    warnings.push('Clave "permissions" invalida; se descarta (debe ser un objeto)');
    return undefined;
  }
  const permissions: { allow?: readonly string[]; deny?: readonly string[] } = {};
  for (const subKey of Object.keys(value)) {
    if (subKey === 'allow' || subKey === 'deny') {
      const rules = PERMISSIONS_RULE_LIST_SCHEMA.safeParse(value[subKey]);
      if (rules.success) permissions[subKey] = rules.data;
      else warnings.push(`"permissions.${subKey}" invalido; se descarta: ${rules.error.message}`);
      continue;
    }
    warnings.push(
      `Clave "permissions.${subKey}" descartada: solo se admite allow/deny ` +
        '(otras claves de permissions, como defaultMode, se comportarian como override)',
    );
  }
  return Object.keys(permissions).length > 0 ? permissions : undefined;
}

// Nombres de servidor que aporta mcp-common.json (para marcar «comun» vs «propio» en el Inspector). Acepta el
// resultado de `loadMcpCommon` y el de `parseMcpCommonJson`: solo mira `mcpServers`.
export function mcpCommonServerNames(mcpCommon: { readonly mcpServers: Record<string, unknown> } | null): readonly string[] {
  return mcpCommon === null ? [] : Object.keys(mcpCommon.mcpServers);
}

// --- Importacion inicial de mcp-common.json ---

// La primera vez (sin mcp-common.json) se importa lo que el usuario ya tenia: `~/.claude/mcp-shared.json` y los
// `mcpServers` de ambito usuario del `.claude.json` de cada cuenta (solo `mcpServers`; `oauthAccount`, `userID` y
// demas no salen de aqui). En colision de nombre con configuracion distinta gana `mcp-shared.json` y, entre
// cuentas, la primera (la principal va delante); cada colision deja su nota.
export interface McpImportSource {
  readonly label: string; // para las notas: 'mcp-shared.json', '.claude-p'…
  readonly text: string | null; // null = el fichero no existe
}

export interface McpImportResult {
  readonly mcpServers: Record<string, unknown>;
  readonly notes: readonly LocalizedText[];
}

// `mcp-shared.json` llega con BOM (medido) y `JSON.parse` no lo acepta.
const UTF8_BOM = /^﻿/;

export function buildMcpCommonImport(shared: McpImportSource, accounts: readonly McpImportSource[]): McpImportResult {
  const servers: Record<string, unknown> = {};
  const origin = new Map<string, string>();
  const notes: LocalizedText[] = [];
  for (const source of [shared, ...accounts]) {
    for (const [name, config] of Object.entries(mcpServersOf(source))) {
      const previous = origin.get(name);
      if (previous === undefined) {
        servers[name] = config;
        origin.set(name, source.label);
      } else if (JSON.stringify(servers[name]) !== JSON.stringify(config)) {
        notes.push(localized('settings.sharedConfig.importCollision', { name, first: previous, second: source.label }));
      }
    }
  }
  return { mcpServers: servers, notes };
}

// `mcpServers` de una fuente. Ausente o sin ese campo -> ninguno. JSON inválido o `mcpServers` que no es
// un objeto -> LANZA con la fuente y su tamaño (nunca el texto: lleva los `env` de los servidores).
function mcpServersOf(source: McpImportSource): Record<string, unknown> {
  if (source.text === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(source.text.replace(UTF8_BOM, ''));
  } catch (error) {
    throw new Error(`${source.label} no es JSON valido (${describeError(error)}): ${source.text.length} caracteres`);
  }
  if (!isRecord(parsed) || parsed.mcpServers === undefined) return {};
  if (!isRecord(parsed.mcpServers)) {
    throw new Error(`${source.label}: "mcpServers" no es un objeto (${typeof parsed.mcpServers})`);
  }
  return parsed.mcpServers;
}

// --- Servicio con FS inyectado ---

export class SharedConfigService {
  constructor(private readonly deps: SharedConfigDeps) {}

  // Tolerante: fichero ausente, JSON inválido o forma equivocada dan null y nunca lanzan: un fichero comun mal
  // escrito no puede tirar abajo el arranque de una sesion.
  loadMcpCommon(path: string): McpCommonConfig | null {
    if (!this.deps.exists(path)) return null;
    const raw = this.readFileTolerant(path);
    if (raw === null) return null;

    const { value, warnings } = parseMcpCommonJson(raw);
    for (const warning of warnings) this.deps.log('warn', `mcp-common.json en "${path}": ${renderForLog(warning)}`);
    return value === null ? null : { path, ...value };
  }

  // Solo hooks y permissions.allow/deny; cualquier otra clave se descarta con un warn que dice cual y por que.
  loadSettingsCommon(path: string): SettingsCommonConfig | null {
    if (!this.deps.exists(path)) return null;
    const raw = this.readFileTolerant(path);
    if (raw === null) return null;

    const { value, warnings } = parseSettingsCommonJson(raw);
    for (const warning of warnings) this.deps.log('warn', `settings-common.json en "${path}": ${warning}`);
    return value;
  }

  // Texto crudo para el editor: ausente o ilegible da un JSON valido por fichero (no una cadena vacia ni «{}»
  // para mcp-common, que dispararia el aviso de forma invalida).
  readMcpCommonText(path: string): string {
    return this.readRawTextOrDefault(path, EMPTY_MCP_COMMON_TEXT);
  }

  readSettingsCommonText(path: string): string {
    return this.readRawTextOrDefault(path, EMPTY_JSON_TEXT);
  }

  // Bytes exactos en disco (null = ausente): lo que se pasa luego a save*Text como `expected`. No sirve
  // read*Text, que devuelve un JSON de arranque si no existe y el compare-and-swap creeria que lo contenia.
  // Ilegible da null con un warn y el guardado posterior se rechaza.
  readBaseline(path: string): FileSnapshot {
    if (!this.deps.exists(path)) return null;
    try {
      return this.deps.readFile(path);
    } catch (error) {
      this.deps.log('warn', `No se pudo leer "${path}" para comparar antes de guardar: ${describeError(error)}`);
      return null;
    }
  }

  // Guarda mcp-common.json tal cual lo escribio el usuario; solo se rechaza si es inservible, porque lo lee
  // cualquier lanzamiento de cualquier cuenta. Devuelve los avisos (formas descartadas) para la UI.
  saveMcpCommonText(path: string, text: string, expected: FileSnapshot): SaveTextOutcome<LocalizedText> {
    const { value, warnings } = parseMcpCommonJson(text);
    if (value === null) {
      // El texto no viaja en el mensaje: lleva los `env` de los servidores y el mensaje sale por stdout y cruza el
      // IPC (`redact.ts` enmascara por nombre de campo en `data`, no en `message`). Se reporta la forma.
      // Sin valor hay exactamente un aviso.
      throw new UserFacingError(localizedWithParts('errors.config.commonSaveInvalid', { length: String(text.length) }, { reason: warnings[0]! }));
    }
    return this.writeGuarded(path, text, expected, warnings);
  }

  saveSettingsCommonText(path: string, text: string, expected: FileSnapshot): SaveTextOutcome {
    const { value, warnings } = parseSettingsCommonJson(text);
    if (value === null) {
      // El texto no viaja en el mensaje (ver arriba): se reporta la forma.
      throw new UserFacingError(localized('errors.config.settingsSaveInvalid', { reason: warnings.join('; '), length: String(text.length) }));
    }
    return this.writeGuarded(path, text, expected, warnings);
  }

  // Crea mcp-common.json con la importacion solo si no existe: una vez creado, aunque este vacio, es del usuario.
  // Devuelve las notas, o null si no importo nada.
  importMcpCommonIfMissing(path: string, shared: McpImportSource, accounts: readonly McpImportSource[]): readonly LocalizedText[] | null {
    if (this.deps.exists(path)) return null;
    const { mcpServers, notes } = buildMcpCommonImport(shared, accounts);
    const outcome = this.writeGuarded(path, JSON.stringify({ mcpServers }, null, 2), null, []);
    if (outcome.status === 'stale') throw new UserFacingError(outcome.message);
    return notes;
  }

  // Lectura tolerante compartida por los dos loaders: un fallo de E/S da warn y null.
  private readFileTolerant(path: string): string | null {
    try {
      return this.deps.readFile(path);
    } catch (error) {
      this.deps.log('warn', `No se pudo leer "${path}": ${describeError(error)}`);
      return null;
    }
  }

  private readRawTextOrDefault(path: string, defaultText: string): string {
    if (!this.deps.exists(path)) return defaultText;
    try {
      return this.deps.readFile(path);
    } catch (error) {
      this.deps.log('warn', `No se pudo leer "${path}" para el editor: ${describeError(error)}`);
      return defaultText;
    }
  }

  // Escritura atomica condicional: no queda un fichero a medias y no se pisa lo que cambio en disco desde que el
  // editor lo cargo. Estos ficheros los edita tambien el usuario a mano u otra instancia: «el ultimo gana»
  // perderia trabajo ajeno en silencio. Crea shared-config/ la primera vez.
  private writeGuarded<W>(
    path: string,
    text: string,
    expected: FileSnapshot,
    warnings: readonly W[],
  ): SaveTextOutcome<W> {
    this.deps.ensureDir(dirname(path));
    let result;
    try {
      result = writeAtomicIfUnchanged(this.deps, path, text, expected);
    } catch (error) {
      // No se pudo ni comprobar el estado actual: no se escribe.
      const message = wrapError('settings.sharedConfig.staleCheckFailed', { path }, error);
      this.deps.log('warn', renderForLog(message));
      return { status: 'stale', message };
    }
    if (result.status === 'stale') {
      // El mensaje dice lo que pasa despues: tras el rechazo el editor recarga la base y un segundo «Guardar»
      // si sobrescribiria el cambio ajeno.
      const message = localizedWithParts('settings.sharedConfig.staleKeepEditing', {}, { stale: describeStaleWrite(path, expected, result.actual) });
      this.deps.log('warn', renderForLog(message));
      return { status: 'stale', message };
    }
    return { status: 'saved', warnings };
  }
}

// Lo compartido de MCP en formato neutro (lo traduce cada adapter): los comunes activos con su «Solo en…»
// (valores de la boveda resueltos por `secret`) mas las extensiones activas.
export function resolveSharedMcp(mcpCommon: McpCommonConfig | null, extensions: ResolvedMcpList, secret: SecretLookup): ResolvedMcpList {
  const common = mcpCommon === null ? { servers: [], warnings: [] } : resolveCommonServers(mcpCommon.mcpServers, mcpCommon.onlyIn, secret);
  return mergeServerLists(common, extensions);
}

// Fragmento de `--settings` (hooks y permisos comunes) solo si sobrevive alguna clave. Es de Claude.
export function buildSettingsFragment(settingsCommon: SettingsCommonConfig | null): Record<string, unknown> | null {
  if (settingsCommon === null) return null;
  const fragment: Record<string, unknown> = {};
  if (settingsCommon.hooks !== undefined && Object.keys(settingsCommon.hooks).length > 0) {
    fragment.hooks = settingsCommon.hooks;
  }
  const permissions = buildPermissionsFragment(settingsCommon.permissions);
  if (permissions !== null) fragment.permissions = permissions;
  return Object.keys(fragment).length > 0 ? fragment : null;
}

function buildPermissionsFragment(permissions: SettingsCommonConfig['permissions']): Record<string, unknown> | null {
  if (permissions === undefined) return null;
  const result: Record<string, unknown> = {};
  if (permissions.allow !== undefined && permissions.allow.length > 0) result.allow = permissions.allow;
  if (permissions.deny !== undefined && permissions.deny.length > 0) result.deny = permissions.deny;
  return Object.keys(result).length > 0 ? result : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Deps con el FS real. El log se inyecta: no hay valor por defecto silencioso.
export function defaultSharedConfigDeps(log: SharedConfigLogFn): SharedConfigDeps {
  return {
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf-8'),
    writeFile: (path, data) => writeFileSync(path, data, 'utf-8'),
    rename: renameSync,
    // Si el guardado se rechaza por cambio ajeno hay que borrar el temporal ya escrito.
    removeFile: (path) => rmSync(path, { force: true }),
    ensureDir: (path) => mkdirSync(path, { recursive: true }),
    tempSuffix: () => randomUUID(),
    log,
  };
}
