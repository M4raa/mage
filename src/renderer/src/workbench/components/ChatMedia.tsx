import { useEffect, useMemo, useState } from 'react';
import type { ProjectFileMedia } from '@shared/ipc';
import { Icon } from './Icon';
import { MENTION_KIND_ICON } from './MentionPopover';
import { usePaneTabId } from '../paneContext';
import { mediaRefsOf, type MediaRef } from '../chatMediaView';
import { describeError } from '../describeError';
import { fileDocId } from '../planReferences';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';

type MediaOk = Extract<ProjectFileMedia, { kind: 'ok' }>;

const TILE_CLASS =
  'flex h-[120px] w-[190px] min-w-0 flex-col overflow-hidden rounded-mg-card border border-mg-border-subtle bg-mg-block text-left text-[11px] hover:bg-mg-hover';

const baseNameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

// URL de cada referencia que main confirma que existe y puede servir. Lo que no existe, cae fuera de la carpeta o pasa del
// tope no llega al mapa y, por tanto, no se pinta.
function useMediaUrls(cwd: string | null, refs: readonly MediaRef[]): ReadonlyMap<string, MediaOk> {
  const [found, setFound] = useState<ReadonlyMap<string, MediaOk>>(new Map());
  useEffect(() => {
    if (cwd === null || refs.length === 0) return;
    let cancelled = false;
    const ask = (ref: MediaRef): Promise<readonly [string, ProjectFileMedia | null]> =>
      window.mage.projectFileMediaUrl({ cwd, path: ref.path }).then(
        (media) => [ref.path, media] as const,
        (err: unknown) => {
          console.warn('No se pudo pedir la miniatura de', ref.path, describeError(err));
          return [ref.path, null] as const;
        },
      );
    void Promise.all(refs.map(ask)).then((answers) => {
      if (cancelled) return;
      const ok = new Map<string, MediaOk>();
      for (const [path, media] of answers) if (media?.kind === 'ok') ok.set(path, media);
      setFound(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [cwd, refs]);
  return found;
}

interface TileProps {
  readonly mediaRef: MediaRef;
  readonly media: MediaOk;
  readonly onOpen: () => void;
}

function ImageTile({ mediaRef, media, onOpen }: TileProps): React.JSX.Element {
  const t = useT();
  const name = baseNameOf(mediaRef.path);
  return (
    <button type="button" data-chat-media={mediaRef.path} data-chat-media-kind="image" title={t('chat.media.open', { name })} onClick={onOpen} className={TILE_CLASS}>
      <img src={media.url} alt={name} loading="lazy" decoding="async" className="min-h-0 w-full flex-1 object-cover" />
      <span className="flex shrink-0 items-center gap-[5px] px-[8px] py-[4px]">
        <Icon name={MENTION_KIND_ICON.image} size={12} />
        <span className="min-w-0 truncate font-mono text-mg-body">{name}</span>
      </span>
    </button>
  );
}

// Un PDF no se rasteriza: icono, nombre y, si main pudo contarlas, el número de páginas.
function PdfTile({ mediaRef, media, onOpen }: TileProps): React.JSX.Element {
  const t = useT();
  const name = baseNameOf(mediaRef.path);
  return (
    <button type="button" data-chat-media={mediaRef.path} data-chat-media-kind="pdf" title={t('chat.media.open', { name })} onClick={onOpen} className={`${TILE_CLASS} items-center justify-center gap-[6px] px-[8px]`}>
      <Icon name={MENTION_KIND_ICON.pdf} size={34} />
      <span className="max-w-full truncate font-mono text-mg-body">{name}</span>
      {media.pages !== undefined && <span data-chat-media-pages={media.pages} className="text-mg-muted">{t('chat.media.pages', { count: media.pages })}</span>}
    </button>
  );
}

// Tira de miniaturas bajo un mensaje del agente con las imágenes y PDF de la carpeta que cita. Pulsar una la abre en Ficheros.
export function ChatMedia({ text }: { readonly text: string }): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const cwd = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.cwd ?? null);
  const openFileInPanel = useWorkbenchStore((s) => s.openFileInPanel);
  const refs = useMemo(() => (cwd === null ? [] : mediaRefsOf(text, cwd)), [text, cwd]);
  const found = useMediaUrls(cwd, refs);
  const tiles = refs.flatMap((mediaRef) => {
    const media = found.get(mediaRef.path);
    return media === undefined ? [] : [{ mediaRef, media }];
  });
  if (cwd === null || tiles.length === 0) return null;
  return (
    <div data-chat-media-strip="true" className="mt-[8px] flex flex-wrap gap-[8px]">
      {tiles.map(({ mediaRef, media }) => {
        const Tile = mediaRef.kind === 'pdf' ? PdfTile : ImageTile;
        return <Tile key={mediaRef.path} mediaRef={mediaRef} media={media} onOpen={() => openFileInPanel(tabId, fileDocId(mediaRef.path, cwd))} />;
      })}
    </div>
  );
}
