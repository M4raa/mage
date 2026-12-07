import { useMemo } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { providerLabel } from '../accountView';
import { subsessionInfo, type SessionResultSummary, type SubsessionInfo, type SubsessionStatus } from '../sessionResultView';
import { useOpenSubsession } from '../useOpenSubsession';
import { useT } from '../../i18n/uiLanguage';
import { PROVIDER_GLYPH_COLOR_CLASS, PROVIDER_GLYPH_SIZE_PX, ProviderGlyph } from './ProviderLogo';

// Piezas de la ficha «Respuesta de ‹título›»: la respuesta de una subsesión, que Mage entrega a su creadora como
// mensaje. La usan el hilo (ficha entera, en `BlockChat`) y la cola de pendientes del prompt (ficha pequeña).

const STATUS_LABEL: Readonly<Record<SubsessionStatus, 'chat.sessionResult.status.working' | 'chat.sessionResult.status.needsAction' | 'chat.sessionResult.status.done' | 'chat.sessionResult.status.error' | 'chat.sessionResult.status.closed'>> = {
  working: 'chat.sessionResult.status.working',
  needs_action: 'chat.sessionResult.status.needsAction',
  done: 'chat.sessionResult.status.done',
  error: 'chat.sessionResult.status.error',
  closed: 'chat.sessionResult.status.closed',
};

// Proveedor y estado de la subsesión según dónde esté hoy (pestaña, segundo plano o historial).
function useSubsessionInfo(conversationId: string): SubsessionInfo {
  const tabs = useWorkbenchStore((s) => s.tabs);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const statusByChat = useWorkbenchStore((s) => s.statusByChat);
  const history = useWorkbenchStore((s) => s.allConversationHistory);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const accounts = useWorkbenchStore((s) => s.accounts);
  return useMemo(() => {
    const accountProviders = Object.fromEntries(accounts.map((account) => [account.id, account.providerId]));
    return subsessionInfo(conversationId, { tabs, sessionIdByChat, statusByChat, history, backgroundSessions, accountProviders });
  }, [conversationId, tabs, sessionIdByChat, statusByChat, history, backgroundSessions, accounts]);
}

function ProviderMark({ providerId }: { readonly providerId: string | null }): React.JSX.Element | null {
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  if (providerId === null) return null;
  const label = customProviders.find((custom) => custom.id === providerId)?.label ?? providerLabel(providerId);
  return (
    <span className={`flex flex-none ${PROVIDER_GLYPH_COLOR_CLASS}`}>
      <ProviderGlyph providerId={providerId} label={label} size={PROVIDER_GLYPH_SIZE_PX} brand />
    </span>
  );
}

function SessionTitle({ name }: { readonly name: string }): React.JSX.Element {
  const t = useT();
  return <>{name.length > 0 ? name : t('chat.sessionResult.unnamed')}</>;
}

// Cabecera de la ficha: icono del proveedor, «Respuesta de», el título (que abre la subsesión) y su estado.
export function SessionResultHeader({ name, conversationId }: { readonly name: string; readonly conversationId: string }): React.JSX.Element {
  const t = useT();
  const open = useOpenSubsession();
  const info = useSubsessionInfo(conversationId);
  return (
    <div className="flex min-w-0 items-center gap-[6px] text-ui-base text-mg-sec">
      <ProviderMark providerId={info.providerId} />
      <span className="flex-none">{t('chat.sessionResult.label')}</span>
      {conversationId.length > 0 ? (
        <button
          type="button"
          data-session-result-open={conversationId}
          title={t('chat.sessionResult.open')}
          onClick={() => open(conversationId)}
          className="min-w-0 truncate font-semibold text-mg-text underline-offset-2 hover:underline">
          <SessionTitle name={name} />
        </button>
      ) : (
        <span className="min-w-0 truncate font-semibold text-mg-text"><SessionTitle name={name} /></span>
      )}
      <span data-session-result-status={info.status} className="flex-none text-ui-xs text-mg-muted">· {t(STATUS_LABEL[info.status])}</span>
    </div>
  );
}

// La misma ficha, pequeña, en la cola de mensajes pendientes: título y primera línea de la respuesta.
export function SessionResultChip({ summary }: { readonly summary: SessionResultSummary }): React.JSX.Element {
  const t = useT();
  const info = useSubsessionInfo(summary.conversationId);
  return (
    <span data-queued-session-result={summary.conversationId} className="flex min-w-0 flex-1 items-center gap-[6px]" title={summary.firstLine}>
      <ProviderMark providerId={info.providerId} />
      <span className="flex-none text-mg-sec">{t('chat.sessionResult.label')}</span>
      <span className="flex-none font-semibold text-mg-text"><SessionTitle name={summary.name} /></span>
      {summary.firstLine.length > 0 && <span className="min-w-0 truncate text-mg-muted">{summary.firstLine}</span>}
    </span>
  );
}
