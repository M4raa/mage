import { useState } from 'react';
import { applyRuntimeProbe, probeErrorText, runtimeProbeSummary, type CustomProviderDraft, type ToolsChoice } from '../../models';
import { describeError } from '../../describeError';
import { useT } from '../../../i18n/uiLanguage';
import { Dropdown } from '../Dropdown';
import { BUTTON_CLASS, FormField, GHOST_BUTTON_CLASS, PRIMARY_BUTTON_CLASS, TextField } from './SettingsKit';

// Formulario de un endpoint propio (runtime de Mage). La API key va en un campo de contraseña y sube a la bóveda
// cifrada de main al guardar; la guardada NO vuelve nunca, así que al editar el campo sale vacío y solo se dice que
// hay una (escribir otra la sustituye; la casilla la quita). Lo comparten el detalle de Proveedores y el alta
// «Local» de cuentas.

// La etiqueta es la CLAVE del catálogo: se traduce al pintar.
const TOOLS_OPTIONS = [
  { value: 'auto', label: 'settings.providers.tools.auto' },
  { value: 'yes', label: 'settings.providers.tools.yes' },
  { value: 'no', label: 'settings.providers.tools.no' },
] as const;
// URL de ejemplo del placeholder: no se traduce.
const BASE_URL_EXAMPLE = 'http://localhost:11434/v1';

interface FieldsProps {
  // Id del proveedor ya guardado (su clave sale de la bóveda al probar); null = uno nuevo.
  readonly providerId: string | null;
  readonly draft: CustomProviderDraft;
  readonly savedApiKey: boolean;
  readonly onChange: (changes: Partial<CustomProviderDraft>) => void;
  // Id del aviso de error que describe la URL, si lo hay.
  readonly urlErrorId?: string;
}

export function ProviderFormFields({ providerId, draft, savedApiKey, onChange, urlErrorId }: FieldsProps): React.JSX.Element {
  const t = useT();
  return (
    <>
      <FormField labelKey="settings.providers.field.name">
        <TextField value={draft.label} onChange={(label) => onChange({ label })} ariaLabel={t('settings.providers.form.nameAria')} placeholder={t('settings.providers.form.namePlaceholder')} />
      </FormField>
      <FormField labelKey="settings.providers.field.url">
        <TextField
          value={draft.baseUrl}
          onChange={(baseUrl) => onChange({ baseUrl })}
          ariaLabel={t('settings.providers.form.urlAria')}
          placeholder={t('settings.providers.form.urlPlaceholder', { example: BASE_URL_EXAMPLE })}
          mono
          invalid={urlErrorId !== undefined}
          describedBy={urlErrorId}
        />
      </FormField>
      <FormField labelKey="settings.providers.field.apiKey">
        <TextField
          secret
          value={draft.apiKey}
          onChange={(apiKey) => onChange({ apiKey })}
          ariaLabel={t('settings.providers.form.apiKeyAria')}
          placeholder={savedApiKey ? t('settings.providers.form.savedKeyPlaceholder') : t('settings.providers.form.apiKeyPlaceholder')}
        />
        {savedApiKey && (
          <label className="flex items-center gap-[6px] text-[11px] text-mg-sec">
            <input type="checkbox" checked={draft.forgetApiKey} onChange={(e) => onChange({ forgetApiKey: e.target.checked })} />
            {t('settings.providers.form.forgetKey')}
          </label>
        )}
      </FormField>
      <FormField labelKey="settings.providers.field.context">
        <TextField value={draft.contextWindow} onChange={(contextWindow) => onChange({ contextWindow })} ariaLabel={t('settings.providers.form.contextAria')} placeholder={t('settings.providers.form.contextPlaceholder')} mono numeric />
      </FormField>
      <FormField labelKey="settings.providers.field.models">
        <TextField value={draft.models} onChange={(models) => onChange({ models })} ariaLabel={t('settings.providers.form.modelsAria')} placeholder={t('settings.providers.form.modelsPlaceholder')} mono />
      </FormField>
      <FormField labelKey="settings.providers.field.tools">
        <div className="flex">
          <Dropdown
            value={draft.supportsTools}
            options={TOOLS_OPTIONS.map((option) => ({ value: option.value, label: t(option.label) }))}
            onChange={(value) => onChange({ supportsTools: value as ToolsChoice })}
            ariaLabel={t('settings.providers.form.toolsAria')}
            tip={t('settings.providers.form.toolsTip')}
            triggerClassName="w-[230px]"
          />
        </div>
      </FormField>
      <ConnectionTest providerId={providerId} draft={draft} onChange={onChange} />
    </>
  );
}

// «Probar conexión»: pide a main los modelos, la ventana y las herramientas del servidor y los vuelca en el formulario.
// No guarda nada.
function ConnectionTest({ providerId, draft, onChange }: Pick<FieldsProps, 'providerId' | 'draft' | 'onChange'>): React.JSX.Element {
  const [testing, setTesting] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const t = useT();
  const test = (): void => {
    setTesting(true);
    setStatus(null);
    window.mage
      .probeRuntime({ providerId, baseUrl: draft.baseUrl })
      .then((result) => {
        setStatus(probeErrorText(result.error) ?? runtimeProbeSummary(result));
        if (result.error === null) onChange(applyRuntimeProbe(draft, result));
      })
      .catch((err: unknown) => setStatus(describeError(err)))
      .finally(() => setTesting(false));
  };
  return (
    <div className="flex flex-col gap-[6px]">
      <div>
        <button type="button" onClick={test} disabled={testing || draft.baseUrl.trim().length === 0} data-runtime-probe="true" className={`${BUTTON_CLASS} disabled:opacity-50`}>
          {testing ? t('settings.providers.form.testing') : t('settings.providers.form.test')}
        </button>
      </div>
      {status !== null && (
        <div role="status" data-runtime-probe-status="true" className="text-[11px] leading-[1.45] text-mg-sec">
          {status}
        </div>
      )}
    </div>
  );
}

interface FormProps {
  readonly idSuffix: string;
  readonly providerId?: string | null;
  readonly draft: CustomProviderDraft;
  readonly savedApiKey: boolean;
  readonly error: string | null;
  readonly submitLabel: string;
  readonly onChange: (changes: Partial<CustomProviderDraft>) => void;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}

// El formulario suelto, con su error y sus botones (alta «Local» de cuentas). El detalle de Proveedores usa solo los
// campos: sus botones son los de la lista de registros.
export function ProviderForm({ idSuffix, providerId = null, draft, savedApiKey, error, submitLabel, onChange, onSubmit, onCancel }: FormProps): React.JSX.Element {
  const errorId = `provider-error-${idSuffix}`;
  const t = useT();
  return (
    <div className="flex flex-col gap-[12px] rounded-mg-card border border-mg-border-ctrl bg-mg-code p-[12px]">
      <ProviderFormFields providerId={providerId} draft={draft} savedApiKey={savedApiKey} onChange={onChange} urlErrorId={error === null ? undefined : errorId} />
      {error !== null && (
        <div id={errorId} role="alert" className="text-[11px] text-mg-danger">
          {error}
        </div>
      )}
      <div className="flex items-center gap-[6px]">
        <button type="button" onClick={onSubmit} className={PRIMARY_BUTTON_CLASS}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} className={GHOST_BUTTON_CLASS}>
          {t('settings.providers.form.cancel')}
        </button>
      </div>
    </div>
  );
}
