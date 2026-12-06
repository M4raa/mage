import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import type { McpTone } from '../../mcpView';
import type { Account } from '../../types';
import type { ProbeState } from './providerProbeStore';

// Registro de las secciones de Ajustes y de sus grupos. Es lógica pura: `SettingsView` solo lo pinta.
// `nav`, `title` y `lede` son claves del catálogo (se traducen al pintar, nunca al importar).

export type SectionKey =
  | 'conversations'
  | 'window'
  | 'notifications'
  | 'keybindings'
  | 'appearance'
  | 'accounts'
  | 'providers'
  | 'skills'
  | 'mcp'
  | 'plugins'
  | 'hooksPermissions'
  | 'trustedFolders'
  | 'organization'
  | 'releaseNotes'
  | 'about';

export const SETTINGS_GROUPS = [
  'settings.groups.general',
  'settings.groups.appearance',
  'settings.groups.agents',
  'settings.groups.capabilities',
  'settings.groups.security',
  'settings.groups.about',
] as const satisfies readonly MessageKey[];

export type SectionGroup = (typeof SETTINGS_GROUPS)[number];

// Claves tipadas por sección: así `t(section.nav)` sabe que el mensaje no lleva variables y que la clave
// existe en el catálogo (una sección sin `nav`, `title` o `lede` no compila).
export interface SettingsSection {
  readonly key: SectionKey;
  readonly group: SectionGroup;
  readonly nav: Extract<MessageKey, `settings.sections.${SectionKey}.nav`>;
  readonly title: Extract<MessageKey, `settings.sections.${SectionKey}.title`>;
  readonly lede: Extract<MessageKey, `settings.sections.${SectionKey}.lede`>;
}

const section = (key: SectionKey, group: SectionGroup): SettingsSection => ({
  key,
  group,
  nav: `settings.sections.${key}.nav`,
  title: `settings.sections.${key}.title`,
  lede: `settings.sections.${key}.lede`,
});

// El orden de esta lista es el de la navegación con flechas, así que los grupos van seguidos.
// «Acerca de» va la ÚLTIMA y en su propio grupo: no es un ajuste, es donde la app enseña los avisos de
// terceros que exigen las licencias de sus dependencias.
export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  section('conversations', 'settings.groups.general'),
  section('window', 'settings.groups.general'),
  section('notifications', 'settings.groups.general'),
  section('keybindings', 'settings.groups.general'),
  section('appearance', 'settings.groups.appearance'),
  section('accounts', 'settings.groups.agents'),
  section('providers', 'settings.groups.agents'),
  section('skills', 'settings.groups.capabilities'),
  section('mcp', 'settings.groups.capabilities'),
  section('plugins', 'settings.groups.capabilities'),
  section('hooksPermissions', 'settings.groups.security'),
  section('trustedFolders', 'settings.groups.security'),
  section('organization', 'settings.groups.security'),
  section('releaseNotes', 'settings.groups.about'),
  section('about', 'settings.groups.about'),
];

// La ruta con la que un texto manda a una sección («Ajustes › Cuentas»), compuesta con las etiquetas del catálogo de
// Ajustes: así el texto no repite un nombre que puede cambiar.
export function settingsRoute(t: Translate, key: SectionKey): string {
  return `${t('settings.dialog.title')} › ${t(sectionByKey(key).nav)}`;
}

const FIRST_SECTION: SectionKey = 'conversations';
const SECTION_BY_KEY: ReadonlyMap<string, SettingsSection> = new Map(SETTINGS_SECTIONS.map((s) => [s.key, s]));

export function sectionByKey(key: SectionKey): SettingsSection {
  const found = SECTION_BY_KEY.get(key);
  if (found === undefined) throw new Error(`Sección de Ajustes desconocida: ${JSON.stringify(key)}`);
  return found;
}

// La sección con la que se abre Ajustes: la pedida si existe y, si no (nada pedido o un id desconocido), la primera.
export function initialSection(requested: string | null | undefined): SectionKey {
  if (requested === null || requested === undefined) return FIRST_SECTION;
  return SECTION_BY_KEY.get(requested)?.key ?? FIRST_SECTION;
}

// Contadores de problemas de la navegación (Cuentas, Proveedores y MCP): cada uno recibe solo lo que necesita.

// De cada fila de Servidores: su tono y si está apagada.
export interface McpProblemView {
  readonly tone: McpTone;
  readonly disabled: boolean;
}

// Un servidor es un problema si está activo y falla (error) o pide algo (autenticar, o aún sin conectar). Es el
// predicado del contador y del filtro «Con problemas» de la lista: no pueden discrepar.
export function isMcpProblem(row: McpProblemView): boolean {
  return !row.disabled && (row.tone === 'error' || row.tone === 'attention');
}

// Rojo si alguno falla; ámbar si solo piden autenticar. Sin problemas, ningún contador.
export function mcpProblems(rows: readonly McpProblemView[]): NavBadgeView | null {
  const problems = rows.filter(isMcpProblem);
  if (problems.length === 0) return null;
  return { count: problems.length, tone: problems.some((row) => row.tone === 'error') ? 'err' : 'warn' };
}

export type AccountAttentionView = Pick<Account, 'loginStatus' | 'apiBilled'>;

// Una cuenta «necesita algo» si es de suscripción y no tiene la sesión viva (sin login o caducada). Una de clave de API
// no inicia sesión nunca, así que su estado de login no cuenta. El filtro «Necesitan algo» de la lista usa este mismo
// predicado.
export function accountNeedsAttention(account: AccountAttentionView): boolean {
  return account.loginStatus !== 'logged_in' && !account.apiBilled;
}

export function accountProblems(accounts: readonly AccountAttentionView[]): number {
  return accounts.filter(accountNeedsAttention).length;
}

// Lo que el contador de Proveedores necesita de cada uno de los que la lista enseña: de qué clase es y su sondeo
// (`null` = aún no se ha lanzado).
export interface ProviderProbeView {
  readonly kind: 'cli' | 'http';
  readonly probe: ProbeState | null;
}

// Un problema es lo que el usuario puede arreglar y ve en la lista: un CLI que no se encuentra, o un endpoint propio
// que no responde (el canal falló o el servidor dio un error). Un sondeo en curso o sin lanzar no es un problema, y el
// aviso de catálogo pendiente de Claude y Codex (`error` en un CLI que sí se encontró) es información, no un fallo.
export function providerProblems(probes: readonly ProviderProbeView[]): number {
  return probes.filter(isProviderProblem).length;
}

function isProviderProblem({ kind, probe }: ProviderProbeView): boolean {
  if (probe === null || probe.loading) return false;
  if (kind === 'cli') return probe.result !== null && probe.result.endpoint === null;
  return probe.failure !== null || (probe.result?.error ?? null) !== null;
}

export type NavBadgeTone = 'err' | 'warn';
export interface NavBadgeView {
  readonly count: number;
  readonly tone: NavBadgeTone;
}
