import { useEffect, useRef, useState } from 'react';
import type { KeybindingOverride } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { KEYBINDING_ACTIONS, type KeybindingAction } from '../../keybindings/actionCatalog';
import { findConflict } from '../../keybindings/conflicts';
import { comboFromEvent, displayKeyCombo, formatKeyCombo, parseKeyCombo } from '../../keybindings/keyParser';
import { isMacPlatform } from '../../keybindings/platform';
import { useWorkbenchStore } from '../../workbenchStore';
import { countChanged, effectiveKeysOf, filterKeybindings, isChanged, type KeybindingFilter } from './keybindingsModel';
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, Note, PRIMARY_BUTTON_CLASS, SettingsGroup, SettingsPage } from './SettingsKit';

type SetOverride = (actionId: string, keys: string | null) => void;

const SEARCH_CLASS =
  'min-w-0 flex-1 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[9px] py-[7px] text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted';
const ROW_CLASS = 'flex items-center gap-[10px] border-b border-mg-border-subtle py-[8px]';
const KEYS_CLASS = 'shrink-0 rounded-mg-ctl border border-dashed border-transparent px-[6px] py-[3px] hover:border-mg-border-emph';
const KEYS_CHIP_CLASS = 'rounded-[5px] border border-mg-border-emph bg-mg-panel px-[7px] py-[2px] font-mono text-[10.5px] text-mg-body2';
const CAPTURING_CLASS = 'shrink-0 rounded-mg-ctl border border-mg-focus bg-mg-sel px-[10px] py-[3px] text-[10.5px] text-mg-sel-ink outline-none';

// Los atajos del catálogo agrupados por categoría, con buscador (por acción o por tecla), «Solo los cambiados» y la
// captura de la combinación pulsándola. Se aplican al momento: no hay Guardar.
export function KeybindingsSection(): React.JSX.Element {
  const t = useT();
  const overrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const setOverride = useWorkbenchStore((s) => s.setKeybindingOverride);
  const resetAll = useWorkbenchStore((s) => s.resetAllKeybindings);
  const [filter, setFilter] = useState<KeybindingFilter>({ query: '', onlyChanged: false });
  const isMac = isMacPlatform();
  const display = (keys: string): string => {
    const parsed = parseKeyCombo(keys);
    return parsed === null ? keys : displayKeyCombo(parsed, isMac);
  };
  const visible = filterKeybindings(KEYBINDING_ACTIONS, overrides, filter, display);
  // Set conserva el orden de PRIMERA aparición: agrupa sin reordenar las categorías.
  const categories = Array.from(new Set(visible.map((a) => a.category)));
  const changed = countChanged(KEYBINDING_ACTIONS, overrides);
  const orphans = overrides.filter((o) => !KEYBINDING_ACTIONS.some((a) => a.id === o.actionId));

  return (
    <SettingsPage>
      <KeybindingsHead filter={filter} onFilter={setFilter} changed={changed} canResetAll={changed > 0 || orphans.length > 0} onResetAll={resetAll} />
      {orphans.length > 0 && <OrphansNote orphans={orphans} />}
      {visible.length === 0 && <div className="text-[11.5px] text-mg-muted">{t(emptyKey(filter))}</div>}
      {categories.map((category) => (
        <SettingsGroup key={category} title={category}>
          {visible
            .filter((a) => a.category === category)
            .map((action) => (
              <KeybindingRow key={action.id} action={action} overrides={overrides} isMac={isMac} onSetOverride={setOverride} />
            ))}
        </SettingsGroup>
      ))}
    </SettingsPage>
  );
}

function emptyKey(filter: KeybindingFilter): 'settings.keybindings.noResults' | 'settings.keybindings.noChanged' {
  return filter.onlyChanged && filter.query.trim().length === 0 ? 'settings.keybindings.noChanged' : 'settings.keybindings.noResults';
}

interface HeadProps {
  readonly filter: KeybindingFilter;
  readonly onFilter: (filter: KeybindingFilter) => void;
  readonly changed: number;
  readonly canResetAll: boolean;
  readonly onResetAll: () => void;
}

// Buscador (por acción o por tecla), «Solo los cambiados» con su recuento y «Restablecer todo» cuando hay algo que restablecer.
function KeybindingsHead({ filter, onFilter, changed, canResetAll, onResetAll }: HeadProps): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex items-center gap-[12px]">
      <input
        value={filter.query}
        onChange={(e) => onFilter({ ...filter, query: e.target.value })}
        placeholder={t('settings.keybindings.searchPlaceholder')}
        aria-label={t('settings.keybindings.searchAria')}
        className={SEARCH_CLASS}
      />
      <label data-setting-label="settings.keybindings.onlyChanged" className="flex shrink-0 items-center gap-[6px] text-[11.5px] text-mg-body2">
        <input type="checkbox" checked={filter.onlyChanged} onChange={(e) => onFilter({ ...filter, onlyChanged: e.target.checked })} className="accent-mg-fill" />
        {t('settings.keybindings.onlyChanged')}
        <span className="font-mono text-mg-ter">{changed}</span>
      </label>
      {canResetAll && (
        <button type="button" onClick={onResetAll} className={BUTTON_CLASS}>
          {t('settings.keybindings.resetAll')}
        </button>
      )}
    </div>
  );
}

// Atajos guardados de acciones que ya no existen: se conservan en el fichero pero no valen. «Restablecer todo» los quita.
function OrphansNote({ orphans }: { readonly orphans: readonly KeybindingOverride[] }): React.JSX.Element {
  const t = useT();
  return <Note kind="warn">{t('settings.keybindings.orphans', { count: orphans.length, actions: orphans.map((o) => o.actionId).join(', ') })}</Note>;
}

interface RowProps {
  readonly action: KeybindingAction;
  readonly overrides: readonly KeybindingOverride[];
  readonly isMac: boolean;
  readonly onSetOverride: SetOverride;
}

interface KeyCapture {
  readonly capturing: boolean;
  readonly conflict: { readonly keys: string; readonly otherActionId: string } | null;
  readonly start: () => void;
  readonly cancel: () => void;
  readonly onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
  readonly unlinkAndUse: () => void;
}

// Captura de la combinación de una acción: el botón de la combinación escucha la siguiente pulsación. Si choca con otra
// acción del mismo ámbito no se pisa en silencio: se ofrece quitársela a la otra.
function useKeyCapture({ action, overrides, isMac, onSetOverride }: RowProps): KeyCapture {
  const [capturing, setCapturing] = useState(false);
  const [conflict, setConflict] = useState<KeyCapture['conflict']>(null);
  const cancel = (): void => {
    setConflict(null);
    setCapturing(false);
  };
  const commit = (keys: string): void => {
    onSetOverride(action.id, keys);
    cancel();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) return cancel();
    const combo = comboFromEvent(e, isMac);
    const keys = combo === null ? null : formatKeyCombo(combo); // modificador suelto o tecla no soportada: sigue esperando
    if (keys === null) return;
    const found = findConflict({ actionId: action.id, keys, overrides });
    if (found === null) return commit(keys);
    setConflict({ keys, otherActionId: found.actionId });
    setCapturing(false);
  };
  const unlinkAndUse = (): void => {
    if (conflict === null) return;
    onSetOverride(conflict.otherActionId, null);
    commit(conflict.keys);
  };
  return { capturing, conflict, start: () => setCapturing(true), cancel, onKeyDown, unlinkAndUse };
}

// Una acción: su nombre, la marca de «cambiado» con Restablecer y la combinación, que se pulsa para cambiarla.
function KeybindingRow(props: RowProps): React.JSX.Element {
  const { action, overrides, isMac, onSetOverride } = props;
  const t = useT();
  const capture = useKeyCapture(props);
  const keysRef = useRef<HTMLButtonElement>(null);
  const effective = effectiveKeysOf(action, overrides);
  const parsed = effective === null ? null : parseKeyCombo(effective);
  useEffect(() => {
    if (capture.capturing) keysRef.current?.focus();
  }, [capture.capturing]);

  return (
    <>
      <div className={ROW_CLASS}>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-mg-body">{action.label}</span>
        {isChanged(action, overrides) && <ChangedControls onReset={() => onSetOverride(action.id, null)} />}
        <button
          ref={keysRef}
          type="button"
          onClick={capture.capturing ? undefined : capture.start}
          onKeyDown={capture.capturing ? capture.onKeyDown : undefined}
          aria-label={capture.capturing ? undefined : t('settings.keybindings.changeAria', { action: action.label })}
          data-tip={capture.capturing ? undefined : t('settings.keybindings.change')}
          data-keybinding-keys={action.id}
          className={capture.capturing ? CAPTURING_CLASS : KEYS_CLASS}
        >
          {capture.capturing ? t('settings.keybindings.capturing') : <KeysChip parsed={parsed} isMac={isMac} />}
        </button>
      </div>
      {capture.conflict !== null && <ConflictNote conflict={capture.conflict} capture={capture} />}
    </>
  );
}

// La marca de «cambiado» y el botón que devuelve la acción a su combinación de fábrica.
function ChangedControls({ onReset }: { readonly onReset: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <>
      <span data-keybinding-changed="true" title={t('settings.keybindings.changedMark')} className="h-[6px] w-[6px] shrink-0 rounded-full bg-mg-focus" />
      <button type="button" onClick={onReset} className={GHOST_BUTTON_CLASS}>
        {t('settings.keybindings.reset')}
      </button>
    </>
  );
}

function KeysChip({ parsed, isMac }: { readonly parsed: ReturnType<typeof parseKeyCombo>; readonly isMac: boolean }): React.JSX.Element {
  const t = useT();
  if (parsed === null) return <span className="text-[10.5px] text-mg-muted">{t('settings.keybindings.unbound')}</span>;
  return <span className={KEYS_CHIP_CLASS}>{displayKeyCombo(parsed, isMac)}</span>;
}

function ConflictNote({ conflict, capture }: { readonly conflict: NonNullable<KeyCapture['conflict']>; readonly capture: KeyCapture }): React.JSX.Element {
  const t = useT();
  const other = KEYBINDING_ACTIONS.find((a) => a.id === conflict.otherActionId)?.label ?? conflict.otherActionId;
  return (
    <div role="alert" className="py-[6px]">
      <Note
        kind="warn"
        actions={
          <>
            <button type="button" onClick={capture.cancel} className={GHOST_BUTTON_CLASS}>
              {t('settings.keybindings.cancel')}
            </button>
            <button type="button" onClick={capture.unlinkAndUse} className={PRIMARY_BUTTON_CLASS}>
              {t('settings.keybindings.unlinkAndUse')}
            </button>
          </>
        }
      >
        {t('settings.keybindings.conflict', { keys: conflict.keys, action: other })}
      </Note>
    </div>
  );
}
