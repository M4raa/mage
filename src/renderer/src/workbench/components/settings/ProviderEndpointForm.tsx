import { useState } from 'react';
import { renderLocalized } from '@shared/i18n/localizedText';
import { formatToolAccessRules, parseToolAccessText } from '@shared/toolAccess';
import { probeErrorText, type CustomProviderDraft, type ProviderEntry } from '../../models';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { DefaultModelField } from './ProviderCliDetail';
import { ProviderFormFields } from './ProviderForm';
import { hasSavedApiKey } from './providersModel';
import { useProviderProbeStore } from './providerProbeStore';
import { BUTTON_CLASS, FormField, Note } from './SettingsKit';

interface EndpointFormProps {
  // null = un endpoint nuevo (el registro que se está creando).
  readonly item: ProviderEntry | null;
  readonly draft: CustomProviderDraft;
  readonly setDraft: (next: CustomProviderDraft) => void;
}

// Detalle de un endpoint propio: el formulario de siempre (se guarda con Guardar) y, si ya existe, lo que dice su
// último sondeo, su modelo por defecto (que se aplica al momento) y el acceso a herramientas por modelo, que se
// guarda al salir de su campo.
export function ProviderEndpointForm({ item, draft, setDraft }: EndpointFormProps): React.JSX.Element {
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  return (
    <>
      {item !== null && <ProbeFailureNote item={item} />}
      <ProviderFormFields
        providerId={item?.id ?? null}
        draft={draft}
        savedApiKey={item !== null && hasSavedApiKey(item, customProviders)}
        onChange={(changes) => setDraft({ ...draft, ...changes })}
      />
      {item !== null && <DefaultModelField entry={item} />}
      {item !== null && <ToolAccessField providerId={item.id} label={item.label} />}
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

// Acceso a herramientas por modelo de un proveedor del runtime propio. Se guarda al salir del campo; las líneas que no
// se entienden se dicen y no se guardan.
function ToolAccessField({ providerId, label }: { readonly providerId: string; readonly label: string }): React.JSX.Element {
  const saved = useWorkbenchStore((s) => s.settings.runtimeToolAccess[providerId]);
  const setAccess = useWorkbenchStore((s) => s.setRuntimeToolAccess);
  const [text, setText] = useState(() => formatToolAccessRules(saved ?? []));
  const [errors, setErrors] = useState<readonly string[]>([]);
  const t = useT();
  const save = (): void => {
    const parsed = parseToolAccessText(text);
    setErrors(parsed.errors.map((error) => renderLocalized(t, error)));
    if (parsed.errors.length === 0) setAccess(providerId, parsed.rules);
  };
  return (
    <FormField labelKey="settings.providers.field.toolAccess" hint={t('settings.providers.toolAccess.tip')}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        rows={2}
        placeholder={`${t('settings.providers.toolAccess.placeholder')}\n*: -Bash\nqwen2.5-coder: Read, Glob`}
        aria-label={t('settings.providers.toolAccess.aria', { provider: label })}
        className="w-full rounded-[7px] border border-mg-border-ctrl bg-mg-window px-[8px] py-[6px] font-mono text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted"
      />
      {errors.map((error) => (
        <div key={error} role="alert" className="text-[11px] text-mg-danger">
          {error}
        </div>
      ))}
    </FormField>
  );
}
