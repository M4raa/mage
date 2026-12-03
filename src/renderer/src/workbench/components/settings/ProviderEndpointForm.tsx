import { renderLocalized } from '@shared/i18n/localizedText';
import { probeErrorText, type ProviderEntry } from '../../models';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { ModelField } from './ProviderCliDetail';
import { ProviderFormFields } from './ProviderForm';
import { hasSavedApiKey, offeredModels, parseEndpointExtras, type EndpointDraft } from './providersModel';
import { useProviderProbeStore } from './providerProbeStore';
import { BUTTON_CLASS, FormField, Note } from './SettingsKit';

interface EndpointFormProps {
  // null = un endpoint nuevo (el registro que se está creando).
  readonly item: ProviderEntry | null;
  readonly draft: EndpointDraft;
  readonly setDraft: (next: EndpointDraft) => void;
}

// Detalle de un endpoint propio: el formulario de siempre y, si ya existe, lo que dice su último sondeo, su modelo por
// defecto y el acceso a herramientas por modelo. Todo va en el borrador: se escribe con Guardar y Cancelar lo deshace.
export function ProviderEndpointForm({ item, draft, setDraft }: EndpointFormProps): React.JSX.Element {
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const probe = useProviderProbeStore((s) => (item === null ? null : (s.probes[item.id] ?? null)));
  return (
    <>
      {item !== null && <ProbeFailureNote item={item} />}
      <ProviderFormFields
        providerId={item?.id ?? null}
        draft={draft}
        savedApiKey={item !== null && hasSavedApiKey(item, customProviders)}
        onChange={(changes) => setDraft({ ...draft, ...changes })}
      />
      {item !== null && (
        <ModelField entry={item} models={offeredModels(item, probe?.result ?? null)} value={draft.defaultModel} onChange={(defaultModel) => setDraft({ ...draft, defaultModel })} />
      )}
      {item !== null && <ToolAccessField label={item.label} text={draft.toolAccess} onChange={(toolAccess) => setDraft({ ...draft, toolAccess })} />}
    </>
  );
}

// Si el endpoint no responde, el motivo exacto que dio y «Comprobar» para reintentar (levantar Ollama con Mage abierto
// tiene que poder verse sin reiniciar).
function ProbeFailureNote({ item }: { readonly item: ProviderEntry }): React.JSX.Element | null {
  const probe = useProviderProbeStore((s) => s.probes[item.id] ?? null);
  const run = useProviderProbeStore((s) => s.probe);
  const t = useT();
  if (probe === null || probe.loading) return null;
  const reason = probe.failure ?? probeErrorText(probe.result?.error ?? null);
  if (reason === null) return null;
  const retry = (
    <button type="button" onClick={() => void run({ id: item.id, baseUrl: item.baseUrl })} className={BUTTON_CLASS}>
      {t('settings.providers.check')}
    </button>
  );
  return <Note kind="err" actions={retry}>{reason}</Note>;
}

interface ToolAccessFieldProps {
  readonly label: string;
  readonly text: string;
  readonly onChange: (text: string) => void;
}

// Acceso a herramientas por modelo de un proveedor del runtime propio. Las líneas que no se entienden se dicen bajo el
// campo y bloquean Guardar.
function ToolAccessField({ label, text, onChange }: ToolAccessFieldProps): React.JSX.Element {
  const t = useT();
  const extras = parseEndpointExtras({ defaultModel: '', toolAccess: text });
  const errors = extras.ok ? [] : extras.errors.map((error) => renderLocalized(t, error));
  return (
    <FormField labelKey="settings.providers.field.toolAccess" hint={t('settings.providers.toolAccess.tip')}>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        rows={2}
        placeholder={`${t('settings.providers.toolAccess.placeholder')}\n*: -Bash\nqwen2.5-coder: Read, Glob`}
        aria-label={t('settings.providers.toolAccess.aria', { provider: label })}
        className="w-full rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] py-[6px] font-mono text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted"
      />
      {errors.map((error) => (
        <div key={error} role="alert" className="text-[11px] text-mg-danger">
          {error}
        </div>
      ))}
    </FormField>
  );
}
