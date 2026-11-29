import { Fragment, useEffect, useRef, useState } from 'react';
import { LanguageControl } from './LanguageControl';
import { AvatarsPlacementControl, SeparatorContrastControl } from './AppearanceChoice';
import { canCheckForUpdates, updateStatusText } from '../updateStatus';
import type { ImportedTheme, ThemePreference } from '@shared/settings';
import { UI_SCALE_MAX, UI_SCALE_MIN, UI_SCALE_STEP } from '@shared/settings';
import type { KeybindingOverride } from '@shared/settings';
import type { AboutInfo } from '@shared/ipc';
import { useWorkbenchStore } from '../workbenchStore';
import { SETTINGS_SECTIONS, initialSection, sectionByKey, type SectionKey } from './settings/settingsSections';
import { ConversationsSection } from './settings/ConversationsSection';
import { HooksPermissionsSection } from './settings/HooksPermissionsSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { WindowSection } from './settings/WindowSection';
import { LibrarySection } from './settings/LibrarySection';
import { ConnectorsPage } from './settings/ConnectorsPage';
import { OrganizationPage } from './settings/OrganizationPage';
import { PluginsPage } from './settings/PluginsPage';
import { SkillsPage } from './settings/SkillsPage';
import { ProvidersSection } from './settings/ProvidersSection';
import { ThemeMarketSection } from './settings/ThemeMarketSection';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { Icon } from './Icon';
import { KEYBINDING_ACTIONS, type KeybindingAction } from '../keybindings/actionCatalog';
import { findConflict } from '../keybindings/conflicts';
import { comboFromEvent, displayKeyCombo, formatKeyCombo, parseKeyCombo } from '../keybindings/keyParser';
import { isArrowNavKey, nextIndexForArrow } from '../a11y/keyboardNav';
import { isMacPlatform } from '../keybindings/platform';
import { changelogEntriesFor } from '../releaseNotesContent';
import { useT, useUiLanguageStore } from '../../i18n/uiLanguage';
import { aboutNoticesText } from '../aboutView';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { describeError } from '../describeError';

// Contadores de problemas de la navegación (Cuentas, Proveedores y MCP). Todavía ninguna sección tiene
// con qué contarlos: cada una que lo tenga rellena su entrada con el contador de `settingsSections`.
type NavBadgeTone = 'err' | 'warn';
const NAV_BADGES: Readonly<Partial<Record<SectionKey, { readonly count: number; readonly tone: NavBadgeTone }>>> = {};

const NAV_BADGE_TONE_CLASS: Readonly<Record<NavBadgeTone, string>> = {
  err: 'border-mg-danger-border bg-mg-danger-bg text-mg-danger',
  warn: 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text',
};

function NavBadge({ count, tone }: { readonly count: number; readonly tone: NavBadgeTone }): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    <span className={`ml-auto rounded-full border px-[6px] text-[10px] leading-[16px] tabular-nums ${NAV_BADGE_TONE_CLASS[tone]}`}>
      {count}
    </span>
  );
}

// Pantalla de Configuracion de la app (M2.3+). Puerta: solo monta el dialogo cuando esta abierto (asi
// el hook de accesibilidad —foco/Escape/trap— se inicializa en cada apertura).
export function SettingsView(): React.JSX.Element | null {
  const open = useWorkbenchStore((s) => s.settingsOpen);
  if (!open) return null;
  return <SettingsDialog />;
}

// Overlay a pantalla completa con navegacion de secciones a la izquierda. Cada cambio se guarda al
// instante (persistencia con debounce en el store).
function SettingsDialog(): React.JSX.Element {
  const t = useT();
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const theme = useWorkbenchStore((s) => s.settings.theme);
  const setTheme = useWorkbenchStore((s) => s.setTheme);
  const backgroundOpacity = useWorkbenchStore((s) => s.settings.backgroundOpacity);
  const setBackgroundOpacity = useWorkbenchStore((s) => s.setBackgroundOpacity);
  const importedThemes = useWorkbenchStore((s) => s.settings.importedThemes);
  const activeThemeId = useWorkbenchStore((s) => s.settings.activeThemeId);
  const applyImportedTheme = useWorkbenchStore((s) => s.applyImportedTheme);
  const selectImportedTheme = useWorkbenchStore((s) => s.selectImportedTheme);
  const removeImportedTheme = useWorkbenchStore((s) => s.removeImportedTheme);
  const keybindingOverrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const setKeybindingOverride = useWorkbenchStore((s) => s.setKeybindingOverride);
  const resetAllKeybindings = useWorkbenchStore((s) => s.resetAllKeybindings);
  const requestedSection = useWorkbenchStore((s) => s.settingsSection);
  const [section, setSection] = useState<SectionKey>(() => initialSection(requestedSection));
  const dialogRef = useDialogA11y({ onClose: closeSettings });
  const navRef = useRef<HTMLElement | null>(null);

  // El nav declara role="tablist", asi que DEBE responder a las flechas: un tablist que solo funciona
  // con raton incumple el patron ARIA. Mismo helper puro (a11y/keyboardNav) y mismo roving tabindex
  // que TabBar/Stripe/Dropdown; esta era la unica lista de pestañas del proyecto que se quedo sin el.
  const onNavKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    e.preventDefault();
    const currentIndex = Math.max(0, SETTINGS_SECTIONS.findIndex((s) => s.key === section));
    const nextIndex = nextIndexForArrow(SETTINGS_SECTIONS.length, currentIndex, e.key);
    const next = SETTINGS_SECTIONS[nextIndex];
    if (next === undefined) return;
    setSection(next.key);
    navRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[nextIndex]?.focus();
  };

  const current = sectionByKey(section);
  // El dialogo es ELASTICO, no de tamaño fijo: los 720x70vh de antes dejaban la tienda de temas en
  // una rendija de dos columnas con miniaturas de 74 px. Crece con la ventana y se detiene donde una
  // linea de texto deja de ser comoda de leer.
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-mg-scrim" onClick={closeSettings}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-[min(88vh,880px)] w-[min(94vw,1180px)] overflow-hidden rounded-[11px] border border-mg-border-pop bg-mg-panel text-[12px] mg-shadow-modal"
      >
        <nav
          ref={navRef}
          role="tablist"
          aria-orientation="vertical"
          onKeyDown={onNavKeyDown}
          className="flex w-[196px] shrink-0 flex-col gap-[1px] overflow-y-auto border-r border-mg-border bg-mg-rail p-[12px]"
        >
          <h1 id="settings-title" className="mb-[6px] px-[10px] text-[15px] font-semibold text-mg-text">
            {t('settings.dialog.title')}
          </h1>
          {SETTINGS_SECTIONS.map((s, index) => (
            <Fragment key={s.key}>
              {(index === 0 || SETTINGS_SECTIONS[index - 1]?.group !== s.group) && (
                <div className="mt-[14px] mb-[3px] px-[10px] text-[11px] font-medium text-mg-ter">
                  {t(s.group)}
                </div>
              )}
              <button
                id={`settings-tab-${s.key}`}
                role="tab"
                aria-selected={s.key === section}
                aria-controls={`settings-panel-${s.key}`}
                tabIndex={s.key === section ? 0 : -1}
                onClick={() => setSection(s.key)}
                className={`flex items-center gap-[8px] rounded-[7px] px-[10px] py-[6px] text-left text-[11.5px] transition-colors duration-90 ease-out ${
                  s.key === section ? 'bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'text-mg-body2 hover:bg-mg-hover'
                }`}
              >
                {t(s.nav)}
                <NavBadge count={NAV_BADGES[s.key]?.count ?? 0} tone={NAV_BADGES[s.key]?.tone ?? 'err'} />
              </button>
            </Fragment>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-[16px] border-b border-mg-border p-[14px_16px]">
            <header className="min-w-0">
              <h2 className="text-[15px] font-semibold text-mg-text">{t(current.title)}</h2>
              <p className="mt-[3px] max-w-[720px] text-[11.5px] leading-[1.5] text-mg-sec">{t(current.lede)}</p>
            </header>
            <button onClick={closeSettings} data-tip={t('settings.dialog.close')} aria-label={t('settings.dialog.closeAria')} className="shrink-0 text-[14px] text-mg-muted hover:text-mg-body">
              ✕
            </button>
          </div>
          <div
            role="tabpanel"
            id={`settings-panel-${current.key}`}
            aria-labelledby={`settings-tab-${current.key}`}
            tabIndex={0}
            className="flex min-h-0 flex-1 flex-col"
          >
            {section === 'notifications' && <NotificationsSection />}
            {section === 'appearance' && (
              <AppearanceSection
                theme={theme}
                activeThemeId={activeThemeId}
                importedThemes={importedThemes}
                onChangeTheme={setTheme}
                onApplyImported={applyImportedTheme}
                onSelectImported={selectImportedTheme}
                onRemoveImported={removeImportedTheme}
                backgroundOpacity={backgroundOpacity}
                onChangeBackgroundOpacity={setBackgroundOpacity}
              />
            )}
            {section === 'providers' && <ProvidersSection />}
            {section === 'window' && <WindowSection />}
            {section === 'mcp' && <ConnectorsPage />}
            {section === 'plugins' && <PluginsPage />}
            {section === 'library' && <LibrarySection />}
            {section === 'skills' && <SkillsPage />}
            {section === 'organization' && <OrganizationPage />}
            {section === 'hooksPermissions' && <HooksPermissionsSection />}
            {section === 'trustedFolders' && <TrustedFoldersSection />}
            {section === 'conversations' && <ConversationsSection />}
            {section === 'releaseNotes' && <ReleaseNotesSection />}
            {section === 'about' && <AboutSection />}
            {section === 'keybindings' && (
              <KeybindingsSection
                overrides={keybindingOverrides}
                onSetOverride={setKeybindingOverride}
                onResetAll={resetAllKeybindings}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Opciones de tema (orden Sistema/Claro/Oscuro). El valor viaja tal cual a setTheme (ThemePreference).
// `label` y `hint` son claves: se traducen al pintar.
const THEME_OPTIONS = [
  { value: 'system', label: 'settings.appearance.theme.system', hint: 'settings.appearance.theme.systemHint' },
  { value: 'light', label: 'settings.appearance.theme.light', hint: 'settings.appearance.theme.lightHint' },
  { value: 'dark', label: 'settings.appearance.theme.dark', hint: 'settings.appearance.theme.darkHint' },
] as const satisfies readonly { readonly value: ThemePreference; readonly label: MessageKey; readonly hint: MessageKey }[];

// Seccion Apariencia: tema base (tarjetas) + temas importados de Open VSX. Todo se aplica al instante.
// Escala de la interfaz. Lee y escribe del store directamente en vez de viajar como dos props mas por
// `AppearanceSection`: es un control autonomo y el store ya es la fuente de verdad de los ajustes.
function UiScaleControl(): React.JSX.Element {
  const uiScale = useWorkbenchStore((s) => s.settings.uiScale);
  const setUiScale = useWorkbenchStore((s) => s.setUiScale);
  const t = useT();
  return (
    <div className="flex flex-col gap-[8px]">
      <span className="text-[10.5px] font-bold tracking-[.06em] text-mg-ter">{t('settings.appearance.uiScaleLabel')}</span>
      <div className="flex items-center gap-[12px]">
        <input
          type="range"
          min={UI_SCALE_MIN}
          max={UI_SCALE_MAX}
          step={UI_SCALE_STEP}
          value={uiScale}
          onChange={(e) => setUiScale(Number(e.target.value))}
          aria-label={t('settings.appearance.uiScaleAria')}
          className="h-[4px] flex-1 cursor-pointer appearance-none rounded-full bg-mg-track accent-mg-fill"
        />
        <span data-setting="ui-scale" className="w-[42px] text-right font-mono text-[11px] tabular-nums text-mg-body2">
          {uiScale}%
        </span>
      </div>
      <span className="text-[10.5px] text-mg-muted">
        {t('settings.appearance.uiScaleHint', { min: UI_SCALE_MIN, max: UI_SCALE_MAX })}
      </span>
    </div>
  );
}

function AppearanceSection({
  theme,
  activeThemeId,
  importedThemes,
  onChangeTheme,
  onApplyImported,
  onSelectImported,
  onRemoveImported,
  backgroundOpacity,
  onChangeBackgroundOpacity,
}: {
  readonly theme: ThemePreference;
  readonly activeThemeId: string | null;
  readonly importedThemes: readonly ImportedTheme[];
  readonly onChangeTheme: (pref: ThemePreference) => void;
  readonly onApplyImported: (imported: ImportedTheme) => void;
  readonly onSelectImported: (id: string | null) => void;
  readonly onRemoveImported: (id: string) => void;
  readonly backgroundOpacity: number;
  readonly onChangeBackgroundOpacity: (percent: number) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[16px] overflow-y-auto p-[14px_16px]">
      <LanguageControl />
      <UiScaleControl />
      <AvatarsPlacementControl />
      <SeparatorContrastControl />
      <div className="flex flex-col gap-[8px]">
        <span className="text-[10.5px] font-bold tracking-[.06em] text-mg-ter">{t('settings.appearance.opacityLabel')}</span>
        <div className="flex items-center gap-[12px]">
          <input
            type="range"
            min={50}
            max={100}
            step={1}
            value={backgroundOpacity}
            onChange={(e) => onChangeBackgroundOpacity(Number(e.target.value))}
            aria-label={t('settings.appearance.opacityAria')}
            className="h-[4px] flex-1 cursor-pointer appearance-none rounded-full bg-mg-track accent-mg-fill"
          />
          <span className="w-[42px] text-right font-mono text-[11px] tabular-nums text-mg-body2">{backgroundOpacity}%</span>
        </div>
        <span className="text-[10.5px] text-mg-muted">
          {t('settings.appearance.opacityHint')}
        </span>
      </div>
      <div className="flex flex-col gap-[8px]">
        <span className="text-[10.5px] font-bold tracking-[.06em] text-mg-ter">{t('settings.appearance.baseThemeLabel')}</span>
        <div className="flex gap-[8px]">
          {THEME_OPTIONS.map((option) => {
            // Una tarjeta base solo esta "activa" si no hay tema importado activo.
            const selected = activeThemeId === null && option.value === theme;
            return (
              <button
                key={option.value}
                onClick={() => onChangeTheme(option.value)}
                data-tip={t(option.hint)}
                aria-pressed={selected}
                className={`flex-1 rounded-[8px] border px-[12px] py-[10px] text-left ${
                  selected ? 'border-mg-focus bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'border-mg-border-ctrl text-mg-body2 hover:bg-mg-hover'
                }`}
              >
                <div className="text-[12px] font-semibold">{t(option.label)}</div>
                <div className="mt-[3px] text-[10.5px] leading-[1.4] text-mg-ter">{t(option.hint)}</div>
              </button>
            );
          })}
        </div>
      </div>

      <ThemeMarketSection
        activeThemeId={activeThemeId}
        importedThemes={importedThemes}
        backgroundOpacity={backgroundOpacity}
        onApplyImported={onApplyImported}
        onSelect={onSelectImported}
        onRemove={onRemoveImported}
      />
    </div>
  );
}

// «Acerca de Mage» (B.2/B.3 de la revision de licencias de terceros). No es una pantalla de cortesia: es
// donde la app cumple lo que exigen las licencias de sus 85 dependencias —conservar el aviso de
// copyright al redistribuir—, porque el bundle minificado los borra. El texto viene de
// `THIRD-PARTY-NOTICES.txt` (generado con `pnpm notices`, empaquetado dentro del asar) y los de
// Chromium se abren desde su propio fichero, que instala Electron junto al ejecutable.
// Notas de version: el historial entero del changelog. Cada version abre la MISMA pestaña de novedades
// que sale sola al actualizar, ya en esa version; Configuracion se cierra para dejarla a la vista.
function ReleaseNotesSection(): React.JSX.Element {
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const openReleaseNotes = useWorkbenchStore((s) => s.openReleaseNotes);
  const installed = useWorkbenchStore((s) => s.appVersion);
  const t = useT();
  const entries = changelogEntriesFor(useUiLanguageStore((s) => s.resolved.language));
  const open = (version?: string): void => {
    closeSettings();
    openReleaseNotes(version);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto p-[14px_16px]">
      <p className="text-[11px] leading-[1.5] text-mg-sec">{t('settings.releaseNotes.description')}</p>
      <button
        onClick={() => open()}
        className="self-start rounded-[7px] border border-mg-border-emph px-[12px] py-[6px] text-[11.5px] text-mg-body transition-colors duration-90 ease-out hover:bg-mg-hover"
      >
        {t('settings.releaseNotes.open')}
      </button>
      <UpdateCheck />
      <ul className="flex flex-col gap-[1px]" aria-label={t('settings.releaseNotes.versionsAria')}>
        {entries.map((entry) => (
          <li key={entry.version}>
            <button
              onClick={() => open(entry.version)}
              className="flex w-full items-baseline gap-[10px] rounded-[7px] px-[10px] py-[6px] text-left text-[11.5px] text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover"
            >
              <span className="font-mono text-mg-body">{entry.version}</span>
              <span className="text-mg-ter">{entry.label}</span>
              {entry.version === installed && <span className="text-[9.5px] text-mg-ter">{t('settings.releaseNotes.installed')}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// «Buscar actualizaciones» (F1.3, #15): consulta ya, aunque la automática sea reciente, y enseña cada
// estado. La versión lista se instala desde el mismo diálogo de siempre (UpdateReadyDialog).
function UpdateCheck(): React.JSX.Element {
  const state = useWorkbenchStore((s) => s.updateState);
  const checkForUpdates = useWorkbenchStore((s) => s.checkForUpdates);
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const openUpdatePrompt = useWorkbenchStore((s) => s.openUpdatePrompt);
  const t = useT();
  const showReady = (): void => {
    closeSettings();
    openUpdatePrompt();
  };
  return (
    <div data-update-check="true" className="flex flex-wrap items-center gap-[10px]">
      <button
        onClick={checkForUpdates}
        disabled={!canCheckForUpdates(state)}
        className="rounded-[7px] border border-mg-border-emph px-[12px] py-[6px] text-[11.5px] text-mg-body transition-colors duration-90 ease-out hover:bg-mg-hover disabled:opacity-50"
      >
        {t('settings.update.check')}
      </button>
      {state.kind === 'ready' && (
        <button onClick={showReady} className="rounded-[7px] bg-mg-activity px-[12px] py-[6px] text-[11.5px] text-mg-window">
          {t('settings.update.viewAndRestart')}
        </button>
      )}
      <span role="status" className="min-w-0 text-[11px] text-mg-sec [overflow-wrap:anywhere]">
        {updateStatusText(state)}
      </span>
    </div>
  );
}

function AboutSection(): React.JSX.Element {
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const setOnboardingCompleted = useWorkbenchStore((s) => s.setOnboardingCompleted);
  const t = useT();
  // Cierra Configuracion ANTES de reabrir el asistente: si no, el asistente sale por encima del
  // dialogo que lo acaba de lanzar y al terminar se vuelve a ver Configuracion, que no es lo que pidio.
  const reopenOnboarding = (): void => {
    closeSettings();
    setOnboardingCompleted(false);
  };
  const [about, setAbout] = useState<AboutInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.mage
      .getAbout()
      .then((info) => {
        if (!cancelled) setAbout(info);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? describeError(err) : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px] overflow-hidden p-[14px_16px]">
      <div className="flex flex-col gap-[3px]">
        <div className="text-[13px] font-semibold text-mg-text">Mage {about === null ? '' : `v${about.versions.app}`}</div>
        <div className="text-[11px] text-mg-sec">{t('settings.about.tagline')}</div>
        {/* La licencia de Mage, dicha en la propia app: es lo primero que busca quien va a instalar algo
            que ejecuta comandos en su maquina. */}
        <div className="text-[11px] text-mg-ter">
          {t('settings.about.license')}{' '}
          <code>LICENSE</code>.
        </div>
        {about !== null && (
          <div className="font-mono text-[10.5px] text-mg-ter">
            Electron {about.versions.electron} · Chromium {about.versions.chromium} · Node {about.versions.node}
          </div>
        )}
      </div>
      <div className="flex flex-col gap-[6px]">
        <div className="text-[11.5px] font-semibold text-mg-body">{t('settings.about.thirdPartyTitle')}</div>
        <p className="text-[11px] leading-[1.5] text-mg-sec">
          {t('settings.about.thirdPartyText')}
          {about?.chromiumLicensesPath !== null && about !== null && (
            <>
              {' '}
              {t('settings.about.chromiumSeparate')}{' '}
              <button
                onClick={() => void window.mage.openPath(about.chromiumLicensesPath ?? '')}
                className="underline underline-offset-2 hover:text-mg-body"
              >
                {t('settings.about.openChromiumLicenses')}
              </button>
              .
            </>
          )}
        </p>
      </div>
      <div className="flex items-center gap-[8px]">
        <button
          onClick={reopenOnboarding}
          data-about="reopen-onboarding"
          className="rounded-[6px] border border-mg-border-ctrl px-[9px] py-[4px] text-[11px] text-mg-body2 hover:bg-mg-hover"
        >
          {t('settings.about.reopenOnboarding')}
        </button>
      </div>
      {error !== null && <div className="text-[11px] text-mg-danger">{t('settings.about.noticesError', { error })}</div>}
      <pre
        data-about="notices"
        className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-[7px] border border-mg-border-subtle bg-mg-code p-[10px] font-mono text-[10.5px] leading-[1.5] text-mg-sec"
      >
        {aboutNoticesText(about, error, t)}
      </pre>
    </div>
  );
}

// Seccion "Atajos de teclado" (D5, PLAN-D5-KEYBINDINGS.md §8): catalogo agrupado por categoria, con
// buscador, captura de combinacion con deteccion de conflicto EN VIVO (§7) y restablecer por atajo/global.
function KeybindingsSection({
  overrides,
  onSetOverride,
  onResetAll,
}: {
  readonly overrides: readonly KeybindingOverride[];
  readonly onSetOverride: (actionId: string, keys: string | null) => void;
  readonly onResetAll: () => void;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const t = useT();
  const isMac = isMacPlatform();
  const normalizedQuery = query.trim().toLowerCase();
  const visibleActions = KEYBINDING_ACTIONS.filter((a) => a.label.toLowerCase().includes(normalizedQuery));
  // Set conserva el orden de PRIMERA aparicion: agrupa sin reordenar categorias a lo loco.
  const categories = Array.from(new Set(visibleActions.map((a) => a.category)));
  const orphanOverrides = overrides.filter((o) => !KEYBINDING_ACTIONS.some((a) => a.id === o.actionId));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto p-[14px_16px]">
      <div className="flex items-center gap-[8px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('settings.keybindings.searchPlaceholder')}
          aria-label={t('settings.keybindings.searchAria')}
          className="min-w-0 flex-1 rounded-[7px] border border-mg-border-ctrl bg-mg-window p-[7px_9px] text-[11.5px] text-mg-body outline-none placeholder:text-mg-muted"
        />
        <button
          onClick={onResetAll}
          className="shrink-0 rounded-[7px] border border-mg-border-emph px-[10px] py-[6px] text-[11px] text-mg-body2 hover:bg-mg-hover"
        >
          {t('settings.keybindings.resetAll')}
        </button>
      </div>

      {orphanOverrides.length > 0 && (
        <div role="status" className="rounded-[7px] border border-mg-warn-border bg-mg-warn-bg p-[8px_10px] text-[10.5px] text-mg-warn-text">
          {t('settings.keybindings.orphans', {
            count: orphanOverrides.length,
            actions: orphanOverrides.map((o) => o.actionId).join(', '),
          })}
        </div>
      )}

      {categories.length === 0 && <div className="text-[11.5px] text-mg-muted">{t('settings.keybindings.noResults')}</div>}

      {categories.map((category) => (
        <div key={category} className="flex flex-col gap-[6px]">
          <span className="text-[10.5px] font-bold tracking-[.06em] text-mg-ter">{category.toUpperCase()}</span>
          {visibleActions
            .filter((a) => a.category === category)
            .map((action) => (
              <KeybindingRow key={action.id} action={action} overrides={overrides} isMac={isMac} onSetOverride={onSetOverride} />
            ))}
        </div>
      ))}
    </div>
  );
}

// Combinacion EFECTIVA de una accion (override valido > default > null), en formato canonico crudo.
function effectiveKeysOf(action: KeybindingAction, overrides: readonly KeybindingOverride[]): string | null {
  const override = overrides.find((o) => o.actionId === action.id);
  if (override !== undefined && parseKeyCombo(override.keys) !== null) return override.keys;
  return action.defaultKeys;
}

// Fila de un atajo: etiqueta + combinacion actual + Cambiar/Restablecer. "Cambiar" entra en modo
// captura (el propio boton escucha el siguiente keydown); si choca con otra accion del mismo scope, se
// ofrece desvincular esa otra en vez de "ganar la ultima" en silencio (§7).
function KeybindingRow({
  action,
  overrides,
  isMac,
  onSetOverride,
}: {
  readonly action: KeybindingAction;
  readonly overrides: readonly KeybindingOverride[];
  readonly isMac: boolean;
  readonly onSetOverride: (actionId: string, keys: string | null) => void;
}): React.JSX.Element {
  const [capturing, setCapturing] = useState(false);
  const [conflict, setConflict] = useState<{ readonly keys: string; readonly otherActionId: string } | null>(null);
  const captureRef = useRef<HTMLButtonElement>(null);
  const t = useT();

  const effectiveKeys = effectiveKeysOf(action, overrides);
  const parsed = effectiveKeys === null ? null : parseKeyCombo(effectiveKeys);
  const hasOverride = overrides.some((o) => o.actionId === action.id);

  useEffect(() => {
    if (capturing) captureRef.current?.focus();
  }, [capturing]);

  const cancelCapture = (): void => {
    setConflict(null);
    setCapturing(false);
  };

  const commit = (keys: string): void => {
    onSetOverride(action.id, keys);
    setConflict(null);
    setCapturing(false);
  };

  const onCaptureKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      cancelCapture();
      return;
    }
    const combo = comboFromEvent(e, isMac);
    if (combo === null) return; // modificador suelto o tecla no soportada: sigue esperando
    const keys = formatKeyCombo(combo);
    if (keys === null) return;
    const found = findConflict({ actionId: action.id, keys, overrides });
    if (found !== null) {
      setConflict({ keys, otherActionId: found.actionId });
      return;
    }
    commit(keys);
  };

  const unlinkAndCommit = (): void => {
    if (conflict === null) return;
    onSetOverride(conflict.otherActionId, null);
    commit(conflict.keys);
  };

  return (
    <div className="flex flex-col gap-[4px] rounded-[8px] border border-mg-border-ctrl bg-mg-code p-[8px_10px]">
      <div className="flex items-center gap-[8px]">
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-mg-body">{action.label}</span>
        {!capturing && (
          <>
            <span className="shrink-0 rounded-[5px] border border-mg-border-emph bg-mg-panel px-[7px] py-[2px] font-mono text-[10.5px] text-mg-body2">
              {parsed === null ? t('settings.keybindings.unbound') : displayKeyCombo(parsed, isMac)}
            </span>
            <button
              onClick={() => setCapturing(true)}
              className="shrink-0 rounded-[6px] border border-mg-border-emph px-[8px] py-[3px] text-[10.5px] text-mg-body2 hover:bg-mg-hover"
            >
              {t('settings.keybindings.change')}
            </button>
            <button
              onClick={() => onSetOverride(action.id, null)}
              disabled={!hasOverride}
              className="shrink-0 rounded-[6px] border border-mg-border-emph px-[8px] py-[3px] text-[10.5px] text-mg-body2 hover:bg-mg-hover disabled:cursor-default disabled:opacity-40"
            >
              {t('settings.keybindings.reset')}
            </button>
          </>
        )}
        {capturing && conflict === null && (
          <button
            ref={captureRef}
            onKeyDown={onCaptureKeyDown}
            className="shrink-0 rounded-[6px] border border-mg-focus bg-mg-sel px-[10px] py-[3px] text-[10.5px] text-mg-sel-ink outline-none"
          >
            {t('settings.keybindings.capturing')}
          </button>
        )}
      </div>
      {conflict !== null && (
        <div role="alert" className="flex items-center gap-[8px] text-[10.5px] text-mg-danger">
          <span className="min-w-0 flex-1">
            {t('settings.keybindings.conflict', {
              keys: conflict.keys,
              action: KEYBINDING_ACTIONS.find((a) => a.id === conflict.otherActionId)?.label ?? conflict.otherActionId,
            })}
          </span>
          <button
            onClick={unlinkAndCommit}
            className="shrink-0 rounded-[6px] border border-mg-danger-border px-[8px] py-[3px] text-mg-danger hover:bg-mg-danger-bg"
          >
            {t('settings.keybindings.unlinkAndUse')}
          </button>
          <button onClick={cancelCapture} className="shrink-0 rounded-[6px] border border-mg-border-emph px-[8px] py-[3px] text-mg-body2 hover:bg-mg-hover">
            {t('settings.keybindings.cancel')}
          </button>
        </div>
      )}
    </div>
  );
}

// Carpetas autorizadas para lanzar un agente. Existe por una razon concreta: sin marcha atras, una
// lista de confianza es una puerta de un solo sentido — se autoriza una carpeta al vuelo, en un
// dialogo, y ya no hay donde deshacerlo.
//
// Solo lista lo que se autorizo EN MAGE. Lo que el usuario aceptara en el dialogo del propio CLI
// tambien cuenta a la hora de no volver a preguntar, pero no se pinta aqui y menos se borra: ese
// fichero es del CLI, Mage no lo escribe.
function TrustedFoldersSection(): React.JSX.Element {
  const folders = useWorkbenchStore((s) => s.settings.trustedFolders);
  const revokeTrustedFolder = useWorkbenchStore((s) => s.revokeTrustedFolder);
  // Autorizar desde aqui es EXACTAMENTE lo mismo que decir "sí" en el diálogo de confianza: se
  // reutiliza esa accion (guarda la carpeta y persiste los ajustes sin debounce) en vez de duplicar
  // el guardado. Sin dialogo pendiente, la parte de responder al que espera es un no-op.
  const answerTrustRequest = useWorkbenchStore((s) => s.answerTrustRequest);
  // Carpeta repetida que se intento añadir: se guarda la carpeta, no el aviso, para traducirlo al pintar.
  const [duplicateFolder, setDuplicateFolder] = useState<string | null>(null);
  const t = useT();

  const addFolder = async (): Promise<void> => {
    setDuplicateFolder(null);
    const folder = await window.mage.pickDirectory();
    if (folder === null) return; // el usuario cerro el selector nativo
    if (folders.includes(folder)) {
      setDuplicateFolder(folder);
      return;
    }
    await answerTrustRequest(folder, true);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto p-[16px]">
      <div className="text-[11.5px] leading-[1.6] text-mg-body2">
        {t('settings.trustedFolders.introStart')} <b>{t('settings.trustedFolders.introInside')}</b>{' '}
        {t('settings.trustedFolders.introApplies')} <b>{t('settings.trustedFolders.introHooks')}</b>{' '}
        {t('settings.trustedFolders.introConfig')} <code>.claude/</code>
        {t('settings.trustedFolders.introServers')} <b>MCP</b> {t('settings.trustedFolders.introEnd')}
        <div className="mt-[6px] text-mg-muted">{t('settings.trustedFolders.cliNote')}</div>
      </div>

      <div className="flex items-center gap-[10px]">
        <button
          onClick={() => void addFolder()}
          className="flex w-fit items-center gap-[6px] rounded-[6px] border border-mg-border-emph px-[10px] py-[4px] text-[11px] text-mg-body2 hover:bg-mg-hover"
        >
          <Icon name="plus" size={11} /> {t('settings.trustedFolders.add')}
        </button>
        {duplicateFolder !== null && (
          <span role="alert" className="text-[11px] text-mg-warn-text">
            {t('settings.trustedFolders.alreadyTrusted', { folder: duplicateFolder })}
          </span>
        )}
      </div>

      {folders.length === 0 ? (
        <div className="rounded-[7px] border border-mg-border-subtle p-[10px_12px] text-[11.5px] text-mg-muted">
          {t('settings.trustedFolders.empty')}
        </div>
      ) : (
        <ul className="flex flex-col gap-[6px]">
          {folders.map((folder) => (
            <li
              key={folder}
              className="flex items-center gap-[10px] rounded-[7px] border border-mg-border-ctrl bg-mg-window p-[7px_10px]"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-mg-body" title={folder}>
                {folder}
              </span>
              <button
                onClick={() => void revokeTrustedFolder(folder)}
                aria-label={t('settings.trustedFolders.revokeAria', { folder })}
                className="flex-none rounded-[5px] border border-mg-border-emph px-[8px] py-[3px] text-[11px] text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover"
              >
                {t('settings.trustedFolders.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="text-[11px] text-mg-muted">{t('settings.trustedFolders.revokeNote')}</div>
    </div>
  );
}
