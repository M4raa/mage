import { useEffect, useMemo, useState } from 'react';
import type { Translate } from '@shared/i18n/translator';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { PLUGIN_COMPONENT_KINDS, type CachedProviderPlugins, type PluginComponentKind, type PluginProvider, type ProviderAccountParams, type ProviderHooksFile, type ProviderHooksView, type ProviderPluginView, type ProviderSkillView } from '@shared/providerCapabilities';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { useWorkbenchStore } from '../../workbenchStore';
import { pickClaudeAccount } from './capabilitiesModel';
import { formatDateTime } from '../../../i18n/format';
import { hookTitle, pluginMeta, pluginsView, providerAccounts, type PluginsView } from './providerCapabilitiesModel';
import { Note, SettingsField, SettingsGroup } from './SettingsKit';

// Plugins y hooks de Codex y de Gemini (agy), cada uno en su grupo y en su formato, en solo lectura: Mage no instala, activa
// ni traduce nada entre proveedores. Los de Claude siguen en sus pantallas de siempre.

const PROVIDER_META: Readonly<Record<PluginProvider, { readonly label: string; readonly cli: string }>> = {
  codex: { label: 'Codex', cli: 'codex' },
  agy: { label: 'Gemini', cli: 'agy' },
};

const COMPONENT_LABELS = {
  skills: 'settings.providerCaps.plugins.component.skills',
  agents: 'settings.providerCaps.plugins.component.agents',
  mcpServers: 'settings.providerCaps.plugins.component.mcpServers',
  hooks: 'settings.providerCaps.plugins.component.hooks',
} as const satisfies Record<PluginComponentKind, MessageKey>;

const SELECT_CLASS = 'min-w-0 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[7px] py-[5px] text-ui-lg text-mg-body';

// Lo cargado es de UNA cuenta: al cambiar de cuenta, hasta que llega la suya, se ve «leyendo» y no lo de la otra.
type Loaded<T> = { readonly key: string; readonly value: T | null; readonly error: string | null };

function useProviderData<T>(provider: PluginProvider, accountDir: string | null, load: (params: ProviderAccountParams) => Promise<T>): Loaded<T> | null {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const key = `${provider}|${accountDir ?? ''}`;
  useEffect(() => {
    if (accountDir === null) return undefined;
    let cancelled = false;
    load({ provider, accountDir })
      .then((value) => {
        if (!cancelled) setLoaded({ key, value, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoaded({ key, value: null, error: describeError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [provider, accountDir, key, load]);
  return loaded?.key === key ? loaded : null;
}

function useProviderAccount(provider: PluginProvider): { readonly accounts: readonly { readonly id: string; readonly alias: string }[]; readonly accountDir: string | null; readonly setPicked: (id: string) => void } {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const accounts = useMemo(() => providerAccounts(allAccounts, provider), [allAccounts, provider]);
  const [picked, setPicked] = useState<string | null>(null);
  return { accounts, accountDir: pickClaudeAccount(accounts.map((account) => account.id), picked, activeAccountId), setPicked };
}

function AccountSelect({ provider, accounts, value, onChange }: { readonly provider: PluginProvider; readonly accounts: readonly { readonly id: string; readonly alias: string }[]; readonly value: string; readonly onChange: (id: string) => void }): React.JSX.Element | null {
  const t = useT();
  if (accounts.length < 2) return null;
  return (
    <select data-provider-account={provider} aria-label={t('settings.providerCaps.account.aria', { provider: PROVIDER_META[provider].label })} value={value} onChange={(e) => onChange(e.target.value)} className={`${SELECT_CLASS} mb-[8px]`}>
      {accounts.map((account) => (
        <option key={account.id} value={account.id}>{account.alias}</option>
      ))}
    </select>
  );
}

function StateLine({ loaded, provider }: { readonly loaded: Pick<Loaded<unknown>, 'error'> | null; readonly provider: PluginProvider }): React.JSX.Element | null {
  const t = useT();
  if (loaded === null) return <p role="status" data-provider-state="loading" className="py-[10px] text-ui-md text-mg-ter">{t('settings.providerCaps.loading')}</p>;
  if (loaded.error === null) return null;
  return <div data-provider-state="error" data-provider={provider}><Note kind="err">{t('settings.providerCaps.error', { error: loaded.error })}</Note></div>;
}

function componentsText(t: Translate, plugin: ProviderPluginView): string {
  return PLUGIN_COMPONENT_KINDS.flatMap((kind) => {
    const found = plugin.components.find((component) => component.kind === kind);
    return found === undefined ? [] : [`${t(COMPONENT_LABELS[kind])}: ${found.names.join(', ')}`];
  }).join(' · ');
}

function pluginState(t: Translate, plugin: ProviderPluginView): string | null {
  if (plugin.enabled === null) return null;
  return t(plugin.enabled ? 'settings.providerCaps.plugins.enabled' : 'settings.providerCaps.plugins.disabled');
}

function PluginRow({ provider, plugin }: { readonly provider: PluginProvider; readonly plugin: ProviderPluginView }): React.JSX.Element {
  const t = useT();
  const meta = pluginMeta(plugin);
  const components = componentsText(t, plugin);
  const hint = [meta, components].filter((part) => part !== '').join(' — ');
  return (
    <SettingsField label={plugin.name} hint={hint === '' ? undefined : hint} data={{ 'data-provider-plugin': `${provider}:${plugin.id}` }}>
      <span className="text-ui-lg text-mg-ter">{pluginState(t, plugin)}</span>
    </SettingsField>
  );
}

const loadPlugins = (params: ProviderAccountParams): Promise<readonly ProviderPluginView[]> => window.mage.capabilitiesProviderPlugins(params);
const loadHooks = (params: ProviderAccountParams): Promise<ProviderHooksView> => window.mage.capabilitiesProviderHooks(params);

const loadCachedPlugins = (params: ProviderAccountParams): Promise<CachedProviderPlugins | null> => window.mage.capabilitiesProviderPluginsCached(params);

// La lista guardada sale al instante y la del CLI (que en Codex puede tardar más de un minuto) la reemplaza al llegar.
function usePluginsView(provider: PluginProvider, accountDir: string | null): PluginsView | null {
  const fresh = useProviderData(provider, accountDir, loadPlugins);
  const cached = useProviderData(provider, accountDir, loadCachedPlugins);
  if (accountDir === null) return null;
  return pluginsView({ cached: cached?.value ?? null, fresh: fresh?.value ?? null, error: fresh?.error ?? null });
}

function PluginsStateLine({ view, provider }: { readonly view: PluginsView; readonly provider: PluginProvider }): React.JSX.Element | null {
  const t = useT();
  if (view.kind === 'loading') return <StateLine loaded={null} provider={provider} />;
  if (view.kind === 'error') return <StateLine loaded={{ error: view.error }} provider={provider} />;
  if (view.fetchedAt === null) return null;
  const date = formatDateTime(view.fetchedAt);
  if (view.error !== null) return <div data-provider-state="stale" data-provider={provider}><Note kind="warn">{t('settings.providerCaps.plugins.stale', { error: view.error, date })}</Note></div>;
  return <p role="status" data-provider-state="refreshing" className="py-[6px] text-ui-md text-mg-ter">{t('settings.providerCaps.plugins.refreshing', { date })}</p>;
}

export function ProviderPluginsGroup({ provider }: { readonly provider: PluginProvider }): React.JSX.Element {
  const t = useT();
  const meta = PROVIDER_META[provider];
  const { accounts, accountDir, setPicked } = useProviderAccount(provider);
  const view = usePluginsView(provider, accountDir);
  const plugins = view?.kind === 'shown' ? view.plugins : null;
  return (
    <SettingsGroup title={meta.label} note={t('settings.providerCaps.plugins.readOnly', { provider: meta.label, cli: meta.cli })}>
      <div data-provider-group={`plugins:${provider}`} className="pt-[8px]">
        {accountDir === null && <p className="text-ui-lg text-mg-muted">{t('settings.providerCaps.noAccounts', { provider: meta.label })}</p>}
        {accountDir !== null && <AccountSelect provider={provider} accounts={accounts} value={accountDir} onChange={setPicked} />}
        {view !== null && <PluginsStateLine view={view} provider={provider} />}
        {plugins !== null && plugins.length === 0 && <p data-provider-empty={provider} className="py-[6px] text-ui-lg text-mg-ter">{t('settings.providerCaps.plugins.empty', { provider: meta.label })}</p>}
        {plugins?.map((plugin) => <PluginRow key={plugin.id} provider={provider} plugin={plugin} />)}
      </div>
    </SettingsGroup>
  );
}

const loadSkills = (params: ProviderAccountParams): Promise<readonly ProviderSkillView[]> => window.mage.capabilitiesProviderSkills(params);

function SkillRow({ skill }: { readonly skill: ProviderSkillView }): React.JSX.Element {
  const t = useT();
  return (
    <SettingsField label={`/${skill.name}`} hint={skill.description === '' ? undefined : skill.description} data={{ 'data-provider-skill': `codex:${skill.name}` }}>
      <span className="text-ui-lg text-mg-ter">{skill.system ? t('settings.providerCaps.skills.system') : null}</span>
    </SettingsField>
  );
}

// Las skills de Codex (`<CODEX_HOME>/skills`), en solo lectura: Mage no las copia entre proveedores. Agy no tiene grupo: sus
// skills viajan dentro de sus plugins.
export function ProviderSkillsGroup(): React.JSX.Element {
  const t = useT();
  const provider: PluginProvider = 'codex';
  const meta = PROVIDER_META[provider];
  const { accounts, accountDir, setPicked } = useProviderAccount(provider);
  const loaded = useProviderData(provider, accountDir, loadSkills);
  const skills = loaded?.value ?? null;
  return (
    <SettingsGroup title={meta.label} note={t('settings.providerCaps.skills.readOnly', { provider: meta.label })}>
      <div data-provider-group={`skills:${provider}`} className="pt-[8px]">
        {accountDir === null && <p className="text-ui-lg text-mg-muted">{t('settings.providerCaps.noAccounts', { provider: meta.label })}</p>}
        {accountDir !== null && <AccountSelect provider={provider} accounts={accounts} value={accountDir} onChange={setPicked} />}
        {accountDir !== null && <StateLine loaded={loaded} provider={provider} />}
        {skills !== null && skills.length === 0 && <p data-provider-empty={provider} className="py-[6px] text-ui-lg text-mg-ter">{t('settings.providerCaps.skills.empty', { provider: meta.label })}</p>}
        {skills?.map((skill) => <SkillRow key={skill.folder + skill.system} skill={skill} />)}
      </div>
    </SettingsGroup>
  );
}

function HookRows({ provider, file }: { readonly provider: PluginProvider; readonly file: ProviderHooksFile }): React.JSX.Element {
  const t = useT();
  return (
    <div data-provider-hooks-file={provider}>
      <p className="py-[4px] font-mono text-ui-md text-mg-ter">{t('settings.providerCaps.hooks.file', { path: file.path })}</p>
      {file.error !== null && <Note kind="err">{t('settings.providerCaps.error', { error: file.error })}</Note>}
      {file.unrecognized > 0 && <Note kind="warn">{t('settings.providerCaps.hooks.unrecognized', { count: file.unrecognized })}</Note>}
      {file.hooks.map((hook, index) => (
        <SettingsField
          key={`${hook.group ?? ''}|${hook.event}|${hook.matcher ?? ''}|${index}`}
          label={hookTitle(hook)}
          hint={<span className="font-mono">{hook.command}</span>}
          data={{ 'data-provider-hook': `${provider}:${hook.event}` }}
        >
          <span className="text-ui-md text-mg-ter">{[hook.group === null ? null : t('settings.providerCaps.hooks.fromPlugin', { plugin: hook.group }), hook.timeoutSec === null ? null : t('settings.providerCaps.hooks.timeout', { seconds: hook.timeoutSec })].filter((part) => part !== null).join(' · ')}</span>
        </SettingsField>
      ))}
    </div>
  );
}

export function ProviderHooksGroup({ provider }: { readonly provider: PluginProvider }): React.JSX.Element {
  const t = useT();
  const meta = PROVIDER_META[provider];
  const { accounts, accountDir, setPicked } = useProviderAccount(provider);
  const loaded = useProviderData(provider, accountDir, loadHooks);
  const view = loaded?.value ?? null;
  return (
    <SettingsGroup title={meta.label} note={t('settings.providerCaps.hooks.readOnly', { provider: meta.label })}>
      <div data-provider-group={`hooks:${provider}`} className="pt-[8px]">
        {accountDir === null && <p className="text-ui-lg text-mg-muted">{t('settings.providerCaps.noAccounts', { provider: meta.label })}</p>}
        {accountDir !== null && <AccountSelect provider={provider} accounts={accounts} value={accountDir} onChange={setPicked} />}
        {accountDir !== null && <StateLine loaded={loaded} provider={provider} />}
        {view !== null && view.file === null && <p data-provider-empty={provider} className="py-[6px] text-ui-lg text-mg-ter">{t('settings.providerCaps.hooks.none', { provider: meta.label })}</p>}
        {view !== null && view.file !== null && <HookRows provider={provider} file={view.file} />}
      </div>
    </SettingsGroup>
  );
}
