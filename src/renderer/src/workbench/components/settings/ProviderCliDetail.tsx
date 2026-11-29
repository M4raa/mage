import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID } from '@shared/providers';
import type { DefaultPermissionMode } from '@shared/settings';
import {
  defaultEffortForProvider,
  defaultModelForProvider,
  defaultPermissionForProvider,
  effortSettingKey,
  permissionSettingKey,
  probeErrorText,
  settingsEffortLevels,
  type ProviderEntry,
} from '../../models';
import {
  CODEX_BUILTIN_PROFILES,
  agyPermissionSteps,
  codexPermissionSteps,
  defaultPermissionModeAccountLabel,
  defaultPermissionSteps,
  effortStepLabel,
  effortSteps,
  permissionModeLabel,
} from '../../stepSliderModel';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { Dropdown } from '../Dropdown';
import { StepSlider } from '../StepSlider';
import { AgyProfileLinks } from './AgyProfileLinks';
import { offeredModels } from './providersModel';
import { useProviderProbeStore, type ProbeState } from './providerProbeStore';
import { BUTTON_CLASS, FormField, Note } from './SettingsKit';

// Detalle de un proveedor con CLI propio. Son ajustes simples: no hay Guardar, cada control escribe al momento (como
// escribían en la ficha de antes). «Automático» es siempre la primera opción y vale '': la conversación nueva reutiliza
// el último valor usado y, si no hay ninguno, el que decida el proveedor.
export function ProviderCliDetail({ entry }: { readonly entry: ProviderEntry }): React.JSX.Element {
  const probe = useProviderProbeStore((s) => s.probes[entry.id] ?? null);
  const defaults = useWorkbenchStore((s) => s.settings.defaultModelByProvider);
  const models = offeredModels(entry, probe?.result ?? null);
  const defaultModel = defaultModelForProvider(defaults, entry.id);
  return (
    <>
      <ExecutableField entry={entry} probe={probe} modelCount={models.length} />
      <ModelField entry={entry} models={models} value={defaultModel} />
      <EffortField entry={entry} models={models} defaultModel={defaultModel} />
      {entry.id === 'claude' && <ClaudePermissionField />}
      {(entry.id === CODEX_PROVIDER_ID || entry.id === AGY_PROVIDER_ID) && <CliPermissionField entry={entry} />}
      {entry.id === AGY_PROVIDER_ID && <AgyProfileLinks />}
    </>
  );
}

// A dónde apunta (la ruta del ejecutable detectada) y «Comprobar». Debajo, qué se pudo saber del catálogo: tres estados
// que no se disfrazan de otro (sondeando, sondeado con cuántos modelos, o no se pudo listar con el motivo exacto).
function ExecutableField({ entry, probe, modelCount }: { readonly entry: ProviderEntry; readonly probe: ProbeState | null; readonly modelCount: number }): React.JSX.Element {
  const t = useT();
  const run = useProviderProbeStore((s) => s.probe);
  const loading = probe === null || probe.loading;
  const path = probe?.result?.endpoint ?? (loading ? t('settings.providers.endpoint.locating') : t('settings.providers.endpoint.noPath'));
  return (
    <FormField labelKey="settings.providers.field.executable" hint={<ModelsLine probe={probe} count={modelCount} />}>
      <div className="flex items-center gap-[8px]">
        <div title={path} data-volatile-text="true" className="min-w-0 flex-1 truncate rounded-[7px] border border-mg-border-subtle bg-mg-code px-[8px] py-[6px] font-mono text-[11.5px] text-mg-body2">
          {path}
        </div>
        <button
          type="button"
          onClick={() => void run({ id: entry.id, baseUrl: entry.baseUrl })}
          disabled={loading}
          data-tip={t('settings.providers.recheck')}
          aria-label={t('settings.providers.recheckAria', { provider: entry.label })}
          className={`${BUTTON_CLASS} disabled:opacity-50`}
        >
          {loading ? t('settings.providers.checking') : t('settings.providers.check')}
        </button>
      </div>
    </FormField>
  );
}

function ModelsLine({ probe, count }: { readonly probe: ProbeState | null; readonly count: number }): React.JSX.Element {
  const t = useT();
  if (probe === null || probe.loading) return <>{t('settings.providers.models.loading')}</>;
  if (probe.failure !== null) return <span role="alert" className="text-mg-danger">{t('settings.providers.models.failure', { error: probe.failure })}</span>;
  const reason = probeErrorText(probe.result?.error ?? null);
  const listed = probe.result?.models !== null && probe.result?.models !== undefined;
  return (
    <>
      {listed ? t('settings.providers.models.offered', { count }) : t('settings.providers.models.declared', { count })}
      {reason !== null && <span className={listed ? '' : 'text-mg-warn-text'}> {reason}</span>}
    </>
  );
}

// El modelo por defecto de un proveedor que lee por sí solo su catálogo y su valor (lo usan los endpoints propios).
export function DefaultModelField({ entry }: { readonly entry: ProviderEntry }): React.JSX.Element {
  const probe = useProviderProbeStore((s) => s.probes[entry.id] ?? null);
  const defaults = useWorkbenchStore((s) => s.settings.defaultModelByProvider);
  return <ModelField entry={entry} models={offeredModels(entry, probe?.result ?? null)} value={defaultModelForProvider(defaults, entry.id)} />;
}

function ModelField({ entry, models, value }: { readonly entry: ProviderEntry; readonly models: ReturnType<typeof offeredModels>; readonly value: string }): React.JSX.Element {
  const setDefault = useWorkbenchStore((s) => s.setDefaultModelForProvider);
  const t = useT();
  return (
    <FormField labelKey="settings.providers.defaultModel">
      <DefaultSelect
        value={value}
        options={models.map((model) => ({ value: model.id, label: model.label }))}
        ariaLabel={t('settings.providers.defaultModelAria', { provider: entry.label })}
        onChange={(model) => setDefault(entry.id, model)}
      />
    </FormField>
  );
}

function EffortField({ entry, models, defaultModel }: { readonly entry: ProviderEntry; readonly models: ReturnType<typeof offeredModels>; readonly defaultModel: string }): React.JSX.Element | null {
  const defaults = useWorkbenchStore((s) => s.settings.defaultModelByProvider);
  const setDefault = useWorkbenchStore((s) => s.setDefaultModelForProvider);
  const t = useT();
  // Codex mide el esfuerzo por modelo: los del modelo elegido y, en «Automático», los de todos.
  const levels = settingsEffortLevels(entry.effortLevels, models, defaultModel);
  if (levels.length === 0) return null;
  const steps = effortSteps(levels);
  const value = defaultEffortForProvider(defaults, entry.id);
  return (
    <FormField labelKey="settings.providers.effort.label">
      <div className="flex">
        <StepSlider
          steps={steps}
          value={value}
          onChange={(effort) => setDefault(effortSettingKey(entry.id), effort)}
          ariaLabel={t('settings.providers.effort.aria', { provider: entry.label })}
          chipLabel={effortStepLabel(value)}
          chipSizers={steps.map((step) => step.label)}
          heading={t('settings.providers.effort.heading', { level: effortStepLabel(value) })}
          endLabels={[t('settings.providers.effort.faster'), t('settings.providers.effort.smarter')]}
          tip={t('settings.providers.effort.tip')}
        />
      </div>
    </FormField>
  );
}

// Permiso con el que arrancan las conversaciones nuevas de Claude: el deslizador del chat con una posición delante,
// «De la cuenta» (adopta el del CLI). «Omitir permisos» lleva un aviso fijo mientras esté elegido.
function ClaudePermissionField(): React.JSX.Element {
  const mode = useWorkbenchStore((s) => s.settings.defaultPermissionMode);
  const setMode = useWorkbenchStore((s) => s.setDefaultPermissionMode);
  const t = useT();
  const label = mode === '' ? defaultPermissionModeAccountLabel() : permissionModeLabel(mode);
  return (
    <FormField labelKey="settings.providers.permission.label">
      <div className="flex">
        <StepSlider
          steps={defaultPermissionSteps}
          value={mode}
          onChange={(next) => setMode(next as DefaultPermissionMode)}
          ariaLabel={t('settings.providers.permission.aria')}
          chipLabel={label}
          chipSizers={defaultPermissionSteps.map((step) => step.label)}
          heading={t('settings.providers.permission.heading', { mode: label })}
          endLabels={[t('settings.providers.permission.moreControl'), t('settings.providers.permission.moreAutonomy')]}
          tip={t('settings.providers.permission.tip')}
        />
      </div>
      {mode === 'bypassPermissions' && (
        <div data-testid="default-bypass-warning">
          <Note kind="warn">{t('settings.providers.permission.bypassWarning')}</Note>
        </div>
      )}
    </FormField>
  );
}

// Permiso de Codex y agy: los modos son los del CLI (los perfiles que Codex expuso al sondearse y, sin sondeo todavía,
// sus tres de serie; los de agy). «Automático» = el de siempre de ese CLI.
function CliPermissionField({ entry }: { readonly entry: ProviderEntry }): React.JSX.Element {
  const defaults = useWorkbenchStore((s) => s.settings.defaultModelByProvider);
  const setDefault = useWorkbenchStore((s) => s.setDefaultModelForProvider);
  const codexProfiles = useWorkbenchStore((s) => s.permissionModes?.codex ?? null);
  const t = useT();
  const steps = entry.id === CODEX_PROVIDER_ID ? codexPermissionSteps(codexProfiles ?? CODEX_BUILTIN_PROFILES) : agyPermissionSteps;
  return (
    <FormField labelKey="settings.providers.permission.label">
      <DefaultSelect
        value={defaultPermissionForProvider(defaults, entry.id)}
        options={steps.map((step) => ({ value: step.value, label: step.label }))}
        ariaLabel={t('settings.providers.permission.providerAria', { provider: entry.label })}
        onChange={(mode) => setDefault(permissionSettingKey(entry.id), mode)}
      />
    </FormField>
  );
}

interface DefaultSelectProps {
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly ariaLabel: string;
  readonly onChange: (value: string) => void;
}

// Un desplegable cuya primera opción es «Automático» (vale '').
function DefaultSelect({ value, options, ariaLabel, onChange }: DefaultSelectProps): React.JSX.Element {
  const t = useT();
  // En una fila (`flex`) para que el desplegable se alinee a la izquierda, como el resto de campos del formulario.
  return (
    <div className="flex">
      <Dropdown
        value={value}
        options={[{ value: '', label: t('settings.providers.automatic') }, ...options]}
        onChange={onChange}
        ariaLabel={ariaLabel}
        triggerClassName="w-[230px] text-left"
      />
    </div>
  );
}
