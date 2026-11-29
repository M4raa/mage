import { useEffect, useMemo } from 'react';
import { useWorkbenchStore } from '../../workbenchStore';
import { useMcpStore } from '../../mcpStore';
import { providerEntries } from '../../models';
import { isProviderListed } from './providersModel';
import { useProviderProbeStore } from './providerProbeStore';
import { accountProblems, mcpProblems, providerProblems, type NavBadgeView, type SectionKey } from './settingsSections';
import { useMcpRows } from './useMcpRows';

export type SettingsBadges = Readonly<Partial<Record<SectionKey, NavBadgeView>>>;

// Los contadores de problemas de la navegación de Ajustes. Se monta con el diálogo y lanza lo que antes lanzaban las
// secciones al abrirse: el sondeo de cada proveedor, una vez por apertura (los endpoints nuevos o con otra URL, al
// aparecer), y la lectura de los MCP (inventario y último estado guardado, sin sondear ningún CLI). Al cerrar Ajustes
// se olvida el sondeo de proveedores, para que la próxima apertura vuelva a comprobar.
export function useSettingsProblems(): SettingsBadges {
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const accounts = useWorkbenchStore((s) => s.accounts);
  const activeCwd = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.cwd);
  const probes = useProviderProbeStore((s) => s.probes);
  const probeAll = useProviderProbeStore((s) => s.probeAll);
  const reset = useProviderProbeStore((s) => s.reset);
  const loadMcp = useMcpStore((s) => s.load);
  const loadMcpCache = useMcpStore((s) => s.loadCache);
  const { servers } = useMcpRows();
  const entries = useMemo(() => providerEntries(customProviders), [customProviders]);
  // La clave resume lo que cambia el sondeo (id y URL): `entries` se reconstruye al tocar cualquier otro campo.
  const probeKey = entries.map((entry) => `${entry.id}|${entry.baseUrl ?? ''}`).join(';');

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void probeAll(entries.map((entry) => ({ id: entry.id, baseUrl: entry.baseUrl }))), [probeKey]);
  useEffect(() => reset, [reset]);
  useEffect(() => {
    void loadMcp(activeCwd === undefined ? [] : [activeCwd]);
    void loadMcpCache();
  }, [activeCwd, loadMcp, loadMcpCache]);

  const listed = entries.filter((entry) => isProviderListed(entry, probes[entry.id] ?? null));
  const providers = providerProblems(listed.map((entry) => ({ kind: entry.kind, probe: probes[entry.id] ?? null })));
  const accountCount = accountProblems(accounts);
  // Una sesión caducada se arregla iniciándola (ámbar); un endpoint que no responde es un fallo (rojo).
  const accountBadge: SettingsBadges = accountCount > 0 ? { accounts: { count: accountCount, tone: 'warn' } } : {};
  const providerBadge: SettingsBadges = providers > 0 ? { providers: { count: providers, tone: 'err' } } : {};
  const mcp = mcpProblems(servers);
  const mcpBadge: SettingsBadges = mcp === null ? {} : { mcp };
  return { ...accountBadge, ...providerBadge, ...mcpBadge };
}
