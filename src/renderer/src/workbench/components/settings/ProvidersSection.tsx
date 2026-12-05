import { useMemo } from 'react';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { Translate } from '@shared/i18n/translator';
import { CODEX_PROVIDER_ID, PROVIDER_TEMPLATES, type CustomProvider } from '@shared/providers';
import type { DefaultPermissionMode, RuntimeShell } from '@shared/settings';
import type { ToolAccessRule } from '@shared/toolAccess';
import {
  defaultEffortForProvider,
  defaultModelForProvider,
  defaultPermissionForProvider,
  probeErrorText,
  providerEntries,
  settingsEffortLevels,
  validateCustomProviderDraft,
  type ApiKeyUpdate,
  type ProviderEntry,
} from '../../models';
import {
  CODEX_BUILTIN_PROFILES,
  agyPermissionSteps,
  codexPermissionSteps,
  defaultPermissionModeAccountLabel,
  effortStepLabel,
  permissionModeLabel,
} from '../../stepSliderModel';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { ProviderLogo } from '../ProviderLogo';
import { nothingForProviderText, useProviderFilter } from './ProviderFilterBar';
import { filterByProvider, showsProvider } from './providerFilterModel';
import { ProviderCliDetail } from './ProviderCliDetail';
import { ProviderEndpointForm } from './ProviderEndpointForm';
import {
  EMPTY_ENDPOINT_DRAFT,
  endpointDraftFor,
  isProviderListed,
  modelLabelFor,
  offeredModels,
  parseEndpointExtras,
  type EndpointDraft,
} from './providersModel';
import { useProviderProbeStore, type ProbeState } from './providerProbeStore';
import { RecordList, type RecordListSpec, type RecordRowView } from './RecordList';
import { SegmentedField, SettingsField, SettingsGroup, SettingsPage } from './SettingsKit';

// Los CLI son ajustes simples que se aplican al momento; los endpoints propios se editan con Guardar/Cancelar y se
// quitan con confirmación (la clave de su bóveda no vuelve, así que sin Deshacer).

interface ProviderListDeps {
  readonly entries: readonly ProviderEntry[];
  readonly customProviders: readonly CustomProvider[];
  readonly probes: Readonly<Record<string, ProbeState>>;
  readonly defaults: Readonly<Record<string, string>>;
  readonly toolAccess: Readonly<Record<string, readonly ToolAccessRule[]>>;
  readonly claudePermission: DefaultPermissionMode;
  readonly codexProfiles: readonly string[] | null;
  readonly saveProvider: (provider: CustomProvider, apiKeyUpdate: ApiKeyUpdate) => Promise<void>;
  readonly removeProvider: (id: string) => void;
  readonly setDefaultModel: (providerId: string, model: string) => void;
  readonly setToolAccess: (providerId: string, rules: readonly ToolAccessRule[]) => void;
  readonly t: Translate;
}

// El permiso con el que arrancan los chats nuevos, tal como lo dice la fila. «Automático» = el de siempre del CLI.
function permissionLabel(entry: ProviderEntry, deps: ProviderListDeps): string {
  if (entry.id === 'claude') return deps.claudePermission === '' ? defaultPermissionModeAccountLabel() : permissionModeLabel(deps.claudePermission);
  const value = defaultPermissionForProvider(deps.defaults, entry.id);
  if (value === '') return deps.t('settings.providers.automatic');
  const steps = entry.id === CODEX_PROVIDER_ID ? codexPermissionSteps(deps.codexProfiles ?? CODEX_BUILTIN_PROFILES) : agyPermissionSteps;
  return steps.find((step) => step.value === value)?.label ?? value;
}

function cliRow(entry: ProviderEntry, deps: ProviderListDeps): RecordRowView {
  const models = offeredModels(entry, deps.probes[entry.id]?.result ?? null);
  const modelId = defaultModelForProvider(deps.defaults, entry.id);
  const hasEffort = settingsEffortLevels(entry.effortLevels, models, modelId).length > 0;
  const parts = [
    modelLabelFor(models, modelId) ?? deps.t('settings.providers.automatic'),
    hasEffort ? deps.t('settings.providers.summary.effort', { level: effortStepLabel(defaultEffortForProvider(deps.defaults, entry.id)) }) : null,
    permissionLabel(entry, deps),
  ];
  const unasked = entry.id === 'claude' && deps.claudePermission === 'bypassPermissions';
  const version = deps.probes[entry.id]?.result?.version;
  return {
    title: entry.label,
    lead: <ProviderLogo providerId={entry.id} label={entry.label} size={22} />,
    sub: parts.filter((part) => part !== null).join(' · '),
    side: version === undefined ? undefined : <span data-provider-version={entry.id} className="font-mono">{version}</span>,
    note: unasked ? { text: deps.t('settings.providers.summary.unasked'), tone: 'warn' } : undefined,
    data: { 'data-provider-card': entry.id },
  };
}

function endpointRow(entry: ProviderEntry, deps: ProviderListDeps): RecordRowView {
  const probe = deps.probes[entry.id] ?? null;
  const reason = probe === null || probe.loading ? null : (probe.failure ?? probeErrorText(probe.result?.error ?? null));
  const data = { 'data-provider-card': entry.id } as const;
  if (reason !== null) return { title: entry.label, dot: 'err', note: { text: reason, tone: 'err' }, data };
  const models = entry.models.map((model) => model.id).join(', ');
  return { title: entry.label, sub: `${entry.baseUrl ?? ''} · ${models}`, subMono: true, dot: probe === null || probe.loading ? 'off' : 'ok', data };
}

// Alta o edición: valida con las reglas de siempre y guarda el endpoint y su clave. Lanza el motivo si no vale.
async function saveEndpoint(deps: ProviderListDeps, draft: EndpointDraft, editingId: string | null): Promise<string> {
  const result = validateCustomProviderDraft(draft, deps.customProviders, editingId);
  if (!result.ok) throw new Error(result.message);
  await deps.saveProvider(result.provider, result.apiKeyUpdate);
  return result.provider.id;
}

async function saveEndpointWithExtras(deps: ProviderListDeps, draft: EndpointDraft, editingId: string): Promise<string> {
  const extras = parseEndpointExtras(draft);
  if (!extras.ok) throw new Error(extras.errors.map((error) => renderLocalized(deps.t, error)).join(' '));
  const id = await saveEndpoint(deps, draft, editingId);
  deps.setDefaultModel(id, extras.defaultModel);
  deps.setToolAccess(id, extras.rules);
  return id;
}

function validationMessage(deps: ProviderListDeps, draft: EndpointDraft): string | null {
  const result = validateCustomProviderDraft(draft, deps.customProviders, null);
  if (!result.ok) return result.message;
  const extras = parseEndpointExtras(draft);
  return extras.ok ? null : extras.errors.map((error) => renderLocalized(deps.t, error)).join(' ');
}

export function providerListSpec(deps: ProviderListDeps): RecordListSpec<ProviderEntry, EndpointDraft> {
  const { t } = deps;
  const cliGroup = t('settings.providers.group.cli');
  const customGroup = t('settings.providers.group.custom');
  return {
    listKey: 'providers',
    items: deps.entries,
    idOf: (entry) => entry.id,
    row: (entry) => (entry.custom ? endpointRow(entry, deps) : cliRow(entry, deps)),
    groupOf: (entry) => (entry.custom ? customGroup : cliGroup),
    groupOrder: [cliGroup, customGroup],
    toDraft: (entry) => endpointDraftFor(entry, deps.customProviders, deps),
    renderForm: ({ item, draft, setDraft }) =>
      item !== null && !item.custom ? <ProviderCliDetail entry={item} /> : <ProviderEndpointForm item={item} draft={draft} setDraft={setDraft} />,
    validate: (draft) => validationMessage(deps, draft),
    canSave: (entry) => entry.custom,
    save: (entry, draft) => saveEndpointWithExtras(deps, draft, entry.id),
    create: (draft) => saveEndpoint(deps, draft, null),
    canRemove: (entry) => entry.custom,
    remove: (entry) => deps.removeProvider(entry.id),
    removeText: (entry) => t('settings.providers.removeConfirm', { name: entry.label }),
    addLabel: t('settings.providers.addProvider'),
    addLabelKey: 'settings.providers.addProvider',
    createLabel: t('settings.providers.add'),
    templates: PROVIDER_TEMPLATES.map((template) => ({
      id: template.label,
      label: template.label,
      draft: { ...EMPTY_ENDPOINT_DRAFT, label: template.label, baseUrl: template.baseUrl, models: template.modelIds.join(', ') },
    })),
    empty: { title: t('settings.providers.emptyTitle'), text: t('settings.providers.emptyText') },
    state: 'ready',
  };
}

export function ProvidersSection(): React.JSX.Element {
  const t = useT();
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const defaults = useWorkbenchStore((s) => s.settings.defaultModelByProvider);
  const claudePermission = useWorkbenchStore((s) => s.settings.defaultPermissionMode);
  const codexProfiles = useWorkbenchStore((s) => s.permissionModes?.codex ?? null);
  const saveProvider = useWorkbenchStore((s) => s.saveCustomProvider);
  const removeProvider = useWorkbenchStore((s) => s.removeCustomProvider);
  const toolAccess = useWorkbenchStore((s) => s.settings.runtimeToolAccess);
  const setDefaultModel = useWorkbenchStore((s) => s.setDefaultModelForProvider);
  const setToolAccess = useWorkbenchStore((s) => s.setRuntimeToolAccess);
  const probes = useProviderProbeStore((s) => s.probes);
  const entries = useMemo(() => providerEntries(customProviders), [customProviders]);
  const filter = useProviderFilter();
  const listed = filterByProvider(entries.filter((entry) => isProviderListed(entry, probes[entry.id] ?? null)), filter, (entry) => entry.id);
  const base = providerListSpec({
    entries: listed, customProviders, probes, defaults, toolAccess, claudePermission, codexProfiles,
    saveProvider, removeProvider, setDefaultModel, setToolAccess, t,
  });
  // Con «Otros» y sin endpoints vale el vacío de siempre, que explica cómo añadir uno.
  const spec = filter === 'all' || filter === 'other' || listed.length > 0 ? base : { ...base, empty: { title: nothingForProviderText(t, filter) } };
  // `data-providers-probing`: mientras algún proveedor sigue sondeándose (o aún no se ha lanzado), la lista puede
  // cambiar —un CLI que no está se esconde al resolverse—; verify:gui espera a que valga «false» para medir.
  const probing = entries.some((entry) => probes[entry.id] === undefined || probes[entry.id]?.loading === true);
  return (
    <SettingsPage wide>
      <div data-providers-probing={probing ? 'true' : 'false'}>
        <RecordList spec={spec} />
      </div>
      {showsProvider(filter, 'other') && <RuntimeShellGroup />}
    </SettingsPage>
  );
}

// Con qué shell ejecutan comandos los modelos sin CLI (los que añade el usuario y corre el runtime de Mage). Bash y
// PowerShell son nombres de producto; la opción automática se traduce al pintar.
function RuntimeShellGroup(): React.JSX.Element {
  const shell = useWorkbenchStore((s) => s.settings.runtimeShell);
  const setShell = useWorkbenchStore((s) => s.setRuntimeShell);
  const t = useT();
  const options: readonly { value: RuntimeShell; label: string }[] = [
    { value: 'auto', label: t('settings.providers.shell.auto') },
    { value: 'bash', label: 'Bash' },
    { value: 'powershell', label: 'PowerShell' },
  ];
  return (
    <SettingsGroup labelKey="settings.providers.shell.label">
      <div data-testid="runtime-shell">
        <SettingsField labelKey="settings.providers.shell.field" hint={t('settings.providers.shell.tip')}>
          <SegmentedField value={shell} options={options} onChange={setShell} ariaLabel={t('settings.providers.shell.aria')} />
        </SettingsField>
      </div>
    </SettingsGroup>
  );
}
