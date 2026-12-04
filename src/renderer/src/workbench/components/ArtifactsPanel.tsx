import { useContext, useMemo } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { artifactCardsOf } from '../artifactView';
import { InStackedZoneContext } from './dock/stackedContext';
import { ArtifactCard } from './ArtifactCard';
import { ArtifactsCompactList } from './ArtifactsCompactList';
import { Hint } from './TranscriptHint';
import type { Block } from '../types';

// Todo lo que esta conversación ha publicado. La fuente son los bloques del chat y no un registro aparte, a
// propósito: se hidratan desde la transcripción al reabrir, así que la lista sale igual de completa en una
// conversación viva que en una de hace un mes y no hay nada que persistir ni que se desincronice del hilo. Se
// reutiliza la misma tarjeta del chat: lo útil de un artifact es abrirlo con la cuenta que lo publicó. «Todos los
// artifacts» abre la pantalla con los de todas las cuentas (creados y compartidos), también sin conversación: por
// eso el botón va en la cabecera, que se pinta siempre.
const EMPTY_BLOCKS: readonly Block[] = [];

// En la zona apilada del borde izquierdo (donde vive por defecto) enseña la lista compacta de los más recientes de todas las
// cuentas; en cualquier otro sitio, los artifacts de la conversación activa.
export function ArtifactsPanel(): React.JSX.Element {
  const compact = useContext(InStackedZoneContext);
  return compact ? <ArtifactsCompactList /> : <ConversationArtifacts />;
}

function ConversationArtifacts(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? EMPTY_BLOCKS);
  const openLibrary = useWorkbenchStore((s) => s.openArtifactsLibrary);
  const cards = useMemo(() => artifactCardsOf(blocks), [blocks]);

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-[8px] border-b border-mg-border-subtle px-[10px] py-[6px] text-ui-xs text-mg-ter">
        <span className="font-medium">{t('chat.artifacts.title', { count: cards.length })}</span>
        <button data-artifacts-open-library onClick={openLibrary} className="rounded-mg-ctl border border-mg-border-ctrl px-[8px] py-[2px] text-ui-sm text-mg-body2 hover:bg-mg-hover">
          {t('chat.artifacts.openLibrary')}
        </button>
      </div>
      {cards.length === 0 ? (
        <Hint text={t('chat.artifacts.empty')} />
      ) : (
        <div className="flex min-h-0 flex-col gap-[8px] overflow-y-auto p-[10px]">
          {cards.map((card) => (
            <ArtifactCard key={card.url} card={card} />
          ))}
        </div>
      )}
    </div>
  );
}
