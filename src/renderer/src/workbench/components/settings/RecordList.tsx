import { useEffect, useRef, useState } from 'react';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import {
  ALL_FILTER_ID,
  countByFilter,
  filterRecords,
  groupRecords,
  isDraftChanged,
  nextAfterRemoval,
  resolveSelection,
  selectionAfterSave,
  type RecordFilter,
  type RecordGroup,
  type RecordQuery,
} from './recordListModel';
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, InlineConfirm, LockNote, Note, PRIMARY_BUTTON_CLASS, SwitchField, type PlainKey } from './SettingsKit';

// Lista de registros de Ajustes: la lista a la izquierda y el detalle del abierto a la derecha. Los registros que
// se editan con Guardar/Cancelar llevan `save`; sin `save`, el detalle no tiene Guardar y sus controles escriben
// directo (ajustes simples dentro de un registro). Lógica pura en `recordListModel.ts`.

export type RecordDot = 'ok' | 'warn' | 'err' | 'off' | 'none';

export interface RecordRowView {
  readonly title: string;
  readonly sub?: string;
  readonly lead?: React.ReactNode;
  readonly side?: React.ReactNode;
  readonly dot?: RecordDot;
  // El interruptor de la fila escribe al momento, sin Guardar.
  readonly toggle?: { readonly on: boolean; readonly onChange: (on: boolean) => void; readonly ariaLabel: string };
  readonly dim?: boolean;
  readonly mono?: boolean;
  readonly subMono?: boolean;
  // Un trozo del resumen en color (p. ej. «· sin preguntar» en ámbar, o el error de un endpoint en rojo).
  readonly note?: { readonly text: string; readonly tone: 'warn' | 'err' };
  // Atributos `data-*` de la fila, para que las comprobaciones de verify:gui la encuentren.
  readonly data?: Readonly<Record<`data-${string}`, string>>;
}

export interface RecordFormContext<T, D> {
  readonly item: T | null;
  readonly draft: D;
  readonly setDraft: (next: D) => void;
}

export interface RecordTemplate<D> {
  readonly id: string;
  readonly label: string;
  readonly draft: D;
}

export interface RecordUndo<T> {
  readonly message: (item: T) => string;
  // Devuelve el registro a la posición que tenía.
  readonly restore: (item: T, index: number) => Promise<void> | void;
}

export type RecordListState = 'loading' | 'ready' | { readonly error: string };

// `D` es el borrador del formulario: debe poder serializarse (se compara con JSON para detectar cambios de fuera).
export interface RecordListSpec<T, D> {
  readonly listKey: string;
  readonly items: readonly T[];
  readonly idOf: (item: T) => string;
  readonly row: (item: T) => RecordRowView;
  readonly groupOf?: (item: T) => string;
  readonly groupOrder?: readonly string[];
  readonly filters?: readonly RecordFilter<T>[];
  readonly searchable?: boolean;
  readonly searchPlaceholder?: string;
  // Texto que el buscador también mira aunque la fila no lo pinte.
  readonly searchText?: (item: T) => string;
  readonly head?: React.ReactNode;
  readonly readOnly?: (item: T) => string | null;
  readonly toDraft: (item: T | null) => D;
  readonly renderForm: (context: RecordFormContext<T, D>) => React.ReactNode;
  // El motivo por el que el borrador no se puede guardar, o null si vale. El pie del detalle lo dice en gris.
  readonly validate?: (draft: D) => string | null;
  // Puede devolver el id con el que queda el registro (un renombrado lo cambia) para que el detalle lo siga.
  readonly save?: (item: T, draft: D) => Promise<string | void> | string | void;
  // Un registro que no se edita con Guardar aunque la lista tenga `save` (p. ej. un CLI entre endpoints): sus controles
  // escriben directo. Por defecto, todos se guardan.
  readonly canSave?: (item: T) => boolean;
  // Devuelve el id del registro creado para dejarlo abierto.
  readonly create?: (draft: D) => Promise<string | undefined> | string | undefined;
  readonly remove?: (item: T) => Promise<void> | void;
  readonly canRemove?: (item: T) => boolean;
  readonly removeText?: (item: T) => string;
  readonly removeLabel?: string;
  // El botón de confirmar la línea roja, si no es el mismo texto que el de abrirla.
  readonly removeConfirmLabel?: string;
  readonly undo?: RecordUndo<T>;
  readonly actions?: (item: T) => React.ReactNode;
  readonly addLabel?: string;
  // La clave de `addLabel` cuando es un texto fijo: con ella la búsqueda de Ajustes encuentra el botón de alta.
  readonly addLabelKey?: PlainKey;
  readonly createLabel?: string;
  // Un alta con flujo propio (varios pasos, login…): el detalle pinta esto en vez del formulario con Crear/Cancelar, y
  // `close` vuelve a la lista. Va en lugar de `create`.
  readonly addPanel?: (context: { readonly close: () => void }) => React.ReactNode;
  // La posición con la que nace la lista (un registro abierto o el alta). Solo se lee al montar.
  readonly initialOpen?: { readonly id?: string; readonly adding?: boolean };
  readonly templates?: readonly RecordTemplate<D>[];
  readonly empty: { readonly title: string; readonly text?: string };
  readonly state: RecordListState;
  readonly onRetry?: () => void;
}

const UNDO_WINDOW_MS = 6_000;
const SKELETON_WIDTHS = [70, 55, 62, 48] as const;
const SELECTED_ROW_CLASS = 'relative bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark';
const DOT_CLASS: Readonly<Record<Exclude<RecordDot, 'none'>, string>> = {
  ok: 'bg-mg-diff-add',
  warn: 'bg-mg-warn',
  err: 'bg-mg-danger',
  off: 'border-[1.5px] border-mg-muted',
};

interface AddState<D> {
  readonly nonce: number;
  readonly seed: D | null;
}

interface UndoEntry<T> {
  readonly item: T;
  readonly index: number;
  readonly message: string;
}

// Se puede dar de alta con el formulario de siempre (`create`) o con un flujo propio (`addPanel`).
function canAddRecords<T, D>(spec: RecordListSpec<T, D>): boolean {
  return spec.create !== undefined || spec.addPanel !== undefined;
}

export function RecordList<T, D>({ spec }: { readonly spec: RecordListSpec<T, D> }): React.JSX.Element {
  const [query, setQuery] = useState<RecordQuery>({ filterId: ALL_FILTER_ID, query: '' });
  const [selectedId, setSelectedId] = useState<string | null>(spec.initialOpen?.id ?? null);
  const [add, setAdd] = useState<AddState<D> | null>(spec.initialOpen?.adding === true ? { nonce: 1, seed: null } : null);
  const undo = useUndo(spec, setSelectedId);
  const visible = spec.state === 'ready' ? filterRecords(spec.items, query, spec) : [];
  const visibleIds = visible.map(spec.idOf);
  const openId = resolveSelection(visibleIds, selectedId, add !== null);
  const openItem = visible.find((item) => spec.idOf(item) === openId) ?? null;
  const startAdd = (seed: D | null): void => setAdd({ nonce: (add?.nonce ?? 0) + 1, seed });
  const select = (id: string): void => {
    setAdd(null);
    setSelectedId(id);
  };
  const remove = async (item: T): Promise<void> => {
    const id = spec.idOf(item);
    const next = nextAfterRemoval(visibleIds, id);
    await spec.remove?.(item);
    setSelectedId(next);
    undo.arm({ item, index: spec.items.findIndex((candidate) => spec.idOf(candidate) === id), message: spec.undo?.message(item) ?? '' });
  };
  const created = (id: string | undefined): void => {
    setAdd(null);
    if (id !== undefined) setSelectedId(id);
  };
  const saved = (currentId: string, id: string | undefined): void => setSelectedId(selectionAfterSave(currentId, id));
  return (
    <div data-record-list={spec.listKey} className="grid grid-cols-[minmax(260px,1fr)_minmax(340px,1.15fr)] items-start gap-[16px]">
      <div className="flex min-w-0 flex-col gap-[6px] rounded-mg-card border border-mg-border-subtle bg-mg-panel p-[8px]">
        <RecordListHead spec={spec} query={query} onQuery={setQuery} adding={add !== null} onAdd={() => startAdd(null)} />
        <RecordListBody spec={spec} visible={visible} openId={openId} onSelect={select} onTemplate={startAdd} onClearFilter={() => setQuery({ filterId: ALL_FILTER_ID, query: '' })} />
      </div>
      {/* `data-record-detail`: lo de dentro de un registro no entra en la búsqueda de Ajustes (verify:gui lo excluye). */}
      <div data-record-detail="true" className="min-w-0 rounded-mg-card border border-mg-border-subtle bg-mg-panel">
        <RecordDetailSlot spec={spec} add={add} openItem={openItem} onCancelAdd={() => setAdd(null)} onCreated={created} onSaved={saved} onRemove={remove} />
      </div>
      {undo.entry !== null && <UndoBar entry={undo.entry} error={undo.error} onUndo={undo.run} />}
    </div>
  );
}

// El aviso de «Deshacer»: vive 6 s y llama al `restore` de la ÚLTIMA especificación, no al de cuando se quitó.
function useUndo<T, D>(spec: RecordListSpec<T, D>, onRestored: (id: string) => void) {
  const [entry, setEntry] = useState<UndoEntry<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const specRef = useRef(spec);
  useEffect(() => {
    specRef.current = spec;
  });
  useEffect(() => {
    if (entry === null) return undefined;
    const timer = setTimeout(() => setEntry(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [entry]);
  const arm = (next: UndoEntry<T>): void => {
    if (specRef.current.undo === undefined) return;
    setError(null);
    setEntry(next);
  };
  const run = async (): Promise<void> => {
    const current = specRef.current;
    if (entry === null || current.undo === undefined) return;
    try {
      await current.undo.restore(entry.item, entry.index);
      onRestored(current.idOf(entry.item));
      setEntry(null);
    } catch (err) {
      setError(describeError(err));
    }
  };
  return { entry, error, arm, run };
}

interface HeadProps<T, D> {
  readonly spec: RecordListSpec<T, D>;
  readonly query: RecordQuery;
  readonly onQuery: (next: RecordQuery) => void;
  readonly adding: boolean;
  readonly onAdd: () => void;
}

function RecordListHead<T, D>({ spec, query, onQuery, adding, onAdd }: HeadProps<T, D>): React.JSX.Element | null {
  const t = useT();
  const canAdd = canAddRecords(spec) && spec.state === 'ready';
  if (spec.searchable !== true && spec.head === undefined && !canAdd && spec.filters === undefined) return null;
  return (
    <div className="flex flex-col gap-[8px]">
      <div className="flex flex-wrap items-center gap-[8px]">
        {spec.searchable === true && (
          <input
            type="search"
            value={query.query}
            onChange={(e) => onQuery({ ...query, query: e.target.value })}
            placeholder={spec.searchPlaceholder ?? t('settings.records.search')}
            aria-label={spec.searchPlaceholder ?? t('settings.records.search')}
            className="min-w-[120px] flex-1 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] py-[5px] text-[12px] text-mg-body outline-none placeholder:text-mg-muted"
          />
        )}
        {spec.head}
        {canAdd && (
          <button type="button" onClick={onAdd} data-setting-label={spec.addLabelKey} className={`ml-auto ${adding ? BUTTON_CLASS : PRIMARY_BUTTON_CLASS}`}>
            + {spec.addLabel ?? t('settings.records.add')}
          </button>
        )}
      </div>
      {spec.filters !== undefined && <RecordFilters spec={spec} query={query} onQuery={onQuery} />}
    </div>
  );
}

function RecordFilters<T, D>({ spec, query, onQuery }: Pick<HeadProps<T, D>, 'spec' | 'query' | 'onQuery'>): React.JSX.Element {
  const t = useT();
  const filters = spec.filters ?? [];
  const counts = countByFilter(spec.items, filters);
  const options = [{ id: ALL_FILTER_ID, label: t('settings.records.filterAll'), count: spec.items.length }, ...filters.map((f) => ({ id: f.id, label: f.label, count: counts[f.id] ?? 0 }))];
  return (
    <div className="flex flex-wrap gap-[2px]">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={query.filterId === option.id}
          onClick={() => onQuery({ ...query, filterId: option.id })}
          className={`rounded-full px-[10px] py-[3px] text-[11.5px] ${
            query.filterId === option.id ? 'bg-mg-hover font-semibold text-mg-text' : 'text-mg-ter hover:text-mg-text'
          }`}
        >
          {option.label} <span className="font-mono text-[10.5px] text-mg-muted">{option.count}</span>
        </button>
      ))}
    </div>
  );
}

interface BodyProps<T, D> {
  readonly spec: RecordListSpec<T, D>;
  readonly visible: readonly T[];
  readonly openId: string | null;
  readonly onSelect: (id: string) => void;
  readonly onTemplate: (seed: D) => void;
  readonly onClearFilter: () => void;
}

function RecordListBody<T, D>({ spec, visible, openId, onSelect, onTemplate, onClearFilter }: BodyProps<T, D>): React.JSX.Element {
  const t = useT();
  if (spec.state === 'loading') return <RecordSkeleton />;
  if (spec.state !== 'ready') {
    const retry = spec.onRetry;
    const action = retry === undefined ? undefined : <button type="button" onClick={retry} className={BUTTON_CLASS}>{t('settings.records.retry')}</button>;
    return <Note kind="err" actions={action}>{spec.state.error}</Note>;
  }
  if (spec.items.length === 0) return <RecordEmpty spec={spec} onTemplate={onTemplate} />;
  if (visible.length === 0) {
    return (
      <div className="flex flex-col items-start gap-[6px] p-[8px] text-[11.5px] text-mg-ter">
        <p>{t('settings.records.noMatch')}</p>
        <button type="button" onClick={onClearFilter} className="text-mg-body2 underline hover:text-mg-text">{t('settings.records.clearFilter')}</button>
      </div>
    );
  }
  const groups: readonly RecordGroup<T>[] = spec.groupOf === undefined ? [{ name: '', items: visible }] : groupRecords(visible, spec.groupOf, spec.groupOrder);
  return (
    <div className="flex flex-col">
      {groups.map((group) => (
        <RecordGroupRows key={group.name} spec={spec} group={group} openId={openId} onSelect={onSelect} />
      ))}
    </div>
  );
}

function RecordGroupRows<T, D>({ spec, group, openId, onSelect }: { readonly spec: RecordListSpec<T, D>; readonly group: RecordGroup<T>; readonly openId: string | null; readonly onSelect: (id: string) => void }): React.JSX.Element {
  return (
    <div data-record-group={group.name} className="flex flex-col">
      {group.name !== '' && (
        <div className="flex items-center gap-[8px] px-[10px] pb-[4px] pt-[10px] text-[11px] font-medium text-mg-ter">
          {group.name} <span className="font-mono text-[10.5px] text-mg-muted">{group.items.length}</span>
        </div>
      )}
      {group.items.map((item) => {
        const id = spec.idOf(item);
        return <RecordRow key={id} view={spec.row(item)} open={id === openId} onOpen={() => onSelect(id)} />;
      })}
    </div>
  );
}

const NOTE_TONE_CLASS: Readonly<Record<'warn' | 'err', string>> = { warn: 'text-mg-warn-text', err: 'text-mg-danger' };

function RecordRow({ view, open, onOpen }: { readonly view: RecordRowView; readonly open: boolean; readonly onOpen: () => void }): React.JSX.Element {
  const dot = view.dot ?? 'none';
  return (
    <div {...view.data} className={`flex items-center rounded-mg-ctl ${open ? SELECTED_ROW_CLASS : 'hover:bg-mg-hover'}`}>
      <button type="button" aria-expanded={open} onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-[10px] rounded-mg-ctl px-[10px] py-[8px] text-left">
        {view.lead ?? (dot !== 'none' && <span aria-hidden="true" className={`h-[8px] w-[8px] shrink-0 rounded-full ${DOT_CLASS[dot]}`} />)}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[12px] font-semibold ${view.dim === true ? 'text-mg-ter' : 'text-mg-text'} ${view.mono === true ? 'font-mono' : ''}`}>{view.title}</span>
          {(view.sub !== undefined || view.note !== undefined) && (
            <span className="block truncate text-[11px] text-mg-ter">
              <span className={view.subMono === true ? 'font-mono' : ''}>{view.sub}</span>
              {view.note !== undefined && <span className={NOTE_TONE_CLASS[view.note.tone]}>{view.sub === undefined ? '' : ' '}{view.note.text}</span>}
            </span>
          )}
        </span>
        {view.side !== undefined && <span className="shrink-0 text-[11px] text-mg-ter">{view.side}</span>}
      </button>
      {view.toggle !== undefined && (
        <span className="pr-[10px]">
          <SwitchField checked={view.toggle.on} onChange={view.toggle.onChange} ariaLabel={view.toggle.ariaLabel} />
        </span>
      )}
    </div>
  );
}

function RecordSkeleton(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="flex flex-col gap-[6px] p-[6px]">
      {SKELETON_WIDTHS.map((width) => (
        <div key={width} className="flex animate-pulse items-center gap-[10px] py-[6px]">
          <span className="h-[8px] w-[8px] rounded-full bg-mg-border" />
          <div className="flex flex-1 flex-col gap-[6px]">
            <span className="h-[9px] rounded-full bg-mg-border" style={{ width: `${width}%` }} />
            <span className="h-[7px] rounded-full bg-mg-border-subtle" style={{ width: `${width - 25}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function TemplateChips<D>({ templates, onPick }: { readonly templates: readonly RecordTemplate<D>[]; readonly onPick: (draft: D) => void }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-[6px]">
      {templates.map((template) => (
        <button
          key={template.id}
          type="button"
          onClick={() => onPick(template.draft)}
          className="rounded-full border border-mg-border-ctrl px-[10px] py-[3px] text-[11.5px] text-mg-body2 hover:bg-mg-hover hover:text-mg-text"
        >
          + {template.label}
        </button>
      ))}
    </div>
  );
}

function RecordEmpty<T, D>({ spec, onTemplate }: { readonly spec: RecordListSpec<T, D>; readonly onTemplate: (seed: D) => void }): React.JSX.Element {
  const t = useT();
  return (
    <div data-record-empty className="flex flex-col items-start gap-[10px] p-[10px]">
      <div className="text-[13px] font-semibold text-mg-text">{spec.empty.title}</div>
      {spec.empty.text !== undefined && <p className="max-w-[52ch] text-[11.5px] leading-[1.5] text-mg-ter">{spec.empty.text}</p>}
      {spec.templates !== undefined && <TemplateChips templates={spec.templates} onPick={onTemplate} />}
      {spec.templates === undefined && canAddRecords(spec) && (
        <button type="button" onClick={() => onTemplate(spec.toDraft(null))} className={PRIMARY_BUTTON_CLASS}>
          + {spec.addLabel ?? t('settings.records.add')}
        </button>
      )}
    </div>
  );
}

interface DetailSlotProps<T, D> {
  readonly spec: RecordListSpec<T, D>;
  readonly add: AddState<D> | null;
  readonly openItem: T | null;
  readonly onCancelAdd: () => void;
  readonly onCreated: (id: string | undefined) => void;
  readonly onSaved: (currentId: string, id: string | undefined) => void;
  readonly onRemove: (item: T) => Promise<void>;
}

// El detalle: el registro nuevo, el abierto o, si no hay ninguno, una frase. La clave incluye el borrador guardado
// (`JSON`) para que un cambio hecho fuera del formulario —un interruptor de la fila, un Guardar— lo vuelva a montar.
function RecordDetailSlot<T, D>({ spec, add, openItem, onCancelAdd, onCreated, onSaved, onRemove }: DetailSlotProps<T, D>): React.JSX.Element {
  const t = useT();
  if (add !== null && spec.addPanel !== undefined) {
    return (
      <div key={`new-${add.nonce}`}>
        <DetailHeader spec={spec} item={null} />
        <div className="p-[16px]">{spec.addPanel({ close: onCancelAdd })}</div>
      </div>
    );
  }
  if (add !== null) {
    return <RecordDetail key={`new-${add.nonce}`} spec={spec} item={null} seed={add.seed} onCancelAdd={onCancelAdd} onCreated={onCreated} onSaved={onSaved} onRemove={onRemove} />;
  }
  if (openItem !== null) {
    const key = `${spec.idOf(openItem)}:${JSON.stringify(spec.toDraft(openItem))}`;
    return <RecordDetail key={key} spec={spec} item={openItem} seed={null} onCancelAdd={onCancelAdd} onCreated={onCreated} onSaved={onSaved} onRemove={onRemove} />;
  }
  return <div className="p-[32px] text-center text-[11.5px] text-mg-ter">{spec.items.length > 0 ? t('settings.records.pick') : t('settings.records.emptyAside')}</div>;
}

interface DetailProps<T, D> extends Omit<DetailSlotProps<T, D>, 'add' | 'openItem'> {
  readonly item: T | null;
  readonly seed: D | null;
}

// Ejecuta una acción del detalle (guardar, crear, quitar) con su `busy` y su fallo: un error NO se silencia, sale
// en el pie del formulario.
function useDetailRun(): { readonly busy: boolean; readonly failure: string | null; readonly run: (action: () => Promise<void> | void) => Promise<void> } {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const run = async (action: () => Promise<void> | void): Promise<void> => {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (err) {
      setFailure(describeError(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, failure, run };
}

function RecordDetail<T, D>({ spec, item, seed, onCancelAdd, onCreated, onSaved, onRemove }: DetailProps<T, D>): React.JSX.Element {
  const [draft, setDraft] = useState<D>(() => seed ?? spec.toDraft(item));
  const [confirming, setConfirming] = useState(false);
  const { busy, failure, run } = useDetailRun();
  const readOnly = item !== null ? (spec.readOnly?.(item) ?? null) : null;
  const canSave = item === null ? spec.create !== undefined : spec.save !== undefined && readOnly === null && (spec.canSave?.(item) ?? true);
  const invalidReason = spec.validate?.(draft) ?? null;
  // Un registro que ya existe sin cambios no se guarda: Guardar sale apagado, sin motivo en gris.
  const unchanged = item !== null && !isDraftChanged(spec.toDraft(item), draft);
  const submit = (): Promise<void> => {
    if (!canSave || invalidReason !== null || unchanged || busy) return Promise.resolve();
    if (item === null) return run(async () => onCreated(await spec.create?.(draft)));
    return run(async () => onSaved(spec.idOf(item), (await spec.save?.(item, draft)) ?? undefined));
  };
  // Tras intentarlo se cierra la pregunta: si falló, el pie enseña el motivo (con la pregunta abierta no se veía).
  const remove = (): void => void (item !== null && run(() => onRemove(item)).then(() => setConfirming(false)));
  return (
    <form onSubmit={(e) => void (e.preventDefault(), submit())} className="flex flex-col">
      <DetailHeader spec={spec} item={item} />
      <div className="flex flex-col gap-[14px] p-[16px]">
        {readOnly !== null && <LockNote>{readOnly}</LockNote>}
        {item === null && spec.templates !== undefined && <TemplatesRow templates={spec.templates} onPick={setDraft} />}
        {spec.renderForm({ item, draft, setDraft })}
      </div>
      <RecordFooter
        spec={spec}
        item={item}
        state={{ canSave, invalidReason, unchanged, busy, failure, confirming }}
        onConfirming={setConfirming}
        onCancel={() => (item === null ? onCancelAdd() : setDraft(spec.toDraft(item)))}
        onConfirmRemove={remove}
      />
    </form>
  );
}

function DetailHeader<T, D>({ spec, item }: { readonly spec: RecordListSpec<T, D>; readonly item: T | null }): React.JSX.Element {
  const t = useT();
  const view = item === null ? null : spec.row(item);
  return (
    <header className="border-b border-mg-border-subtle px-[16px] py-[12px]">
      <h3 className="truncate text-[13px] font-semibold text-mg-text">{view?.title ?? spec.addLabel ?? t('settings.records.add')}</h3>
      {view?.sub !== undefined && <p className={`truncate text-[11px] text-mg-ter ${view.subMono === true ? 'font-mono' : ''}`}>{view.sub}</p>}
    </header>
  );
}

function TemplatesRow<D>({ templates, onPick }: { readonly templates: readonly RecordTemplate<D>[]; readonly onPick: (draft: D) => void }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-col gap-[6px]">
      <span className="text-[11px] text-mg-ter">{t('settings.records.startFromExample')}</span>
      <TemplateChips templates={templates} onPick={onPick} />
    </div>
  );
}

interface FooterState {
  readonly canSave: boolean;
  // Por qué Guardar está apagado (null = se puede guardar).
  readonly invalidReason: string | null;
  // El borrador es igual al registro guardado: Guardar apagado.
  readonly unchanged: boolean;
  readonly busy: boolean;
  readonly failure: string | null;
  readonly confirming: boolean;
}

interface FooterProps<T, D> {
  readonly spec: RecordListSpec<T, D>;
  readonly item: T | null;
  readonly state: FooterState;
  readonly onConfirming: (on: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirmRemove: () => void;
}

function RecordFooter<T, D>({ spec, item, state, onConfirming, onCancel, onConfirmRemove }: FooterProps<T, D>): React.JSX.Element | null {
  const t = useT();
  const removable = item !== null && spec.remove !== undefined && (spec.readOnly?.(item) ?? null) === null && (spec.canRemove?.(item) ?? true);
  const removeLabel = spec.removeLabel ?? t('settings.records.remove');
  if (removable && state.confirming) {
    return (
      <div className="border-t border-mg-border-subtle p-[12px]">
        <InlineConfirm
          text={spec.removeText?.(item) ?? t('settings.records.removeConfirm', { name: spec.row(item).title })}
          confirmLabel={spec.removeConfirmLabel ?? removeLabel}
          cancelLabel={t('settings.records.no')}
          onConfirm={onConfirmRemove}
          onCancel={() => onConfirming(false)}
        />
      </div>
    );
  }
  const extra = item !== null ? spec.actions?.(item) : undefined;
  if (!removable && extra === undefined && !state.canSave && state.failure === null) return null;
  return (
    <div className="flex flex-wrap items-center gap-[8px] border-t border-mg-border-subtle px-[16px] py-[12px]">
      {removable && <button type="button" onClick={() => onConfirming(true)} className={`${GHOST_BUTTON_CLASS} text-mg-danger`}>{removeLabel}</button>}
      {extra}
      <span className="flex-1" />
      {state.failure !== null && <span role="alert" className="text-[11px] text-mg-danger">{state.failure}</span>}
      {state.canSave && state.invalidReason !== null && state.failure === null && (
        <span data-record-invalid="true" className="min-w-0 text-[11px] text-mg-ter">{state.invalidReason}</span>
      )}
      {state.canSave && (
        <>
          <button type="button" onClick={onCancel} className={GHOST_BUTTON_CLASS}>{t('settings.records.cancel')}</button>
          <button type="submit" disabled={state.invalidReason !== null || state.unchanged || state.busy} className={PRIMARY_BUTTON_CLASS}>
            {item === null ? (spec.createLabel ?? t('settings.records.create')) : t('settings.records.save')}
          </button>
        </>
      )}
    </div>
  );
}

function UndoBar<T>({ entry, error, onUndo }: { readonly entry: UndoEntry<T>; readonly error: string | null; readonly onUndo: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <div role="status" className="fixed bottom-[24px] left-1/2 z-[60] flex -translate-x-1/2 items-center gap-[14px] rounded-mg-card bg-mg-primary px-[16px] py-[10px] text-[12px] text-mg-primary-ink mg-shadow-modal">
      <span>{error ?? entry.message}</span>
      <button type="button" onClick={onUndo} className="rounded-mg-ctl bg-mg-primary-ink/15 px-[8px] py-[3px] font-semibold">
        {t('settings.records.undo')}
      </button>
    </div>
  );
}
