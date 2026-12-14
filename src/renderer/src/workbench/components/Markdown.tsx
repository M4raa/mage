import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ThemedToken } from 'shiki/types';
import { parseMarkdown, type MdBlock, type MdInline } from '../markdown';
import { useHighlightedCode } from '../highlighter';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';
import { useCopyToClipboard } from '../useCopyToClipboard';
import { inlinesToText, tableToMarkdown, tableToTsv } from '../tableCopy';
import { useT } from '../../i18n/uiLanguage';
import { extractReferenceTokens, fileDocId, type DocAnchor } from '../planReferences';
import { codeSpanPath } from '../codePathLink';
import { usePaneTabId } from '../paneContext';
import { useWorkbenchStore } from '../workbenchStore';
import { linkDestination } from '../linkTarget';
import { linkOpener } from '../linkOpener';
import { openInBrowserPanel } from '../browser/openInBrowserPanel';
import { reportActionError } from '../notificationStore';
import { LinkContextMenu } from './LinkContextMenu';

// Referencias del chat a un documento asociado. Sin contexto (todos los Markdown salvo el del chat) el texto se
// pinta tal cual; con él, cada referencia que resuelve a un punto de un documento es un botón.
export interface ReferenceLinks {
  readonly resolve: (key: string) => DocAnchor | null;
  readonly open: (anchor: DocAnchor) => void;
}
export const ReferenceContext = createContext<ReferenceLinks | null>(null);

// El parseo vive en el módulo puro markdown.ts; aquí solo se mapea el AST a elementos con los tokens `mg-*`. Todo
// el texto se pinta como texto (nunca `dangerouslySetInnerHTML`): el HTML crudo del modelo sale literal (solo con
// `html` un subconjunto seguro se convierte antes, en el parser). Los contenedores de código y tablas hacen
// scroll horizontal propio.

// Mismo valor y razón que `HIGHLIGHT_DEBOUNCE_MS` (highlighter.ts): en streaming el texto cambia en cada delta,
// el `useMemo` (memoizado por texto) falla siempre y se reparsearía el mensaje entero por delta (coste cuadrático
// en el hilo de UI). Con la pausa la ráfaga se agrupa y solo se parsea el último texto.
const STREAM_PARSE_DEBOUNCE_MS = 80;

// Texto agrupado mientras dura el streaming. El primer valor NO espera (se pinta desde el primer
// frame); los cambios posteriores se agrupan. Con `streaming=false` devuelve el texto tal cual, sin
// temporizador ninguno: los usos estaticos (un fichero, las instrucciones) no pagan nada.
function useDebouncedText(text: string, streaming: boolean): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    if (!streaming) return;
    const timer = setTimeout(() => setSettled(text), STREAM_PARSE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, streaming]);
  return streaming ? settled : text;
}

// Punto de entrada: memoiza el parseo por texto (se re-render en cada delta de streaming).
// `html` admite el subconjunto seguro de HTML (notas de una PR); sin el, el HTML se pinta como texto.
export function Markdown({
  text,
  streaming = false,
  html = false,
}: {
  readonly text: string;
  readonly streaming?: boolean;
  readonly html?: boolean;
}): React.JSX.Element {
  const debounced = useDebouncedText(text, streaming);
  const blocks = useMemo(() => parseMarkdown(debounced, { html }), [debounced, html]);
  return (
    <div className="mg-md flex flex-col gap-[8px] break-words">
      {blocks.map((block, i) => (
        <BlockNode key={i} block={block} />
      ))}
    </div>
  );
}

function BlockNode({ block }: { readonly block: MdBlock }): React.JSX.Element {
  switch (block.type) {
    case 'heading':
      return <HeadingNode level={block.level} children={block.children} />;
    case 'paragraph':
      return (
        <p className="leading-[1.6] whitespace-pre-wrap break-words">
          <Inlines nodes={block.children} />
        </p>
      );
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} />;
    case 'list':
      return <ListNode block={block} />;
    case 'blockquote':
      return (
        <blockquote className="border-l-2 border-mg-border-emph pl-[10px] text-mg-sec">
          <div className="flex flex-col gap-[6px]">
            {block.children.map((b, i) => (
              <BlockNode key={i} block={b} />
            ))}
          </div>
        </blockquote>
      );
    case 'hr':
      return <hr className="my-[2px] border-0 border-t border-mg-border-subtle" />;
    case 'table':
      return <TableNode block={block} />;
    case 'details':
      return <DetailsNode block={block} />;
  }
}

function DetailsNode({ block }: { readonly block: Extract<MdBlock, { type: 'details' }> }): React.JSX.Element {
  return (
    <details open={block.open} className="rounded-mg-ctl border border-mg-border-subtle px-[10px] py-[6px]">
      <summary className="cursor-pointer font-medium text-mg-text">
        <Inlines nodes={block.summary} />
      </summary>
      <div className="mt-[6px] flex flex-col gap-[6px]">
        {block.children.map((b, i) => (
          <BlockNode key={i} block={b} />
        ))}
      </div>
    </details>
  );
}

function HeadingNode({ level, children }: { readonly level: number; readonly children: readonly MdInline[] }): React.JSX.Element {
  const size = HEADING_SIZE[level] ?? 'text-ui-base';
  return (
    <div data-md-heading="true" className={`font-semibold tracking-[-.015em] text-mg-text ${size} mt-[2px] break-words`}>
      <Inlines nodes={children} />
    </div>
  );
}

const HEADING_SIZE: Readonly<Record<number, string>> = {
  1: 'text-ui-hero',
  2: 'text-ui-display',
  3: 'text-ui-title',
  4: 'text-chat',
  5: 'text-ui-base',
  6: 'text-ui-base',
};

// El resaltado es asíncrono (shiki carga su gramática en diferido): hasta que llega se pinta el texto plano, así
// el primer pintado nunca espera al resaltador.
function CodeBlock({ lang, text }: { readonly lang: string | null; readonly text: string }): React.JSX.Element {
  const lines = useHighlightedCode(text, lang);
  const t = useT();
  return (
    <div className="group/code relative overflow-hidden rounded-mg-card border border-mg-border bg-mg-code">
      {/* Con `lang` el botón va en la cabecera; sin ella, flotante en hover o foco. */}
      {lang === null ? (
        <CopyButton
          text={text}
          label={t('chat.code.copy')}
          className="absolute right-[6px] top-[6px] bg-mg-code opacity-0 focus-visible:opacity-100 group-hover/code:opacity-100"
        />
      ) : (
        // `select-none`: el nombre del lenguaje no entra en el texto de una selección que cruce la cabecera.
        <div className="flex h-[32px] select-none items-center justify-between border-b border-mg-border pl-[12px] pr-[6px] font-mono text-ui-sm text-mg-ter">
          <span>{lang}</span>
          <CopyButton text={text} label={t('chat.code.copy')} />
        </div>
      )}
      <pre className="overflow-x-auto p-[10px] font-mono text-ui-lg leading-[1.55] text-mg-body">
        <code>{lines === null ? text : <HighlightedLines lines={lines} />}</code>
      </pre>
    </div>
  );
}

// Pinta los tokens de shiki como <span> con color inline. No se usa el HTML de shiki (`codeToHtml`) a propósito:
// este componente nunca mete HTML crudo en el DOM. El fondo lo da el contenedor (bg-mg-code), no el tema de shiki.
// Exportado para el panel de Ficheros, que con `numbered` marca cada línea con `data-file-line` (1-based).
export function HighlightedLines({ lines, numbered = false }: { readonly lines: readonly ThemedToken[][]; readonly numbered?: boolean }): React.JSX.Element {
  return (
    <>
      {lines.map((tokens, line) => (
        <span key={line} data-file-line={numbered ? line + 1 : undefined}>
          {tokens.map((token, i) => (
            <span key={i} style={tokenStyle(token)}>
              {token.content}
            </span>
          ))}
          {line < lines.length - 1 && '\n'}
        </span>
      ))}
    </>
  );
}

// Estilo de un token: color + estilo de fuente. `fontStyle` de shiki es una MASCARA de bits (no un
// string) y vale -1 ("sin fijar") cuando el tema no dice nada, de ahi el `mask > 0`.
export function tokenStyle(token: ThemedToken): React.CSSProperties {
  const style: React.CSSProperties = { color: token.color };
  const mask = token.fontStyle ?? 0;
  if (mask <= 0) return style;
  if ((mask & FONT_STYLE_ITALIC) !== 0) style.fontStyle = 'italic';
  if ((mask & FONT_STYLE_BOLD) !== 0) style.fontWeight = 'bold';
  const decorations: string[] = [];
  if ((mask & FONT_STYLE_UNDERLINE) !== 0) decorations.push('underline');
  if ((mask & FONT_STYLE_STRIKETHROUGH) !== 0) decorations.push('line-through');
  if (decorations.length > 0) style.textDecoration = decorations.join(' ');
  return style;
}

const FONT_STYLE_ITALIC = 1;
const FONT_STYLE_BOLD = 2;
const FONT_STYLE_UNDERLINE = 4;
const FONT_STYLE_STRIKETHROUGH = 8;

function ListNode({ block }: { readonly block: Extract<MdBlock, { type: 'list' }> }): React.JSX.Element {
  const className = 'flex flex-col gap-[3px] pl-[20px] ' + (block.ordered ? 'list-decimal' : 'list-disc');
  const items = block.items.map((item, i) => (
    <li key={i} className="leading-[1.55] break-words marker:text-mg-muted">
      {item.children.map((b, j) => (
        <BlockNode key={j} block={b} />
      ))}
    </li>
  ));
  return block.ordered ? (
    <ol start={block.start} className={className}>
      {items}
    </ol>
  ) : (
    <ul className={className}>{items}</ul>
  );
}

function TableNode({ block }: { readonly block: Extract<MdBlock, { type: 'table' }> }): React.JSX.Element {
  const cells = useMemo(
    () => ({ header: block.header.map(inlinesToText), rows: block.rows.map((row) => row.map(inlinesToText)) }),
    [block],
  );
  return (
    <div className="group">
      <TableCopyButtons header={cells.header} rows={cells.rows} />
      <TableGrid block={block} />
    </div>
  );
}

// Dos botones pequeños encima de la tabla, a la derecha, visibles con el ratón encima o el foco dentro.
function TableCopyButtons({ header, rows }: { readonly header: readonly string[]; readonly rows: readonly (readonly string[])[] }): React.JSX.Element {
  const t = useT();
  // En su propia franja, encima de la tabla: un control no puede tapar el contenido al que sirve. Oculta no recibe el puntero.
  return (
    <div className="pointer-events-none flex select-none justify-end gap-[2px] pb-[2px] opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
      <TableCopyButton kind="markdown" label={t('chat.table.copyMarkdown')} text={() => tableToMarkdown(header, rows)} />
      <TableCopyButton kind="tsv" label={t('chat.table.copyTsv')} text={() => tableToTsv(header, rows)} />
    </div>
  );
}

function TableCopyButton({ kind, label, text }: { readonly kind: 'markdown' | 'tsv'; readonly label: string; readonly text: () => string }): React.JSX.Element {
  const { copied, error, copy } = useCopyToClipboard();
  const tone = error === null ? 'text-mg-muted hover:text-mg-body2' : 'text-mg-danger';
  return (
    <button
      type="button"
      data-table-copy={kind}
      onClick={() => copy(text())}
      title={error ?? label}
      aria-label={error ?? label}
      className={`flex cursor-pointer items-center gap-[4px] rounded-[5px] px-[5px] py-[2px] text-ui-sm hover:bg-mg-hover ${tone}`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={12} />
      <span>{label}</span>
    </button>
  );
}

function TableGrid({ block }: { readonly block: Extract<MdBlock, { type: 'table' }> }): React.JSX.Element {
  return (
    <div className="overflow-x-auto rounded-mg-card border border-mg-border">
      <table className="w-full border-collapse text-ui-lg">
        <thead>
          <tr className="bg-mg-tool">
            {block.header.map((cell, i) => (
              <th key={i} className="border border-mg-border-subtle px-[9px] py-[4px] text-left font-semibold text-mg-text">
                <Inlines nodes={cell} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} className="border border-mg-border-subtle px-[9px] py-[4px] align-top text-mg-body">
                  <Inlines nodes={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


function Inlines({ nodes }: { readonly nodes: readonly MdInline[] }): React.JSX.Element {
  return (
    <>
      {nodes.map((node, i) => (
        <InlineNode key={i} node={node} />
      ))}
    </>
  );
}

// Texto plano con las referencias que resuelven convertidas en botones. Solo `text`: ni el codigo en
// linea ni los bloques de codigo pasan por aqui.
function TextNode({ text }: { readonly text: string }): React.JSX.Element {
  const links = useContext(ReferenceContext);
  if (links === null) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const token of extractReferenceTokens(text)) {
    const anchor = links.resolve(token.key);
    if (anchor === null) continue;
    parts.push(text.slice(cursor, token.start));
    parts.push(
      <button
        key={token.start}
        type="button"
        data-plan-ref={token.key}
        className="underline decoration-dotted underline-offset-2 hover:text-mg-text"
        data-tip={anchor.label}
        onClick={() => links.open(anchor)}
      >
        {text.slice(token.start, token.end)}
      </button>,
    );
    cursor = token.end;
  }
  if (parts.length === 0) return <>{text}</>;
  parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function InlineNode({ node }: { readonly node: MdInline }): React.JSX.Element {
  switch (node.type) {
    case 'text':
      return <TextNode text={node.text} />;
    case 'strong':
      return (
        <strong className="font-semibold text-mg-text">
          <Inlines nodes={node.children} />
        </strong>
      );
    case 'em':
      return (
        <em className="italic">
          <Inlines nodes={node.children} />
        </em>
      );
    case 'del':
      return (
        <del className="text-mg-muted line-through">
          <Inlines nodes={node.children} />
        </del>
      );
    case 'code':
      return <InlineCode text={node.text} />;
    case 'link':
      return (
        <ChatLink href={node.href}>
          <Inlines nodes={node.children} />
        </ChatLink>
      );
  }
}

const INLINE_CODE_CLASS = 'rounded-[4px] bg-mg-sel px-[5px] py-px font-mono text-mg-sel-ink text-ui-lg break-words';

// Código en línea. En el hilo (con `ReferenceContext`), si tiene forma de ruta y la conversación tiene carpeta, es un
// botón que abre el fichero en Ficheros; dentro de un enlace (contexto a null) y fuera del chat, texto.
function InlineCode({ text }: { readonly text: string }): React.JSX.Element {
  const links = useContext(ReferenceContext);
  const tabId = usePaneTabId();
  const cwd = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.cwd ?? '');
  const openFileInPanel = useWorkbenchStore((s) => s.openFileInPanel);
  const target = links === null || cwd.length === 0 ? null : codeSpanPath(text);
  if (target === null) return <code className={INLINE_CODE_CLASS}>{text}</code>;
  return (
    <button
      type="button"
      data-code-path={target.path}
      className="cursor-pointer decoration-mg-sel-ink decoration-dotted underline-offset-2 hover:underline"
      onClick={() => openFileInPanel(tabId, fileDocId(target.path, cwd), target.line)}
    >
      <code className={INLINE_CODE_CLASS}>{text}</code>
    </button>
  );
}

// Un enlace del chat. El clic normal va al navegador de Mage; Ctrl/Cmd o el clic central, al del sistema; el botón derecho
// abre un menú con los dos. El ajuste `linksOpenExternally` invierte clic normal y Ctrl/central (ver linkTarget.ts).
// Se conserva `target="_blank"`: sin interceptar, `externalLinks.ts` de main lo manda fuera.
function ChatLink({ href, children }: { readonly href: string; readonly children: React.ReactNode }): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const sessionId = useWorkbenchStore((s) => s.sessionIdByChat[tabId]);
  const invert = useWorkbenchStore((s) => s.settings.linksOpenExternally);
  const [menu, setMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const reportFailure = (err: unknown): void => reportActionError(t('app.prBar.openLinkFailed'), err, 'chat-link');
  const openInternal = (): void => {
    if (sessionId === undefined) return;
    openInBrowserPanel(sessionId, href).catch(reportFailure);
  };
  const openExternal = (): void => void linkOpener.external(href).catch(reportFailure);
  const open = (modifier: boolean): void => {
    const destination = linkDestination({ href, modifier, invert, hasSession: sessionId !== undefined });
    if (destination === 'internal') openInternal();
    else openExternal();
  };
  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        data-chat-link="true"
        className="text-mg-focus underline underline-offset-2 hover:opacity-80"
        onClick={(e) => {
          e.preventDefault();
          open(e.ctrlKey || e.metaKey);
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          open(true);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {/* Un boton dentro de un enlace no es HTML valido: dentro de un enlace no se enlaza nada. */}
        <ReferenceContext.Provider value={null}>{children}</ReferenceContext.Provider>
      </a>
      {menu !== null && (
        <LinkContextMenu
          href={href}
          x={menu.x}
          y={menu.y}
          canOpenInternal={sessionId !== undefined && linkDestination({ href, modifier: false, invert: false, hasSession: true }) === 'internal'}
          onClose={() => setMenu(null)}
          onOpenInternal={openInternal}
          onOpenExternal={openExternal}
        />
      )}
    </>
  );
}
