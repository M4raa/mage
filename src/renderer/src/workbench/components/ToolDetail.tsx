import { useMemo, useState } from 'react';
import { Icon } from './Icon';
import { HighlightedLines } from './Markdown';
import { DiffView } from './DiffView';
import { useHighlightedCode } from '../highlighter';
import { langFromPath } from '../codeHighlight';
import type { Block } from '../types';
import { useT } from '../../i18n/uiLanguage';

// Cuerpos de una herramienta ya ejecutada: salida, diff, contenido escrito y acciones sobre el fichero. Los usan el
// panel de Actividad y el fallo desplegado en el hilo.

// El detalle entero de una ejecución: el comando y lo que devolvió.
export function ToolRunDetail({ block }: { readonly block: Extract<Block, { kind: 'tool' }> }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-[6px]">
      <pre className="whitespace-pre-wrap break-all font-mono text-ui-sm text-mg-body2">{block.command}</pre>
      <ToolBody block={block} />
    </div>
  );
}

export function ToolBody({ block }: { readonly block: Extract<Block, { kind: 'tool' }> }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-[6px]">
      {block.output.length > 0 && <ToolOutput block={block} />}
      {block.diff !== null && <DiffView lines={block.diff} path={block.filePath} />}
      {block.diff === null && block.writtenContent !== null && <WrittenContent lines={block.writtenContent} path={block.filePath} />}
      {block.filePath !== null && <FileActions path={block.filePath} />}
    </div>
  );
}

// Salida de una herramienta. Si es el contenido de un fichero (una lectura con ruta conocida) se resalta con el
// mismo shiki que el chat; para todo lo demás (stdout de un Bash, confirmaciones) no hay lenguaje que aplicar y va
// en texto plano.
export function ToolOutput({ block }: { readonly block: Extract<Block, { kind: 'tool' }> }): React.JSX.Element {
  const text = block.output.map((run) => run.text).join('');
  const lang = block.toolClass === 'read' ? langFromPath(block.filePath) : null;
  const lines = useHighlightedCode(text, lang);
  return (
    <div className="whitespace-pre-wrap bg-mg-code p-[9px_14px] font-mono text-ui-md leading-[1.65] text-mg-sec">
      {lines === null ? text : <HighlightedLines lines={lines} />}
    </div>
  );
}

// Contenido de un fichero recién creado (un `Write`): no hay diff que enseñar porque no había nada antes, así que
// se pinta sin signos ni números de línea antiguos, pero con resaltado.
export function WrittenContent({ lines, path }: { readonly lines: readonly string[]; readonly path: string | null }): React.JSX.Element {
  const text = useMemo(() => lines.join('\n'), [lines]);
  const highlighted = useHighlightedCode(text, langFromPath(path));
  return (
    <div className="max-h-[260px] overflow-auto whitespace-pre-wrap border-t border-mg-border-subtle bg-mg-code p-[9px_14px] font-mono text-ui-md leading-[1.6] text-mg-sec">
      {highlighted === null ? text : <HighlightedLines lines={highlighted} />}
    </div>
  );
}



// Botones para abrir la ubicacion del archivo en el gestor del SO y guardarlo (copiar) fuera.
export function FileActions({ path }: { readonly path: string }): React.JSX.Element {
  const [saved, setSaved] = useState(false);
  const t = useT();

  const reveal = (): void => {
    void window.mage.revealFile(path).catch((err: unknown) => console.error('No se pudo abrir la ubicación', err));
  };
  const save = (): void => {
    void window.mage
      .saveFileAs(path)
      .then((ok) => setSaved(ok))
      .catch((err: unknown) => console.error('No se pudo guardar el archivo', err));
  };

  return (
    <div className="flex items-center gap-[8px] border-t border-mg-border-subtle p-[8px_14px] text-ui-md">
      <button
        onClick={reveal}
        className="rounded-mg-ctl border border-mg-border-ctrl px-[9px] py-[4px] text-mg-body2 hover:bg-mg-hover"
      >
        <Icon name="folderOpen" size={12} /> {t('chat.fileActions.reveal')}
      </button>
      <button
        onClick={save}
        className="rounded-mg-ctl border border-mg-border-ctrl px-[9px] py-[4px] text-mg-body2 hover:bg-mg-hover"
      >
        <Icon name="save" size={12} /> {t('chat.fileActions.saveAs')}
      </button>
      {saved && <span className="text-mg-ter">{t('chat.fileActions.saved')}</span>}
      <span className="ml-auto truncate font-mono text-ui-xs text-mg-muted">{path}</span>
    </div>
  );
}
