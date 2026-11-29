import { useEffect, useState } from 'react';
import type { AboutInfo } from '@shared/ipc';
import { useT } from '../../../i18n/uiLanguage';
import { aboutNoticesText } from '../../aboutView';
import { describeError } from '../../describeError';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { BUTTON_CLASS, Note, SettingsField, SettingsGroup, SettingsPage } from './SettingsKit';

// «Acerca de Mage» (B.2/B.3 de la revisión de licencias de terceros). No es una pantalla de cortesía: es donde la app
// cumple lo que exigen las licencias de sus dependencias —conservar el aviso de copyright al redistribuir—, porque el
// bundle minificado los borra. El texto viene de `THIRD-PARTY-NOTICES.txt` (generado con `pnpm notices`, empaquetado
// dentro del asar) y los de Chromium se abren desde su propio fichero, que instala Electron junto al ejecutable.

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

// La versión, el motor y el asistente. La licencia de Mage, dicha en la propia app, va al pie: es lo primero que busca
// quien va a instalar algo que ejecuta comandos en su máquina.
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
      title={t('settings.about.group.thisCopy')}
      footer={
        <>
          {t('settings.about.license')} <code>LICENSE</code>.
        </>
      }
    >
      <SettingsField labelKey="settings.about.version">
        <span className="font-mono text-[11.5px] text-mg-body2">{about?.versions.app ?? ''}</span>
      </SettingsField>
      <SettingsField labelKey="settings.about.engine">
        {about !== null && (
          <span className="font-mono text-[11px] text-mg-ter">
            Electron {about.versions.electron} · Chromium {about.versions.chromium} · Node {about.versions.node}
          </span>
        )}
      </SettingsField>
      <SettingsField labelKey="settings.about.onboarding" hint={t('settings.about.onboardingHint')}>
        <button type="button" onClick={reopenOnboarding} data-about="reopen-onboarding" className={BUTTON_CLASS}>
          {t('settings.about.reopenOnboarding')}
        </button>
      </SettingsField>
    </SettingsGroup>
  );
}

// Los avisos de terceros están plegados: «Ver las licencias» despliega el mismo recuadro de siempre (`data-about="notices"`)
// y «Chromium» abre su fichero aparte, si lo hay.
function LicensesGroup({ about, error }: { readonly about: AboutInfo | null; readonly error: string | null }): React.JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  const chromiumPath = about?.chromiumLicensesPath ?? null;
  const hint = chromiumPath === null ? t('settings.about.thirdPartyText') : `${t('settings.about.thirdPartyText')} ${t('settings.about.chromiumSeparate')}`;
  return (
    <SettingsGroup title={t('settings.about.thirdPartyTitle')}>
      <SettingsField labelKey="settings.about.packages" hint={hint}>
        <div className="flex flex-wrap justify-end gap-[8px]">
          <button type="button" aria-expanded={open} aria-controls="about-notices" onClick={() => setOpen(!open)} className={BUTTON_CLASS}>
            {open ? t('settings.about.licensesHide') : t('settings.about.licensesShow')}
          </button>
          {chromiumPath !== null && (
            <button type="button" data-tip={t('settings.about.openChromiumLicenses')} onClick={() => void window.mage.openPath(chromiumPath)} className={`${BUTTON_CLASS} flex items-center gap-[6px]`}>
              <Icon name="external" />
              {t('settings.about.chromiumButton')}
            </button>
          )}
        </div>
      </SettingsField>
      {error !== null && (
        <div className="py-[10px]">
          <Note kind="err">{t('settings.about.noticesError', { error })}</Note>
        </div>
      )}
      {open && (
        <pre
          id="about-notices"
          data-about="notices"
          className="mt-[10px] max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-[7px] border border-mg-border-subtle bg-mg-code p-[10px] font-mono text-[10.5px] leading-[1.5] text-mg-sec"
        >
          {aboutNoticesText(about, error, t)}
        </pre>
      )}
    </SettingsGroup>
  );
}
