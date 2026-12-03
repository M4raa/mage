import type { DocumentKind } from '@shared/mentionDelivery';
import { useT } from '../../i18n/uiLanguage';
import { formatSize } from '../conversationList';
import type { DraftDocument } from '../types';
import { Icon, type IconName } from './Icon';
import { UsePathButton } from './UsePathButton';

// Fichas de los documentos de fuera de la carpeta (PDF, Office, texto), en la fila de los adjuntos. Solo llevan la ruta:
// main lee el fichero al enviar.

export const DOCUMENT_KIND_ICON: Readonly<Record<DocumentKind, IconName>> = {
  pdf: 'note',
  office: 'file',
  text: 'file',
};

interface DocumentChipProps {
  readonly document: DraftDocument;
  readonly onRemove: () => void;
  readonly onUsePath: () => void;
}

// El tamaño solo si se conoce: una ficha devuelta al borrador tras un envio fallido no lo trae (0).
function tooltipOf(document: DraftDocument): string {
  return document.bytes > 0 ? `${document.path}\n${formatSize(document.bytes)}` : document.path;
}

function DocumentChip({ document, onRemove, onUsePath }: DocumentChipProps): React.JSX.Element {
  const t = useT();
  return (
    <div
      data-document-chip={document.name}
      data-document-kind={document.kind}
      title={tooltipOf(document)}
      className="flex items-center gap-[5px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-panel px-[7px] py-[3px] text-[11px] text-mg-body2"
    >
      <Icon name={DOCUMENT_KIND_ICON[document.kind]} size={12} className="text-mg-sec" />
      <span className="font-mono">{document.name}</span>
      <UsePathButton name={document.name} onUse={onUsePath} />
      <button onClick={onRemove} aria-label={t('prompt.documents.remove', { name: document.name })} className="flex h-[14px] w-[14px] items-center justify-center rounded-full text-mg-sec hover:bg-mg-hover">
        <Icon name="close" size={10} />
      </button>
    </div>
  );
}

export interface DocumentChipsProps {
  readonly documents: readonly DraftDocument[];
  readonly onRemove: (document: DraftDocument) => void;
  readonly onUsePath: (document: DraftDocument) => void;
}

export function DocumentChips({ documents, onRemove, onUsePath }: DocumentChipsProps): React.JSX.Element {
  return (
    <>
      {documents.map((document) => (
        <DocumentChip key={document.path} document={document} onRemove={() => onRemove(document)} onUsePath={() => onUsePath(document)} />
      ))}
    </>
  );
}
