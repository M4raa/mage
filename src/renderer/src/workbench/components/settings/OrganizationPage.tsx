import { Fragment, useEffect, useMemo, useState } from 'react';
import type { CapabilitiesOverview, ManagedSettingsView, PolicyEntryView } from '@shared/capabilities';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { Icon } from '../Icon';
import { allowedKey, entryValueKey, orgSummary, policyLabelKey } from './capabilitiesModel';
import { useClaudeAccountChoice } from './useClaudeAccountChoice';
import { BUTTON_CLASS, Note, SegmentedField, SettingsField, SettingsGroup, SettingsPage, type PlainKey } from './SettingsKit';

// Organización: SOLO LECTURA de las políticas de la cuenta de Claude elegida y de los ajustes gestionados del equipo.
// Editar no se hace en Mage: el botón abre la consola de administración (D-6).

export const ADMIN_CONSOLE_URL = 'https://claude.ai/admin-settings';
const ID_SEPARATOR = '\n';

type OverviewState = { readonly kind: 'ready'; readonly overview: CapabilitiesOverview } | { readonly kind: 'error'; readonly message: string };
interface PolicyRowData { readonly name: string; readonly value: string; readonly attr: `data-${string}` }

function useOverviews(accountIds: readonly string[]): Readonly<Record<string, OverviewState>> {
  const [states, setStates] = useState<Readonly<Record<string, OverviewState>>>({});
  const key = accountIds.join(ID_SEPARATOR);
  useEffect(() => {
    let cancelled = false;
    for (const id of key.split(ID_SEPARATOR).filter((part) => part !== '')) {
      window.mage
        .capabilitiesOverview(id)
        .then((overview) => ({ kind: 'ready', overview }) as const)
        .catch((err: unknown) => ({ kind: 'error', message: describeError(err) }) as const)
        .then((state) => {
          if (!cancelled) setStates((prev) => ({ ...prev, [id]: state }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [key]);
  return states;
}

function entryRows(t: Translate, entries: readonly PolicyEntryView[], attr: PolicyRowData['attr']): readonly PolicyRowData[] {
  return entries.map(({ name, value }) => {
    const valueKey = entryValueKey(value);
    return { name, value: valueKey === null ? value : t(valueKey), attr };
  });
}

// El enlace a la consola de administración, en la cabecera. No se pulsa en las comprobaciones: abriría el navegador.
function AdminLink(): React.JSX.Element {
  const t = useT();
  return (
    <button data-org-admin-link="true" data-tip={t('capabilities.org.adminOnly')} onClick={() => void window.mage.openExternal(ADMIN_CONSOLE_URL)} className={`${BUTTON_CLASS} flex items-center gap-[6px]`}>
      <Icon name="external" />
      {t('capabilities.org.adminLink')}
    </button>
  );
}

function PolicyRow({ row }: { readonly row: PolicyRowData }): React.JSX.Element {
  const t = useT();
  const labelKey = policyLabelKey(row.name);
  return (
    <SettingsField label={labelKey === null ? row.name : t(labelKey)} hint={labelKey === null ? undefined : <code className="font-mono">{row.name}</code>} data={{ [row.attr]: row.name }}>
      <span className="text-[11.5px] text-mg-body2">{row.value}</span>
    </SettingsField>
  );
}

function PolicyGroup({ labelKey, rows }: { readonly labelKey: PlainKey; readonly rows: readonly PolicyRowData[] }): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <SettingsGroup labelKey={labelKey}>
      {rows.map((row) => (
        <PolicyRow key={`${row.attr}:${row.name}`} row={row} />
      ))}
    </SettingsGroup>
  );
}

// La frase que importa («bloquea 5 de 6»), o por qué no hay frase: el fichero no se pudo leer o la organización no fija nada.
function OrgSummaryLine({ alias, overview }: { readonly alias: string; readonly overview: CapabilitiesOverview }): React.JSX.Element | null {
  const t = useT();
  const { policies } = overview;
  const broken = policies.state === 'unreadable' || policies.remoteState === 'unreadable';
  const summary = orgSummary(overview);
  const note = broken ? <Note kind="warn">{t('capabilities.org.fileUnreadable')}</Note> : null;
  if (summary === null) return broken ? note : <Note kind="info">{t('capabilities.org.fileAbsent')}</Note>;
  const text = summaryText(t, alias, summary);
  return (
    <>
      {note}
      <p data-org-summary="true" className="text-[14px] leading-[1.4] text-mg-text">{text}</p>
    </>
  );
}

function summaryText(t: Translate, account: string, { blocked, total, fixed }: NonNullable<ReturnType<typeof orgSummary>>): string {
  if (total === 0) return t('capabilities.org.summary.settings', { account, fixed });
  if (fixed === 0) return t('capabilities.org.summary.restrictions', { account, blocked, total });
  return t('capabilities.org.summary.both', { account, blocked, total, fixed });
}

function PoliciesDetail({ alias, overview }: { readonly alias: string; readonly overview: CapabilitiesOverview }): React.JSX.Element {
  const t = useT();
  const { policies } = overview;
  const restrictions = policies.restrictions.map(({ name, allowed }) => ({ name, value: t(allowedKey(allowed)), attr: 'data-org-restriction' as const }));
  const taints = policies.complianceTaints.map((taint, i) => ({ name: `#${i + 1}`, value: taint, attr: 'data-org-taint' as const }));
  return (
    <>
      <OrgSummaryLine alias={alias} overview={overview} />
      <PolicyGroup labelKey="capabilities.org.restrictions" rows={restrictions} />
      <PolicyGroup labelKey="capabilities.org.defaults" rows={entryRows(t, policies.defaults, 'data-org-default')} />
      <PolicyGroup labelKey="capabilities.org.remote" rows={entryRows(t, policies.remote, 'data-org-remote')} />
      <PolicyGroup labelKey="capabilities.org.monitoring" rows={entryRows(t, policies.monitoringNotice ?? [], 'data-org-monitoring')} />
      <PolicyGroup labelKey="capabilities.org.taints" rows={taints} />
      <PolicyGroup labelKey="capabilities.org.extra" rows={entryRows(t, policies.extra, 'data-org-extra')} />
    </>
  );
}

function PoliciesBody({ alias, state }: { readonly alias: string; readonly state: OverviewState | undefined }): React.JSX.Element {
  const t = useT();
  if (state === undefined) return <p className="text-[11.5px] text-mg-muted">{t('mcp.common.loading')}</p>;
  if (state.kind === 'error') return <Note kind="err">{t('capabilities.loadError', { error: state.message })}</Note>;
  return <PoliciesDetail alias={alias} overview={state.overview} />;
}

function AccountPolicies({ accountId, alias, state }: { readonly accountId: string; readonly alias: string; readonly state: OverviewState | undefined }): React.JSX.Element {
  return (
    <section data-org-account={accountId} aria-label={alias} className="flex flex-col gap-[24px]">
      <PoliciesBody alias={alias} state={state} />
    </section>
  );
}

// Lo gestionado en este equipo (managed-settings.json y su carpeta): no depende de la cuenta, pero se lee con su resumen.
function ManagedGroup({ view }: { readonly view: ManagedSettingsView }): React.JSX.Element {
  const t = useT();
  return (
    <div data-org-managed="true">
      <SettingsGroup labelKey="capabilities.org.thisComputer" footer={t('capabilities.org.managed.mdmNote')}>
        {view.files.length === 0 && (
          <SettingsField label={t('capabilities.org.managed.title')} hint={t('capabilities.org.managed.none', { dir: view.dir })}>
            <span className="text-[11.5px] text-mg-ter">{t('capabilities.org.managed.noneValue')}</span>
          </SettingsField>
        )}
        {view.files.map((file) => (
          <Fragment key={file.file}>
            <div className="pt-[10px] font-mono text-[11px] text-mg-ter">{file.file}</div>
            {file.state === 'ok' ? (
              entryRows(t, file.entries, 'data-org-managed-entry').map((row) => <PolicyRow key={row.name} row={row} />)
            ) : (
              <p className="py-[8px] text-[11px] text-mg-warn-text">{t('capabilities.org.fileUnreadable')}</p>
            )}
          </Fragment>
        ))}
      </SettingsGroup>
    </div>
  );
}

export function OrganizationPage(): React.JSX.Element {
  const t = useT();
  const { accounts, accountDir, setAccountDir } = useClaudeAccountChoice();
  const overviews = useOverviews(useMemo(() => (accountDir === null ? [] : [accountDir]), [accountDir]));
  const selected = accounts.find((account) => account.id === accountDir);
  const state = selected === undefined ? undefined : overviews[selected.id];
  return (
    <SettingsPage>
      <div className="flex flex-wrap items-start justify-between gap-[12px]">
        {selected !== undefined && (
          <SegmentedField value={selected.id} options={accounts.map((account) => ({ value: account.id, label: account.alias }))} onChange={setAccountDir} ariaLabel={t('capabilities.account.aria')} />
        )}
        <span className="flex-1" />
        <AdminLink />
      </div>
      {accounts.length === 0 && <Note kind="info">{t('capabilities.noClaudeAccounts')}</Note>}
      {selected !== undefined && <AccountPolicies accountId={selected.id} alias={selected.alias} state={state} />}
      {state?.kind === 'ready' && <ManagedGroup view={state.overview.managed} />}
    </SettingsPage>
  );
}
