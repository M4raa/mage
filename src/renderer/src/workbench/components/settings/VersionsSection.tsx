import type { UpdateState } from '@shared/update';
import { useT, useUiLanguageStore } from '../../../i18n/uiLanguage';
import { changelogEntriesFor } from '../../releaseNotesContent';
import { canCheckForUpdates, updateStatusText, updateTone, type UpdateTone } from '../../updateStatus';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { BUTTON_CLASS, PRIMARY_BUTTON_CLASS, SettingsGroup, SettingsPage } from './SettingsKit';

// Versiones: el estado de la actualización y el historial entero del changelog. Cada versión abre la MISMA pestaña de
// novedades que sale sola al actualizar, ya en esa versión (no se despliega aquí: el changelog ya tiene su vista);
// Ajustes se cierra para dejarla a la vista.

const TONE_DOT_CLASS: Readonly<Record<UpdateTone, string>> = {
  ok: 'bg-mg-diff-add',
  warn: 'bg-mg-warn',
  err: 'bg-mg-danger',
  off: 'bg-mg-muted',
};

export function ReleaseNotesSection(): React.JSX.Element {
  return (
    <SettingsPage>
      <UpdateCheck />
      <VersionList />
    </SettingsPage>
  );
}

// La tarjeta de «Buscar actualizaciones»: consulta ya, aunque la automática sea reciente, y enseña cada estado. La
// versión lista se instala desde el mismo diálogo de siempre (UpdateReadyDialog).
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
    <div data-update-check="true" data-setting-label="settings.update.check" className="flex flex-wrap items-center gap-[12px] rounded-mg-card border border-mg-border-subtle bg-mg-hover px-[14px] py-[12px]">
      <UpdateStatusLine state={state} />
      {state.kind === 'ready' && (
        <button type="button" onClick={showReady} className={PRIMARY_BUTTON_CLASS}>
          {t('settings.update.viewAndRestart')}
        </button>
      )}
      <button type="button" onClick={checkForUpdates} disabled={!canCheckForUpdates(state)} className={`${BUTTON_CLASS} flex items-center gap-[6px] disabled:cursor-not-allowed disabled:opacity-50`}>
        <Icon name="refresh" />
        {t('settings.update.check')}
      </button>
    </div>
  );
}

function UpdateStatusLine({ state }: { readonly state: UpdateState }): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-1 items-start gap-[10px]">
      <span aria-hidden="true" className={`mt-[5px] h-[8px] w-[8px] shrink-0 rounded-full ${TONE_DOT_CLASS[updateTone(state)]}`} />
      <span role="status" className="min-w-0 text-[12px] leading-[1.5] text-mg-text [overflow-wrap:anywhere]">
        {updateStatusText(state)}
      </span>
    </div>
  );
}

function VersionList(): React.JSX.Element {
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const openReleaseNotes = useWorkbenchStore((s) => s.openReleaseNotes);
  const installed = useWorkbenchStore((s) => s.appVersion);
  const t = useT();
  const entries = changelogEntriesFor(useUiLanguageStore((s) => s.resolved.language));
  const open = (version: string): void => {
    closeSettings();
    openReleaseNotes(version);
  };
  return (
    <SettingsGroup labelKey="settings.releaseNotes.versionsAria">
      {entries.length === 0 && <p className="py-[12px] text-[11.5px] text-mg-ter">{t('settings.releaseNotes.empty')}</p>}
      <ul aria-label={t('settings.releaseNotes.versionsAria')}>
        {entries.map((entry) => (
          <li key={entry.version}>
            <button
              type="button"
              data-release-version={entry.version}
              onClick={() => open(entry.version)}
              className="flex w-full items-center gap-[10px] border-b border-mg-border-subtle px-[2px] py-[10px] text-left text-[11.5px] transition-colors duration-90 ease-out hover:bg-mg-hover"
            >
              <span className="font-mono text-[12px] font-semibold text-mg-text">{entry.version}</span>
              <span className="text-mg-ter">{entry.label}</span>
              {entry.version === installed && (
                <span className="rounded-full border border-mg-border-subtle px-[7px] text-[10px] leading-[16px] text-mg-body2">{t('settings.releaseNotes.installed')}</span>
              )}
              <span className="flex-1" />
              <Icon name="chevron" className="text-mg-muted" />
            </button>
          </li>
        ))}
      </ul>
    </SettingsGroup>
  );
}
