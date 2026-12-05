import { Fragment, useEffect, useRef, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { SETTINGS_SECTIONS, initialSection, sectionByKey, type NavBadgeTone, type SectionKey } from './settings/settingsSections';
import { isFindShortcut, type SearchHit } from './settings/settingsSearch';
import { SettingsSearchBox, SettingsSearchResults } from './settings/SettingsFinder';
import { useSettingsProblems } from './settings/useSettingsProblems';
import { useSettingsSearch } from './settings/useSettingsSearch';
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
import { ProviderFilterBar } from './settings/ProviderFilterBar';
import { sectionHasProviderFilter } from './settings/providerFilterModel';
import { ProvidersSection } from './settings/ProvidersSection';
import { ReleaseNotesSection } from './settings/VersionsSection';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { isArrowNavKey, nextIndexForArrow } from '../a11y/keyboardNav';
import { useT } from '../../i18n/uiLanguage';
import { DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS } from './dialogSkin';

// Contadores de problemas de la navegación: los calcula `useSettingsProblems`; cada sección que tenga con qué
// contarlos se suma a ese hook.
const NAV_BADGE_TONE_CLASS: Readonly<Record<NavBadgeTone, string>> = {
  err: 'border-mg-danger-border bg-mg-danger-bg text-mg-danger',
  warn: 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text',
};

function NavBadge({ count, tone }: { readonly count: number; readonly tone: NavBadgeTone }): React.JSX.Element | null {
  if (count <= 0) return null;
  return (
    <span className={`ml-auto rounded-full border px-[6px] text-ui-xs leading-[16px] tabular-nums ${NAV_BADGE_TONE_CLASS[tone]}`}>
      {count}
    </span>
  );
}

interface SectionTabsProps {
  readonly section: SectionKey;
  readonly onSection: (section: SectionKey) => void;
  readonly badges: ReturnType<typeof useSettingsProblems>;
  readonly tablistRef: React.RefObject<HTMLDivElement | null>;
}

// La lista de secciones por grupos. Declara role="tablist", asi que DEBE responder a las flechas: un tablist que solo
// funciona con raton incumple el patron ARIA. Mismo helper puro (a11y/keyboardNav) y mismo roving tabindex que
// TabBar/Stripe/Dropdown. El buscador queda FUERA de ella: sus flechas y Inicio/Fin son del campo de texto.
function SectionTabs({ section, onSection, badges, tablistRef }: SectionTabsProps): React.JSX.Element {
  const t = useT();
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    e.preventDefault();
    const currentIndex = Math.max(0, SETTINGS_SECTIONS.findIndex((s) => s.key === section));
    const nextIndex = nextIndexForArrow(SETTINGS_SECTIONS.length, currentIndex, e.key);
    const next = SETTINGS_SECTIONS[nextIndex];
    if (next === undefined) return;
    onSection(next.key);
    tablistRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[nextIndex]?.focus();
  };
  return (
    <div ref={tablistRef} role="tablist" aria-orientation="vertical" onKeyDown={onKeyDown} className="flex flex-col gap-[1px]">
      {SETTINGS_SECTIONS.map((s, index) => (
        <Fragment key={s.key}>
          {(index === 0 || SETTINGS_SECTIONS[index - 1]?.group !== s.group) && (
            <div className="mt-[14px] mb-[3px] px-[10px] text-ui-md font-medium text-mg-ter">
              {t(s.group)}
            </div>
          )}
          <button
            id={`settings-tab-${s.key}`}
            role="tab"
            aria-selected={s.key === section}
            aria-controls={`settings-panel-${s.key}`}
            tabIndex={s.key === section ? 0 : -1}
            onClick={() => onSection(s.key)}
            className={`flex items-center gap-[8px] rounded-mg-ctl px-[10px] py-[6px] text-left text-ui-lg transition-colors duration-90 ease-out ${
              s.key === section ? 'bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'text-mg-body2 hover:bg-mg-hover'
            }`}
          >
            {t(s.nav)}
            <NavBadge count={badges[s.key]?.count ?? 0} tone={badges[s.key]?.tone ?? 'err'} />
          </button>
        </Fragment>
      ))}
    </div>
  );
}

// Puerta: solo monta el diálogo cuando está abierto, así el hook de accesibilidad (foco, Escape, trampa de Tab) se
// inicializa en cada apertura.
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
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLUListElement | null>(null);
  const badges = useSettingsProblems();
  const search = useSettingsSearch({ panel: panelRef, onSection: setSection });
  const searching = search.query.trim() !== '';

  // Al abrir, el foco va a la pestaña de la sección (la que se alcanza con Tab), no al buscador, que es lo primero del DOM.
  useEffect(() => tablistRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(), []);

  const pick = (hit: SearchHit): void => {
    search.pick(hit);
    inputRef.current?.focus();
  };
  const pickFirst = (): void => {
    const first = search.hits[0];
    if (first !== undefined) pick(first);
  };
  const focusFirstResult = (): void => resultsRef.current?.querySelector('button')?.focus();
  // Ctrl+F dentro de Ajustes lleva al buscador. Es local al diálogo: no está en el catálogo de atajos.
  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isFindShortcut(e)) return;
    e.preventDefault();
    inputRef.current?.focus();
    inputRef.current?.select();
  };

  const current = sectionByKey(section);
  // El diálogo es elástico, no de tamaño fijo: uno fijo dejaba la tienda de temas en una rendija de dos columnas
  // con miniaturas diminutas. Crece con la ventana y se detiene donde una línea de texto deja de ser cómoda de leer.
  return (
    <div className={`${DIALOG_SCRIM_CLASS} z-50 flex items-center justify-center`} onClick={closeSettings}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onDialogKeyDown}
        className={`flex h-[min(88vh,880px)] w-[min(94vw,1180px)] overflow-hidden ${DIALOG_PANEL_CLASS}`}
      >
        <nav className="flex w-[196px] shrink-0 flex-col border-r border-mg-border bg-mg-rail">
          <div className="p-[12px_12px_0]">
            <h1 id="settings-title" className="mb-[8px] px-[10px] text-ui-title font-semibold text-mg-text">
              {t('settings.dialog.title')}
            </h1>
            <SettingsSearchBox query={search.query} onQuery={search.setQuery} onSubmit={pickFirst} inputRef={inputRef} onArrowDown={focusFirstResult} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-[0_12px_12px]">
            {searching ? (
              <SettingsSearchResults query={search.query} hits={search.hits} onPick={pick} listRef={resultsRef} />
            ) : (
              <SectionTabs section={section} onSection={setSection} badges={badges} tablistRef={tablistRef} />
            )}
          </div>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-[16px] border-b border-mg-border p-[14px_16px]">
            <header className="min-w-0">
              <h2 className="text-ui-title font-semibold text-mg-text">{t(current.title)}</h2>
              <p className="mt-[3px] max-w-[720px] text-ui-lg leading-[1.5] text-mg-sec">{t(current.lede)}</p>
            </header>
            <button onClick={closeSettings} data-tip={t('settings.dialog.close')} aria-label={t('settings.dialog.closeAria')} className="shrink-0 text-ui-2xl text-mg-muted hover:text-mg-body">
              ✕
            </button>
          </div>
          {sectionHasProviderFilter(section) && <ProviderFilterBar />}
          <div
            ref={panelRef}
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

