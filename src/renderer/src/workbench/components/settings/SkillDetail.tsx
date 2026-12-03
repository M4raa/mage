import { useEffect, useState } from 'react';
import type { SkillFileView } from '@shared/capabilities';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { parseFrontmatter } from '../../memoryView';
import { Markdown } from '../Markdown';
import { MCP_BUTTON_CLASS } from './mcpStyles';
import type { SkillEntry, SkillOriginKind } from './skillsModel';

const TAB_BASE = 'rounded-mg-ctl px-[10px] py-[4px] text-[11.5px]';
const TAB_ACTIVE = `${TAB_BASE} bg-mg-sel font-semibold text-mg-sel-ink`;
const TAB_IDLE = `${TAB_BASE} text-mg-sec hover:bg-mg-hover`;

// Detalle de una skill dentro del registro abierto: quién la hace y sus acciones (copiar el nombre, abrir su carpeta),
// «Resumen» y «Contenido» (el SKILL.md con su cabecera en tabla y el cuerpo en Markdown). El fichero lo lee main
// (`capabilitiesSkillFile`); aquí solo se pinta. El título y desinstalar los pone la lista.

const BY_KEYS = {
  user: 'capabilities.skills.detail.by.user',
  project: 'capabilities.skills.detail.by.project',
  organization: 'capabilities.skills.detail.by.organization',
} as const satisfies Record<Exclude<SkillOriginKind, 'plugin'>, MessageKey>;
const BYTES_PER_KB = 1024;

type DetailTab = 'summary' | 'content';
type FileLoad = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly file: SkillFileView } | { readonly kind: 'error'; readonly message: string };

export interface SkillDetailProps {
  readonly entry: SkillEntry;
  readonly accountDir: string;
  readonly originText: string;
}

function useSkillFile(accountDir: string, entry: SkillEntry): FileLoad {
  const [load, setLoad] = useState<FileLoad>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    setLoad({ kind: 'loading' });
    window.mage
      .capabilitiesSkillFile({ accountDir, name: entry.name, origin: entry.origin, folder: entry.folder })
      .then((file) => alive && setLoad({ kind: 'ready', file }))
      .catch((err: unknown) => alive && setLoad({ kind: 'error', message: describeError(err) }));
    return () => {
      alive = false;
    };
  }, [accountDir, entry.name, entry.origin, entry.folder]);
  return load;
}

function bylineOf(t: Translate, entry: SkillEntry): string {
  if (entry.origin === 'plugin') return `${t('capabilities.skills.detail.by.plugin', { plugin: entry.plugin ?? entry.name })} · /${entry.name}`;
  return `${t(BY_KEYS[entry.origin])} · /${entry.name}`;
}

function pathOf(load: FileLoad): string | null {
  return load.kind === 'ready' && load.file.state !== 'missing' ? load.file.path : null;
}

export function SkillDetail({ entry, accountDir, originText }: SkillDetailProps): React.JSX.Element {
  const [tab, setTab] = useState<DetailTab>('summary');
  const load = useSkillFile(accountDir, entry);
  return (
    <div data-skill-detail={entry.name} className="flex flex-col gap-[12px]">
      <SkillDetailHeader entry={entry} path={pathOf(load)} />
      <DetailTabs tab={tab} onTab={setTab} />
      {tab === 'summary' ? <SkillSummary entry={entry} originText={originText} load={load} /> : <SkillContent load={load} />}
    </div>
  );
}

// Botones de tipo `button`: el detalle vive dentro del formulario del registro y un envío accidental sería «Guardar».
function SkillDetailHeader({ entry, path }: { readonly entry: SkillEntry; readonly path: string | null }): React.JSX.Element {
  const t = useT();
  const warn = (what: string) => (err: unknown): void => console.warn(what, describeError(err));
  const copy = (): void => void navigator.clipboard.writeText(`/${entry.name}`).catch(warn('No se pudo copiar la skill:'));
  const reveal = (file: string): void => void window.mage.revealFile(file).catch(warn('No se pudo abrir la carpeta de la skill:'));
  return (
    <header className="flex flex-wrap items-center gap-[8px]">
      <p data-skill-byline="true" className="min-w-0 flex-1 truncate text-[11px] text-mg-ter">{bylineOf(t, entry)}</p>
      <button type="button" data-skill-copy="true" onClick={copy} className={MCP_BUTTON_CLASS}>{t('capabilities.skills.copy', { name: entry.name })}</button>
      {path !== null && <button type="button" data-skill-folder="true" onClick={() => reveal(path)} className={MCP_BUTTON_CLASS}>{t('capabilities.skills.detail.openFolder')}</button>}
    </header>
  );
}

function DetailTabs({ tab, onTab }: { readonly tab: DetailTab; readonly onTab: (tab: DetailTab) => void }): React.JSX.Element {
  const t = useT();
  const item = (id: DetailTab, label: string): React.JSX.Element => (
    <button key={id} type="button" role="tab" aria-selected={tab === id} data-skill-detail-tab={id} onClick={() => onTab(id)} className={tab === id ? TAB_ACTIVE : TAB_IDLE}>
      {label}
    </button>
  );
  return (
    <div role="tablist" aria-label={t('capabilities.skills.detail.tabsAria')} className="flex items-center gap-[4px]">
      {item('summary', t('capabilities.skills.detail.tabs.summary'))}
      {item('content', t('capabilities.skills.detail.tabs.content'))}
    </div>
  );
}

function locationText(t: Translate, load: FileLoad): string {
  if (load.kind === 'loading') return t('mcp.common.loading');
  if (load.kind === 'error') return t('capabilities.loadError', { error: load.message });
  return load.file.state === 'missing' ? t('capabilities.skills.detail.notFound') : load.file.path;
}

function SkillSummary({ entry, originText, load }: { readonly entry: SkillEntry; readonly originText: string; readonly load: FileLoad }): React.JSX.Element {
  const t = useT();
  const rows: (readonly [string, string, string])[] = [
    ['description', t('capabilities.skills.detail.field.description'), entry.description === '' ? t('capabilities.skills.detail.noDescription') : entry.description],
    ['origin', t('capabilities.skills.detail.field.origin'), originText],
    ['location', t('capabilities.skills.detail.field.location'), locationText(t, load)],
  ];
  if (entry.plugin !== null) rows.push(['plugin', t('capabilities.skills.detail.field.plugin'), entry.plugin]);
  if (entry.marketplace !== null) rows.push(['marketplace', t('capabilities.skills.detail.field.marketplace'), entry.marketplace]);
  return (
    <dl data-skill-summary="true" className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-[12px] gap-y-[8px] text-[11px]">
      {rows.map(([id, label, value]) => (
        <div key={id} data-skill-field={id} className="contents">
          <dt className="text-mg-ter">{label}</dt>
          <dd className="min-w-0 break-words text-mg-body">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function SkillContent({ load }: { readonly load: FileLoad }): React.JSX.Element {
  const t = useT();
  const message = 'text-[11px] text-mg-muted';
  if (load.kind === 'loading') return <p data-skill-content="loading" className={message}>{t('mcp.common.loading')}</p>;
  if (load.kind === 'error') return <p role="alert" data-skill-content="error" className="text-[11px] text-mg-danger">{t('capabilities.loadError', { error: load.message })}</p>;
  const file = load.file;
  if (file.state === 'missing') return <p data-skill-content="missing" className={message}>{t('capabilities.skills.detail.missing')}</p>;
  if (file.state === 'too_large') return <p data-skill-content="too_large" className={message}>{t('capabilities.skills.detail.tooLarge', { kb: Math.ceil(file.sizeBytes / BYTES_PER_KB) })}</p>;
  const { attributes, body } = parseFrontmatter(file.content);
  return (
    <div data-skill-content="ok" className="flex flex-col gap-[12px]">
      <FrontmatterTable attributes={attributes} />
      <Markdown text={body} />
    </div>
  );
}

// La cabecera del SKILL.md como tabla clave/valor (solo los valores de una línea; `parseFrontmatter` aplana un nivel).
function FrontmatterTable({ attributes }: { readonly attributes: Readonly<Record<string, string>> }): React.JSX.Element | null {
  const t = useT();
  const entries = Object.entries(attributes);
  if (entries.length === 0) return null;
  return (
    <table data-skill-frontmatter="true" aria-label={t('capabilities.skills.detail.frontmatterAria')} className="w-full border-collapse text-[10.5px]">
      <tbody>
        {entries.map(([key, value]) => (
          <tr key={key} data-frontmatter-key={key} className="border-b border-mg-border-subtle">
            <th scope="row" className="w-[140px] py-[3px] pr-[10px] text-left align-top font-mono font-normal text-mg-ter">{key}</th>
            <td className="break-words py-[3px] text-mg-body">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
