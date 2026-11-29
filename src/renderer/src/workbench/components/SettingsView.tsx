import { Fragment, useRef, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { SETTINGS_SECTIONS, initialSection, sectionByKey, type NavBadgeTone, type SectionKey } from './settings/settingsSections';
import { useSettingsProblems } from './settings/useSettingsProblems';
import { AboutSection } from './settings/AboutSection';
import { AccountsSection } from './settings/AccountsSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { ConversationsSection } from './settings/ConversationsSection';
import { HooksPermissionsSection } from './settings/HooksPermissionsSection';
import { KeybindingsSection } from './settings/KeybindingsSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { WindowSection } from './settings/WindowSection';
import { McpSection } from './settings/McpSection';
import { OrganizationPage } from './settings/OrganizationPage';
import { PluginsPage } from './settings/PluginsPage';
import { SkillsPage } from './settings/SkillsPage';
import { TrustedFoldersSection } from './settings/TrustedFoldersSection';
import { ProvidersSection } from './settings/ProvidersSection';
import { ReleaseNotesSection } from './settings/VersionsSection';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { isArrowNavKey, nextIndexForArrow } from '../a11y/keyboardNav';
import { useT } from '../../i18n/uiLanguage';

// Contadores de problemas de la navegación (Cuentas, Proveedores y MCP). Los calcula `useSettingsProblems`; hoy
// cuentan Cuentas y Proveedores, y cada sección que tenga con qué contarlos se suma a ese hook.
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
  const requestedSection = useWorkbenchStore((s) => s.settingsSection);
  const [section, setSection] = useState<SectionKey>(() => initialSection(requestedSection));
  const dialogRef = useDialogA11y({ onClose: closeSettings });
  const navRef = useRef<HTMLElement | null>(null);
  const badges = useSettingsProblems();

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
                <NavBadge count={badges[s.key]?.count ?? 0} tone={badges[s.key]?.tone ?? 'err'} />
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
            {section === 'appearance' && <AppearanceSection />}
            {section === 'accounts' && <AccountsSection />}
            {section === 'providers' && <ProvidersSection />}
            {section === 'window' && <WindowSection />}
            {section === 'mcp' && <McpSection />}
            {section === 'plugins' && <PluginsPage />}
            {section === 'skills' && <SkillsPage />}
            {section === 'organization' && <OrganizationPage />}
            {section === 'hooksPermissions' && <HooksPermissionsSection />}
            {section === 'trustedFolders' && <TrustedFoldersSection />}
            {section === 'conversations' && <ConversationsSection />}
            {section === 'releaseNotes' && <ReleaseNotesSection />}
            {section === 'about' && <AboutSection />}
            {section === 'keybindings' && <KeybindingsSection />}
          </div>
        </div>
      </div>
    </div>
  );
}

