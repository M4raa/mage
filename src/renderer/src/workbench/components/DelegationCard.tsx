import { Icon } from './Icon';
import { LaunchCard } from './LaunchCard';
import { useWorkbenchStore } from '../workbenchStore';
import { isSubsessionClosed, type DelegationCardView } from '../delegationView';
import { useOpenSubsession } from '../useOpenSubsession';
import { useT } from '../../i18n/uiLanguage';

// Tarjeta de una subsesión creada con `mage_create_session`: su nombre y «›», que la abre (su pestaña, o desde el
// historial si ya no está abierta).
// Si la subsesión espera a que el usuario la lance, en su lugar va la tarjeta «Lanzar» (y luego su línea).
export function DelegationCard({ card }: { readonly card: DelegationCardView }): React.JSX.Element {
  const launch = useWorkbenchStore((s) => s.launchCards[card.conversationId]);
  if (launch !== undefined) return <LaunchCard card={launch} />;
  return <SubsessionCard card={card} />;
}

function SubsessionCard({ card }: { readonly card: DelegationCardView }): React.JSX.Element {
  const open = useOpenSubsession();
  const t = useT();
  const title = card.title.length > 0 ? card.title : t('chat.sessionResult.unnamed');
  // Con la subsesión ya cerrada (sin pestaña ni sesión viva) el borde es discontinuo.
  const closed = useWorkbenchStore((s) =>
    isSubsessionClosed(card.conversationId, { tabs: s.tabs, sessionIdByChat: s.sessionIdByChat, history: s.allConversationHistory, backgroundSessions: s.backgroundSessions }),
  );
  return (
    <div className="flex justify-start">
      <button
        type="button"
        data-delegation-card={card.conversationId}
        {...(closed ? { 'data-delegation-closed': 'true' } : {})}
        onClick={() => open(card.conversationId)}
        className={`flex h-[36px] max-w-[340px] min-w-0 items-center gap-[8px] rounded-mg-card border bg-mg-block px-[12px] text-left text-ui-base hover:bg-mg-hover ${closed ? 'border-dashed border-mg-border-emph' : 'border-mg-border'}`}
      >
        <span className="min-w-0 flex-1 truncate text-mg-body" title={title}>{title}</span>
        <Icon name="chevron" size={11} />
      </button>
    </div>
  );
}
