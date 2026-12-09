import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectFileContent } from '@shared/ipc';
import { HighlightedLines, Markdown } from './Markdown';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import type { CreatedFile } from '../createdFilesView';
import { detectDelimiter, parseCsv } from '../csvTable';
import { canEdit, displayPath, fileRevisionOf, isOutsideLoad, marksApply, marksViewOf, readableText, viewerKindOf, type FileLoad, type FileState, type MarksView, type ViewerKind } from '../filesPanelView';
import type { GitFileDiff } from '@shared/git';
import { MarkedBody, MarksToggle, NoGitNotice, useFileDiff, type MarksMode } from './MarkedViewer';
import { Hint } from './TranscriptHint';
import { useHighlightedCode } from '../highlighter';
import { langFromPath } from '../codeHighlight';
import { openInBrowserPanel } from '../browser/openInBrowserPanel';
import type { Block } from '../types';
import { GoneNotice, TARGET_TTL_MS, useAnchorReveal, useDocumentTarget, useFileAnchorTarget } from './anchorReveal';
import { Icon, type IconName } from './Icon';
import { ImageViewer, PdfViewer } from './MediaViewers';
import { SheetViewer } from './SheetViewer';
import { messageOf, useProjectFile, useRefreshOnChange } from './useProjectFile';

// El visor de la zona de abajo del panel Ficheros. Tres decisiones que explican su forma:
//
//  - El CONTENIDO se lee de DISCO, no del `writtenContent` del bloque: el fichero pudo cambiar después de crearse y
//    enseñar el input de la herramienta sería enseñar el pasado. Se vuelve a leer cuando una herramienta toca ESE
//    fichero o cuando git cambia (el usuario volvió de su editor); nunca mientras se edita.
//  - Guardar es un COMPARE-AND-SWAP por mtime (lo hace main): si el fichero cambió desde que se leyó, el guardado se
//    RECHAZA con un aviso y un botón de recargar. Nunca se pisa en silencio.
//  - Cada tipo tiene su visor y ninguno lee un binario como texto: la imagen y el PDF van por una URL de main, y el XLSX
//    se lee en main, hoja a hoja.
const EMPTY_BLOCKS: readonly Block[] = [];
// Los .html se pueden abrir en el navegador de Mage (main solo deja los de la carpeta de la conversación).
const BROWSER_PAGE = /\.html?$/i;
const LEFT_TO_RIGHT_MARK = '‎';

function HeaderIconButton({ icon, label, onClick, disabled = false }: { readonly icon: IconName; readonly label: string; readonly onClick: () => void; readonly disabled?: boolean }): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      data-tip={label}
      disabled={disabled}
      className="flex size-[24px] shrink-0 items-center justify-center rounded-mg-ctl text-mg-body2 hover:bg-mg-hover disabled:opacity-40"
    >
      <Icon name={icon} size={14} />
    </button>
  );
}

function PanelButton({ onClick, label, disabled = false, primary = false, children }: { readonly onClick: () => void; readonly label: string; readonly disabled?: boolean; readonly primary?: boolean; readonly children: React.ReactNode }): React.JSX.Element {
  const skin = primary ? 'bg-mg-primary font-semibold text-mg-primary-ink' : 'border border-mg-border-ctrl text-mg-body2 hover:bg-mg-hover';
  return (
    <button onClick={onClick} aria-label={label} data-tip={label} disabled={disabled} className={`shrink-0 rounded-mg-ctl px-[8px] py-[2px] text-ui-sm disabled:opacity-40 ${skin}`}>
      {children}
    </button>
  );
}

// Plan del modo plan: documento virtual de solo lectura (sin disco, sin editar, sin guardar).
export function PlanViewer({ docId, name, text }: { readonly docId: string; readonly name: string; readonly text: string }): React.JSX.Element {
  const target = useDocumentTarget(docId);
  const clearDocumentTarget = useWorkbenchStore((s) => s.clearDocumentTarget);
  const { rootRef, gone, reveal } = useAnchorReveal();
  useEffect(() => {
    if (target === null) return;
    clearDocumentTarget();
    if (Date.now() - target.at <= TARGET_TTL_MS && target.key !== '') reveal(docId, text, target.key);
  }, [target, docId, text, reveal, clearDocumentTarget]);
  return (
    <div ref={rootRef} data-plan-viewer={docId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center border-b border-mg-border-subtle px-[10px] py-[5px]">
        <span className="min-w-0 flex-1 truncate font-mono text-ui-sm text-mg-sec">{name}</span>
      </div>
      {gone && <GoneNotice />}
      <div className="min-h-0 flex-1 overflow-auto p-[10px_12px] text-ui-base leading-[1.6]">
        <Markdown text={text} />
      </div>
    </div>
  );
}

// Contenido de un fichero con resaltado de sintaxis. Reutiliza el MISMO resaltador que el chat (`useHighlightedCode`):
// no hay un segundo resaltador en la app y con él vienen el tema activo y la carga perezosa de gramáticas. Componente
// propio porque el hook no puede ir detrás de los `return` tempranos del cuerpo. Cada línea lleva `data-file-line`, también
// sin tokens (mientras resalta y en texto plano): es a lo que va una referencia `ruta:línea`.
function HighlightedFile({ name, content }: { readonly name: string; readonly content: string }): React.JSX.Element {
  const lines = useHighlightedCode(content, langFromPath(name));
  return <pre className="whitespace-pre-wrap break-words font-mono text-ui-lg leading-[1.6] text-mg-body2">{lines === null ? <PlainLines content={content} /> : <HighlightedLines lines={lines} numbered />}</pre>;
}

function PlainLines({ content }: { readonly content: string }): React.JSX.Element {
  const lines = content.split('\n');
  return (
    <>
      {lines.map((text, index) => (
        <span key={index} data-file-line={index + 1}>
          {text}
          {index < lines.length - 1 && '\n'}
        </span>
      ))}
    </>
  );
}

// Aviso de un fichero de fuera de la carpeta de la conversación que el usuario aún no ha aprobado.
function OutsideCwdHint({ path, onApprove }: { readonly path: string; readonly onApprove: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <div data-outside-cwd="true" className="flex flex-col items-start gap-[8px] p-[14px] text-ui-md text-mg-muted">
      <span>{t('chat.files.outsideCwd')}</span>
      <span className="break-all font-mono text-ui-sm text-mg-sec">{path}</span>
      <button onClick={onApprove} className="rounded-mg-ctl border border-mg-border-emph px-[10px] py-[4px] text-ui-sm text-mg-body2 hover:bg-mg-hover">
        {t('chat.files.openAnyway')}
      </button>
    </div>
  );
}

function CsvBody({ name, text }: { readonly name: string; readonly text: string }): React.JSX.Element {
  const table = useMemo(() => {
    const newline = text.indexOf('\n');
    return parseCsv(text, detectDelimiter(newline < 0 ? text : text.slice(0, newline), name));
  }, [name, text]);
  return <SheetViewer rows={table.rows} truncatedRows={table.truncatedRows} truncatedCols={table.truncatedCols} />;
}

// Las marcas de un fichero editado: qué enseñar (`view`), el diff de git y, en un Markdown, si se ve el diff o el documento.
interface MarksProps {
  readonly view: MarksView;
  readonly diff: GitFileDiff | null;
  readonly mode: MarksMode;
  readonly onMode: (mode: MarksMode) => void;
}

interface TextBodyProps {
  readonly file: CreatedFile;
  readonly kind: ViewerKind;
  readonly loaded: Extract<FileLoad, { kind: 'text' }>;
  readonly marks: MarksProps;
  readonly onApproveOutside: () => void;
}

// El texto ya sin los avisos de estado: el fichero entero con las líneas cambiadas marcadas (un Markdown también puede
// verse como documento) o, sin marcas, el visor de su tipo.
function TextContent({ file, kind, content, marks }: { readonly file: CreatedFile; readonly kind: ViewerKind; readonly content: string; readonly marks: MarksProps }): React.JSX.Element {
  const plain = <div className="min-h-0 flex-1 overflow-auto p-[10px_12px] text-ui-base leading-[1.6]">{kind === 'markdown' ? <Markdown text={content} /> : <HighlightedFile name={file.name} content={content} />}</div>;
  if (marks.view === 'noGit') return <><NoGitNotice />{plain}</>;
  if (marks.view !== 'marked' || marks.diff === null || marks.diff.kind !== 'changes') return plain;
  const isMarkdown = kind === 'markdown';
  return (
    <>
      {isMarkdown && <MarksToggle mode={marks.mode} onChange={marks.onMode} />}
      {isMarkdown && marks.mode === 'document' ? plain : <MarkedBody name={file.name} diff={marks.diff} />}
    </>
  );
}

// El texto leído: los avisos de cada estado y, si hay contenido, el visor de su tipo.
function TextBody({ file, kind, loaded, marks, onApproveOutside }: TextBodyProps): React.JSX.Element {
  const t = useT();
  const { content, outsideCwd, tooLarge, binary } = loaded.content;
  if (outsideCwd === true) return <OutsideCwdHint path={loaded.content.path} onApprove={onApproveOutside} />;
  if (tooLarge) return <Hint text={t('chat.files.tooLarge')} />;
  if (binary === true) return <Hint text={t('chat.files.binary')} />;
  if (content === null) return <Hint text={t('chat.files.missing')} />;
  if (content.trim().length === 0) return <Hint text={t('chat.files.empty')} />;
  if (kind === 'csv') return <CsvBody name={file.name} text={content} />;
  return <TextContent file={file} kind={kind} content={content} marks={marks} />;
}

interface MediaBodyProps {
  readonly file: CreatedFile;
  readonly kind: ViewerKind;
  readonly media: Extract<FileLoad, { kind: 'media' }>['media'];
  readonly onApproveOutside: () => void;
}

function MediaBody({ file, kind, media, onApproveOutside }: MediaBodyProps): React.JSX.Element {
  const t = useT();
  if (media.kind === 'outside') return <OutsideCwdHint path={file.path} onApprove={onApproveOutside} />;
  if (media.kind === 'missing') return <Hint text={t('chat.files.missing')} />;
  if (media.kind === 'tooLarge') return <Hint text={t('chat.files.tooLarge')} />;
  if (kind === 'pdf') return <PdfViewer url={media.url} name={file.name} />;
  return <ImageViewer url={media.url} bytes={media.bytes} name={file.name} />;
}

interface FileBodyProps {
  readonly file: CreatedFile;
  readonly kind: ViewerKind;
  readonly loaded: FileLoad | null;
  readonly error: string | null;
  readonly draft: string | null;
  readonly sheetIndex: number;
  readonly marks: MarksProps;
  readonly onDraftChange: (value: string) => void;
  readonly onApproveOutside: () => void;
  readonly onSelectSheet: (index: number) => void;
}

// El cuerpo: el editor si se está editando y, si no, el visor del tipo de fichero. Separado del envoltorio para que el
// `return` temprano de cada estado (cargando, no existe, demasiado grande) no anide ternarios en el JSX de arriba.
function FileBody({ file, kind, loaded, error, draft, sheetIndex, marks, onDraftChange, onApproveOutside, onSelectSheet }: FileBodyProps): React.JSX.Element {
  const t = useT();
  if (draft !== null) {
    return (
      <textarea
        value={draft}
        onChange={(e) => onDraftChange(e.target.value)}
        aria-label={t('chat.files.contentOf', { name: file.name })}
        spellCheck={false}
        className="min-h-0 flex-1 resize-none bg-mg-code p-[10px_12px] font-mono text-ui-lg leading-[1.6] text-mg-body outline-none"
      />
    );
  }
  if (error !== null && loaded === null) return <div className="flex-1" />;
  if (loaded === null) return <Hint text={t('chat.files.loading')} />;
  if (loaded.kind === 'text') return <TextBody file={file} kind={kind} loaded={loaded} marks={marks} onApproveOutside={onApproveOutside} />;
  if (loaded.kind === 'media') return <MediaBody file={file} kind={kind} media={loaded.media} onApproveOutside={onApproveOutside} />;
  if (loaded.sheet.kind === 'outside') return <OutsideCwdHint path={file.path} onApprove={onApproveOutside} />;
  const { rows, truncatedRows, truncatedCols, sheets } = loaded.sheet.view;
  return <SheetViewer rows={rows} truncatedRows={truncatedRows} truncatedCols={truncatedCols} tabs={{ sheets, sheetIndex, onSelect: onSelectSheet }} />;
}

interface EditingParams {
  readonly cwd: string;
  readonly path: string;
  readonly loaded: FileLoad | null;
  readonly replaceText: (content: ProjectFileContent) => void;
  readonly setError: (message: string | null) => void;
}

// Edición del texto del fichero: el borrador (null = no se edita) y el guardado con compare-and-swap.
function useFileEditing({ cwd, path, loaded, replaceText, setError }: EditingParams): {
  readonly draft: string | null;
  readonly setDraft: (draft: string | null) => void;
  readonly saving: boolean;
  readonly save: () => void;
} {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = (): void => {
    if (draft === null || loaded === null || loaded.kind !== 'text') return;
    setSaving(true);
    setError(null);
    void window.mage
      .writeProjectFile({ cwd, path, content: draft, expectedMtimeMs: loaded.content.mtimeMs })
      .then((content) => {
        replaceText(content);
        setDraft(null);
      })
      .catch((err: unknown) => setError(messageOf(err)))
      .finally(() => setSaving(false));
  };
  return { draft, setDraft, saving, save };
}

interface HeaderProps {
  readonly file: CreatedFile;
  readonly cwd: string;
  readonly editing: boolean;
  readonly saving: boolean;
  readonly showEdit: boolean;
  readonly canEditNow: boolean;
  readonly showBrowser: boolean;
  readonly onEdit: () => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
  readonly onOpenOutside: () => void;
  readonly onOpenBrowser: () => void;
}

// La ruta va a la IZQUIERDA truncada (`direction: rtl`): lo que importa de una ruta larga es el final.
function ViewerHeader(props: HeaderProps): React.JSX.Element {
  const t = useT();
  const { file, cwd, editing, saving } = props;
  return (
    <div className="flex h-[36px] shrink-0 items-center gap-[4px] border-b border-mg-border-subtle px-[10px]">
      <span data-file-viewer-path="true" className="min-w-0 flex-1 truncate text-left font-mono text-ui-sm text-mg-sec" style={{ direction: 'rtl' }} title={file.path}>
        {LEFT_TO_RIGHT_MARK}
        {displayPath(file.path, cwd)}
      </span>
      {editing ? (
        <>
          <PanelButton onClick={props.onSave} label={t('chat.files.saveFile', { name: file.name })} disabled={saving} primary>
            {saving ? t('chat.files.saving') : t('chat.files.save')}
          </PanelButton>
          <PanelButton onClick={props.onCancel} label={t('chat.files.discard')} disabled={saving}>
            {t('chat.files.cancel')}
          </PanelButton>
        </>
      ) : (
        <>
          <HeaderIconButton icon="external" label={t('chat.files.openOutside')} onClick={props.onOpenOutside} />
          {props.showEdit && <HeaderIconButton icon="pencil" label={t('chat.files.editFile', { name: file.name })} onClick={props.onEdit} disabled={!props.canEditNow} />}
          {props.showBrowser && <HeaderIconButton icon="globe" label={t('chat.files.openInBrowser')} onClick={props.onOpenBrowser} />}
        </>
      )}
    </div>
  );
}

interface FileMarksParams {
  readonly docId: string;
  readonly cwd: string;
  readonly path: string;
  readonly kind: ViewerKind;
  readonly state: FileState;
  readonly loaded: FileLoad | null;
  readonly setError: (message: string | null) => void;
}

// Las marcas de un texto EDITADO: se le pregunta a git cada vez que el fichero se relee. Una referencia del chat a un
// punto de un Markdown fuerza la vista de documento: sus puntos (encabezados) solo existen renderizados.
function useFileMarks({ docId, cwd, path, kind, state, loaded, setError }: FileMarksParams): MarksProps {
  const [mode, setMode] = useState<MarksMode>('changes');
  const anchor = useDocumentTarget(docId);
  useEffect(() => {
    if (anchor !== null && anchor.key !== '') setMode('document');
  }, [anchor]);
  const enabled = marksApply(kind, state) && readableText(loaded) !== null;
  const diff = useFileDiff({ docId, cwd, path, enabled, refreshKey: loaded, setError });
  return { view: marksViewOf(kind, state, diff), diff, mode, onMode: setMode };
}

export interface FileViewerProps {
  readonly docId: string;
  readonly file: CreatedFile;
  readonly cwd: string;
  // Cómo figura el fichero en la lista: solo el EDITADO se enseña con sus cambios marcados.
  readonly state: FileState;
  // Solo se pregunta por un fichero de fuera si lo eligió el usuario: el que se abre solo no puede saltar con un diálogo.
  readonly askOutside: boolean;
}

// Se vuelve a leer del disco cuando una herramienta toca ESTE fichero o cuando git cambia (el usuario volvió de su
// editor); nunca mientras se edita.
function useRefreshFromDisk(params: { readonly docId: string; readonly cwd: string; readonly enabled: boolean; readonly refresh: () => void }): void {
  const { docId, cwd, enabled, refresh } = params;
  const tabId = usePaneTabId();
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? EMPTY_BLOCKS);
  const gitView = useWorkbenchStore((s) => s.gitByCwd[cwd]);
  useRefreshOnChange([fileRevisionOf(blocks, docId, cwd), gitView], enabled, refresh);
}

function ViewerNotices({ gone, notice, error, onReload }: { readonly gone: boolean; readonly notice: string | null; readonly error: string | null; readonly onReload: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <>
      {gone && <GoneNotice />}
      {notice !== null && (
        <div role="status" data-shown-in-folder="true" className="shrink-0 border-b border-mg-border-subtle p-[6px_10px] text-ui-sm text-mg-muted">
          {notice}
        </div>
      )}
      {error !== null && (
        <div role="alert" className="flex shrink-0 items-start gap-[8px] border-b border-mg-danger-border bg-mg-danger-bg p-[8px_10px] text-ui-sm text-mg-danger-ink">
          <span className="min-w-0 flex-1">{error}</span>
          <button onClick={onReload} className="shrink-0 underline decoration-dotted">
            {t('chat.files.reload')}
          </button>
        </div>
      )}
    </>
  );
}

// «Abrir fuera» y «Navegador»: lo que se hace con el fichero fuera del visor. `revealed` quiere decir que no era un
// documento seguro de abrir y se mostró en su carpeta: se dice.
function useViewerActions(params: { readonly cwd: string; readonly path: string; readonly setError: (message: string | null) => void }) {
  const { cwd, path, setError } = params;
  const t = useT();
  const tabId = usePaneTabId();
  const sessionId = useWorkbenchStore((s) => s.sessionIdByChat[tabId]);
  const [notice, setNotice] = useState<string | null>(null);
  const openOutside = (): void => {
    setNotice(null);
    void window.mage.openFileOutside({ cwd, path }).then((result) => setNotice(result === 'revealed' ? t('chat.files.shownInFolder') : null), (err: unknown) => setError(messageOf(err)));
  };
  const openInBrowser = (): void => {
    if (sessionId === undefined) return;
    setError(null);
    void openInBrowserPanel(sessionId, path).catch((err: unknown) => setError(messageOf(err)));
  };
  return { notice, canOpenInBrowser: sessionId !== undefined, openOutside, openInBrowser };
}

// Visor/editor de UN fichero. `key={docId}` en quien lo monta: al cambiar de fichero se monta uno nuevo, así que el
// borrador, el modo de edición, la hoja elegida y el error se reinician solos.
export function FileViewer({ docId, file, cwd, state, askOutside }: FileViewerProps): React.JSX.Element {
  const kind = viewerKindOf(file.name);
  const [sheetIndex, setSheetIndex] = useState(0);
  const { loaded, error, load, replaceText, setError } = useProjectFile({ cwd, path: file.path, kind, sheetIndex });
  const editing = useFileEditing({ cwd, path: file.path, loaded, replaceText, setError });
  // Releer = vaciar y cargar; lo que se estaba editando se descarta (recargar es la salida del conflicto del guardado).
  const { setDraft } = editing;
  const reload = useCallback(() => void load(false).then((applied) => applied && setDraft(null)), [load, setDraft]);
  const reloadForAnchor = useCallback(() => void load(false), [load]);
  const text = readableText(loaded);
  const { rootRef, gone } = useFileAnchorTarget(docId, text, reloadForAnchor);
  useRefreshFromDisk({ docId, cwd, enabled: editing.draft === null, refresh: () => void load(true) });
  const approveOutside = useOutsideApproval({ cwd, path: file.path, askOutside, loaded, reload, setError });
  const actions = useViewerActions({ cwd, path: file.path, setError });
  const marks = useFileMarks({ docId, cwd, path: file.path, kind, state, loaded, setError });
  return (
    <div ref={rootRef} data-file-viewer={docId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ViewerHeader
        file={file}
        cwd={cwd}
        editing={editing.draft !== null}
        saving={editing.saving}
        showEdit={canEdit(kind)}
        canEditNow={text !== null}
        showBrowser={actions.canOpenInBrowser && BROWSER_PAGE.test(file.name) && !isOutsideLoad(loaded)}
        onEdit={() => editing.setDraft(text ?? '')}
        onSave={editing.save}
        onCancel={() => editing.setDraft(null)}
        onOpenOutside={actions.openOutside}
        onOpenBrowser={actions.openInBrowser}
      />
      <ViewerNotices gone={gone} notice={actions.notice} error={error} onReload={reload} />
      <FileBody file={file} kind={kind} loaded={loaded} error={error} draft={editing.draft} sheetIndex={sheetIndex} marks={marks} onDraftChange={editing.setDraft} onApproveOutside={approveOutside} onSelectSheet={setSheetIndex} />
    </div>
  );
}

// Fuera de la carpeta de la conversación: la pregunta la hace main con un diálogo nativo y, si se aprueba, se vuelve a
// leer. Se pregunta UNA vez al abrirlo; después, solo si el usuario pulsa el botón del aviso.
function useOutsideApproval(params: { readonly cwd: string; readonly path: string; readonly askOutside: boolean; readonly loaded: FileLoad | null; readonly reload: () => void; readonly setError: (message: string | null) => void }): () => void {
  const { cwd, path, askOutside, loaded, reload, setError } = params;
  const approve = useCallback(() => {
    void window.mage
      .approveProjectFileOutside({ cwd, path })
      .then((approved) => {
        if (approved) reload();
      })
      .catch((err: unknown) => setError(messageOf(err)));
  }, [cwd, path, reload, setError]);
  const askedRef = useRef(false);
  const outside = isOutsideLoad(loaded);
  useEffect(() => {
    if (!outside || !askOutside || askedRef.current) return;
    askedRef.current = true;
    approve();
  }, [outside, askOutside, approve]);
  return approve;
}
