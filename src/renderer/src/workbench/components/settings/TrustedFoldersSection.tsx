import { useEffect, useMemo, useState } from 'react';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { isWindowsPlatform } from '../../keybindings/platform';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { RecordList, type RecordListSpec, type RecordRowView } from './RecordList';
import { describeError } from '../../describeError';
import { AREA_CLASS, BUTTON_CLASS, FormField, Note, SettingsPage } from './SettingsKit';
import { folderRowView, isTrustedFolderListed, parseHomeDir, visibleTrustedFolders } from './trustedFoldersModel';

// Carpetas autorizadas para lanzar un agente. Existe por una razón concreta: sin marcha atrás, una lista de confianza es
// una puerta de un solo sentido —se autoriza una carpeta al vuelo, en un diálogo, y ya no hay dónde deshacerlo—.
//
// Solo lista lo que se autorizó EN MAGE. Lo que el usuario aceptara en el diálogo del propio CLI también cuenta a la hora
// de no volver a preguntar, pero no se pinta aquí y menos se borra: ese fichero es del CLI, Mage no lo escribe. Las
// carpetas temporales de Mage tampoco salen: siguen siendo de confianza (main las admite por su raíz) pero no las elige
// el usuario.

interface FolderDraft {
  readonly path: string;
}

interface FolderDeps {
  readonly t: Translate;
  // TODAS las autorizadas (también las temporales): una repetida lo es aunque no se vea.
  readonly allFolders: readonly string[];
  readonly visible: readonly string[];
  readonly home: string | null;
  readonly caseInsensitive: boolean;
  readonly ready: boolean;
  readonly authorize: (folder: string) => Promise<void>;
  readonly revoke: (folder: string) => Promise<void>;
}

function folderRow(deps: FolderDeps, folder: string): RecordRowView {
  const view = folderRowView(folder, deps.home);
  const data = { 'data-trusted-folder': folder } as const;
  const lead = <Icon name="folder" className={view.risk !== null ? 'text-mg-warn-text' : 'text-mg-muted'} />;
  const note = { text: deps.t('settings.trustedFolders.homeRisk'), tone: 'warn' } as const;
  if (view.risk === 'home') return { title: deps.t('settings.trustedFolders.homeTitle'), lead, note, data };
  if (view.risk === 'root') return { title: folder, mono: true, lead, note, data };
  return { title: view.name, sub: view.parent === '' ? undefined : view.parent, subMono: true, lead, data };
}

// Una carpeta nueva solo entra por el selector nativo: así siempre existe y es un directorio (la ruta no se teclea).
function NewFolderField({ draft, setDraft }: { readonly draft: FolderDraft; readonly setDraft: (next: FolderDraft) => void }): React.JSX.Element {
  const t = useT();
  const choose = async (): Promise<void> => {
    const folder = await window.mage.pickDirectory();
    if (folder !== null) setDraft({ path: folder });
  };
  return (
    <FormField labelKey="settings.trustedFolders.field.folder">
      <div className="flex items-center gap-[8px]">
        <span data-trusted-folder-draft="true" title={draft.path} className={`${AREA_CLASS} min-w-0 flex-1 truncate ${draft.path === '' ? 'text-mg-muted' : ''}`}>
          {draft.path === '' ? t('settings.trustedFolders.pathPlaceholder') : draft.path}
        </span>
        <button type="button" data-trusted-folder-pick="true" onClick={() => void choose()} className={BUTTON_CLASS}>
          {t('settings.trustedFolders.pick')}
        </button>
      </div>
    </FormField>
  );
}

function folderForm(t: Translate, { item, draft, setDraft }: { readonly item: string | null; readonly draft: FolderDraft; readonly setDraft: (next: FolderDraft) => void }): React.ReactNode {
  if (item === null) return <NewFolderField draft={draft} setDraft={setDraft} />;
  return (
    <FormField labelKey="settings.trustedFolders.field.path" hint={t('settings.trustedFolders.revokeNote')}>
      <code data-trusted-folder-path="true" className="break-all font-mono text-[11.5px] text-mg-body">{item}</code>
    </FormField>
  );
}

function draftIssue(deps: FolderDeps, draft: FolderDraft): string | null {
  if (draft.path === '') return deps.t('settings.trustedFolders.choose');
  if (isTrustedFolderListed(deps.allFolders, draft.path, deps.caseInsensitive)) return deps.t('settings.trustedFolders.alreadyTrusted', { folder: draft.path });
  return null;
}

function trustedFoldersSpec(deps: FolderDeps): RecordListSpec<string, FolderDraft> {
  const { t } = deps;
  return {
    listKey: 'trusted-folders',
    items: deps.visible,
    idOf: (folder) => folder,
    row: (folder) => folderRow(deps, folder),
    toDraft: (folder) => ({ path: folder ?? '' }),
    renderForm: (context) => folderForm(t, context),
    validate: (draft) => draftIssue(deps, draft),
    // Sin `save`: un registro existente no se edita, se retira o se deja. Solo el alta guarda.
    create: async (draft) => {
      await deps.authorize(draft.path);
      return draft.path;
    },
    remove: (folder) => deps.revoke(folder),
    removeLabel: t('settings.trustedFolders.revoke'),
    removeText: (folder) => t('settings.trustedFolders.revokeText', { folder }),
    undo: { message: () => t('settings.trustedFolders.revoked'), restore: (folder) => deps.authorize(folder) },
    addLabel: t('settings.trustedFolders.addLabel'),
    addLabelKey: 'settings.trustedFolders.addLabel',
    createLabel: t('settings.trustedFolders.create'),
    empty: { title: t('settings.trustedFolders.empty') },
    state: deps.ready ? 'ready' : 'loading',
  };
}

// La carpeta de usuario REAL, de main (no el padre de una cuenta de Claude). Hasta que llega, sin marca; un fallo se dice.
function useHomeDir(): { readonly home: string | null; readonly homeError: string | null } {
  const [home, setHome] = useState<string | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    window.mage
      .homeDir()
      .then((raw) => alive && setHome(parseHomeDir(raw)))
      .catch((err: unknown) => alive && setHomeError(describeError(err)));
    return () => void (alive = false);
  }, []);
  return { home, homeError };
}

export function TrustedFoldersSection(): React.JSX.Element {
  const t = useT();
  const folders = useWorkbenchStore((s) => s.settings.trustedFolders);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const scratchDir = useWorkbenchStore((s) => s.scratchDir);
  const ensureScratchDir = useWorkbenchStore((s) => s.ensureScratchDir);
  // Autorizar desde aquí es EXACTAMENTE lo mismo que decir «sí» en el diálogo de confianza: se reutiliza esa acción (guarda
  // la carpeta y persiste los ajustes sin debounce) en vez de duplicar el guardado.
  const answerTrustRequest = useWorkbenchStore((s) => s.answerTrustRequest);
  const revokeTrustedFolder = useWorkbenchStore((s) => s.revokeTrustedFolder);
  // Sin saber cuáles son las carpetas temporales saldrían todas un instante y luego se esconderían: se espera a conocerlas.
  const [settled, setSettled] = useState(scratchDir !== null);
  useEffect(() => void ensureScratchDir().then(() => setSettled(true)), [ensureScratchDir]);
  const caseInsensitive = isWindowsPlatform();
  const visible = useMemo(() => visibleTrustedFolders(folders, scratchRoots, caseInsensitive), [folders, scratchRoots, caseInsensitive]);
  const { home, homeError } = useHomeDir();
  const spec = trustedFoldersSpec({
    t,
    allFolders: folders,
    visible,
    home,
    caseInsensitive,
    ready: settled,
    authorize: (folder) => answerTrustRequest(folder, true),
    revoke: revokeTrustedFolder,
  });
  return (
    <SettingsPage wide>
      {homeError !== null && <Note kind="err">{homeError}</Note>}
      <RecordList spec={spec} />
      <p className="text-[11px] leading-[1.5] text-mg-ter">
        {t('settings.trustedFolders.cliNote')} {t('settings.trustedFolders.scratchNote')}
      </p>
    </SettingsPage>
  );
}
