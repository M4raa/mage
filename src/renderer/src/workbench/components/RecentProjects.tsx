import { useEffect, useMemo, useState } from 'react';
import type { ChatProject } from '@shared/settings';
import { useWorkbenchStore } from '../workbenchStore';
import { keepExistingFolders, recentPlaces, splitNewChatPlaces, type RecentPlace } from '../recentProjects';
import { normalizeFolderKey, recentFolderProjects, type FolderProject } from '../sidebarModel';
import { existingDirs } from '../folderExistence';
import { isWindowsPlatform } from '../keybindings/platform';
import { shortenPath } from '../cwdChange';
import { useT } from '../../i18n/uiLanguage';

// Lugares que se comprueban (los que existen van a las tarjetas y a la columna de carpetas), cuántos salen como tarjeta
// «Recientes» y cuántas carpetas del historial de todas las cuentas se añaden detrás. Del historial se piden de más
// (`HISTORY_OVERFETCH` veces) para llenar la lista aunque falten algunas carpetas.
const RECENT_PLACES_LIMIT = 8;
const QUICK_CARDS_LIMIT = 3;
const RECENT_LIST_LIMIT = 10;
const HISTORY_OVERFETCH = 3;
const NO_MISSING: ReadonlySet<string> = new Set();

// El estado vacío de una conversación nueva: arriba, las tarjetas «Recientes» (los últimos lugares usados, proyectos o
// carpetas), y debajo dos columnas con su título y su scroll, sin repetir lo de arriba: PROYECTOS (los creados a mano;
// pulsar uno mete la conversación en él) y CARPETAS (las recientes; pulsar una fija la carpeta de trabajo de esa pestaña
// sin meterla en ningún proyecto). La confianza en la carpeta se pregunta al primer envío.

// Lo que la pantalla podría enseñar antes de saber qué carpetas existen: los lugares recientes, las carpetas del
// historial de todas las cuentas (sin las de ningún lugar reciente, tampoco las borradas) y los proyectos.
interface FolderCandidates {
  readonly recent: readonly RecentPlace[];
  readonly history: readonly FolderProject[];
  readonly projects: readonly ChatProject[];
}

// Lo que se pinta: carpetas sugeridas que existen y los proyectos cuya carpeta por defecto ya no está.
interface NewChatFolders {
  readonly recent: readonly RecentPlace[];
  readonly historyFolders: readonly FolderProject[];
  readonly missingProjectIds: ReadonlySet<string>;
}

function useFolderCandidates(): FolderCandidates {
  const history = useWorkbenchStore((s) => s.conversationHistory);
  const allHistory = useWorkbenchStore((s) => s.allConversationHistory);
  const projects = useWorkbenchStore((s) => s.settings.chatProjects);
  const scratchDir = useWorkbenchStore((s) => s.scratchDir);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  return useMemo(() => {
    const recent = recentPlaces({ history, projects, scratchRoot: scratchDir, scratchRoots, limit: RECENT_PLACES_LIMIT, caseInsensitive: isWindowsPlatform() });
    const recentKeys = new Set(recent.flatMap((place) => (place.kind === 'folder' ? [normalizeFolderKey(place.folder.cwd)] : [])));
    return { recent, history: recentFolderProjects(allHistory, scratchRoots, recentKeys, RECENT_LIST_LIMIT * HISTORY_OVERFETCH), projects };
  }, [history, allHistory, projects, scratchDir, scratchRoots]);
}

// Sin respuesta de main (`exists` null) no se sugiere ninguna carpeta: solo quedan los proyectos.
function checkedFolders(candidates: FolderCandidates, exists: ReadonlyMap<string, boolean> | null): NewChatFolders {
  if (exists === null) return { recent: candidates.recent.filter((place) => place.kind === 'project'), historyFolders: [], missingProjectIds: NO_MISSING };
  return {
    recent: candidates.recent.filter((place) => place.kind === 'project' || exists.get(place.folder.cwd) === true),
    historyFolders: keepExistingFolders(candidates.history, (folder) => folder.cwd, exists, RECENT_LIST_LIMIT),
    missingProjectIds: new Set(candidates.projects.flatMap((project) => (project.cwd !== null && exists.get(project.cwd) === false ? [project.id] : []))),
  };
}

function folderPathsOf(candidates: FolderCandidates): string[] {
  return [
    ...candidates.recent.flatMap((place) => (place.kind === 'folder' ? [place.folder.cwd] : [])),
    ...candidates.history.map((folder) => folder.cwd),
    ...candidates.projects.flatMap((project) => (project.cwd === null ? [] : [project.cwd])),
  ];
}

// Una sola comprobación a main de todas las carpetas que se van a pintar. Hasta que llega la respuesta es `null` y no se
// pinta ninguna carpeta, para no enseñar una tarjeta que va a desaparecer.
function useNewChatFolders(): NewChatFolders | null {
  const candidates = useFolderCandidates();
  const ensureScratchDir = useWorkbenchStore((s) => s.ensureScratchDir);
  const [checked, setChecked] = useState<NewChatFolders | null>(null);

  // Sin la raiz del scratch, sus carpetas temporales se colarian como "proyectos".
  useEffect(() => void ensureScratchDir(), [ensureScratchDir]);

  useEffect(() => {
    let cancelled = false;
    existingDirs(folderPathsOf(candidates), (paths) => window.mage.existsDirs(paths))
      .then((exists) => {
        if (!cancelled) setChecked(checkedFolders(candidates, exists));
      })
      .catch((err: unknown) => {
        console.warn('No se pudo comprobar si existen las carpetas de «Nuevo chat»; solo se enseñan los proyectos:', err);
        if (!cancelled) setChecked(checkedFolders(candidates, null));
      });
    return () => {
      cancelled = true;
    };
  }, [candidates]);

  return checked;
}

// La línea de detalle de la tarjeta de un proyecto: su carpeta, o «Carpeta no encontrada» si ya no existe (la ruta sigue
// en el `title`).
function projectCard(project: ChatProject, missing: boolean, t: ReturnType<typeof useT>): { readonly detail: string | null; readonly attributes: Readonly<Record<string, string>> } {
  if (missing) return { detail: t('history.recentProjects.folderMissing'), attributes: { 'data-folder-missing': 'true' } };
  return { detail: project.cwd === null ? null : shortenPath(project.cwd, 40), attributes: {} };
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
  const checked = useNewChatFolders();
  const recent = checked?.recent ?? null;
  const missing = checked?.missingProjectIds ?? NO_MISSING;
  const { cards, projects, folders: recentFolders } = useMemo(() => splitNewChatPlaces(recent ?? [], allProjects, QUICK_CARDS_LIMIT), [recent, allProjects]);
  // Las carpetas del historial de todas las cuentas, detrás, ya sin las de los lugares recientes y sin las borradas.
  const folders = checked?.historyFolders ?? [];
  return (
    <div data-recent-projects="true" className="@container flex w-[min(760px,92%)] flex-col gap-[16px]">
      {cards.length > 0 && <QuickCards places={cards} missing={missing} currentCwd={currentCwd} currentProjectId={currentProjectId} onPick={onPick} onPickProject={onPickProject} />}
      <div className="grid grid-cols-1 gap-[16px] text-left @[560px]:grid-cols-2">
        <Column kind="projects" title={t('history.recentProjects.projects')} emptyHint={allProjects.length === 0 ? t('history.recentProjects.noProjects') : null}>
          {projects.map((project) => {
            const card = projectCard(project, missing.has(project.id), t);
            return (
              <EntryCard
                key={project.id}
                attributes={{ 'data-new-chat-project': project.id, ...card.attributes }}
                name={project.name}
                detail={card.detail}
                title={project.cwd ?? project.name}
                selected={project.id === currentProjectId}
                onClick={() => onPickProject(project)}
              />
            );
          })}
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
function QuickCards({ places, missing, currentCwd, currentProjectId, onPick, onPickProject }: {
  readonly places: readonly RecentPlace[];
  readonly missing: ReadonlySet<string>;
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
            const card = projectCard(project, missing.has(project.id), t);
            return <EntryCard key={`p:${project.id}`} attributes={{ 'data-quick-card': `p:${project.id}`, ...card.attributes }} name={project.name} detail={card.detail} title={project.cwd ?? project.name} selected={project.id === currentProjectId} onClick={() => onPickProject(project)} />;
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
