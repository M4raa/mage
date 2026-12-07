import { useT } from '../../i18n/uiLanguage';
import { useWorkbenchStore } from '../workbenchStore';
import { MageMark } from './MageMark';
import { AccountSwitcher } from './AccountSwitcher';
import { Icon } from './Icon';
import { buildBugReportUrl, buildIdeaUrl } from '../bugReport';
import { reportActionError } from '../notificationStore';
import { NotificationBell } from './NotificationCenter';
import { countBackgroundWork } from '../backgroundWork';
import { shortcutText } from '../keybindings/resolver';
import { revealSidebarPanel } from '../sidebarFocus';
import { EMPTY_SIDEBAR_FILTER } from '../sidebarModel';

// Ancho que reserva Windows para sus tres botones de sistema (minimizar/maximizar/cerrar) en la franja
// de `titleBarOverlay`. Se deja libre a la derecha: cualquier cosa pintada debajo seria inalcanzable.
const WINDOWS_CONTROLS_WIDTH_PX = 138;
// macOS dibuja sus semaforos a la IZQUIERDA y tampoco admite overlay: alli el hueco va al otro lado.
const MAC_TRAFFIC_LIGHTS_WIDTH_PX = 78;

const isMac = navigator.platform.toLowerCase().includes('mac');

// Cabecera propia de la ventana: HTML normal, así que hereda los tokens del tema (también los importados de
// Open VSX). Los tres botones de sistema no son DOM: los pinta el SO (franja `titleBarOverlay`), recoloreada en
// caliente desde theme.ts; por eso aquí se reserva su ancho a la derecha. No hay barra de menús: el menú nativo de
// main (en macOS, el que da Cmd+Q y los roles de copiar y pegar) y los atajos globales cubren lo que hacía.
export function TitleBar(): React.JSX.Element {
  const t = useT();
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  const avatarsOnTop = useWorkbenchStore((s) => s.settings.accountAvatarsPlacement === 'top');
  const overrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const settingsKeys = shortcutText('app.openSettings', overrides, isMac) ?? '';

  return (
    <div
      // Ancla del harness: la cabecera propia es contra lo que se mide el hueco superior de las hojas
      // (un `header` a secas casaba con la cabecera del panel de conversaciones).
      data-titlebar=""
      // `app-region: drag` hace arrastrable la cabecera (como la nativa que sustituye); cada control
      // interactivo la desactiva con `no-drag`, si no el clic se lo comeria el arrastre de ventana.
      style={{
        height: TITLE_BAR_HEIGHT_PX,
        WebkitAppRegion: 'drag',
        paddingLeft: isMac ? MAC_TRAFFIC_LIGHTS_WIDTH_PX : 10,
        paddingRight: isMac ? 10 : WINDOWS_CONTROLS_WIDTH_PX,
      } as React.CSSProperties}
      className="flex shrink-0 items-center gap-[10px] border-b border-mg-border bg-mg-rail text-ui-md text-mg-sec"
    >
      {/* El logo es también el acceso a los ajustes (la otra puerta son el menú y Ctrl+,): por eso es un botón,
          con su nombre accesible y su atajo en el tooltip. */}
      <button
        onClick={() => openSettings()}
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        data-tip={t('app.titleBar.settingsTip', { keys: settingsKeys })}
        // El nombre lleva «Mage» a propósito: es el único sitio de la ventana donde aparece el nombre de la app
        // (lo cazó la comprobación de GUI).
        aria-label={t('app.titleBar.settingsLabel')}
        className="flex shrink-0 items-center rounded-[5px] p-[3px] text-mg-sec transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body"
      >
        <MageMark size={18} />
      </button>
      {window.mage.isDevelopment && <span>Mage (dev)</span>}
      {avatarsOnTop && <AccountSwitcher orientation="horizontal" />}
      <div className="flex-1" />
      <BackgroundCount />
      <NotificationBell />
      <IdeaButton />
      <BugReportButton />
    </div>
  );
}

// «N en segundo plano»: conversaciones sin pestaña que siguen trabajando o esperan una acción tuya. Pulsarlo abre el
// lateral y activa «Abiertas» (las de segundo plano cuentan como abiertas).
function BackgroundCount(): React.JSX.Element | null {
  const t = useT();
  const count = useWorkbenchStore((s) => countBackgroundWork(s.backgroundSessions));
  const setSidebarFilter = useWorkbenchStore((s) => s.setSidebarFilter);
  if (count === 0) return null;
  const reveal = (): void => {
    revealSidebarPanel();
    setSidebarFilter({ ...EMPTY_SIDEBAR_FILTER, scope: 'open' });
  };
  return (
    <button
      onClick={reveal}
      data-background-count={count}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className="flex shrink-0 items-center gap-[6px] rounded-[5px] px-[6px] py-[3px] text-ui-md text-mg-sec transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body"
    >
      <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full border-[1.5px] border-mg-sec" />
      {t('app.titleBar.background', { count })}
    </button>
  );
}

// Los dos botones que llevan a GitHub (idea y fallo), pegados a la izquierda de los botones del SO. No pueden ir
// entre ellos: esa franja la pinta Windows y aquí solo se reserva su ancho (WINDOWS_CONTROLS_WIDTH_PX). El estilo
// se comparte: son dos controles pegados que deben verse idénticos.
function TitleBarIssueButton({
  icon,
  tip,
  label,
  onClick,
}: {
  readonly icon: 'bug' | 'sparkles';
  readonly tip: string;
  readonly label: string;
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      data-tip={tip}
      // Dice que ABRE EL NAVEGADOR: el control se va de la app, y eso se anuncia antes de pulsarlo.
      aria-label={label}
      className="flex shrink-0 items-center rounded-[5px] p-[3px] text-mg-sec transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body"
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

// A diferencia del informe de fallo, la idea no pide la versión: `idea.yml` no tiene ese campo y se ahorra el
// viaje por IPC (ver `buildIdeaUrl`).
function IdeaButton(): React.JSX.Element {
  const t = useT();
  return (
    <TitleBarIssueButton
      icon="sparkles"
      tip={t('app.titleBar.ideaTip')}
      label={t('app.titleBar.ideaLabel')}
      onClick={() => {
        window.mage
          .openExternal(buildIdeaUrl())
          .catch((err: unknown) => reportActionError(t('app.titleBar.ideaError'), err, 'titlebar'));
      }}
    />
  );
}

// La versión se pide al pulsar y no al montar: solo hace falta cuando se abre el informe.
function BugReportButton(): React.JSX.Element {
  const t = useT();
  const openReport = (): void => {
    void window.mage
      .getAbout()
      // Que «Acerca de» falle NO impide informar: se abre el formulario sin la version, que es un
      // campo que la persona puede rellenar a mano, y el fallo se avisa por consola.
      .catch((err: unknown) => {
        console.warn('No se pudo leer la versión para el informe de fallo:', err);
        return null;
      })
      .then((about) =>
        window.mage.openExternal(
          buildBugReportUrl({ appVersion: about?.versions.app ?? null, platform: navigator.platform }),
        ),
      )
      .catch((err: unknown) => reportActionError(t('app.titleBar.bugError'), err, 'titlebar'));
  };

  return (
    <TitleBarIssueButton
      icon="bug"
      tip={t('app.titleBar.bugTip')}
      label={t('app.titleBar.bugLabel')}
      onClick={openReport}
    />
  );
}

// Debe coincidir con TITLE_BAR_HEIGHT_PX de main/index.ts (el alto que se le pide a la franja de
// botones del SO): si difieren, los botones quedan escalonados respecto a esta cabecera.
const TITLE_BAR_HEIGHT_PX = 32;
