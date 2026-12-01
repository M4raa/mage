import type { McpServerStatus } from '@shared/events';
import { renderLocalized } from '@shared/i18n/localizedText';
import { isInMcpScope, MCP_FAMILY_LABELS } from '@shared/mcp';
import type {
  McpAuthResult,
  McpExtensionView,
  McpInventory,
  McpInventoryRow,
  McpLiveStatus,
  McpOriginKind,
  McpProviderFamily,
  McpStatusByAccount,
  McpStatusCache,
  McpTransport,
} from '@shared/mcp';
import { t } from '../i18n/uiLanguage';

// Vista PURA de «MCP y conectores» (P-028 punto 5) y del Inspector › MCP: une el inventario de main
// (ficheros) con lo que reportan las sesiones (`mcp_status` o el `session_init`), traduce estados y
// decide insignias. Sin React, sin IPC. Los textos salen del catalogo del idioma activo al construir la vista; las
// tablas de modulo guardan la CLAVE.

// Nombres con los que el CLI reporta lo que no esta en ningun fichero. MEDIDO en 2.1.284
// (`spike/init-spike.mjs --mcp`): `claude.ai <X>` con scope `claudeai` y `plugin:<plugin>:<servidor>`.
const CONNECTOR_PREFIX = 'claude.ai ';
const PLUGIN_PREFIX = 'plugin:';
const CONNECTOR_SCOPE = 'claudeai';
export const CLAUDE_AI_CONNECTORS_URL = 'https://claude.ai/settings/connectors';
export const NO_STATUS = '—';
export const NEEDS_AUTH = 'needs-auth';

type McpStatusKey = 'mcp.status.connected' | 'mcp.status.pending' | 'mcp.status.needsAuth' | 'mcp.status.failed' | 'mcp.status.disabled';

const STATUS_LABELS: Readonly<Record<string, McpStatusKey>> = {
  connected: 'mcp.status.connected',
  pending: 'mcp.status.pending',
  'needs-auth': 'mcp.status.needsAuth',
  failed: 'mcp.status.failed',
  disabled: 'mcp.status.disabled',
};

// Estado del CLI traducido. Uno que no conocemos se enseña tal cual (lo define el CLI y crece).
export function mcpStatusLabel(status: string): string {
  const key = STATUS_LABELS[status];
  return key === undefined ? status : t(key);
}

// Color del punto de estado de una fila (P-038 V12): el mismo criterio en las tres pestañas.
export type McpTone = 'ok' | 'attention' | 'error' | 'idle';

// Sin dato o desactivado: idle. Alguno falla: error. Alguno pide login o está pendiente (o el estado no es conocido):
// attention. Todos conectados: ok.
export function statusTone(statuses: readonly string[], disabled = false): McpTone {
  if (disabled || statuses.length === 0) return 'idle';
  if (statuses.includes('failed')) return 'error';
  return statuses.every((status) => status === 'connected') ? 'ok' : 'attention';
}

export type McpBadgeKind = McpOriginKind | 'connector' | 'plugin' | 'session';

export interface McpBadge {
  readonly kind: McpBadgeKind;
  readonly label: string;
}

export type McpRowKind = 'server' | 'connector' | 'plugin';

export interface McpTableRow {
  readonly key: string;
  readonly name: string;
  readonly kind: McpRowKind;
  readonly typeLabel: string;
  readonly badges: readonly McpBadge[];
  readonly accounts: readonly string[]; // configDir
  readonly statusLabel: string;
  readonly tone: McpTone;
  // Un común apagado (lo demás nunca lo está): el contador y el filtro «Con problemas» no lo cuentan aunque falle.
  readonly disabled: boolean;
  readonly inventory: McpInventoryRow | null;
  // Nombre tal cual lo reporta el CLI (`plugin:figma:figma`): es el que entiende `mcp_authenticate`.
  readonly cliName: string;
  // Cuentas (configDir) cuyo CLI dijo `needs-auth`: una accion «Autenticar» por cada una.
  readonly needsAuth: readonly string[];
  // Pastillas «Proveedores» y la insignia «Solo X» (null = de Mage o de nadie).
  readonly providers: readonly McpProviderFamily[];
  readonly ownedBy: McpProviderFamily | null;
}

// Lo que solo conoce el CLI de Claude (conectores, plugins, lo de otra carpeta) es suyo.
const CLAUDE_ONLY = { providers: ['claude'] as const, ownedBy: 'claude' as const };

const TRANSPORT_LABELS = { stdio: 'mcp.transport.stdio', http: 'mcp.transport.http', sse: 'mcp.transport.sse' } as const satisfies Readonly<Record<McpTransport, string>>;

// Estado por cuenta: lo sondeado con `mcp_status` manda; si una cuenta no se sondeo, vale lo que
// reporto el ultimo `session_init` de cualquiera de sus pestañas.
export function mergeLiveStatuses(
  probed: McpStatusByAccount,
  sessions: readonly { readonly accountId: string; readonly servers: readonly McpServerStatus[] }[],
): McpStatusByAccount {
  const merged: Record<string, readonly McpLiveStatus[]> = {};
  for (const session of sessions) {
    if (session.servers.length === 0) continue;
    merged[session.accountId] = session.servers.map((server) => ({ ...server, scope: null }));
  }
  return { ...merged, ...probed };
}

// Filas de la tabla: primero lo que hay en ficheros; despues los conectores de claude.ai y los plugins,
// que solo se conocen por lo que reporta una sesion.
export function buildMcpTable(inventory: McpInventory | null, statuses: McpStatusByAccount): readonly McpTableRow[] {
  const byName = indexStatuses(statuses);
  const rows = (inventory?.rows ?? []).map((row) => serverRow(row, byName.get(row.name) ?? []));
  const known = new Set(rows.map((row) => row.name));
  for (const [name, reports] of byName) {
    if (known.has(name)) continue;
    const extra = sessionOnlyRow(name, reports);
    if (extra !== null) rows.push(extra);
  }
  return rows;
}

interface StatusReport {
  readonly accountId: string;
  readonly status: McpLiveStatus;
}

function indexStatuses(statuses: McpStatusByAccount): Map<string, StatusReport[]> {
  const byName = new Map<string, StatusReport[]>();
  for (const [accountId, list] of Object.entries(statuses)) {
    for (const status of list) byName.set(status.name, [...(byName.get(status.name) ?? []), { accountId, status }]);
  }
  return byName;
}

// Un común activo con un valor guardado que no se puede leer no se carga en ninguna sesión: es un fallo, diga lo que
// diga el último estado (que puede ser de antes de perderlo).
function serverStatus(row: McpInventoryRow, reports: readonly StatusReport[]): Pick<McpTableRow, 'statusLabel' | 'tone'> {
  if (row.disabled) return { statusLabel: mcpStatusLabel('disabled'), tone: 'idle' };
  if (row.missingValues.length > 0) return { statusLabel: t('mcp.status.missingValues'), tone: 'error' };
  return { statusLabel: summarizeStatus(reports), tone: statusTone(reports.map((report) => report.status.status)) };
}

function serverRow(row: McpInventoryRow, reports: readonly StatusReport[]): McpTableRow {
  return {
    key: `server:${row.name}`,
    name: row.name,
    kind: 'server',
    typeLabel: t(TRANSPORT_LABELS[row.transport]),
    badges: row.origins.map((origin) => ({ kind: origin.kind, label: renderLocalized(t, origin.label) })),
    accounts: row.accounts,
    ...serverStatus(row, reports),
    disabled: row.disabled,
    inventory: row,
    cliName: row.name,
    needsAuth: row.disabled ? [] : accountsNeedingAuth(reports),
    providers: row.providers,
    ownedBy: row.ownedBy,
  };
}

function sessionOnlyRow(name: string, reports: readonly StatusReport[]): McpTableRow | null {
  const accounts = [...new Set(reports.map((report) => report.accountId))];
  const statusLabel = summarizeStatus(reports);
  const live = { cliName: name, needsAuth: accountsNeedingAuth(reports), tone: statusTone(reports.map((report) => report.status.status)), disabled: false, ...CLAUDE_ONLY };
  const isConnector = name.startsWith(CONNECTOR_PREFIX) || reports.some((report) => report.status.scope === CONNECTOR_SCOPE);
  if (isConnector) {
    const display = name.startsWith(CONNECTOR_PREFIX) ? name.slice(CONNECTOR_PREFIX.length) : name;
    const badges = [{ kind: 'connector' as const, label: 'claude.ai' }];
    return { key: `connector:${name}`, name: display, kind: 'connector', typeLabel: t('mcp.type.claudeAiConnector'), badges, accounts, statusLabel, inventory: null, ...live };
  }
  const plugin = parsePluginServer(name);
  if (plugin !== null) {
    const badges = [{ kind: 'plugin' as const, label: t('mcp.badge.plugin', { plugin: plugin.plugin }) }];
    return { key: `plugin:${name}`, name: plugin.server, kind: 'plugin', typeLabel: t('mcp.type.plugin'), badges, accounts, statusLabel, inventory: null, ...live };
  }
  // Una sesion lo cargo pero no esta en ninguno de los ficheros leidos (p. ej. el `.mcp.json` de otra
  // carpeta): se enseña igual, con su estado.
  const badges = [{ kind: 'session' as const, label: t('mcp.badge.session') }];
  return { key: `session:${name}`, name, kind: 'server', typeLabel: '—', badges, accounts, statusLabel, inventory: null, ...live };
}

function accountsNeedingAuth(reports: readonly StatusReport[]): readonly string[] {
  return [...new Set(reports.filter((report) => report.status.status === NEEDS_AUTH).map((report) => report.accountId))];
}

function parsePluginServer(name: string): { readonly plugin: string; readonly server: string } | null {
  if (!name.startsWith(PLUGIN_PREFIX)) return null;
  const [plugin, ...rest] = name.slice(PLUGIN_PREFIX.length).split(':');
  if (plugin === undefined || plugin.length === 0 || rest.length === 0) return null;
  return { plugin, server: rest.join(':') };
}

// Un estado si todas las cuentas dicen lo mismo; si no, cada uno con cuantas lo dicen.
export function summarizeStatus(reports: readonly { readonly status: McpLiveStatus }[]): string {
  if (reports.length === 0) return NO_STATUS;
  const counts = new Map<string, number>();
  for (const report of reports) {
    const label = mcpStatusLabel(report.status.status);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (counts.size === 1) return [...counts.keys()][0]!;
  return [...counts.entries()].map(([label, count]) => `${label} (${count})`).join(' · ');
}

// Pestaña «Servidores»: todo menos los conectores de claude.ai, que tienen la suya.
export const isServerRow = (row: McpTableRow): boolean => row.kind !== 'connector';

// El recuento junto al título de cada pestaña de «MCP y conectores».
export interface McpTabCounts {
  readonly servers: number;
  readonly connectors: number;
  readonly extensions: number;
}

export function mcpTabCounts(table: readonly McpTableRow[], extensionCount: number): McpTabCounts {
  const servers = table.filter(isServerRow).length;
  return { servers, connectors: table.length - servers, extensions: extensionCount };
}

// El resumen de una fila de Servidores en una línea: de dónde viene y quién lo carga («Común de Mage · se carga en
// Claude, Codex · 3 cuentas»). El detalle por proveedor y cuenta solo sale al abrir el registro.
export function serverSummary(row: McpTableRow): string {
  const isCommon = row.inventory !== null && row.inventory.common !== null;
  const origin = isCommon ? t('mcp.summary.common') : row.badges[0]?.label;
  const parts = [origin, ...loadedInParts(row)];
  return parts.filter((part): part is string => part !== undefined).join(' · ');
}

function loadedInParts(row: McpTableRow): readonly string[] {
  if (row.providers.length === 0) return [t('mcp.summary.nowhere')];
  const providers = row.providers.map((family) => (family === 'agy' && row.inventory?.exportedToAgy === true ? t('mcp.summary.agyCopy') : MCP_FAMILY_LABELS[family]));
  const loaded = t('mcp.summary.loadedIn', { providers: providers.join(', ') });
  return row.accounts.length === 0 ? [loaded] : [loaded, t('mcp.summary.accounts', { count: row.accounts.length })];
}

// --- Inspector › MCP (lo que cargo UNA sesion) ------------------------------------------------

export interface McpSessionServerView extends McpServerStatus {
  readonly badge: McpBadge;
  readonly statusLabel: string;
}

// Insignia de un servidor que la sesion cargo DE VERDAD, por su nombre: comun si esta en mcp-common.json
// (si el mismo nombre existe tambien en la cuenta con otra config, gana el comun, verificado en D1), y
// los conectores y plugins por su prefijo medido.
export function tagSessionServers(servers: readonly McpServerStatus[], commonNames: readonly string[]): readonly McpSessionServerView[] {
  const common = new Set(commonNames);
  return servers.map((server) => ({ ...server, badge: sessionBadge(server.name, common), statusLabel: mcpStatusLabel(server.status) }));
}

function sessionBadge(name: string, common: ReadonlySet<string>): McpBadge {
  if (common.has(name)) return { kind: 'common', label: 'Mage' };
  if (name.startsWith(CONNECTOR_PREFIX)) return { kind: 'connector', label: 'claude.ai' };
  const plugin = parsePluginServer(name);
  if (plugin !== null) return { kind: 'plugin', label: t('mcp.badge.plugin', { plugin: plugin.plugin }) };
  return { kind: 'account', label: t('mcp.badge.accountOrProject') };
}

// --- «Autenticar» (punto 18) ----------------------------------------------------------------

export interface McpAuthMessage {
  readonly ok: boolean;
  readonly text: string;
}

// Lo que se enseña bajo el boton al terminar. Todo desenlace se dice: nunca se queda en silencio.
export function mcpAuthMessage(result: McpAuthResult): McpAuthMessage {
  switch (result.kind) {
    case 'connected':
      return { ok: true, text: t('mcp.auth.connected') };
    case 'opened':
      return { ok: true, text: t('mcp.auth.opened') };
    case 'timeout':
      return { ok: false, text: t('mcp.auth.timeout') };
    case 'error':
      return { ok: false, text: renderLocalized(t, result.message) };
  }
}

export const mcpAuthKey = (accountDir: string, serverName: string): string => `${accountDir}
${serverName}`;

// Los mensajes de «Autenticar» de UN servidor (uno por cuenta), con su clave.
export function authMessagesOf<T>(messages: Readonly<Record<string, T>>, serverName: string): readonly (readonly [string, T])[] {
  const suffix = mcpAuthKey('', serverName);
  return Object.entries(messages).filter(([key]) => key.endsWith(suffix));
}

// --- Pestaña «Conectores» (por proveedor y cuenta) ----------------------------------------------

export type McpConnectorKind = 'web' | 'plugin' | 'extension' | 'desktopOnly';

export interface McpConnectorRow {
  readonly key: string;
  readonly name: string;
  readonly kind: McpConnectorKind;
  readonly typeLabel: string; // Web · Complemento · Escritorio (como Claude Desktop)
  readonly statusLabel: string;
  readonly tone: McpTone;
  readonly cliName: string | null; // para «Conectar» (mcp_authenticate); null = sin acciones
  readonly needsAuth: boolean;
}

export interface McpConnectorGroup {
  readonly accountId: string;
  readonly checkedAt: string | null;
  readonly claudeAiEnabled: boolean;
  readonly rows: readonly McpConnectorRow[];
}

// D-7 de la 094 (tabla como Claude Desktop): web → Tipo «Web» y Autorización «Individual» (OAuth por cuenta); plugin →
// «Complemento», «—»; extensión de Mage → «Escritorio» con el chip «Personalizado», «—»; «Claude in Chrome» →
// «Escritorio» con el chip «Incluido», «—».
export type ConnectorChip = 'custom' | 'included' | null;
export function connectorColumns(kind: McpConnectorKind): { readonly chip: ConnectorChip; readonly individualAuth: boolean } {
  if (kind === 'web') return { chip: null, individualAuth: true };
  if (kind === 'extension') return { chip: 'custom', individualAuth: false };
  if (kind === 'desktopOnly') return { chip: 'included', individualAuth: false };
  return { chip: null, individualAuth: false };
}

export const CLAUDE_IN_CHROME = 'Claude in Chrome';
const DESKTOP_ONLY_LABEL = 'mcp.connectors.desktopOnly';
const CONNECTORS_OFF_LABEL = 'mcp.connectors.off';

export interface ConnectorGroupInput {
  readonly accountIds: readonly string[];
  readonly statuses: McpStatusByAccount; // lo sondeado/guardado y, si no, lo de las sesiones
  readonly cache: McpStatusCache;
  readonly extensions: readonly McpExtensionView[];
  readonly claudeAiOff: readonly string[];
}

// Un grupo por cuenta de Claude: sus conectores de claude.ai (Web), los de sus plugins (Complemento),
// las extensiones de Mage que carga (Escritorio) y «Claude in Chrome», que solo existe en Desktop.
export function buildClaudeConnectorGroups(input: ConnectorGroupInput): readonly McpConnectorGroup[] {
  return input.accountIds.map((accountId) => {
    const claudeAiEnabled = !input.claudeAiOff.includes(accountId);
    const reported = input.statuses[accountId] ?? [];
    const web = reported.filter(isConnectorStatus).map((status) => webRow(status, claudeAiEnabled));
    const plugins = reported.flatMap((status) => pluginRow(status) ?? []);
    const extensions = input.extensions
      .filter((ext) => ext.enabled && isInMcpScope(ext.onlyIn, { family: 'claude', accountId }))
      .map((ext) => extensionRow(ext, reported));
    const chrome: McpConnectorRow = { key: 'desktop:chrome', name: CLAUDE_IN_CHROME, kind: 'desktopOnly', typeLabel: t('mcp.connectors.type.desktop'), statusLabel: t(DESKTOP_ONLY_LABEL), tone: 'idle', cliName: null, needsAuth: false };
    return { accountId, checkedAt: input.cache[accountId]?.checkedAt ?? null, claudeAiEnabled, rows: [...web, ...plugins, ...extensions, chrome] };
  });
}

function isConnectorStatus(status: McpLiveStatus): boolean {
  return status.name.startsWith(CONNECTOR_PREFIX) || status.scope === CONNECTOR_SCOPE;
}

function webRow(status: McpLiveStatus, enabled: boolean): McpConnectorRow {
  const name = status.name.startsWith(CONNECTOR_PREFIX) ? status.name.slice(CONNECTOR_PREFIX.length) : status.name;
  const needsAuth = enabled && status.status === NEEDS_AUTH;
  return { key: `web:${status.name}`, name, kind: 'web', typeLabel: t('mcp.connectors.type.web'), statusLabel: enabled ? mcpStatusLabel(status.status) : t(CONNECTORS_OFF_LABEL), tone: statusTone([status.status], !enabled), cliName: status.name, needsAuth };
}

function pluginRow(status: McpLiveStatus): McpConnectorRow | null {
  const plugin = parsePluginServer(status.name);
  if (plugin === null) return null;
  return {
    key: `plugin:${status.name}`,
    name: t('mcp.connectors.pluginName', { server: plugin.server, plugin: plugin.plugin }),
    kind: 'plugin',
    typeLabel: t('mcp.connectors.type.plugin'),
    statusLabel: mcpStatusLabel(status.status),
    tone: statusTone([status.status]),
    cliName: status.name,
    needsAuth: status.status === NEEDS_AUTH,
  };
}

function extensionRow(ext: McpExtensionView, reported: readonly McpLiveStatus[]): McpConnectorRow {
  const live = reported.find((status) => status.name === ext.id);
  const liveLabel = live === undefined ? t('mcp.connectors.extensionActive') : mcpStatusLabel(live.status);
  const statusLabel = ext.problem === null ? liveLabel : renderLocalized(t, ext.problem);
  return { key: `ext:${ext.id}`, name: ext.displayName, kind: 'extension', typeLabel: t('mcp.connectors.type.desktop'), statusLabel, tone: ext.problem === null ? statusTone(live === undefined ? ['connected'] : [live.status]) : 'attention', cliName: null, needsAuth: false };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// «Última comprobación: hace 5 min». Una fecha que no se entiende se dice tal cual (no se inventa).
export function describeCheckedAt(iso: string | null, now: Date): string {
  if (iso === null) return t('mcp.checkedAt.never');
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return t('mcp.checkedAt.raw', { value: iso });
  const elapsed = Math.max(0, now.getTime() - time);
  if (elapsed < MINUTE_MS) return t('mcp.checkedAt.justNow');
  if (elapsed < HOUR_MS) return t('mcp.checkedAt.minutes', { count: Math.floor(elapsed / MINUTE_MS) });
  if (elapsed < DAY_MS) return t('mcp.checkedAt.hours', { count: Math.floor(elapsed / HOUR_MS) });
  return t('mcp.checkedAt.days', { count: Math.floor(elapsed / DAY_MS) });
}
