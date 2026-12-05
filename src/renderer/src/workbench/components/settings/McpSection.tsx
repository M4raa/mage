import { useEffect, useMemo, useState } from 'react';
import { useWorkbenchStore } from '../../workbenchStore';
import { useSharedConfigStore } from '../../sharedConfigStore';
import { useMcpStore } from '../../mcpStore';
import { mcpTabCounts, type McpBadge } from '../../mcpView';
import { McpConnectorsTab } from './McpConnectorsTab';
import { McpExtensionsTab } from './McpExtensionsTab';
import { McpServersTab } from './McpServersTab';
import { McpMageGroup } from './McpMageGroup';
import { MetaChip } from './McpRow';
import { NothingForProvider, useProviderFilter } from './ProviderFilterBar';
import { mcpRowMatchesFilter, showsProvider } from './providerFilterModel';
import { useMcpRows } from './useMcpRows';
import { useT } from '../../../i18n/uiLanguage';

// Mage solo escribe sus comunes. De lo demás ofrece «Copiar a comunes» y «Ver ubicación».

// La etiqueta es la clave del catálogo: se traduce al pintar.
const TABS = [
  { id: 'servers', label: 'mcp.tabs.servers' },
  { id: 'connectors', label: 'mcp.tabs.connectors' },
  { id: 'extensions', label: 'mcp.tabs.extensions' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function McpSection(): React.JSX.Element {
  const activeCwd = useWorkbenchStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.cwd);
  const load = useMcpStore((s) => s.load);
  const loadCache = useMcpStore((s) => s.loadCache);
  const loadExtensions = useMcpStore((s) => s.loadExtensions);
  const loadShared = useSharedConfigStore((s) => s.load);
  const extensionCount = useMcpStore((s) => s.extensions?.extensions.length ?? 0);
  const { statuses, table: allRows, servers: allServers } = useMcpRows();
  const filter = useProviderFilter();
  const table = useMemo(() => allRows.filter((row) => mcpRowMatchesFilter(filter, row)), [allRows, filter]);
  const servers = useMemo(() => allServers.filter((row) => mcpRowMatchesFilter(filter, row)), [allServers, filter]);
  const claudeShown = showsProvider(filter, 'claude');
  const counts = mcpTabCounts(table, claudeShown ? extensionCount : 0);
  const [tab, setTab] = useState<TabId>('servers');
  const t = useT();
  const activeTab = TABS.find((item) => item.id === tab);

  // Se relee al abrir: el usuario puede haber tocado cualquiera de los ficheros por fuera. La cache de
  // estado trae lo ultimo comprobado de cada cuenta, con su fecha, sin sondear.
  useEffect(() => {
    void load(activeCwd === undefined ? [] : [activeCwd]);
    void loadShared();
    void loadCache();
    void loadExtensions();
  }, [activeCwd, load, loadShared, loadCache, loadExtensions]);

  return (
    <div data-mcp-section="true" className="relative flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto p-[14px_16px]">
      <McpMageGroup />
      <div role="tablist" aria-label={t('mcp.section.tabsAria')} onKeyDown={(e) => moveTab(e, tab, setTab)} className="flex gap-[4px] border-b border-mg-border-subtle">
        {TABS.map((item) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            tabIndex={tab === item.id ? 0 : -1}
            data-mcp-tab={item.id}
            data-setting-label={item.label}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 px-[10px] py-[5px] text-ui-md ${tab === item.id ? 'border-mg-focus font-semibold text-mg-body' : 'border-transparent text-mg-sec hover:text-mg-body'}`}
          >
            {t(item.label)} <span className="font-mono text-ui-sm text-mg-muted">{counts[item.id]}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={activeTab === undefined ? undefined : t(activeTab.label)} className="flex flex-col gap-[12px]">
        {tab === 'servers' && <McpServersTab rows={servers} filter={filter} />}
        {tab === 'connectors' && <McpConnectorsTab statuses={statuses} filter={filter} />}
        {tab === 'extensions' && (claudeShown ? <McpExtensionsTab /> : <NothingForProvider filter={filter} />)}
      </div>
    </div>
  );
}

// Flechas izquierda/derecha entre pestañas (patron de tablist con roving tabindex). Se para el evento:
// el tablist de Configuracion, que envuelve a este, tambien escucha flechas.
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

function moveTab(e: React.KeyboardEvent<HTMLDivElement>, current: TabId, setTab: (id: TabId) => void): void {
  const step = ARROW_STEPS[e.key];
  if (step === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  const index = (TABS.findIndex((item) => item.id === current) + step + TABS.length) % TABS.length;
  const next = TABS[index]!.id;
  setTab(next);
  e.currentTarget.querySelector<HTMLElement>(`[data-mcp-tab="${next}"]`)?.focus();
}

export function OriginBadge({ badge }: { readonly badge: McpBadge }): React.JSX.Element {
  return <MetaChip>{badge.label}</MetaChip>;
}

