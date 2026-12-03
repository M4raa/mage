import { useEffect, useRef, useState } from 'react';
import type { MessageKey, MessageValues } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { isArrowNavKey, nextIndexForArrow } from '../../a11y/keyboardNav';
import { Icon, type IconName } from '../Icon';
import { confirmKeyAction, parseBoundedInteger, type IntegerLimits } from './settingsKitModel';

// Piezas de campo de Ajustes. Todas reciben sus valores por props y no leen el store: la sección que las usa decide
// de dónde sale cada valor. Los radios, bordes y alturas de fila viven en las constantes de aquí para que cambiar la
// piel sea tocar un sitio, no cada sección.

// Solo claves de texto fijo (sin valores que interpolar): lo que un rótulo de campo necesita.
export type PlainKey = { [K in MessageKey]: [MessageValues[K]] extends [never] ? K : never }[MessageKey];

// Atributos `data-*` que un campo hereda de lo que había antes (los usan las comprobaciones de verify:gui).
export type DataAttributes = Readonly<Record<`data-${string}`, string | true>>;

const CONTROL_RADIUS = 'rounded-mg-ctl';
const FIELD_ROW_CLASS = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[24px] gap-y-[6px] border-b border-mg-border-subtle py-[12px]';
const FIELD_LABEL_CLASS = 'text-[12px] font-semibold text-mg-text';
const HINT_CLASS = 'text-[11px] leading-[1.5] text-mg-ter';
const INPUT_CLASS = `w-[96px] ${CONTROL_RADIUS} border border-mg-border-ctrl bg-mg-window px-[8px] py-[4px] text-[12px] text-mg-body`;
// Control de texto de un formulario de registro que no es `TextField` (área de texto, número): mismo borde y fondo.
export const AREA_CLASS = `w-full ${CONTROL_RADIUS} border border-mg-border-ctrl bg-mg-window px-[8px] py-[6px] font-mono text-[12px] text-mg-body outline-none`;
const RANGE_CLASS = 'h-[4px] w-[180px] cursor-pointer appearance-none rounded-full bg-mg-track accent-mg-fill disabled:cursor-not-allowed';
const SELECTED_SEGMENT_CLASS = 'border-mg-border-ctrl bg-mg-panel font-semibold text-mg-text';
const IDLE_SEGMENT_CLASS = 'border-transparent text-mg-body2 hover:text-mg-text';

// Columna de la página: la que lee, estrecha, o la ancha de las secciones con lista. El título y la entradilla los
// pinta la cabecera del diálogo; aquí solo el scroll y el ancho.
export function SettingsPage({ children, wide = false }: { readonly children: React.ReactNode; readonly wide?: boolean }): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-[14px_16px]">
      <div className={`flex w-full flex-col gap-[24px] ${wide ? '' : 'max-w-[720px]'}`}>{children}</div>
    </div>
  );
}

interface SettingsGroupProps {
  // Un título fijo del catálogo (la búsqueda de ajustes lo encuentra por su clave), o `title` si viene de un dato.
  readonly labelKey?: PlainKey;
  readonly title?: string;
  readonly note?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly setting?: string;
  readonly children: React.ReactNode;
}

// Un grupo de campos: título en minúscula de frase y filas separadas por una línea fina.
export function SettingsGroup({ labelKey, title, note, footer, setting, children }: SettingsGroupProps): React.JSX.Element {
  const t = useT();
  const heading = labelKey === undefined ? title : t(labelKey);
  return (
    <section data-setting={setting} data-setting-label={labelKey} className="flex flex-col">
      {heading !== undefined && <h3 className="mb-[6px] text-[12px] font-medium text-mg-ter">{heading}</h3>}
      {note !== undefined && <p className={`mb-[6px] ${HINT_CLASS}`}>{note}</p>}
      <div className="border-t border-mg-border-subtle">{children}</div>
      {footer !== undefined && <div className={`pt-[8px] ${HINT_CLASS}`}>{footer}</div>}
    </section>
  );
}

interface SettingsFieldProps {
  // Un rótulo fijo del catálogo, o `label` para el que viene de un dato (el nombre de un conector, de una cuenta).
  readonly labelKey?: PlainKey;
  readonly label?: string;
  readonly hint?: React.ReactNode;
  readonly disabled?: boolean;
  readonly setting?: string;
  readonly data?: DataAttributes;
  readonly children: React.ReactNode;
}

// Una fila: etiqueta y pista a la izquierda, el control a la derecha. `data-setting-label` lleva la clave de la
// etiqueta: es lo que usará la búsqueda de ajustes para encontrar el campo (las de un dato no se buscan).
export function SettingsField({ labelKey, label, hint, disabled = false, setting, data, children }: SettingsFieldProps): React.JSX.Element {
  const t = useT();
  return (
    <div data-setting={setting} data-setting-label={labelKey} {...data} className={`${FIELD_ROW_CLASS} ${disabled ? 'opacity-50' : ''}`}>
      <div className="min-w-0">
        <div className={FIELD_LABEL_CLASS}>{labelKey === undefined ? label : t(labelKey)}</div>
        {hint !== undefined && <div className={`mt-[2px] max-w-[56ch] ${HINT_CLASS}`}>{hint}</div>}
      </div>
      <div className="flex min-w-0 max-w-[440px] flex-col items-end">{children}</div>
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
}

// Opción declarada con claves del catálogo, tal como la guardan las secciones; se traduce al pintar.
export interface OptionDef<T extends string> {
  readonly value: T;
  readonly label: PlainKey;
  readonly hint: PlainKey;
}

export function toSegmentedOptions<T extends string>(defs: readonly OptionDef<T>[], t: Translate): SegmentedOption<T>[] {
  return defs.map((def) => ({ value: def.value, label: t(def.label), hint: t(def.hint) }));
}

// Botón de acción dentro de un campo (p. ej. «Restablecer»).
export const BUTTON_CLASS = `shrink-0 ${CONTROL_RADIUS} border border-mg-border-emph px-[10px] py-[6px] text-[11px] text-mg-body2 hover:bg-mg-hover`;
// El botón principal de un formulario (Guardar, Crear) y el discreto (Cancelar).
export const PRIMARY_BUTTON_CLASS = `shrink-0 ${CONTROL_RADIUS} bg-mg-primary px-[12px] py-[6px] text-[11px] font-semibold text-mg-primary-ink hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40`;
export const GHOST_BUTTON_CLASS = `shrink-0 ${CONTROL_RADIUS} px-[10px] py-[6px] text-[11px] text-mg-body2 hover:bg-mg-hover`;

interface FormFieldProps {
  // Un rótulo fijo del catálogo, o `label` para el que viene de un dato (el título de un campo de una extensión).
  readonly labelKey?: PlainKey;
  readonly label?: string;
  readonly hint?: React.ReactNode;
  readonly data?: DataAttributes;
  readonly children: React.ReactNode;
}

// Campo de un formulario de registro: etiqueta arriba y el control debajo, a todo el ancho del detalle.
export function FormField({ labelKey, label, hint, data, children }: FormFieldProps): React.JSX.Element {
  const t = useT();
  return (
    <div data-setting-label={labelKey} {...data} className="flex flex-col gap-[5px]">
      <div className={FIELD_LABEL_CLASS}>{labelKey === undefined ? label : t(labelKey)}</div>
      {children}
      {hint !== undefined && <div className={HINT_CLASS}>{hint}</div>}
    </div>
  );
}

interface TextFieldProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly ariaLabel: string;
  readonly placeholder?: string;
  readonly mono?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
  // `password` para claves: el navegador no las recuerda ni las autocompleta.
  readonly secret?: boolean;
  readonly numeric?: boolean;
}

// Campo de texto a todo el ancho del formulario; `invalid` lo marca en rojo y lo anuncia.
export function TextField({ value, onChange, ariaLabel, placeholder, mono = false, invalid = false, describedBy, secret = false, numeric = false }: TextFieldProps): React.JSX.Element {
  return (
    <input
      type={secret ? 'password' : 'text'}
      autoComplete={secret ? 'off' : undefined}
      inputMode={numeric ? 'numeric' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={ariaLabel}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      className={`w-full ${CONTROL_RADIUS} border bg-mg-window px-[8px] py-[6px] text-[12px] text-mg-body outline-none placeholder:text-mg-muted ${
        mono ? 'font-mono' : ''
      } ${invalid ? 'border-mg-danger-emph' : 'border-mg-border-ctrl'}`}
    />
  );
}

interface SegmentedFieldProps<T extends string> {
  readonly value: T;
  readonly options: readonly SegmentedOption<T>[];
  readonly onChange: (value: T) => void;
  readonly ariaLabel: string;
}

// Selector de una opción entre pocas, con la pista de la elegida debajo. Es un `radiogroup`: las flechas mueven la
// selección y el foco, y solo la elegida entra en el orden de tabulación.
export function SegmentedField<T extends string>({ value, options, onChange, ariaLabel }: SegmentedFieldProps<T>): React.JSX.Element {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const current = options.findIndex((option) => option.value === value);
  const currentHint = options[current]?.hint;
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    e.preventDefault();
    const nextIndex = nextIndexForArrow(options.length, Math.max(0, current), e.key);
    const next = options[nextIndex];
    if (next === undefined) return;
    onChange(next.value);
    groupRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[nextIndex]?.focus();
  };
  return (
    <div className="flex flex-col items-end gap-[6px]">
      <div
        ref={groupRef}
        role="radiogroup"
        aria-label={ariaLabel}
        onKeyDown={onKeyDown}
        className="inline-flex flex-wrap justify-end gap-[2px] rounded-mg-card border border-mg-border-subtle bg-mg-hover p-[2px]"
      >
        {options.map((option, index) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={index === current}
            tabIndex={index === Math.max(0, current) ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={`${CONTROL_RADIUS} border px-[10px] py-[5px] text-[11.5px] ${index === current ? SELECTED_SEGMENT_CLASS : IDLE_SEGMENT_CLASS}`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {currentHint !== undefined && <p className={`max-w-[420px] text-right ${HINT_CLASS}`}>{currentHint}</p>}
    </div>
  );
}

interface SwitchFieldProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
  readonly data?: DataAttributes;
}

// Interruptor: se aplica al pulsarlo, sin Guardar.
export function SwitchField({ checked, onChange, ariaLabel, disabled = false, data }: SwitchFieldProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      {...data}
      className={`relative h-[20px] w-[36px] shrink-0 rounded-full transition-colors duration-150 ${checked ? 'bg-mg-primary' : 'bg-mg-track'} ${
        disabled ? 'cursor-not-allowed opacity-40' : ''
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-[3px] top-[3px] h-[14px] w-[14px] rounded-full transition-transform duration-150 ${
          checked ? 'translate-x-[16px] bg-mg-primary-ink' : 'bg-mg-fill'
        }`}
      />
    </button>
  );
}

interface NumberFieldProps {
  readonly value: number;
  readonly limits: IntegerLimits;
  readonly unit: string;
  readonly onCommit: (value: number) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}

// Número entero con borrador libre: se escribe lo que se quiera y se fija al salir del campo o con Enter. Fuera de
// rango se acota; lo que no es un entero vuelve al valor que tenía.
export function NumberField({ value, limits, unit, onCommit, ariaLabel, disabled = false }: NumberFieldProps): React.JSX.Element {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (): void => {
    const parsed = parseBoundedInteger(draft, limits);
    setDraft(String(parsed ?? value));
    if (parsed !== null && parsed !== value) onCommit(parsed);
  };
  return (
    <div className="inline-flex items-center gap-[8px] text-[11.5px] text-mg-ter">
      <input
        type="number"
        aria-label={ariaLabel}
        min={limits.min}
        max={limits.max}
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className={`${INPUT_CLASS} disabled:cursor-not-allowed`}
      />
      <span>{unit}</span>
    </div>
  );
}

interface RangeFieldProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly format: (value: number) => string;
  readonly onChange: (value: number) => void;
  readonly ariaLabel: string;
  readonly disabled?: boolean;
}

// Deslizador con su valor formateado al lado.
export function RangeField({ value, min, max, step, format, onChange, ariaLabel, disabled = false }: RangeFieldProps): React.JSX.Element {
  return (
    <div className="flex items-center gap-[12px]">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
        className={RANGE_CLASS}
      />
      <output className="w-[124px] text-right font-mono text-[11px] tabular-nums text-mg-body2">{format(value)}</output>
    </div>
  );
}

export type NoteKind = 'info' | 'warn' | 'err';

const NOTE_CLASS: Readonly<Record<NoteKind, string>> = {
  info: 'border-mg-border-subtle bg-mg-hover text-mg-body2',
  warn: 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text',
  err: 'border-mg-danger-border bg-mg-danger-bg text-mg-danger',
};
const NOTE_ICON: Readonly<Record<NoteKind, IconName>> = { info: 'info', warn: 'warning', err: 'error' };

// Aviso en una caja: informativo, de cuidado o de error (este último se anuncia como alerta).
export function Note({ kind, children, actions }: { readonly kind: NoteKind; readonly children: React.ReactNode; readonly actions?: React.ReactNode }): React.JSX.Element {
  return (
    <div
      role={kind === 'err' ? 'alert' : 'note'}
      className={`flex items-start gap-[10px] rounded-mg-card border px-[12px] py-[10px] text-[11.5px] leading-[1.5] ${NOTE_CLASS[kind]}`}
    >
      <Icon name={NOTE_ICON[kind]} className="mt-[2px]" />
      <div className="min-w-0 flex-1">{children}</div>
      {actions !== undefined && <div className="flex shrink-0 gap-[6px]">{actions}</div>}
    </div>
  );
}

// Lo que no se puede editar aquí, con el candado y dónde sí se edita.
export function LockNote({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className={`flex items-start gap-[8px] ${HINT_CLASS}`}>
      <Icon name="lock" className="mt-[2px]" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

interface InlineConfirmProps {
  readonly text: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

// Confirmación en la propia línea de lo que se va a hacer, en rojo, en vez de un diálogo aparte. El foco entra en
// «cancelar» al aparecer (el botón que la abrió se desmonta y, sin esto, el foco se perdería y Escape cerraría
// Ajustes) y Escape cierra SOLO la confirmación: no sube al diálogo.
export function InlineConfirm({ text, confirmLabel, cancelLabel, onConfirm, onCancel }: InlineConfirmProps): React.JSX.Element {
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => cancelRef.current?.focus(), []);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (confirmKeyAction(e.key) !== 'cancel') return;
    e.preventDefault();
    e.stopPropagation();
    onCancel();
  };
  return (
    <div
      role="alert"
      onKeyDown={onKeyDown}
      className={`flex flex-wrap items-center gap-[8px] ${CONTROL_RADIUS} border border-mg-danger-border bg-mg-danger-bg px-[10px] py-[8px] text-[11.5px] text-mg-danger`}
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
      <button type="button" onClick={onConfirm} className={`${CONTROL_RADIUS} border border-mg-danger-border px-[10px] py-[4px] font-semibold hover:bg-mg-danger-strong`}>
        {confirmLabel}
      </button>
      <button ref={cancelRef} type="button" onClick={onCancel} className={`${CONTROL_RADIUS} px-[10px] py-[4px] text-mg-body2 hover:bg-mg-hover`}>
        {cancelLabel}
      </button>
    </div>
  );
}
