import type { LibraryActionResult, LibraryEngine, LibraryEntryView, LibraryInstallView } from '@shared/ipc';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { blockKey, platformKey, resultKey, shortCommit } from './libraryModel';

// Piezas de la ficha de una entrada del catálogo de Mage (procedencia, compatibilidad y estado) y el aviso del
// resultado de una acción. Las pinta el detalle de «Añadir desde el catálogo» (CatalogList).

const LIST_SEPARATOR = ', ';
const REPO_MARK = '';
const ENGINE_NAMES: Readonly<Record<LibraryEngine, string>> = { claude: 'Claude', codex: 'Codex' };

export type Notice = { readonly kind: 'result'; readonly result: LibraryActionResult } | { readonly kind: 'error'; readonly text: string };

export function NoticeBand({ notice }: { readonly notice: Notice }): React.JSX.Element {
  const t = useT();
  if (notice.kind === 'error') {
    return (
      <div role="status" data-library-notice="error" className="rounded-mg-ctl border border-mg-border-subtle p-[7px_10px] text-[10.5px] text-mg-danger">
        {notice.text}
      </div>
    );
  }
  const { result } = notice;
  const items = 'items' in result ? result.items.join(LIST_SEPARATOR) : '';
  const detail = 'detail' in result ? result.detail : '';
  return (
    <div role="status" data-library-notice={result.status} className="rounded-mg-ctl border border-mg-border-subtle p-[7px_10px] text-[10.5px] text-mg-body2">
      {t(resultKey(result), { items, detail })}
    </div>
  );
}

function ExternalLink({ url, children }: { readonly url: string; readonly children: React.ReactNode }): React.JSX.Element {
  const open = (e: React.MouseEvent): void => {
    e.preventDefault();
    void window.mage.openExternal(url);
  };
  return (
    <a href={url} onClick={open} className="text-mg-focus underline">
      {children}
    </a>
  );
}

export function CardSource({ entry }: { readonly entry: LibraryEntryView }): React.JSX.Element {
  const t = useT();
  const { provenance, license } = entry;
  const commit = shortCommit(provenance.commit);
  // El repositorio es un enlace dentro de la frase traducida: se parte por un marcador que el texto no contiene.
  const [before, after] = t('library.provenance', { repo: REPO_MARK, ref: provenance.ref, date: provenance.retrievedAt }).split(REPO_MARK);
  return (
    <div className="flex flex-wrap gap-x-[8px]">
      <span>
        {before}
        <ExternalLink url={provenance.repo}>{provenance.repo}</ExternalLink>
        {after}
      </span>
      {commit !== null && <span>{t('library.provenanceCommit', { commit })}</span>}
      <ExternalLink url={license.url}>{t('library.license', { spdx: license.spdx })}</ExternalLink>
      <span>{entry.distribution === 'copied' ? t('library.distribution.copied') : t('library.distribution.linked')}</span>
    </div>
  );
}

export function CardCompatibility({ entry }: { readonly entry: LibraryEntryView }): React.JSX.Element {
  const t = useT();
  const platforms = entry.platforms.map((platform) => platformLabel(t, platform));
  return (
    <>
      <div>{t('library.platforms', { list: platforms.join(LIST_SEPARATOR) })}</div>
      <div>
        {t('library.scope.account')}
        {entry.scopes.includes('project') && ` · ${t('library.scope.projectLater')}`}
      </div>
      {entry.engines.map((engine) => (
        <EngineLine key={engine} entry={entry} engine={engine} t={t} />
      ))}
      {entry.runsCode && (
        <div data-library-runs-code className="text-mg-warn-text">
          {t('library.runsCode')}
        </div>
      )}
      <SecretsLine entry={entry} t={t} />
      {entry.missingCommands.map((command) => (
        <div key={command} className="text-mg-warn-text">
          {t('library.missingCommand', { command })}
        </div>
      ))}
    </>
  );
}

function platformLabel(t: Translate, platform: string): string {
  const key = platformKey(platform);
  return key === null ? platform : t(key);
}

function EngineLine({ entry, engine, t }: { readonly entry: LibraryEntryView; readonly engine: LibraryEngine; readonly t: Translate }): React.JSX.Element {
  const block = entry.blocks[engine];
  const name = ENGINE_NAMES[engine];
  return (
    <div data-library-engine={engine} data-library-block={block ?? ''}>
      {block === null ? t('library.engineOk', { engine: name }) : `${t('library.engineBlocked', { engine: name })} — ${t(blockKey(block))}`}
    </div>
  );
}

// Clave que pide la entrada: si algún motor la bloquea por ella, aún no se instala; si no, se instala y la clave va a la bóveda.
function SecretsLine({ entry, t }: { readonly entry: LibraryEntryView; readonly t: Translate }): React.JSX.Element | null {
  if (entry.requiresSecrets.length === 0) return null;
  const names = entry.requiresSecrets.join(LIST_SEPARATOR);
  const blocked = entry.engines.some((engine) => entry.blocks[engine] === 'needsSecrets');
  return blocked
    ? <div className="text-mg-warn-text">{t('library.needsSecrets', { names })}</div>
    : <div data-library-needs-key className="text-mg-muted">{t('library.needsKey', { names })}</div>;
}

export function CardStatus({ entry, install }: { readonly entry: LibraryEntryView; readonly install: LibraryInstallView | null }): React.JSX.Element | null {
  const t = useT();
  if (install === null) return null;
  const version = install.version;
  return (
    <div>
      {install.enabled ? t('library.status.installed', { version }) : t('library.status.disabled', { version })}
      {install.updateAvailable && ` · ${t('library.status.updateAvailable', { version: entry.version })}`}
      {install.keyed && (
        <span data-library-keyed className="ml-[6px] rounded-[4px] border border-mg-border-subtle px-[5px] text-[9.5px]">
          {t('library.keyed.badge')}
        </span>
      )}
    </div>
  );
}
