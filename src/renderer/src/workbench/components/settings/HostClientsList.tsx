import { useCallback, useEffect, useState } from 'react';
import type { Translate } from '@shared/i18n/translator';
import type { HostClientView } from '@shared/hostClients';
import { HOST_CLIENT_KIND_KEY } from '../HostPairDialog';
import { useT } from '../../../i18n/uiLanguage';
import { formatDateTime } from '../../../i18n/format';
import { describeError } from '../../describeError';
import { useWorkbenchStore } from '../../workbenchStore';
import { RecordList, type RecordListSpec, type RecordListState } from './RecordList';
import { SettingsField, SettingsGroup, SwitchField } from './SettingsKit';

// «Programas emparejados» de Permisos y hooks: los programas de esta máquina (la terminal) autorizados a controlar Mage,
// con «Revocar», y el interruptor que deja a `mage chat` contestar permisos. Main es la fuente: la lista se relee al
// montar, tras revocar y cada vez que cambian las peticiones de emparejar (una autorizada añade un cliente).

export interface HostClientsData {
  readonly clients: readonly HostClientView[];
  // Hasta que llega la primera lectura la lista se ve «cargando», no vacía.
  readonly loaded: boolean;
  readonly error: string | null;
  readonly refresh: () => void;
}

export function useHostClients(): HostClientsData {
  const [clients, setClients] = useState<readonly HostClientView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(() => {
    window.mage.listHostClients().then(
      (next) => {
        setClients(next);
        setLoaded(true);
        setError(null);
      },
      (err: unknown) => setError(describeError(err)),
    );
  }, []);
  useEffect(() => {
    refresh();
    return window.mage.onHostPairRequests(() => refresh());
  }, [refresh]);
  return { clients, loaded, error, refresh };
}

function lastUsedText(t: Translate, client: HostClientView): string {
  return client.lastUsedAt === null ? t('settings.hooks.hostClients.never') : formatDateTime(Date.parse(client.lastUsedAt));
}

function ClientDetail({ client }: { readonly client: HostClientView }): React.JSX.Element {
  const t = useT();
  const rows = [
    { id: 'name', label: t('settings.permissions.clients.field.program'), value: client.name, mono: true },
    { id: 'kind', label: t('settings.permissions.clients.field.kind'), value: t(HOST_CLIENT_KIND_KEY[client.kind]), mono: false },
    { id: 'created', label: t('settings.permissions.clients.field.created'), value: formatDateTime(Date.parse(client.createdAt)), mono: false },
    { id: 'lastUsed', label: t('settings.permissions.clients.field.lastUsed'), value: lastUsedText(t, client), mono: false },
  ];
  return (
    <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-[12px] gap-y-[8px] text-[11px]">
      {rows.map((row) => (
        <div key={row.id} className="contents">
          <dt className="text-mg-ter">{row.label}</dt>
          <dd className={`min-w-0 break-words text-mg-body ${row.mono ? 'font-mono' : ''}`}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function clientsState(data: HostClientsData): RecordListState {
  if (data.error !== null) return { error: data.error };
  return data.loaded ? 'ready' : 'loading';
}

export function hostClientsSpec(t: Translate, data: HostClientsData): RecordListSpec<HostClientView, null> {
  return {
    listKey: 'host-clients',
    items: data.clients,
    idOf: (client) => client.id,
    row: (client) => ({
      title: client.name,
      sub: t('settings.hooks.hostClients.meta', { kind: t(HOST_CLIENT_KIND_KEY[client.kind]), created: formatDateTime(Date.parse(client.createdAt)), lastUsed: lastUsedText(t, client) }),
      dot: 'ok',
      data: { 'data-host-client': client.id },
    }),
    toDraft: () => null,
    renderForm: ({ item }) => (item === null ? null : <ClientDetail client={item} />),
    remove: async (client) => {
      await window.mage.revokeHostClient(client.id);
      data.refresh();
    },
    removeLabel: t('settings.hooks.hostClients.revoke'),
    removeText: (client) => t('settings.permissions.clients.revokeText', { name: client.name }),
    empty: { title: t('settings.permissions.clients.emptyTitle'), text: t('settings.permissions.clients.emptyText') },
    state: clientsState(data),
    onRetry: data.refresh,
  };
}

// D3 (13-11): `mage chat` solo contesta permisos si el usuario lo enciende aquí.
function HostPermissionAnswers(): React.JSX.Element {
  const t = useT();
  const checked = useWorkbenchStore((s) => s.settings.hostPermissionAnswers);
  const setHostPermissionAnswers = useWorkbenchStore((s) => s.setHostPermissionAnswers);
  return (
    <SettingsGroup>
      <SettingsField labelKey="settings.hooks.hostAnswers.label" hint={t('settings.hooks.hostAnswers.hint')}>
        <SwitchField checked={checked} onChange={setHostPermissionAnswers} ariaLabel={t('settings.hooks.hostAnswers.label')} data={{ 'data-host-permission-answers': 'true' }} />
      </SettingsField>
    </SettingsGroup>
  );
}

export function HostClientsTab({ data }: { readonly data: HostClientsData }): React.JSX.Element {
  const t = useT();
  return (
    <div data-host-clients="true" className="flex flex-col gap-[12px]">
      <HostPermissionAnswers />
      <p className="text-[11px] leading-[1.5] text-mg-ter">{t('settings.hooks.hostClients.hint')}</p>
      <RecordList spec={hostClientsSpec(t, data)} />
    </div>
  );
}
