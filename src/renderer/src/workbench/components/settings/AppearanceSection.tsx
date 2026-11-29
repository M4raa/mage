import {
  ACCOUNT_AVATARS_PLACEMENTS,
  SEPARATOR_CONTRASTS,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
  type AccountAvatarsPlacement,
  type SeparatorContrast,
  type ThemePreference,
} from '@shared/settings';
import { UI_LANGUAGE_PREFERENCES, type UiLanguage, type UiLanguagePreference } from '@shared/i18n/language';
import { useT, useUiLanguageStore } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { BASE_THEME_SWATCH } from './baseThemeSwatch';
import { RangeField, SegmentedField, SettingsField, SettingsGroup, SettingsPage, type PlainKey } from './SettingsKit';
import { ThemeMarketSection } from './ThemeMarketSection';

const BACKGROUND_OPACITY_MIN = 50;
const BACKGROUND_OPACITY_MAX = 100;

// Opciones del tema base (orden Sistema/Claro/Oscuro). El valor viaja tal cual a `setTheme`. `label` y `hint` son claves.
const BASE_THEME_OPTIONS = [
  { value: 'system', label: 'settings.appearance.theme.system', hint: 'settings.appearance.theme.systemHint' },
  { value: 'light', label: 'settings.appearance.theme.light', hint: 'settings.appearance.theme.lightHint' },
  { value: 'dark', label: 'settings.appearance.theme.dark', hint: 'settings.appearance.theme.darkHint' },
] as const satisfies readonly { readonly value: ThemePreference; readonly label: PlainKey; readonly hint: PlainKey }[];

// Los idiomas van por su ENDÓNIMO (no se traducen: quien no entiende el idioma actual tiene que reconocer el suyo).
const LANGUAGE_LABEL: Readonly<Record<UiLanguagePreference, PlainKey>> = {
  system: 'settings.language.system',
  es: 'settings.language.es',
  en: 'settings.language.en',
};
const ENDONYM: Readonly<Record<UiLanguage, PlainKey>> = { es: 'settings.language.es', en: 'settings.language.en' };
const AVATARS_LABEL: Readonly<Record<AccountAvatarsPlacement, PlainKey>> = {
  top: 'settings.appearance.avatars.top',
  rail: 'settings.appearance.avatars.rail',
};
const SEPARATOR_LABEL: Readonly<Record<SeparatorContrast, PlainKey>> = {
  soft: 'settings.appearance.separatorContrast.soft',
  normal: 'settings.appearance.separatorContrast.normal',
  strong: 'settings.appearance.separatorContrast.strong',
};

const percent = (value: number): string => `${value}%`;

// Tema, idioma, tamaño y densidad de la interfaz, y la tienda de temas de VS Code. Todo se aplica al momento: no hay
// Guardar. Los dos primeros grupos se leen en columna estrecha; la tienda necesita el ancho para sus tarjetas.
export function AppearanceSection(): React.JSX.Element {
  return (
    <SettingsPage wide>
      <div className="flex max-w-[720px] flex-col gap-[24px]">
        <ThemeGroup />
        <SizeGroup />
      </div>
      <VscodeThemesGroup />
    </SettingsPage>
  );
}

function ThemeGroup(): React.JSX.Element {
  const t = useT();
  const theme = useWorkbenchStore((s) => s.settings.theme);
  const activeThemeId = useWorkbenchStore((s) => s.settings.activeThemeId);
  const setTheme = useWorkbenchStore((s) => s.setTheme);
  // Una miniatura solo está elegida si no hay un tema importado activo.
  const selected = activeThemeId === null ? BASE_THEME_OPTIONS.find((option) => option.value === theme) : undefined;
  return (
    <SettingsGroup title={t('settings.appearance.group.theme')}>
      <SettingsField labelKey="settings.appearance.baseThemeLabel" hint={selected === undefined ? undefined : t(selected.hint)}>
        <div role="radiogroup" aria-label={t('settings.appearance.baseThemeLabel')} className="grid w-[380px] max-w-full grid-cols-3 gap-[10px]">
          {BASE_THEME_OPTIONS.map((option) => (
            <BaseThemeButton key={option.value} value={option.value} label={t(option.label)} selected={option === selected} onSelect={setTheme} />
          ))}
        </div>
      </SettingsField>
      <LanguageField />
    </SettingsGroup>
  );
}

interface BaseThemeButtonProps {
  readonly value: ThemePreference;
  readonly label: string;
  readonly selected: boolean;
  readonly onSelect: (value: ThemePreference) => void;
}

// Miniatura de un tema base: la ventana en pequeño con su color, y el nombre debajo.
function BaseThemeButton({ value, label, selected, onSelect }: BaseThemeButtonProps): React.JSX.Element {
  const swatch = BASE_THEME_SWATCH[value];
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(value)}
      className={`flex flex-col gap-[6px] rounded-[8px] border p-[8px] text-left ${
        selected ? 'border-mg-focus bg-mg-sel text-mg-sel-ink' : 'border-mg-border-ctrl text-mg-body2 hover:bg-mg-hover'
      }`}
    >
      <span
        aria-hidden="true"
        className="grid h-[46px] grid-cols-[30%_1fr] overflow-hidden rounded-[6px] border border-mg-border-subtle"
        style={{ background: swatch.window }}
      >
        <span style={{ background: swatch.side }} />
        <span className="m-[9px_8px] h-[4px] w-[60%] rounded-full" style={{ background: swatch.line }} />
      </span>
      <span className="text-[12px] font-semibold">{label}</span>
    </button>
  );
}

function LanguageField(): React.JSX.Element {
  const t = useT();
  const preference = useWorkbenchStore((s) => s.settings.uiLanguage) ?? 'system';
  const setUiLanguage = useWorkbenchStore((s) => s.setUiLanguage);
  const systemLanguage = useUiLanguageStore((s) => s.resolved.systemLanguage);
  const options = UI_LANGUAGE_PREFERENCES.map((value) => ({
    value,
    label: t(LANGUAGE_LABEL[value]),
    hint: value === 'system' ? t('settings.language.systemHint', { language: t(ENDONYM[systemLanguage]) }) : undefined,
  }));
  return (
    <SettingsField labelKey="settings.language.label" hint={t('settings.language.hint')} setting="ui-language">
      <SegmentedField value={preference} options={options} onChange={setUiLanguage} ariaLabel={t('settings.language.label')} />
    </SettingsField>
  );
}

function SizeGroup(): React.JSX.Element {
  const t = useT();
  const uiScale = useWorkbenchStore((s) => s.settings.uiScale);
  const setUiScale = useWorkbenchStore((s) => s.setUiScale);
  const opacity = useWorkbenchStore((s) => s.settings.backgroundOpacity);
  const setOpacity = useWorkbenchStore((s) => s.setBackgroundOpacity);
  return (
    <SettingsGroup title={t('settings.appearance.group.size')}>
      <SettingsField labelKey="settings.appearance.uiScaleLabel" hint={t('settings.appearance.uiScaleHint', { min: UI_SCALE_MIN, max: UI_SCALE_MAX })} setting="ui-scale">
        <RangeField
          value={uiScale}
          min={UI_SCALE_MIN}
          max={UI_SCALE_MAX}
          step={UI_SCALE_STEP}
          format={percent}
          onChange={setUiScale}
          ariaLabel={t('settings.appearance.uiScaleAria')}
        />
      </SettingsField>
      <SeparatorContrastField />
      <SettingsField labelKey="settings.appearance.opacityLabel" hint={t('settings.appearance.opacityHint')}>
        <RangeField
          value={opacity}
          min={BACKGROUND_OPACITY_MIN}
          max={BACKGROUND_OPACITY_MAX}
          step={1}
          format={percent}
          onChange={setOpacity}
          ariaLabel={t('settings.appearance.opacityAria')}
        />
      </SettingsField>
      <AvatarsPlacementField />
    </SettingsGroup>
  );
}

// «Contraste de separaciones: Suave / Normal / Marcado».
function SeparatorContrastField(): React.JSX.Element {
  const t = useT();
  const value = useWorkbenchStore((s) => s.settings.separatorContrast);
  const onChange = useWorkbenchStore((s) => s.setSeparatorContrast);
  const options = SEPARATOR_CONTRASTS.map((level) => ({ value: level, label: t(SEPARATOR_LABEL[level]) }));
  return (
    <SettingsField labelKey="settings.appearance.separatorContrast.label" setting="separator-contrast">
      <SegmentedField value={value} options={options} onChange={onChange} ariaLabel={t('settings.appearance.separatorContrast.label')} />
    </SettingsField>
  );
}

// «Avatares de cuenta: Arriba / En el lateral».
function AvatarsPlacementField(): React.JSX.Element {
  const t = useT();
  const value = useWorkbenchStore((s) => s.settings.accountAvatarsPlacement);
  const onChange = useWorkbenchStore((s) => s.setAccountAvatarsPlacement);
  const options = ACCOUNT_AVATARS_PLACEMENTS.map((placement) => ({ value: placement, label: t(AVATARS_LABEL[placement]) }));
  return (
    <SettingsField labelKey="settings.appearance.avatars.label" setting="account-avatars-placement">
      <SegmentedField value={value} options={options} onChange={onChange} ariaLabel={t('settings.appearance.avatars.label')} />
    </SettingsField>
  );
}

function VscodeThemesGroup(): React.JSX.Element {
  const t = useT();
  const importedThemes = useWorkbenchStore((s) => s.settings.importedThemes);
  const activeThemeId = useWorkbenchStore((s) => s.settings.activeThemeId);
  const backgroundOpacity = useWorkbenchStore((s) => s.settings.backgroundOpacity);
  const apply = useWorkbenchStore((s) => s.applyImportedTheme);
  const select = useWorkbenchStore((s) => s.selectImportedTheme);
  const remove = useWorkbenchStore((s) => s.removeImportedTheme);
  return (
    <SettingsGroup title={t('settings.themeMarket.heading')}>
      <ThemeMarketSection
        activeThemeId={activeThemeId}
        importedThemes={importedThemes}
        backgroundOpacity={backgroundOpacity}
        onApplyImported={apply}
        onSelect={select}
        onRemove={remove}
      />
    </SettingsGroup>
  );
}
