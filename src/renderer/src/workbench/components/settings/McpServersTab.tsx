import { useState } from 'react';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { Translate } from '@shared/i18n/translator';
import type { LibraryKind } from '@shared/ipc';
import type { McpInventoryRow } from '@shared/mcp';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { useMcpStore } from '../../mcpStore';
import { serverSummary, type McpTableRow, type McpTone } from '../../mcpView';
import type { Account } from '../../types';
import { useWorkbenchStore } from '../../workbenchStore';
import { useClaudeAccountChoice } from './useClaudeAccountChoice';
import { CatalogList } from './CatalogList';
import { McpAgySyncPanel } from './McpAgySync';
import { useAliasOf } from './McpAuthActions';
import { McpImportDialog } from './McpImportDialog';
import { McpNotices } from './McpNotices';
import { McpCommonForm, McpForeignDetail } from './McpServerForm';
import { runMutation, saveServerForm, serverFormDraft, validateServerForm, type MutationDeps, type ServerFormDraft } from './mcpServerFormModel';
import { RecordList, type RecordListSpec, type RecordDot, type RecordRowView } from './RecordList';
import { isMcpProblem } from './settingsSections';
import { BUTTON_CLASS, Note } from './SettingsKit';

// La pestaña Servidores de «MCP y conectores»: todo lo que carga una conversación, en una lista de registros. Los comunes
// de Mage se editan y se quitan (escriben un fichero compartido: sin Deshacer); lo de otro origen se ve con su candado.

const CATALOG_KINDS: readonly LibraryKind[] = ['mcp'];
const DOT_BY_TONE = { ok: 'ok', attention: 'warn', error: 'err', idle: 'none' } as const satisfies Record<McpTone, RecordDot>;

const isCommonRow = (row: McpTableRow): boolean => row.inventory !== null && row.inventory.common !== null;

// El motivo por el que un servidor no se edita aquí (su candado), o null si es un común de Mage.
function lockText(t: Translate, row: McpTableRow): string | null {
  if (isCommonRow(row)) return null;
  const base = t('settings.mcp.lock.foreign', { origin: row.badges[0]?.label ?? row.name });
  return row.inventory === null ? base : `${base} ${t('settings.mcp.lock.copy')}`;
}

interface ServerListDeps {
  readonly t: Translate;
  readonly rows: readonly McpTableRow[];
  readonly state: RecordListSpec<McpTableRow, ServerFormDraft>['state'];
  // Las cuentas que ofrece «Dónde se carga»: las de Claude y las de Codex, cada una bajo su familia.
  readonly scopeAccounts: readonly Account[];
  readonly aliasOf: (accountDir: string) => string;
  readonly head: React.ReactNode;
  readonly mutation: MutationDeps;
  readonly onToggle: (row: McpTableRow, on: boolean) => void;
  readonly onRetry: () => void;
}

function rowView(deps: ServerListDeps, row: McpTableRow): RecordRowView {
  const { t } = deps;
  const needsAuth = row.needsAuth.length > 0;
  const accounts = row.needsAuth.map(deps.aliasOf).join(', ');
  return {
    title: row.name,
    sub: serverSummary(row),
    note: needsAuth ? { text: `· ${t('settings.mcp.needsAuthIn', { accounts })}`, tone: 'warn' } : undefined,
    dot: row.disabled ? 'off' : DOT_BY_TONE[row.tone],
    side: row.disabled ? undefined : <span data-mcp-status="true">{row.statusLabel}</span>,
    toggle: isCommonRow(row) ? { on: !row.disabled, onChange: (on) => deps.onToggle(row, on), ariaLabel: t('settings.mcp.toggleAria', { name: row.name }) } : undefined,
    dim: row.disabled,
    data: { 'data-mcp-row': row.name, 'data-mcp-tone': row.tone },
  };
}

export function mcpServerListSpec(deps: ServerListDeps): RecordListSpec<McpTableRow, ServerFormDraft> {
  const { t } = deps;
  return {
    listKey: 'mcp-servers',
    items: deps.rows,
    idOf: (row) => row.key,
    row: (row) => rowView(deps, row),
    filters: [
      { id: 'problems', label: t('settings.mcp.filter.problems'), test: isMcpProblem },
      { id: 'common', label: t('settings.mcp.filter.common'), test: isCommonRow },
      { id: 'off', label: t('settings.mcp.filter.off'), test: (row) => row.disabled },
    ],
    searchable: true,
    searchPlaceholder: t('settings.mcp.search'),
    head: deps.head,
    readOnly: (row) => lockText(t, row),
    toDraft: (row) => serverFormDraft(row?.inventory ?? null),
    renderForm: ({ item, draft, setDraft }) =>
      item !== null && !isCommonRow(item) ? <McpForeignDetail row={item} /> : <McpCommonForm row={item} draft={draft} setDraft={setDraft} accounts={deps.scopeAccounts} />,
    validate: (draft) => {
      const problem = validateServerForm(draft);
      return problem === null ? null : renderLocalized(t, problem);
    },
    // Devuelve el id con el nombre guardado: tras renombrarlo, el detalle sigue en el mismo servidor.
    save: async (row, draft) => `server:${await saveServerForm(deps.mutation, row.inventory, draft)}`,
    canSave: isCommonRow,
    create: async (draft) => `server:${await saveServerForm(deps.mutation, null, draft)}`,
    remove: (row) => runMutation(deps.mutation, { op: 'remove', name: row.name }),
    removeText: (row) => t('settings.mcp.removeText', { name: row.name }),
    removeLabel: t('settings.mcp.remove'),
    actions: (row) => (row.inventory !== null && !isCommonRow(row) ? <McpForeignActions row={row.inventory} /> : undefined),
    addLabel: t('mcp.serverDialog.addTitle'),
    addLabelKey: 'mcp.serverDialog.addTitle',
    createLabel: t('mcp.common.add'),
    empty: { title: t('settings.mcp.emptyTitle'), text: t('settings.mcp.emptyText') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}

// «Copiar a comunes» (lo verán todas las cuentas; el original no se toca) y «Ver ubicación», en el pie del detalle.
function McpForeignActions({ row }: { readonly row: McpInventoryRow }): React.JSX.Element | null {
  const applyImport = useMcpStore((s) => s.applyImport);
  const commonVersion = useMcpStore((s) => s.inventory?.commonVersion ?? null);
  const [message, setMessage] = useState<string | null>(null);
  const t = useT();
  const origin = row.origins[0];
  if (origin === undefined) return null;
  const copy = (): void => {
    setMessage(null);
    applyImport([{ id: origin.importId, replace: false }], commonVersion)
      .then((result) => setMessage(result.status === 'stale' ? renderLocalized(t, result.message) : null))
      .catch((err: unknown) => setMessage(describeError(err)));
  };
  return (
    <>
      <button type="button" onClick={copy} aria-label={t('mcp.servers.copyAria', { name: row.name })} data-tip={t('mcp.servers.copyTip')} className={BUTTON_CLASS}>
        {t('settings.mcp.copyToCommon')}
      </button>
      <button type="button" onClick={() => void window.mage.revealFile(origin.path)} aria-label={t('mcp.servers.revealAria', { name: row.name })} className={BUTTON_CLASS}>
        {t('mcp.row.reveal')}
      </button>
      {message !== null && (
        <span role="alert" className="text-[11px] text-mg-danger">
          {message}
        </span>
      )}
    </>
  );
}

interface HeadProps {
  readonly onImport: () => void;
  readonly onCatalog: () => void;
}

// La cabecera de la lista: comprobar el estado, importar y traer del catálogo (el alta de un común es el «+» de la lista).
function McpServersHead({ onImport, onCatalog }: HeadProps): React.JSX.Element {
  const probing = useMcpStore((s) => s.probing);
  const probeStatus = useMcpStore((s) => s.probeStatus);
  const t = useT();
  return (
    <>
      <button type="button" onClick={() => void probeStatus()} disabled={probing} data-tip={t('mcp.servers.probeTip')} className={BUTTON_CLASS}>
        {probing ? t('mcp.probe.running') : t('mcp.probe.button')}
      </button>
      <button type="button" onClick={onImport} className={BUTTON_CLASS}>
        {t('mcp.servers.import')}
      </button>
      <button type="button" data-mcp-catalog="true" onClick={onCatalog} className={BUTTON_CLASS}>
        {t('settings.mcp.addFromCatalog')}
      </button>
    </>
  );
}

function listState(t: Translate, loaded: boolean, loadError: string | null): RecordListSpec<McpTableRow, ServerFormDraft>['state'] {
  if (loadError !== null) return { error: t('mcp.servers.loadError', { error: loadError }) };
  return loaded ? 'ready' : 'loading';
}

// Las acciones que escriben los comunes desde la fila (el interruptor). Un fallo se dice sobre la lista: no se traga.
function useServerActions(): { readonly mutation: MutationDeps; readonly toggle: (row: McpTableRow, on: boolean) => void; readonly error: string | null } {
  const mutate = useMcpStore((s) => s.mutate);
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const mutation: MutationDeps = { mutate, render: (message) => renderLocalized(t, message) };
  const toggle = (row: McpTableRow, on: boolean): void => {
    setError(null);
    runMutation(mutation, { op: 'setDisabled', name: row.name, disabled: !on }).catch((err: unknown) => setError(describeError(err)));
  };
  return { mutation, toggle, error };
}

export function McpServersTab({ rows }: { readonly rows: readonly McpTableRow[] }): React.JSX.Element {
  const t = useT();
  const inventoryLoaded = useMcpStore((s) => s.inventory !== null);
  const loadError = useMcpStore((s) => s.loadError);
  const projectDirs = useMcpStore((s) => s.projectDirs);
  const load = useMcpStore((s) => s.load);
  const aliasOf = useAliasOf();
  const { accountDir } = useClaudeAccountChoice();
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const { mutation, toggle, error } = useServerActions();
  const [catalog, setCatalog] = useState(false);
  const [importing, setImporting] = useState(false);
  if (catalog) {
    const back = (): void => {
      setCatalog(false);
      void load(projectDirs);
    };
    return <CatalogList kinds={CATALOG_KINDS} preferredAccountDir={accountDir} backLabel={t('settings.mcp.backToServers')} onBack={back} />;
  }
  const head = <McpServersHead onImport={() => setImporting(true)} onCatalog={() => setCatalog(true)} />;
  const state = listState(t, inventoryLoaded, loadError);
  const spec = mcpServerListSpec({ t, rows, state, scopeAccounts: allAccounts, aliasOf, head, mutation, onToggle: toggle, onRetry: () => void load(projectDirs) });
  return (
    <div className="flex flex-col gap-[12px]">
      <McpNotices onImport={() => setImporting(true)} />
      {error !== null && <Note kind="err">{error}</Note>}
      <RecordList spec={spec} />
      <McpAgySyncPanel />
      {importing && <McpImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}
