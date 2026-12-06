import { useEffect, useMemo, useState } from 'react';
import type { ChatProject } from '@shared/settings';
import { useWorkbenchStore } from '../workbenchStore';
import { recentPlaces, splitNewChatPlaces, type RecentPlace } from '../recentProjects';
import { normalizeFolderKey, recentFolderProjects } from '../sidebarModel';
import { isWindowsPlatform } from '../keybindings/platform';
import { shortenPath } from '../cwdChange';
import { useT } from '../../i18n/uiLanguage';

// Lugares que se comprueban (los que existen van a las tarjetas y a la columna de carpetas), cuántos salen como tarjeta
// «Recientes» y cuántas carpetas del historial de todas las cuentas se añaden detrás.
const RECENT_PLACES_LIMIT = 8;
const QUICK_CARDS_LIMIT = 3;
const RECENT_LIST_LIMIT = 10;

// El estado vacío de una conversación nueva: arriba, las tarjetas «Recientes» (los últimos lugares usados, proyectos o
// carpetas), y debajo dos columnas con su título y su scroll, sin repetir lo de arriba: PROYECTOS (los creados a mano;
// pulsar uno mete la conversación en él) y CARPETAS (las recientes; pulsar una fija la carpeta de trabajo de esa pestaña
// sin meterla en ningún proyecto). La confianza en la carpeta se pregunta al primer envío.

// Lugares recientes cuyas carpetas siguen existiendo en disco (un proyecto vale siempre). Las carpetas borradas se
// filtran con una sola consulta a main (`existsDirs`); hasta que llega la respuesta es `null` y no se pinta nada, para no
// enseñar una tarjeta que va a desaparecer.
function useExistingRecentPlaces(): readonly RecentPlace[] | null {
  const history = useWorkbenchStore((s) => s.conversationHistory);
  const projects = useWorkbenchStore((s) => s.settings.chatProjects);
  const scratchDir = useWorkbenchStore((s) => s.scratchDir);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const ensureScratchDir = useWorkbenchStore((s) => s.ensureScratchDir);
  const candidates = useMemo(
    () => recentPlaces({ history, projects, scratchRoot: scratchDir, scratchRoots, limit: RECENT_PLACES_LIMIT, caseInsensitive: isWindowsPlatform() }),
    [history, projects, scratchDir, scratchRoots],
  );
  const [existing, setExisting] = useState<readonly RecentPlace[] | null>(null);

  // Sin la raiz del scratch, sus carpetas temporales se colarian como "proyectos".
  useEffect(() => void ensureScratchDir(), [ensureScratchDir]);

  useEffect(() => {
    let cancelled = false;
    const folders = candidates.flatMap((place) => (place.kind === 'folder' ? [place.folder.cwd] : []));
    if (folders.length === 0) {
      setExisting(candidates);
      return;
    }
    void window.mage
      .existsDirs(folders)
      .then((exists) => {
        if (cancelled) return;
        const gone = new Set(folders.filter((_, index) => exists[index] !== true));
        setExisting(candidates.filter((place) => place.kind === 'project' || !gone.has(place.folder.cwd)));
      })
      .catch((err: unknown) => console.warn('No se pudo comprobar si existen los proyectos recientes:', err));
    return () => {
      cancelled = true;
    };
  }, [candidates]);

  return existing;
}

interface RecentProjectsProps {
  readonly currentCwd: string;
  // Proyecto al que ya pertenece la conversación, si alguno.
  readonly currentProjectId?: string | undefined;
  readonly onPick: (cwd: string) => void;
  readonly onPickProject: (project: ChatProject) => void;
}

export function RecentProjects({ currentCwd, currentProjectId, onPick, onPickProject }: RecentProjectsProps): React.JSX.Element {
  const t = useT();
  const allProjects = useWorkbenchStore((s) => s.settings.chatProjects);
  const recent = useExistingRecentPlaces();
  const allHistory = useWorkbenchStore((s) => s.allConversationHistory);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const { cards, projects, folders: recentFolders } = useMemo(() => splitNewChatPlaces(recent ?? [], allProjects, QUICK_CARDS_LIMIT), [recent, allProjects]);
  // Las carpetas del historial de todas las cuentas, detrás, sin repetir ninguna carpeta reciente (arriba o en la columna).
  const folders = useMemo(() => {
    const shown = new Set((recent ?? []).flatMap((place) => (place.kind === 'folder' ? [normalizeFolderKey(place.folder.cwd)] : [])));
    return recentFolderProjects(allHistory, scratchRoots, shown, RECENT_LIST_LIMIT);
  }, [allHistory, scratchRoots, recent]);
  return (
    <div data-recent-projects="true" className="@container flex w-[min(760px,92%)] flex-col gap-[16px]">
      {cards.length > 0 && <QuickCards places={cards} currentCwd={currentCwd} currentProjectId={currentProjectId} onPick={onPick} onPickProject={onPickProject} />}
      <div className="grid grid-cols-1 gap-[16px] text-left @[560px]:grid-cols-2">
        <Column kind="projects" title={t('history.recentProjects.projects')} emptyHint={allProjects.length === 0 ? t('history.recentProjects.noProjects') : null}>
          {projects.map((project) => (
            <EntryCard
              key={project.id}
              attributes={{ 'data-new-chat-project': project.id }}
              name={project.name}
              detail={project.cwd === null ? null : shortenPath(project.cwd, 40)}
              title={project.cwd ?? project.name}
              selected={project.id === currentProjectId}
              onClick={() => onPickProject(project)}
            />
          ))}
        </Column>
        <Column kind="folders" title={t('history.recentProjects.folders')} emptyHint={recent !== null && recent.every((place) => place.kind === 'project') && folders.length === 0 ? t('history.recentProjects.noFolders') : null}>
          {recentFolders.map((folder) => (
            <EntryCard key={folder.cwd} attributes={{ 'data-recent-project': folder.cwd }} name={folder.name} detail={shortenPath(folder.cwd, 40)} title={folder.cwd} selected={folder.cwd === currentCwd} onClick={() => onPick(folder.cwd)} />
          ))}
          {folders.map((folder) => (
            <EntryCard key={folder.cwd} attributes={{ 'data-recent-folder': folder.cwd }} name={folder.name} detail={shortenPath(folder.cwd, 40)} title={folder.cwd} selected={folder.cwd === currentCwd} onClick={() => onPick(folder.cwd)} />
          ))}
        </Column>
      </div>
    </div>
  );
}

// «Recientes», encima de las columnas: los últimos lugares usados en una fila. Una carpeta lleva también
// `data-recent-project`, el atributo de toda carpeta reciente que se sabe que existe.
function QuickCards({ places, currentCwd, currentProjectId, onPick, onPickProject }: {
  readonly places: readonly RecentPlace[];
  readonly currentCwd: string;
  readonly currentProjectId: string | undefined;
  readonly onPick: (cwd: string) => void;
  readonly onPickProject: (project: ChatProject) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <section data-quick-cards="true" className="flex flex-col gap-[8px] text-left">
      <div data-quick-cards-title="true" className="text-ui-2xs font-medium text-mg-ter">{t('history.recentProjects.title')}</div>
      <div data-quick-cards-grid="true" className="grid grid-cols-3 gap-[8px]">
        {places.map((place) => {
          if (place.kind === 'project') {
            const { project } = place;
            const detail = project.cwd === null ? null : shortenPath(project.cwd, 40);
            return <EntryCard key={`p:${project.id}`} attributes={{ 'data-quick-card': `p:${project.id}` }} name={project.name} detail={detail} title={project.cwd ?? project.name} selected={project.id === currentProjectId} onClick={() => onPickProject(project)} />;
          }
          const { cwd, name } = place.folder;
          return <EntryCard key={cwd} attributes={{ 'data-quick-card': cwd, 'data-recent-project': cwd }} name={name} detail={shortenPath(cwd, 40)} title={cwd} selected={cwd === currentCwd} onClick={() => onPick(cwd)} />;
        })}
      </div>
    </section>
  );
}

// Una columna: su título fijo y, debajo, sus tarjetas con scroll propio (si no, alargarían la pantalla de nuevo chat).
function Column({ kind, title, emptyHint, children }: {
  readonly kind: 'projects' | 'folders';
  readonly title: string;
  readonly emptyHint: string | null;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section data-recent-column={kind} className="flex min-w-0 flex-col gap-[8px]">
      <div data-recent-title="true" className="text-ui-2xs font-medium text-mg-ter">{title}</div>
      <div data-recent-scroll="true" className="flex max-h-[260px] flex-col gap-[6px] overflow-y-auto">
        {emptyHint === null ? children : <div data-volatile-text="true" className="p-[8px_2px] text-ui-md text-mg-muted">{emptyHint}</div>}
      </div>
    </section>
  );
}

function EntryCard({ attributes, name, detail, title, selected, onClick }: {
  // El atributo `data-*` que identifica la tarjeta (el proyecto, la carpeta que se sabe que existe o la del historial).
  readonly attributes: Readonly<Record<string, string>>;
  readonly name: string;
  readonly detail: string | null;
  readonly title: string;
  readonly selected: boolean;
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      title={title}
      {...attributes}
      className={`flex min-w-0 flex-none flex-col items-start gap-[2px] rounded-mg-card border p-[8px_10px] text-left transition-colors duration-90 ease-out hover:border-mg-focus hover:bg-mg-hover ${
        selected ? 'border-mg-focus bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'border-mg-border-emph'
      }`}
    >
      <span className={`w-full truncate text-ui-base font-semibold ${selected ? 'text-mg-sel-ink' : 'text-mg-text'}`}>{name}</span>
      {detail !== null && <span className="w-full truncate font-mono text-ui-xs text-mg-muted">{detail}</span>}
    </button>
  );
}
