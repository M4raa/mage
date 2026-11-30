// Frontera IPC de Capacidades. Valida con Zod y delega. Solo se tocan cuentas de Claude que
// Mage conoce: el renderer no puede pedir que se lea ni se ejecute nada en una ruta cualquiera.
import { z } from 'zod';
import {
  SKILL_ORIGINS,
  type CapabilitiesOverview,
  type PluginActionParams,
  type PluginCatalogView,
  type SkillFileParams,
  type SkillFileView,
  type SkillUninstallParams,
  type SkillUninstallResult,
} from '@shared/capabilities';
import { IpcChannel } from '@shared/ipc';
import { describeIssues, NATIVE_NAME, previewValue } from '../capabilityPackage';
import { pluginActionCommand, type NativeCommand } from '../nativeCommands';
import { SKILL_NAME_MAX_CHARS, splitSkillName } from './skillFiles';

export interface CapabilitiesIpcDeps {
  readonly handle: (channel: string, listener: (event: unknown, arg: unknown) => unknown) => void;
  readonly overview: (accountDir: string) => CapabilitiesOverview;
  readonly claudeAccountDirs: () => readonly string[];
  readonly pluginCatalog: (accountDir: string) => PluginCatalogView;
  readonly runPluginCommand: (accountDir: string, command: NativeCommand) => Promise<void>;
  readonly skillFile: (params: SkillFileParams) => SkillFileView;
  readonly uninstallSkill: (params: SkillUninstallParams) => Promise<SkillUninstallResult>;
}

// El config dir pedido, solo si es el de una cuenta de Claude conocida.
export function parseClaudeAccountDir(raw: unknown, known: readonly string[]): string {
  const parsed = z.string().min(1).safeParse(raw);
  if (!parsed.success) throw new Error(`Cuenta inválida para Capacidades: ${previewValue(raw)}`);
  if (!known.includes(parsed.data)) throw new Error(`Cuenta de Claude desconocida: ${JSON.stringify(parsed.data)}`);
  return parsed.data;
}

const PLUGIN_ACTION = z.object({
  accountDir: z.string().min(1),
  action: z.enum(['install', 'uninstall', 'enable', 'disable']),
  plugin: z.string().regex(NATIVE_NAME),
  marketplace: z.string().regex(NATIVE_NAME),
});

export function parsePluginActionParams(raw: unknown, known: readonly string[]): PluginActionParams {
  const result = PLUGIN_ACTION.safeParse(raw);
  if (!result.success) throw new Error(`Acción de plugin inválida (${describeIssues(result.error)}): ${previewValue(raw)}`);
  parseClaudeAccountDir(result.data.accountDir, known);
  return result.data;
}

// Un solo segmento de ruta: sin separadores ni `:` y distinto de `.` y `..`.
const SKILL_FOLDER = z
  .string()
  .min(1)
  .max(SKILL_NAME_MAX_CHARS)
  .regex(/^[^/\\:]+$/)
  .refine((folder) => folder !== '.' && folder !== '..');

const SKILL_FILE_PARAMS = z.object({
  accountDir: z.string().min(1),
  name: z.string().min(1).max(SKILL_NAME_MAX_CHARS),
  origin: z.enum(SKILL_ORIGINS),
  folder: SKILL_FOLDER.optional(),
});

// La skill pedida, solo de una cuenta de Claude conocida y con un nombre sin rutas.
export function parseSkillFileParams(raw: unknown, known: readonly string[]): SkillFileParams {
  const result = SKILL_FILE_PARAMS.safeParse(raw);
  if (!result.success) throw new Error(`Skill invalida (${describeIssues(result.error)}): ${previewValue(raw)}`);
  parseClaudeAccountDir(result.data.accountDir, known);
  splitSkillName(result.data.name);
  return result.data;
}

const SKILL_UNINSTALL_PARAMS = SKILL_FILE_PARAMS.extend({ discardChanges: z.boolean().optional() });

// Lo mismo que `parseSkillFileParams`, más el permiso explícito de perder los cambios del usuario.
export function parseSkillUninstallParams(raw: unknown, known: readonly string[]): SkillUninstallParams {
  const result = SKILL_UNINSTALL_PARAMS.safeParse(raw);
  if (!result.success) throw new Error(`Skill invalida (${describeIssues(result.error)}): ${previewValue(raw)}`);
  parseClaudeAccountDir(result.data.accountDir, known);
  splitSkillName(result.data.name);
  return result.data;
}

function assertKnownMarketplace(deps: CapabilitiesIpcDeps, accountDir: string, marketplace: string): void {
  if (deps.pluginCatalog(accountDir).marketplaces.some((m) => m.name === marketplace)) return;
  throw new Error(`Marketplace desconocido para la cuenta: ${JSON.stringify(marketplace)}`);
}

function assertUserInstalled(deps: CapabilitiesIpcDeps, accountDir: string, selector: string): void {
  if (deps.overview(accountDir).plugins.some((p) => p.id === selector && p.scopes.includes('user'))) return;
  throw new Error(`El plugin no está instalado por el usuario en la cuenta: ${JSON.stringify(selector)}`);
}

// D-4: instalar solo desde un marketplace que la cuenta ya conoce (no se añade ninguno); quitar, activar o desactivar solo
// lo instalado en el ámbito de usuario de esa cuenta.
export async function runPluginAction(deps: CapabilitiesIpcDeps, params: PluginActionParams): Promise<void> {
  const { accountDir, action, plugin, marketplace } = params;
  const selector = `${plugin}@${marketplace}`;
  if (action === 'install') assertKnownMarketplace(deps, accountDir, marketplace);
  else assertUserInstalled(deps, accountDir, selector);
  await deps.runPluginCommand(accountDir, pluginActionCommand(action, selector));
}

export function registerCapabilitiesIpc(deps: CapabilitiesIpcDeps): void {
  deps.handle(IpcChannel.CapabilitiesOverview, (_event, arg) => deps.overview(parseClaudeAccountDir(arg, deps.claudeAccountDirs())));
  deps.handle(IpcChannel.CapabilitiesPluginCatalog, (_event, arg) => deps.pluginCatalog(parseClaudeAccountDir(arg, deps.claudeAccountDirs())));
  deps.handle(IpcChannel.CapabilitiesPluginAction, (_event, arg) => runPluginAction(deps, parsePluginActionParams(arg, deps.claudeAccountDirs())));
  deps.handle(IpcChannel.CapabilitiesSkillFile, (_event, arg) => deps.skillFile(parseSkillFileParams(arg, deps.claudeAccountDirs())));
  // `async`: un argumento inválido llega al renderer como un rechazo, igual que un fallo al borrar.
  deps.handle(IpcChannel.CapabilitiesUninstallSkill, async (_event, arg) => deps.uninstallSkill(parseSkillUninstallParams(arg, deps.claudeAccountDirs())));
}
