import { useId, useState } from 'react';
import { DiffView } from './DiffView';
import { Icon } from './Icon';
import { usePaneTabId } from '../paneContext';
import type { DiffLine } from '../diffLines';
import type { FileCardView } from '../fileCardView';
import { displayPath, STATE_ICON } from '../filesPanelView';
import { fileDocId } from '../planReferences';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';

interface FileCardHeaderProps {
  readonly card: FileCardView;
  readonly expandable: boolean;
  readonly open: boolean;
  readonly bodyId: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

// La cabecera es el botón de la ficha: despliega los cambios si los hay y, si no, abre el fichero en Ficheros.
function FileCardHeader({ card, expandable, open, bodyId, disabled, onClick }: FileCardHeaderProps): React.JSX.Element {
  const t = useT();
  const skin = STATE_ICON[card.action];
  const label = t(card.action === 'created' ? 'chat.fileCard.created' : 'chat.fileCard.edited', { name: card.name });
  const toggleTip = t(open ? 'chat.fileCard.collapse' : 'chat.fileCard.expand');
  return (
    <button
      type="button"
      data-file-card={card.path}
      title={expandable ? `${toggleTip} · ${card.path}` : card.path}
      aria-expanded={expandable ? open : undefined}
      aria-controls={expandable ? bodyId : undefined}
      disabled={disabled}
      onClick={onClick}
      className="flex h-[36px] w-full min-w-0 items-center gap-[8px] px-[12px] text-left text-ui-base hover:bg-mg-hover disabled:opacity-60"
    >
      <span className={`flex size-[18px] shrink-0 items-center justify-center rounded-[4px] ${skin.className}`}>
        <Icon name={skin.icon} size={12} />
      </span>
      {/* La etiqueta con la letra del hilo; las cifras, en mono (tabulares). */}
      <span data-file-card-label="true" className="min-w-0 flex-1 truncate text-mg-body">{label}</span>
      {expandable && (
        <span data-file-card-counts="true" className="flex shrink-0 gap-[5px] font-mono text-ui-xs">
          {card.added > 0 && <span className="text-mg-diff-add">+{card.added}</span>}
          {card.removed > 0 && <span className="text-mg-diff-del">−{card.removed}</span>}
        </span>
      )}
      <span aria-hidden="true" className={`inline-flex shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}>
        <Icon name="chevron" size={11} />
      </span>
    </button>
  );
}

interface FileCardBodyProps {
  readonly card: FileCardView;
  readonly diff: readonly DiffLine[];
  readonly bodyId: string;
  readonly shownPath: string;
  readonly onOpenInFiles: (() => void) | null;
}

// Lo desplegado: el diff de siempre (con su tope de alto y su scroll) y un pie con la ruta, el número de cambios y el botón
// que abre el fichero en Ficheros.
function FileCardBody({ card, diff, bodyId, shownPath, onOpenInFiles }: FileCardBodyProps): React.JSX.Element {
  const t = useT();
  return (
    <div id={bodyId}>
      <DiffView lines={diff} path={card.path} />
      {card.truncated && <p role="status" className="border-t border-mg-border-subtle px-[11px] py-[4px] text-ui-sm text-mg-muted">{t('chat.fileCard.truncated', { count: diff.length })}</p>}
      <div className="flex items-center gap-[8px] border-t border-mg-border-subtle px-[11px] py-[6px] text-ui-md text-mg-muted">
        <span data-file-card-path="true" className="min-w-0 flex-1 truncate font-mono" title={shownPath}>
          {shownPath} · {t('chat.fileCard.changes', { count: card.added + card.removed })}
        </span>
        {onOpenInFiles !== null && (
          <button type="button" data-file-card-open="true" onClick={onOpenInFiles} className="shrink-0 rounded-[5px] border border-mg-border-subtle px-[8px] py-[2px] text-mg-body hover:bg-mg-hover">
            {t('chat.fileCard.openInFiles')}
          </button>
        )}
      </div>
    </div>
  );
}

// Ficha de un fichero creado o editado por el agente: «Creado «nombre»» o «Editado «nombre»» con sus +A −R. Se despliega con
// lo que escribió (el diff del Edit o el contenido del Write) y un botón que lo abre en Ficheros; una ficha sin nada que
// desplegar no se despliega y su botón abre Ficheros directamente.
export function FileCard({ card }: { readonly card: FileCardView }): React.JSX.Element {
  const tabId = usePaneTabId();
  const cwd = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.cwd ?? null);
  const openFileInPanel = useWorkbenchStore((s) => s.openFileInPanel);
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const openInFiles = cwd === null ? null : () => openFileInPanel(tabId, fileDocId(card.path, cwd));
  const diff = card.diff;
  const expandable = diff !== null;
  const onHeaderClick = expandable ? () => setOpen((value) => !value) : (openInFiles ?? (() => undefined));
  return (
    <div className="flex justify-start">
      <div className={`min-w-0 overflow-hidden rounded-mg-card border border-mg-border bg-mg-block ${expandable && open ? 'w-full max-w-[640px]' : 'max-w-[340px]'}`}>
        <FileCardHeader card={card} expandable={expandable} open={open} bodyId={bodyId} disabled={!expandable && openInFiles === null} onClick={onHeaderClick} />
        {expandable && open && (
          <FileCardBody card={card} diff={diff} bodyId={bodyId} shownPath={cwd === null ? card.path : displayPath(card.path, cwd)} onOpenInFiles={openInFiles} />
        )}
      </div>
    </div>
  );
}
