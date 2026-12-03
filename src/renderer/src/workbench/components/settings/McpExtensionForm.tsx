import { MCP_FAMILY_LABELS, type McpExtensionView, type McpUserConfigField, type McpUserConfigValue } from '@shared/mcp';
import { renderLocalized } from '@shared/i18n/localizedText';
import { useT } from '../../../i18n/uiLanguage';
import { MetaChip } from './McpRow';
import type { ExtensionFormDraft } from './mcpExtensionsModel';
import type { ScopeAccount } from './mcpServerFormModel';
import { ScopeField } from './McpServerForm';
import { AREA_CLASS, BUTTON_CLASS, FormField, Note, SwitchField, TextField } from './SettingsKit';

// El detalle de una extensión en la lista de Extensiones: lo que es (versión, autor, quién la carga), los campos de su
// `user_config` y «Dónde se carga». Se guarda con Guardar/Cancelar de la lista; un sensible nunca vuelve al renderer.

// Campos de ruta: el diálogo nativo lo abre main.
const PATH_PICKERS: Partial<Record<McpUserConfigField['type'], () => Promise<string | null>>> = {
  directory: () => window.mage.pickDirectory(),
  file: () => window.mage.pickMcpFile(),
};

type AccountView = ScopeAccount;

interface DetailProps {
  readonly extension: McpExtensionView;
  readonly draft: ExtensionFormDraft;
  readonly setDraft: (draft: ExtensionFormDraft) => void;
  readonly accounts: readonly AccountView[];
}

export function ExtensionDetail({ extension, draft, setDraft, accounts }: DetailProps): React.JSX.Element {
  const t = useT();
  const change = (key: string, value: McpUserConfigValue): void => setDraft({ ...draft, values: { ...draft.values, [key]: value } });
  return (
    <div data-mcp-extension-config="true" className="contents">
      {extension.problem !== null && <Note kind="warn">{renderLocalized(t, extension.problem)}</Note>}
      {extension.description.length > 0 && <p className="text-ui-base leading-[1.5] text-mg-body2">{extension.description}</p>}
      <ExtensionFacts extension={extension} />
      {extension.fields.map((field) => (
        <ConfigField key={field.key} field={field} value={draft.values[field.key]} onChange={(value) => change(field.key, value)} />
      ))}
      <ScopeField draft={draft} setDraft={setDraft} accounts={accounts} />
    </div>
  );
}

// Versión, autor, firma (siempre «sin firmar»: Mage no verifica firmas), tipo, plataformas y quién la carga.
function ExtensionFacts({ extension }: { readonly extension: McpExtensionView }): React.JSX.Element {
  const t = useT();
  const providers = extension.enabled ? extension.providers : [];
  return (
    <div className="flex flex-wrap items-center gap-[4px]">
      <MetaChip>{extension.version}</MetaChip>
      {extension.author.length > 0 && <MetaChip>{t('mcp.extensions.byAuthor', { author: extension.author })}</MetaChip>}
      <MetaChip warn>{t('mcp.extensions.unsigned')}</MetaChip>
      <MetaChip>{extension.serverType}</MetaChip>
      {extension.platforms.length > 0 && <MetaChip>{extension.platforms.join(', ')}</MetaChip>}
      {providers.length > 0 && (
        <span className="flex flex-wrap gap-[3px]" data-mcp-providers={extension.id}>
          {providers.map((family) => (
            <MetaChip key={family}>{MCP_FAMILY_LABELS[family]}</MetaChip>
          ))}
        </span>
      )}
    </div>
  );
}

interface ConfigFieldProps {
  readonly field: McpUserConfigField;
  readonly value: McpUserConfigValue | undefined;
  readonly onChange: (value: McpUserConfigValue) => void;
}

function ConfigField({ field, value, onChange }: ConfigFieldProps): React.JSX.Element {
  const current = value === undefined ? field.value : value;
  const label = `${field.title}${field.required ? ' *' : ''}`;
  return (
    <FormField label={label} hint={field.description.length > 0 ? field.description : undefined} data={{ 'data-mcp-config-field': field.key }}>
      <FieldInput field={field} current={current} touched={value !== undefined} onChange={onChange} />
    </FormField>
  );
}

function parseNumber(raw: string): McpUserConfigValue {
  return raw.trim().length === 0 ? null : Number(raw);
}

interface FieldInputProps extends Omit<ConfigFieldProps, 'value'> {
  readonly current: McpUserConfigValue;
  // El usuario ya tocó el campo: solo entonces se enseña lo escrito (un sensible guardado no tiene valor que enseñar).
  readonly touched: boolean;
}

function FieldInput({ field, current, touched, onChange }: FieldInputProps): React.JSX.Element {
  const t = useT();
  if (field.type === 'boolean') return <SwitchField checked={current === true} onChange={onChange} ariaLabel={field.title} />;
  if (field.sensitive) {
    const typed = touched && typeof current === 'string' ? current : '';
    return <TextField value={typed} onChange={onChange} ariaLabel={field.title} secret mono placeholder={field.hasValue ? t('mcp.common.maskedPlaceholder') : ''} />;
  }
  if (field.multiple) {
    const text = Array.isArray(current) ? current.join('\n') : '';
    return <textarea value={text} rows={3} onChange={(e) => onChange(e.target.value.split('\n').filter((line) => line.trim().length > 0))} aria-label={field.title} className={`${AREA_CLASS} resize-y`} />;
  }
  const text = current === null || Array.isArray(current) ? '' : String(current);
  const pickPath = PATH_PICKERS[field.type] ?? null;
  return (
    <span className="flex gap-[6px]">
      {field.type === 'number' ? (
        <input type="number" value={text} onChange={(e) => onChange(parseNumber(e.target.value))} aria-label={field.title} className={AREA_CLASS} />
      ) : (
        <TextField value={text} onChange={onChange} ariaLabel={field.title} mono />
      )}
      {pickPath !== null && (
        <button type="button" onClick={() => void pickPath().then((path) => path !== null && onChange(path))} className={BUTTON_CLASS}>
          {t('mcp.extensions.config.pick')}
        </button>
      )}
    </span>
  );
}
