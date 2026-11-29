import { useState } from 'react';
import type { Translate } from '@shared/i18n/translator';
import { isRemoteTransport, MCP_FAMILY_LABELS, type McpTransport } from '@shared/mcp';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { Icon } from '../Icon';
import { authMessagesOf, type McpTableRow } from '../../mcpView';
import { useMcpStore } from '../../mcpStore';
import { McpAuthActions } from './McpAuthActions';
import { McpKeyValueEditor } from './McpKeyValueEditor';
import { MetaChip } from './McpRow';
import { applyRevealed, scopeTargets, toggleTarget, type ScopeDraft, type ScopeTarget, type ServerFormDraft } from './mcpServerFormModel';
import { AREA_CLASS, BUTTON_CLASS, FormField, Note, SegmentedField, TextField, type SegmentedOption } from './SettingsKit';

// El detalle de un servidor en la lista de Servidores: lo común de Mage se edita (con Guardar/Cancelar); lo de otro
// origen se ve con su estado y su autenticación. «Dónde se carga» elige a qué proveedores y cuentas llega un común.

const TRANSPORT_LABELS = {
  stdio: 'mcp.serverDialog.transport.stdio',
  http: 'mcp.serverDialog.transport.http',
  sse: 'mcp.serverDialog.transport.sse',
} as const satisfies Readonly<Record<McpTransport, string>>;
const TRANSPORT_ORDER = ['stdio', 'http', 'sse'] as const satisfies readonly McpTransport[];

interface AccountView {
  readonly id: string;
  readonly alias: string;
}

// Lo que dice una fila con problemas y el campo para autenticar: lo comparten los comunes y lo ajeno.
export function McpServerStatusBlock({ row }: { readonly row: McpTableRow }): React.JSX.Element | null {
  const t = useT();
  const messages = useMcpStore((s) => s.authMessages);
  const failed = row.tone === 'error' && !row.disabled;
  const showAuth = row.needsAuth.length > 0 || authMessagesOf(messages, row.cliName).length > 0;
  if (!failed && !showAuth) return null;
  return (
    <>
      {failed && <Note kind="err">{t('settings.mcp.failedNote', { status: row.statusLabel })}</Note>}
      {showAuth && (
        <FormField labelKey="settings.mcp.field.auth" hint={t('settings.mcp.authHint')}>
          <McpAuthActions serverName={row.cliName} accountDirs={row.needsAuth} />
        </FormField>
      )}
    </>
  );
}

interface CommonFormProps {
  readonly row: McpTableRow | null;
  readonly draft: ServerFormDraft;
  readonly setDraft: (draft: ServerFormDraft) => void;
  readonly accounts: readonly AccountView[];
}

export function McpCommonForm({ row, draft, setDraft, accounts }: CommonFormProps): React.JSX.Element {
  const t = useT();
  const { server } = draft;
  const remote = isRemoteTransport(server.transport);
  const patch = (changes: Partial<typeof server>): void => setDraft({ ...draft, server: { ...server, ...changes } });
  const transports: readonly SegmentedOption<McpTransport>[] = TRANSPORT_ORDER.map((value) => ({ value, label: t(TRANSPORT_LABELS[value]) }));
  return (
    <div data-mcp-server-form="true" className="contents">
      {row !== null && <McpServerStatusBlock row={row} />}
      <FormField labelKey="mcp.serverDialog.name">
        <TextField value={server.name} onChange={(name) => patch({ name })} ariaLabel={t('mcp.serverDialog.nameAria')} mono />
      </FormField>
      <FormField labelKey="settings.mcp.field.type">
        <SegmentedField value={server.transport} options={transports} onChange={(transport) => patch({ transport })} ariaLabel={t('mcp.serverDialog.transportAria')} />
      </FormField>
      {remote ? (
        <FormField labelKey="settings.mcp.field.url">
          <TextField value={server.url} onChange={(url) => patch({ url })} placeholder="https://…/mcp" ariaLabel={t('mcp.serverDialog.urlAria')} mono />
        </FormField>
      ) : (
        <LocalCommandFields draft={draft} setDraft={setDraft} />
      )}
      <KeyValuesField row={row} draft={draft} setDraft={setDraft} remote={remote} />
      <ScopeField draft={draft} setDraft={setDraft} accounts={accounts} />
    </div>
  );
}

function LocalCommandFields({ draft, setDraft }: Pick<CommonFormProps, 'draft' | 'setDraft'>): React.JSX.Element {
  const t = useT();
  const { server } = draft;
  return (
    <>
      <FormField labelKey="mcp.serverDialog.command">
        <TextField value={server.command} onChange={(command) => setDraft({ ...draft, server: { ...server, command } })} placeholder="npx, node, uvx…" ariaLabel={t('mcp.serverDialog.commandAria')} mono />
      </FormField>
      <FormField labelKey="mcp.serverDialog.args">
        <textarea
          value={server.argsText}
          onChange={(e) => setDraft({ ...draft, server: { ...server, argsText: e.target.value } })}
          rows={3}
          spellCheck={false}
          aria-label={t('mcp.serverDialog.argsAria')}
          className={`${AREA_CLASS} resize-y`}
        />
      </FormField>
    </>
  );
}

// Variables de entorno (local) o cabeceras (remoto). «Mostrar valores» trae lo guardado, que es la única vía por la que
// un valor llega al renderer.
function KeyValuesField({ row, draft, setDraft, remote }: Pick<CommonFormProps, 'row' | 'draft' | 'setDraft'> & { readonly remote: boolean }): React.JSX.Element {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const { server } = draft;
  const entries = remote ? server.headers : server.env;
  const hasMasked = [...server.env, ...server.headers].some((entry) => entry.value === null);
  const reveal = (): void => {
    if (row === null) return;
    setError(null);
    window.mage
      .revealMcpCommon(row.name)
      .then((secrets) => setDraft(applyRevealed(draft, secrets)))
      .catch((err: unknown) => setError(describeError(err)));
  };
  const title = remote ? t('mcp.serverDialog.headers') : t('mcp.serverDialog.env');
  return (
    <FormField labelKey={remote ? 'mcp.serverDialog.headers' : 'mcp.serverDialog.env'} hint={t('settings.mcp.secretsHint')}>
      <McpKeyValueEditor title={title} entries={entries} revealed={draft.revealed} onChange={(next) => setDraft({ ...draft, server: { ...server, ...(remote ? { headers: next } : { env: next }) } })} />
      {row !== null && hasMasked && (
        <button type="button" onClick={reveal} className={`${BUTTON_CLASS} flex w-fit items-center gap-[5px]`}>
          <Icon name="eye" />
          {t('mcp.serverDialog.reveal')}
        </button>
      )}
      {error !== null && <p role="alert" className="text-[11px] text-mg-danger">{error}</p>}
    </FormField>
  );
}

function targetLabel(t: Translate, target: ScopeTarget): string {
  if (target.accountAlias !== null) return t('mcp.scope.accountTarget', { account: target.accountAlias });
  return MCP_FAMILY_LABELS[target.family];
}

interface ScopeFieldProps<D extends ScopeDraft> {
  readonly draft: D;
  readonly setDraft: (draft: D) => void;
  readonly accounts: readonly AccountView[];
}

// «Dónde se carga»: por defecto en todos los compatibles; si no, solo en los destinos marcados (cada proveedor y, bajo
// Claude, cada cuenta). A agy le llega una copia al sincronizar. Lo usan los comunes y las extensiones.
export function ScopeField<D extends ScopeDraft>({ draft, setDraft, accounts }: ScopeFieldProps<D>): React.JSX.Element {
  const t = useT();
  const targets = scopeTargets(accounts);
  return (
    <FormField labelKey="settings.mcp.field.where" hint={t('mcp.scope.note')}>
      <label className="flex items-center gap-[8px] text-[12px] text-mg-body">
        <input type="checkbox" checked={draft.scopeAll} onChange={(e) => setDraft({ ...draft, scopeAll: e.target.checked })} />
        {t('mcp.scope.all')}
      </label>
      <fieldset data-mcp-where="true" disabled={draft.scopeAll} className="flex flex-col gap-[6px] disabled:opacity-50">
        {targets.map((target) => (
          <label key={target.key} className={`flex items-center gap-[8px] text-[12px] text-mg-body2 ${target.indent ? 'pl-[22px]' : ''}`}>
            <input
              type="checkbox"
              checked={draft.scopePicked.includes(target.key)}
              onChange={() => setDraft({ ...draft, scopePicked: toggleTarget(draft.scopePicked, target.key) })}
              aria-label={t('mcp.scope.targetAria', { target: targetLabel(t, target) })}
            />
            {targetLabel(t, target)}
            {target.family === 'agy' && <span className="text-[11px] text-mg-ter">{t('settings.mcp.agyCopyMark')}</span>}
          </label>
        ))}
      </fieldset>
    </FormField>
  );
}

// Lo de otro origen (una cuenta, un proyecto, un plugin, Claude Desktop…): se ve con su tipo, quién lo carga y su
// estado. Se edita en su origen; «Copiar a comunes» y «Ver ubicación» van en el pie del detalle.
export function McpForeignDetail({ row }: { readonly row: McpTableRow }): React.JSX.Element {
  const t = useT();
  return (
    <>
      <McpServerStatusBlock row={row} />
      <FormField labelKey="mcp.serverDialog.name">
        <p className="font-mono text-[12px] text-mg-body">{row.name}</p>
      </FormField>
      <FormField labelKey="settings.mcp.field.type">
        <p className="text-[12px] text-mg-body">{row.typeLabel}</p>
      </FormField>
      {row.providers.length > 0 && (
        <FormField labelKey="settings.mcp.field.where">
          <span className="flex flex-wrap gap-[4px]" data-mcp-providers={row.name}>
            {row.providers.map((family) => (
              <MetaChip key={family}>{MCP_FAMILY_LABELS[family]}</MetaChip>
            ))}
          </span>
          {row.ownedBy !== null && <p className="text-[11px] text-mg-ter">{t('mcp.scope.ownedBy', { provider: MCP_FAMILY_LABELS[row.ownedBy] })}</p>}
        </FormField>
      )}
    </>
  );
}
