import { codexPermissionPreset, parseCodexPermissionPreset } from '@shared/codexPermissions';
import { isAcceptableModelId, MAX_MODEL_ID_CHARS, type ProviderModel } from '@shared/providers';
import { MageValidationError } from './errors';
import type { DelegateProvider } from './schemas';

// Modelo, esfuerzo y modo de permisos con los que nace una sesión delegada (`mage_create_session`). Por defecto hereda los
// de la creadora (lo que main sabe de ella, nunca lo que diga el agente); un modo pedido solo puede ser igual o más
// restrictivo. Entre proveedores, modelo y esfuerzo son los por defecto del destino y el modo se traduce al equivalente o a
// uno más restrictivo. Delegan los proveedores que tienen el MCP de Mage: Claude, Codex y agy.

export interface SessionSettings {
  readonly provider: string;
  readonly model?: string;
  readonly effort?: string;
  readonly permissionMode?: string;
  // Ultracode es de arranque: cambiarlo relanza la sesión y se vuelve a anotar.
  readonly ultracode?: boolean;
}

export interface DelegatedSettingsRequest {
  readonly creator: SessionSettings | null;
  readonly targetProvider: DelegateProvider;
  readonly requested: { readonly model?: string; readonly effort?: string; readonly permissionMode?: string };
  // Catálogo de modelos de la cuenta destino; vacío = sin catálogo. Nunca rechaza un modelo: solo sirve para avisar de uno que no anuncia.
  readonly catalog: readonly ProviderModel[];
}

export interface DelegatedSettings {
  readonly model?: string;
  readonly effort?: string;
  readonly permissionMode: string;
  // El modelo pedido no está en el catálogo de la cuenta destino (que no estaba vacío): se acepta y quien llama lo anota.
  readonly modelNotInCatalog?: true;
}

// Escala común de permisividad, de menos a más: 1 Plan, 2 Manual, 3 Aceptar ediciones, 4 Auto, 5 Omitir permisos.
const CLAUDE_MODES_BY_RANK = ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
// agy (ids de Mage): sin «Omitir permisos», que ACP no tiene; un 5 pedido desde otro proveedor baja a Auto.
const AGY_MODES_BY_RANK = ['plan', 'default', 'acceptEdits', 'auto'] as const;
// Codex: perfil + política de aprobación (`|never` = no pregunta nunca). Sin sandbox cuenta como 5, pregunte o no.
const CODEX_MODES_BY_RANK = [':read-only|never', ':read-only', ':workspace', ':workspace|never', ':danger-full-access|never'] as const;
const CODEX_RANK: Readonly<Record<string, number>> = {
  ':read-only|never': 1, ':read-only': 2, ':workspace': 3, ':workspace|never': 4, ':danger-full-access': 5, ':danger-full-access|never': 5,
};
// Una creadora cuyo modo no se conoce cuenta como Manual; un perfil de Codex válido pero desconocido, si se PIDE, como el más permisivo.
const UNKNOWN_CREATOR_RANK = 2;
const UNKNOWN_PROFILE_RANK = 5;

export function resolveDelegatedSettings(request: DelegatedSettingsRequest): DelegatedSettings {
  const { creator, targetProvider, requested, catalog } = request;
  const sameProvider = creator?.provider === targetProvider;
  const model = requested.model ?? (sameProvider ? creator?.model : undefined);
  const effort = requested.effort ?? (sameProvider ? creator?.effort : undefined);
  const unlisted = requested.model !== undefined && checkRequestedModel(requested.model, catalog).unlisted;
  if (requested.effort !== undefined && model !== undefined) assertEffortSupported(model, requested.effort, catalog);
  return {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    permissionMode: resolvePermissionMode(request),
    ...(unlisted ? { modelNotInCatalog: true as const } : {}),
  };
}

// Rango de un modo en su proveedor; null si no es un modo de ese proveedor.
export function permissionRank(provider: string, mode: string): number | null {
  if (provider === 'claude' || provider === 'agy') {
    const index = (modesByRank(provider) as readonly string[]).indexOf(mode);
    return index === -1 ? null : index + 1;
  }
  if (provider !== 'codex') return null;
  const canonical = canonicalCodexMode(mode);
  return canonical === null ? null : (CODEX_RANK[canonical] ?? UNKNOWN_PROFILE_RANK);
}

// Rango de «Omitir permisos» en la escala común: acceso total sin aprobación.
export const FULL_ACCESS_RANK = 5;

// ¿Da el modo acceso total en algún proveedor? bypassPermissions en Claude; :danger-full-access en Codex, pregunte o
// no; y un perfil de Codex desconocido, que la escala ya cuenta como el más permisivo.
export function grantsFullAccess(mode: string): boolean {
  return permissionRank('claude', mode) === FULL_ACCESS_RANK || permissionRank('codex', mode) === FULL_ACCESS_RANK;
}

// El modo del destino más permisivo que no pasa de `rank`.
export function modeForRank(provider: DelegateProvider, rank: number): string {
  const modes = modesByRank(provider);
  return modes[Math.min(Math.max(rank, 1), modes.length) - 1] as string;
}

function modesByRank(provider: DelegateProvider): readonly string[] {
  if (provider === 'claude') return CLAUDE_MODES_BY_RANK;
  return provider === 'agy' ? AGY_MODES_BY_RANK : CODEX_MODES_BY_RANK;
}

function resolvePermissionMode(request: DelegatedSettingsRequest): string {
  const { creator, targetProvider, requested } = request;
  const ceiling = creatorRank(creator);
  if (requested.permissionMode !== undefined) return checkedRequestedMode(request, requested.permissionMode, ceiling);
  const inherited = creator?.provider === targetProvider ? creator.permissionMode : undefined;
  if (inherited !== undefined && permissionRank(targetProvider, inherited) !== null) return inherited;
  return modeForRank(targetProvider, ceiling);
}

function checkedRequestedMode(request: DelegatedSettingsRequest, mode: string, ceiling: number): string {
  const { targetProvider, creator } = request;
  const rank = permissionRank(targetProvider, mode);
  if (rank === null) throw new MageValidationError(`invalid_permission_mode: ${mode} (${targetProvider})`);
  if (rank > ceiling) throw new MageValidationError(`permission_mode_exceeds_creator: ${mode} (creadora: ${creator?.permissionMode ?? 'desconocido'})`);
  return targetProvider === 'codex' ? (canonicalCodexMode(mode) as string) : mode;
}

// El rango de la creadora nunca sube por lo que no se sabe: sin modo, o con un perfil de Codex desconocido, cuenta como Manual.
function creatorRank(creator: SessionSettings | null): number {
  if (creator?.permissionMode === undefined) return UNKNOWN_CREATOR_RANK;
  if (creator.provider === 'codex') return CODEX_RANK[canonicalCodexMode(creator.permissionMode) ?? ''] ?? UNKNOWN_CREATOR_RANK;
  return permissionRank(creator.provider, creator.permissionMode) ?? UNKNOWN_CREATOR_RANK;
}

function canonicalCodexMode(mode: string): string | null {
  const preset = parseCodexPermissionPreset(mode);
  return preset === null ? null : codexPermissionPreset(preset.profile, preset.approvalPolicy);
}

// El catálogo de una cuenta no es una lista cerrada: un modelo que el proveedor sirve y el catálogo todavía no anuncia (o
// que anuncia con otro nombre) se acepta. Solo se rechaza un id que no puede ser de un modelo; y se avisa si el catálogo
// (cuando lo hay) no lo conoce, para el log del que llama.
function checkRequestedModel(model: string, catalog: readonly ProviderModel[]): { readonly unlisted: boolean } {
  if (!isAcceptableModelId(model)) {
    throw new MageValidationError(`invalid_model: ${JSON.stringify(model)} (un id de modelo no puede estar vacío, pasar de ${MAX_MODEL_ID_CHARS} caracteres ni llevar caracteres de control)`);
  }
  return { unlisted: catalog.length > 0 && !catalog.some((entry) => entry.id === model) };
}

function assertEffortSupported(model: string, effort: string, catalog: readonly ProviderModel[]): void {
  const supported = catalog.find((entry) => entry.id === model)?.supportedEfforts;
  if (supported === undefined || supported.includes(effort)) return;
  throw new MageValidationError(`invalid_effort: ${effort} (válidos para ${model}: ${supported.join(', ')})`);
}
