import { useEffect, useState } from 'react';
import type { AboutInfo } from '@shared/ipc';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { linkOpener } from '../../linkOpener';
import { reportActionError } from '../../notificationStore';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { BUTTON_CLASS, Note, SettingsField, SettingsGroup, SettingsPage } from './SettingsKit';

// Los avisos de terceros (`THIRD-PARTY-NOTICES.md`, de `pnpm notices`) viajan junto al ejecutable y se leen en
// GitHub, en el tag de esta versión: la app no los pinta.

interface AboutState {
  readonly about: AboutInfo | null;
  readonly error: string | null;
}

function useAbout(): AboutState {
  const [state, setState] = useState<AboutState>({ about: null, error: null });
  useEffect(() => {
    let cancelled = false;
    window.mage
      .getAbout()
      .then((about) => {
        if (!cancelled) setState({ about, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ about: null, error: err instanceof Error ? describeError(err) : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export function AboutSection(): React.JSX.Element {
  const { about, error } = useAbout();
  return (
    <SettingsPage>
      <ThisCopyGroup about={about} />
      <LicensesGroup about={about} error={error} />
    </SettingsPage>
  );
}

function ThisCopyGroup({ about }: { readonly about: AboutInfo | null }): React.JSX.Element {
  const t = useT();
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const setOnboardingCompleted = useWorkbenchStore((s) => s.setOnboardingCompleted);
  // Cierra Ajustes ANTES de reabrir el asistente: si no, el asistente sale por encima del diálogo que lo acaba de
  // lanzar y al terminar se vuelve a ver Ajustes, que no es lo que pidió.
  const reopenOnboarding = (): void => {
    closeSettings();
    setOnboardingCompleted(false);
  };
  return (
    <SettingsGroup
      labelKey="settings.about.group.thisCopy"
      footer={
        <>
          {t('settings.about.license')} <code>LICENSE</code>.
        </>
      }
    >
      <SettingsField labelKey="settings.about.version">
        <span className="font-mono text-ui-lg text-mg-body2">{about?.versions.app ?? ''}</span>
      </SettingsField>
      <SettingsField labelKey="settings.about.engine">
        {about !== null && (
          <span className="font-mono text-ui-md text-mg-ter">
            Electron {about.versions.electron} · Chromium {about.versions.chromium} · Node {about.versions.node}
          </span>
        )}
      </SettingsField>
      <SettingsField labelKey="settings.about.onboarding" hint={t('settings.about.onboardingHint')}>
        <button type="button" onClick={reopenOnboarding} data-about="reopen-onboarding" className={BUTTON_CLASS}>
          {t('settings.about.reopenOnboarding')}
        </button>
      </SettingsField>
      <SettingsField labelKey="settings.about.logs" hint={t('settings.about.logsHint')}>
        <button type="button" onClick={() => openLogsFolder(t)} data-about="open-logs" className={BUTTON_CLASS}>
          {t('settings.about.openLogs')}
        </button>
      </SettingsField>
    </SettingsGroup>
  );
}

function openLogsFolder(t: ReturnType<typeof useT>): void {
  void window.mage.openLogsFolder().catch((err: unknown) => reportActionError(t('settings.about.openLogsFailed'), err, 'about-logs'));
}

// Un enlace que abre los avisos de terceros de esta versión en el navegador del sistema.
function LicensesGroup({ about, error }: { readonly about: AboutInfo | null; readonly error: string | null }): React.JSX.Element {
  const t = useT();
  const url = about?.licensesUrl ?? null;
  const open = (event: React.MouseEvent): void => {
    event.preventDefault();
    if (url !== null) void linkOpener.external(url).catch((err: unknown) => reportActionError(t('app.prBar.openLinkFailed'), err, 'about-licenses'));
  };
  return (
    <SettingsGroup labelKey="settings.about.thirdPartyTitle">
      <SettingsField labelKey="settings.about.packages" data={{ 'data-about-licenses': true }}>
        {url !== null && (
          <a href={url} onClick={open} className="flex items-center gap-[6px] text-ui-md text-mg-focus underline underline-offset-2 hover:opacity-80">
            {t('settings.about.licensesLink')}
            <Icon name="external" />
          </a>
        )}
      </SettingsField>
      {error !== null && (
        <div className="py-[10px]">
          <Note kind="err">{t('settings.about.loadError', { error })}</Note>
        </div>
      )}
    </SettingsGroup>
  );
}
