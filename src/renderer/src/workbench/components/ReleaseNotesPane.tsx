import { useWorkbenchStore } from '../workbenchStore';
import { pickReleaseNotesEntry, RELEASE_NOTES_TAB_ID } from '../releaseNotes';
import { changelogEntriesFor } from '../releaseNotesContent';
import { Markdown } from './Markdown';
import { useT, useUiLanguageStore } from '../../i18n/uiLanguage';

// Panel de la pseudo-pestaña de novedades: ocupa el sitio de un `ChatPane`, pero sin prompt (no es una
// conversacion). A la izquierda, todas las versiones del changelog; a la derecha, las notas de la elegida,
// que al abrirse es la instalada. Va en diferido desde App.tsx: el changelog no viaja en el arranque.
export function ReleaseNotesPane({ focused, split }: { readonly focused: boolean; readonly split: boolean }): React.JSX.Element {
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const openReleaseNotes = useWorkbenchStore((s) => s.openReleaseNotes);
  const requested = useWorkbenchStore((s) => s.releaseNotesVersion);
  const installed = useWorkbenchStore((s) => s.appVersion);
  const t = useT();
  const entries = changelogEntriesFor(useUiLanguageStore((s) => s.resolved.language));
  const entry = pickReleaseNotesEntry(entries, requested, installed);
  // Mismo contrato que `ChatPane`: interactuar con el panel lo enfoca, y el panel enfocado es `activeTabId`.
  const take = (): void => {
    if (!focused) setActiveTab(RELEASE_NOTES_TAB_ID);
  };

  return (
    <div
      data-release-notes
      onMouseDownCapture={take}
      onFocusCapture={take}
      className={`relative flex min-h-0 min-w-0 flex-1 bg-mg-window ${
        split ? (focused ? 'outline outline-1 -outline-offset-1 outline-mg-border-emph' : 'opacity-80') : ''
      }`}
    >
      <nav aria-label={t('settings.releaseNotes.versionsAria')} className="flex w-[168px] shrink-0 flex-col gap-[1px] overflow-y-auto border-r border-mg-border p-[12px]">
        <div className="mb-[6px] px-[10px] text-ui-2xs font-medium text-mg-ter">{t('settings.releaseNotes.versionsHeading')}</div>
        {entries.map((candidate) => {
          const current = candidate.version === entry?.version;
          return (
            <button
              key={candidate.version}
              aria-current={current ? 'page' : undefined}
              onClick={() => openReleaseNotes(candidate.version)}
              className={`flex items-baseline justify-between gap-[6px] rounded-mg-ctl px-[10px] py-[6px] text-left text-ui-lg transition-colors duration-90 ease-out ${
                current ? 'bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'text-mg-body2 hover:bg-mg-hover'
              }`}
            >
              <span className="font-mono">{candidate.version}</span>
              {candidate.version === installed && <span className="text-ui-2xs text-mg-ter">{t('settings.releaseNotes.installed')}</span>}
            </button>
          );
        })}
      </nav>
      {/* `key` por version: cambiar de version remonta el articulo y su scroll vuelve arriba. */}
      <article key={entry?.version ?? ''} aria-labelledby="release-notes-title" className="min-w-0 flex-1 overflow-y-auto p-[20px_28px]">
        {entry === null ? (
          <p className="text-ui-base text-mg-sec">{t('settings.releaseNotes.empty')}</p>
        ) : (
          <div className="mx-auto max-w-[var(--mg-reading-max)]">
            <h2 id="release-notes-title" className="text-ui-title font-semibold text-mg-text">
              Mage {entry.version}
            </h2>
            {entry.label.length > 0 && <div className="mt-[2px] text-ui-md text-mg-ter">{entry.label}</div>}
            <div className="mt-[14px] text-ui-xl leading-[1.6] text-mg-body">
              <Markdown text={entry.body} />
            </div>
          </div>
        )}
      </article>
    </div>
  );
}
