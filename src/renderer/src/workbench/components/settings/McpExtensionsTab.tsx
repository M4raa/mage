import { useState } from 'react';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { Translate } from '@shared/i18n/translator';
import type { McpExtensionConfigParams, McpExtensionInstallPreview, McpExtensionView, McpScope } from '@shared/mcp';
import { useMcpStore } from '../../mcpStore';
import type { McpTone } from '../../mcpView';
import { Icon } from '../Icon';
import { useWorkbenchStore } from '../../workbenchStore';
import type { ScopeAccount } from './mcpServerFormModel';
import { ExtensionDetail } from './McpExtensionForm';
import { extensionFormDraft, NO_EXTENSION_DRAFT, saveExtensionForm, validateExtensionConfig, validateExtensionScope, type ExtensionFormDraft } from './mcpExtensionsModel';
import { MCP_DIALOG_PANEL_CLASS, MCP_DIALOG_SCRIM_CLASS, MCP_PRIMARY_BUTTON_CLASS, stopEscape } from './mcpStyles';
import { RecordList, type RecordDot, type RecordListSpec, type RecordRowView } from './RecordList';
import { BUTTON_CLASS, Note } from './SettingsKit';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';

// Pestaña «Extensiones»: paquetes .mcpb/.dxt de Mage, en una lista de registros. Instalar desde archivo (el diálogo lo
// abre main y el usuario confirma viendo autor y versión), importar de Claude Desktop COPIANDO, activar con el
// interruptor de la fila y, en el detalle, los ajustes de su `user_config` (los sensibles van a la bóveda de main y
// nunca vuelven), «Dónde se carga» y desinstalar.

const BYTES_PER_KB = 1024;

type ExtensionListSpec = RecordListSpec<McpExtensionView, ExtensionFormDraft>;

const errorText = (err: unknown): string => (err instanceof Error ? describeError(err) : String(err));

interface ListDeps {
  readonly t: Translate;
  readonly extensions: readonly McpExtensionView[];
  readonly state: ExtensionListSpec['state'];
  readonly revs: Readonly<Record<string, number>>;
  readonly accounts: readonly ScopeAccount[];
  readonly run: (action: () => Promise<unknown>) => Promise<void>;
  readonly onToggle: (extension: McpExtensionView) => void;
  readonly onSaved: (id: string) => void;
  readonly onRetry: () => void;
}

// Apagada, con un problema (pide configurar, falta el runtime…) o bien: el tono para las comprobaciones y el punto.
function rowState(enabled: boolean, hasProblem: boolean): { readonly tone: McpTone; readonly dot: RecordDot } {
  if (!enabled) return { tone: 'idle', dot: 'off' };
  return hasProblem ? { tone: 'attention', dot: 'warn' } : { tone: 'ok', dot: 'ok' };
}

function rowView(deps: ListDeps, extension: McpExtensionView): RecordRowView {
  const { t } = deps;
  const problem = extension.problem === null ? null : renderLocalized(t, extension.problem);
  const author = extension.author.length > 0 ? [t('mcp.extensions.byAuthor', { author: extension.author })] : [];
  const { tone, dot } = rowState(extension.enabled, problem !== null);
  return {
    title: extension.displayName,
    sub: [extension.version, ...author, extension.serverType].join(' · '),
    dot,
    side:
      extension.enabled && problem !== null ? (
        <span data-mcp-extension-problem="true" title={problem} className="block max-w-[180px] truncate text-mg-warn-text">
          {problem}
        </span>
      ) : undefined,
    toggle: { on: extension.enabled, onChange: () => deps.onToggle(extension), ariaLabel: t('mcp.extensions.enableAria', { name: extension.displayName }) },
    dim: !extension.enabled,
    data: { 'data-mcp-extension': extension.id, 'data-mcp-tone': tone },
  };
}

// El motivo por el que Guardar está apagado: un campo obligatorio sin valor (solo si se ha tocado alguno: cambiar solo
// «Dónde se carga» de una extensión sin configurar sigue valiendo) o un ámbito vacío.
function draftProblem(deps: ListDeps, draft: ExtensionFormDraft): string | null {
  const extension = deps.extensions.find((candidate) => candidate.id === draft.id);
  if (extension === undefined) return null;
  const missing = Object.keys(draft.values).length === 0 ? null : validateExtensionConfig(extension.fields, draft.values);
  if (missing !== null) return deps.t('settings.mcp.ext.missing', { field: missing });
  const scope = validateExtensionScope(draft);
  return scope === null ? null : renderLocalized(deps.t, scope);
}

export function extensionListSpec(deps: ListDeps): ExtensionListSpec {
  const { t, run } = deps;
  const saveDeps = {
    saveConfig: (params: McpExtensionConfigParams) => window.mage.saveMcpExtensionConfig(params),
    setOnlyIn: (id: string, scope: McpScope) => window.mage.setMcpExtensionOnlyIn(id, scope),
  };
  return {
    listKey: 'mcp-extensions',
    items: deps.extensions,
    idOf: (extension) => extension.id,
    row: (extension) => rowView(deps, extension),
    toDraft: (extension) => (extension === null ? NO_EXTENSION_DRAFT : extensionFormDraft(extension, deps.revs[extension.id] ?? 0)),
    renderForm: ({ item, draft, setDraft }) => (item === null ? null : <ExtensionDetail extension={item} draft={draft} setDraft={setDraft} accounts={deps.accounts} />),
    validate: (draft) => draftProblem(deps, draft),
    save: async (extension, draft) => {
      await run(() => saveExtensionForm(saveDeps, extension, draft));
      deps.onSaved(extension.id);
    },
    remove: (extension) => run(() => window.mage.removeMcpExtension(extension.id)),
    removeLabel: t('mcp.extensions.uninstall'),
    removeText: (extension) => t('settings.mcp.ext.removeText', { name: extension.displayName }),
    actions: (extension) => (
      <button type="button" onClick={() => void window.mage.revealFile(extension.dir)} className={BUTTON_CLASS}>
        {t('mcp.extensions.revealFolder')}
      </button>
    ),
    empty: { title: t('mcp.extensions.empty'), text: t('settings.mcp.ext.emptyText') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}

function listState(loaded: boolean, loadError: string | null): ExtensionListSpec['state'] {
  if (loadError !== null) return { error: loadError };
  return loaded ? 'ready' : 'loading';
}

export function McpExtensionsTab(): React.JSX.Element {
  const list = useMcpStore((s) => s.extensions);
  const loadError = useMcpStore((s) => s.extensionsError);
  const run = useMcpStore((s) => s.runExtensionAction);
  const loadExtensions = useMcpStore((s) => s.loadExtensions);
  // «Dónde se carga» ofrece las cuentas de Claude y las de Codex, cada una bajo su familia.
  const accounts = useWorkbenchStore((s) => s.accounts);
  const [install, setInstall] = useState<McpExtensionInstallPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revs, setRevs] = useState<Readonly<Record<string, number>>>({});
  const t = useT();
  const attempt = (action: () => Promise<unknown>): void => {
    setError(null);
    run(action).catch((err: unknown) => setError(errorText(err)));
  };
  const pick = (): void => {
    setError(null);
    window.mage
      .pickMcpExtension()
      .then((preview) => preview !== null && setInstall(preview))
      .catch((err: unknown) => setError(errorText(err)));
  };
  const spec = extensionListSpec({
    t,
    extensions: list?.extensions ?? [],
    state: listState(list !== null, loadError),
    revs,
    accounts,
    run,
    onToggle: (extension) => attempt(() => window.mage.setMcpExtensionEnabled(extension.id, !extension.enabled)),
    onSaved: (id) => setRevs((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 })),
    onRetry: () => void loadExtensions(),
  });
  return (
    <div className="flex flex-col gap-[12px]" data-mcp-extensions="true">
      <Note kind="warn">{t('mcp.extensions.warning')}</Note>
      <p className="text-[11px] leading-[1.5] text-mg-ter">{t('mcp.extensions.loadedIn')}</p>
      {error !== null && <Note kind="err">{error}</Note>}
      {(list?.warnings ?? []).map((warning) => renderLocalized(t, warning)).map((warning) => (
        <Note key={warning} kind="warn">
          {warning}
        </Note>
      ))}
      <RecordList spec={spec} />
      <div className="flex flex-wrap items-center gap-[8px]">
        <button type="button" onClick={pick} className={BUTTON_CLASS}>
          <Icon name="import" className="mr-[5px] inline" />
          {t('mcp.extensions.installFromFile')}
        </button>
      </div>
      <DesktopImport onImport={(dirName) => attempt(() => window.mage.importDesktopMcpExtension(dirName))} />
      {install !== null && <InstallDialog preview={install} onClose={() => setInstall(null)} onError={setError} />}
    </div>
  );
}

// «Importar de Claude Desktop»: las extensiones de Desktop se COPIAN a la carpeta de Mage.
function DesktopImport({ onImport }: { readonly onImport: (dirName: string) => void }): React.JSX.Element | null {
  const candidates = useMcpStore((s) => s.extensions?.desktop ?? []);
  const t = useT();
  if (candidates.length === 0) return null;
  return (
    <section data-mcp-desktop-import="true" className="flex flex-col">
      <h3 className="text-[12px] font-medium text-mg-ter">{t('mcp.extensions.desktopImport.title')}</h3>
      <p className="mb-[6px] text-[11px] leading-[1.5] text-mg-ter">{t('mcp.extensions.desktopImport.hint')}</p>
      <div className="border-t border-mg-border-subtle">
        {candidates.map((candidate) => (
          <div key={candidate.dirName} data-mcp-desktop-candidate={candidate.dirName} className="flex items-center gap-[10px] border-b border-mg-border-subtle py-[10px] text-[12px]">
            <span className="min-w-0 flex-1 text-mg-text">
              {candidate.displayName} <span className="text-mg-ter">{candidate.version}</span>
            </span>
            <button type="button" onClick={() => onImport(candidate.dirName)} className={BUTTON_CLASS}>
              {candidate.installed ? t('mcp.extensions.desktopImport.reimport') : t('mcp.extensions.desktopImport.import')}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

// El diálogo de instalar se queda: confirma un fichero externo, con su autor y su firma a la vista.
function InstallDialog({
  preview,
  onClose,
  onError,
}: {
  readonly preview: McpExtensionInstallPreview;
  readonly onClose: () => void;
  readonly onError: (message: string) => void;
}): React.JSX.Element {
  const run = useMcpStore((s) => s.runExtensionAction);
  const t = useT();
  const install = (): void => {
    run(() => window.mage.installMcpExtension(preview.token))
      .catch((err: unknown) => onError(errorText(err)))
      .finally(onClose);
  };
  return (
    <div className={MCP_DIALOG_SCRIM_CLASS} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('mcp.extensions.install.dialogAria')} data-mcp-install-dialog="true" onClick={(e) => e.stopPropagation()} onKeyDown={stopEscape(onClose)} className={MCP_DIALOG_PANEL_CLASS}>
        <div className="text-[12.5px] font-bold text-mg-text">
          {preview.replacesVersion === null
            ? t('mcp.extensions.install.titleInstall', { name: preview.displayName })
            : t('mcp.extensions.install.titleUpdate', { name: preview.displayName })}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-[10px] gap-y-[2px] text-[11px]">
          <dt className="text-mg-sec">{t('mcp.extensions.install.version')}</dt>
          <dd>{preview.replacesVersion === null ? preview.version : `${preview.replacesVersion} → ${preview.version}`}</dd>
          <dt className="text-mg-sec">{t('mcp.extensions.install.author')}</dt>
          <dd>{preview.author.length > 0 ? preview.author : t('mcp.extensions.install.authorMissing')}</dd>
          <dt className="text-mg-sec">{t('mcp.extensions.install.signature')}</dt>
          <dd>{t('mcp.extensions.install.signatureUnverified')}</dd>
          <dt className="text-mg-sec">{t('mcp.extensions.install.type')}</dt>
          <dd>{preview.serverType}</dd>
          <dt className="text-mg-sec">{t('mcp.extensions.install.contents')}</dt>
          <dd>{t('mcp.extensions.install.contentsValue', { files: preview.fileCount, kilobytes: Math.ceil(preview.unpackedBytes / BYTES_PER_KB) })}</dd>
        </dl>
        <p className="text-[10.5px] text-mg-warn-text">{t('mcp.extensions.install.warning')}</p>
        <div className="flex justify-end gap-[8px]">
          <button onClick={onClose} className={BUTTON_CLASS}>
            {t('mcp.common.cancel')}
          </button>
          <button onClick={install} className={MCP_PRIMARY_BUTTON_CLASS}>
            {preview.replacesVersion === null ? t('mcp.extensions.install.install') : t('mcp.extensions.install.update')}
          </button>
        </div>
      </div>
    </div>
  );
}
