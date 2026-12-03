import { useState } from 'react';
import { useT } from '../../i18n/uiLanguage';
import { formatSize } from '../conversationList';
import { canZoom, stepZoom, ZOOM_DEFAULT_PERCENT } from '../filesPanelView';
import { Icon } from './Icon';

// Visores de imagen y de PDF de Ficheros. Ninguno recibe bytes: la URL es del esquema `mage-file:`, que main sirve
// solo para ficheros que ya puede leer, y el contenido nunca pasa por el renderer.

// Damero de fondo para que una imagen con transparencia se distinga del panel.
const CHECKER_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, rgba(128,128,128,.18) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.18) 75%), linear-gradient(45deg, rgba(128,128,128,.18) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.18) 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 8px 8px',
};

function ZoomButton({ label, icon, onClick, disabled }: { readonly label: string; readonly icon: 'plus' | 'minus'; readonly onClick: () => void; readonly disabled: boolean }): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      className="flex size-[22px] items-center justify-center rounded-[5px] border border-mg-border-ctrl text-mg-body2 hover:bg-mg-hover disabled:opacity-40"
    >
      <Icon name={icon} size={12} />
    </button>
  );
}

// Imagen en un `<img>` y nunca como texto ni como SVG inline: en una etiqueta de imagen Chromium no ejecuta scripts ni
// carga recursos externos. El zoom escala con `transform` sin volver a pedir el fichero.
export function ImageViewer({ url, bytes, name }: { readonly url: string; readonly bytes: number; readonly name: string }): React.JSX.Element {
  const t = useT();
  const [zoom, setZoom] = useState(ZOOM_DEFAULT_PERCENT);
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const scale = zoom / ZOOM_DEFAULT_PERCENT;
  return (
    <div data-image-viewer="true" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto" style={CHECKER_STYLE}>
        <div className="flex min-h-full min-w-full items-center justify-center p-[12px]">
          <img
            src={url}
            alt={name}
            decoding="async"
            onLoad={(e) => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })}
            style={{ transform: `scale(${scale})`, transformOrigin: 'center', imageRendering: scale > 1 ? 'pixelated' : 'auto' }}
            className="max-w-full"
          />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-[6px] border-t border-mg-border-subtle px-[10px] py-[4px] text-[10.5px] text-mg-muted">
        <ZoomButton label={t('chat.files.zoomOut')} icon="minus" onClick={() => setZoom((z) => stepZoom(z, -1))} disabled={!canZoom(zoom, -1)} />
        <span data-image-zoom={zoom} className="w-[44px] text-center">
          {t('chat.files.zoomLevel', { percent: zoom })}
        </span>
        <ZoomButton label={t('chat.files.zoomIn')} icon="plus" onClick={() => setZoom((z) => stepZoom(z, 1))} disabled={!canZoom(zoom, 1)} />
        {size !== null && <span className="ml-[8px] min-w-0 truncate">{t('chat.files.imageInfo', { width: size.width, height: size.height, size: formatSize(bytes) })}</span>}
      </div>
    </div>
  );
}

// PDF con el visor de Chromium en un `<iframe>`. Sin `sandbox`: Chromium no monta su visor en un iframe sandboxed, y es
// seguro porque `mage-file:` solo sirve los tipos de una tabla fija, nunca HTML ni JS.
export function PdfViewer({ url, name }: { readonly url: string; readonly name: string }): React.JSX.Element {
  const [loaded, setLoaded] = useState(false);
  return <iframe src={url} title={name} data-pdf-loaded={loaded ? 'true' : 'false'} onLoad={() => setLoaded(true)} className="min-h-0 w-full flex-1 border-0 bg-white" />;
}
