import { useEffect, useState } from 'react';
import type { ArtifactSummary } from '@shared/artifactLibrary';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { useT } from '../../i18n/uiLanguage';
import { formatDayMonth } from '../../i18n/format';
import { audienceLabel, itemKey, type ArtifactFilters, type ListFailure, type RelFilter } from '../artifactsLibraryModel';
import { artifactsSource } from '../artifactsSource';
import { describeError } from '../describeError';
import { Icon, type IconName } from './Icon';
import { useAccountAccent, useAccountLabel } from './useArtifactAccount';

// Cuerpo de la pantalla «Artifacts»: los filtros, la cuadrícula de tarjetas y su «Cargar más». La lógica (aplanar, filtrar,
// páginas pendientes) vive en `artifactsLibraryModel.ts`.

type RelLabelKey = Extract<MessageKey, 'artifactsLibrary.filter.relAll' | 'artifactsLibrary.filter.relMine' | 'artifactsLibrary.sharedWithYou'>;

const REL_OPTIONS: readonly { readonly value: RelFilter; readonly label: RelLabelKey }[] = [
  { value: 'all', label: 'artifactsLibrary.filter.relAll' },
  { value: 'mine', label: 'artifactsLibrary.filter.relMine' },
  { value: 'shared', label: 'artifactsLibrary.sharedWithYou' },
];

const SEGMENT_BUTTON = 'px-[10px] py-[3px] text-ui-sm';
const SEGMENT_ON = 'bg-mg-sel text-mg-text';
const SEGMENT_OFF = 'text-mg-body2 hover:bg-mg-hover';

export interface ArtifactsFiltersProps {
  readonly filters: ArtifactFilters;
  readonly accounts: readonly string[];
  readonly types: readonly string[];
  readonly onChange: (filters: ArtifactFilters) => void;
}

interface SegmentButtonProps {
  readonly filter: 'rel' | 'account' | 'type';
  readonly value: string;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}

function SegmentButton({ filter, value, active, onClick, children }: SegmentButtonProps): React.JSX.Element {
  return (
    <button data-artifacts-filter={filter} data-artifacts-filter-value={value} aria-pressed={active} onClick={onClick} className={`${SEGMENT_BUTTON} ${active ? SEGMENT_ON : SEGMENT_OFF}`}>
      {children}
    </button>
  );
}

function Segment({ label, children }: { readonly label: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="flex overflow-hidden rounded-mg-ctl border border-mg-border-ctrl">
      {children}
    </div>
  );
}

function AccountButton({ accountId, active, onClick }: { readonly accountId: string; readonly active: boolean; readonly onClick: () => void }): React.JSX.Element {
  const label = useAccountLabel(accountId);
  return <SegmentButton filter="account" value={accountId} active={active} onClick={onClick}>{label}</SegmentButton>;
}

export function ArtifactsFilters({ filters, accounts, types, onChange }: ArtifactsFiltersProps): React.JSX.Element {
  const t = useT();
  const set = (patch: Partial<ArtifactFilters>): void => onChange({ ...filters, ...patch });
  return (
    <div data-artifacts-filters className="flex flex-wrap gap-[10px] border-b border-mg-border-subtle p-[10px_18px]">
      <input
        type="search"
        data-artifacts-search
        value={filters.query}
        onChange={(event) => set({ query: event.target.value })}
        placeholder={t('artifactsLibrary.search.placeholder')}
        aria-label={t('artifactsLibrary.search.aria')}
        className="w-[220px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] py-[3px] text-ui-sm text-mg-body outline-none placeholder:text-mg-muted focus:border-mg-border-pop"
      />
      <Segment label={t('artifactsLibrary.filter.relation')}>
        {REL_OPTIONS.map(({ value, label }) => (
          <SegmentButton key={value} filter="rel" value={value} active={filters.rel === value} onClick={() => set({ rel: value })}>{t(label)}</SegmentButton>
        ))}
      </Segment>
      <Segment label={t('artifactsLibrary.filter.account')}>
        <SegmentButton filter="account" value="all" active={filters.accountId === null} onClick={() => set({ accountId: null })}>{t('artifactsLibrary.filter.accountAll')}</SegmentButton>
        {accounts.map((id) => <AccountButton key={id} accountId={id} active={filters.accountId === id} onClick={() => set({ accountId: id })} />)}
      </Segment>
      {types.length > 0 && (
        <Segment label={t('artifactsLibrary.filter.type')}>
          <SegmentButton filter="type" value="all" active={filters.typeTitle === null} onClick={() => set({ typeTitle: null })}>{t('artifactsLibrary.filter.typeAll')}</SegmentButton>
          {types.map((type) => <SegmentButton key={type} filter="type" value={type} active={filters.typeTitle === type} onClick={() => set({ typeTitle: type })}>{type}</SegmentButton>)}
        </Segment>
      )}
    </div>
  );
}

// Una lista (cuenta + relación) que no se pudo cargar, encima de la cuadrícula: no se esconde.
export function ListFailureLine({ failure }: { readonly failure: ListFailure }): React.JSX.Element {
  const t = useT();
  const account = useAccountLabel(failure.accountId);
  const relation = t(failure.rel === 'mine' ? 'artifactsLibrary.filter.relMine' : 'artifactsLibrary.sharedWithYou');
  return (
    <p role="alert" data-artifacts-list-error className="px-[18px] py-[4px] text-ui-md text-mg-danger">
      {account} · {relation}: {t('artifactsLibrary.listError', { error: renderLocalized(t, failure.error) })}
    </p>
  );
}

const PLACEHOLDER_ICON: Readonly<Record<string, IconName>> = { Docs: 'file' };
const DEFAULT_PLACEHOLDER_ICON: IconName = 'panelArtifacts';

type ThumbState = { readonly kind: 'loading' | 'none' } | { readonly kind: 'img'; readonly dataUrl: string };

// Pide la miniatura a main (llega como `data:`; su URL lleva un token y nunca cruza). Un fallo deja el marcador y se anota.
function useThumbnail(item: ArtifactSummary): ThumbState {
  const [state, setState] = useState<ThumbState>({ kind: item.hasThumbnail ? 'loading' : 'none' });
  useEffect(() => {
    if (!item.hasThumbnail) return undefined;
    let alive = true;
    const dark = document.documentElement.dataset.theme === 'dark';
    artifactsSource
      .thumbnail({ accountId: item.accountId, id: item.id, dark })
      .then((thumbnail) => alive && setState(thumbnail === null ? { kind: 'none' } : { kind: 'img', dataUrl: thumbnail.dataUrl }))
      .catch((err: unknown) => {
        console.warn('No se pudo cargar la miniatura de un artifact', describeError(err));
        if (alive) setState({ kind: 'none' });
      });
    return () => {
      alive = false;
    };
  }, [item]);
  return state;
}

export function ArtifactThumb({ item }: { readonly item: ArtifactSummary }): React.JSX.Element {
  const state = useThumbnail(item);
  const icon = PLACEHOLDER_ICON[item.typeTitle ?? ''] ?? DEFAULT_PLACEHOLDER_ICON;
  return (
    <span data-artifact-thumb={state.kind === 'img' ? 'img' : 'placeholder'} className="relative grid h-[128px] w-full flex-none place-items-center overflow-hidden bg-mg-hover text-mg-muted">
      {state.kind === 'img' ? <img src={state.dataUrl} alt="" className="h-full w-full object-cover" /> : <Icon name={icon} size={26} />}
      {item.typeTitle !== null && <span className="absolute left-[8px] top-[8px] rounded-[5px] bg-mg-panel px-[6px] py-[1px] text-ui-xs text-mg-body2">{item.typeTitle}</span>}
    </span>
  );
}

// «Tú · 19 nov · 8 vistas · De otra organización»; la visibilidad va aparte, en su propio nodo.
function cardMeta(t: ReturnType<typeof useT>, item: ArtifactSummary): string {
  const parts = [t(item.rel === 'mine' ? 'artifactsLibrary.you' : 'artifactsLibrary.sharedWithYou')];
  if (item.sortTime !== null) parts.push(formatDayMonth(item.sortTime));
  if (item.viewCount !== null) parts.push(t('artifactsLibrary.views', { count: item.viewCount }));
  if (item.external) parts.push(t('artifactsLibrary.external'));
  return parts.join(' · ');
}

export interface ArtifactCardProps {
  readonly item: ArtifactSummary;
  readonly selected: boolean;
  readonly onOpen: (item: ArtifactSummary) => void;
}

export function ArtifactCardTile({ item, selected, onOpen }: ArtifactCardProps): React.JSX.Element {
  const t = useT();
  const account = useAccountLabel(item.accountId);
  const accent = useAccountAccent(item.accountId);
  const title = item.title.length > 0 ? item.title : t('artifactsLibrary.untitled');
  // Sin dirección de claude.ai no hay qué cargar: la tarjeta queda deshabilitada y su pista dice por qué.
  const hasUrl = item.openUrl.length > 0;
  const audience = audienceLabel(t, item.audience);
  return (
    <button
      data-artifact-card={item.id}
      data-artifact-rel={item.rel}
      data-artifact-account={item.accountId}
      data-artifact-type={item.typeTitle ?? ''}
      aria-pressed={selected}
      disabled={!hasUrl}
      title={hasUrl ? undefined : t('artifactsLibrary.noUrl')}
      onClick={() => onOpen(item)}
      className={`flex min-w-0 flex-1 flex-col overflow-hidden rounded-mg-card border text-left disabled:cursor-not-allowed disabled:opacity-60 ${selected ? 'border-mg-border-emph bg-mg-sel' : 'border-mg-border-subtle hover:bg-mg-hover'}`}
    >
      <ArtifactThumb item={item} />
      <span className="flex min-w-0 flex-col gap-[4px] p-[8px_10px]">
        <span className="line-clamp-2 text-ui-base font-semibold text-mg-text">{title}</span>
        <span className="flex flex-wrap items-center gap-x-[4px] text-ui-sm text-mg-muted">
          <span aria-hidden="true" title={account} className="h-[7px] w-[7px] flex-none rounded-full" style={{ background: accent }} />
          <span>{cardMeta(t, item)}</span>
          {audience.length > 0 && <span data-artifact-audience={item.audience}>· {audience}</span>}
        </span>
      </span>
    </button>
  );
}

export interface ArtifactsGridProps {
  readonly items: readonly ArtifactSummary[];
  readonly selectedKey: string | null;
  readonly onOpen: (item: ArtifactSummary) => void;
}

export function ArtifactsGrid({ items, selectedKey, onOpen }: ArtifactsGridProps): React.JSX.Element {
  const t = useT();
  if (items.length === 0) return <p data-artifacts-empty className="p-[18px] text-ui-md text-mg-muted">{t('artifactsLibrary.emptyFiltered')}</p>;
  return (
    <div role="list" aria-label={t('artifactsLibrary.listAria')} data-artifacts-grid className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-[12px] p-[14px_18px]">
      {items.map((item) => (
        <div role="listitem" key={itemKey(item)} className="flex min-w-0 flex-col">
          <ArtifactCardTile item={item} selected={selectedKey === itemKey(item)} onOpen={onOpen} />
        </div>
      ))}
    </div>
  );
}

// El único «Cargar más» de la galería: pide la página siguiente de cada lista que casa con los filtros.
export function LoadMoreButton({ busy, onClick }: { readonly busy: boolean; readonly onClick: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <button data-artifacts-more disabled={busy} onClick={onClick} className="mx-[18px] mb-[14px] self-start rounded-mg-ctl border border-mg-border-ctrl px-[10px] py-[3px] text-ui-sm text-mg-body2 hover:bg-mg-hover disabled:opacity-50">
      {busy ? t('artifactsLibrary.loadingMore') : t('artifactsLibrary.loadMore')}
    </button>
  );
}
