import { useEffect, useMemo, useState } from 'react';
import type { ChatProject } from '@shared/settings';
import { useWorkbenchStore } from '../workbenchStore';
import { recentProjects, type RecentProject } from '../recentProjects';
import { normalizeFolderKey, recentFolderProjects } from '../sidebarModel';
import { isWindowsPlatform } from '../keybindings/platform';
import { shortenPath } from '../cwdChange';
import { useT } from '../../i18n/uiLanguage';

// Carpetas que se ofrecen: las que se comprueba que existen y, detrás, las del historial de todas las cuentas.
const RECENT_CARDS_LIMIT = 8;
const RECENT_LIST_LIMIT = 10;

// El estado vacío de una conversación nueva: arriba, las tarjetas de acceso rápido a las carpetas recientes, y debajo dos
// columnas con su título y su scroll: PROYECTOS (los creados a mano;
// pulsar uno mete la conversación en él) y CARPETAS (las recientes; pulsar una fija la carpeta de trabajo de esa pestaña
// sin meterla en ningún proyecto). La confianza en la carpeta se pregunta al primer envío.

// Recientes que siguen existiendo en disco. Las carpetas borradas se filtran con una sola consulta a
// main (`existsDirs`); hasta que llega la respuesta es `null` y no se pinta nada, para no enseñar una tarjeta que
// va a desaparecer.
function useExistingRecentProjects(): readonly RecentProject[] | null {
  const history = useWorkbenchStore((s) => s.conversationHistory);
  const scratchDir = useWorkbenchStore((s) => s.scratchDir);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const ensureScratchDir = useWorkbenchStore((s) => s.ensureScratchDir);
  const candidates = useMemo(
    () => recentProjects({ history, scratchRoot: scratchDir, scratchRoots, limit: RECENT_CARDS_LIMIT, caseInsensitive: isWindowsPlatform() }),
    [history, scratchDir, scratchRoots],
  );
  const [existing, setExisting] = useState<readonly RecentProject[] | null>(null);

  // Sin la raiz del scratch, sus carpetas temporales se colarian como "proyectos".
  useEffect(() => void ensureScratchDir(), [ensureScratchDir]);

  useEffect(() => {
    let cancelled = false;
    if (candidates.length === 0) {
      setExisting([]);
      return;
    }
    void window.mage
      .existsDirs(candidates.map((p) => p.cwd))
      .then((exists) => {
        if (!cancelled) setExisting(candidates.filter((_, index) => exists[index] === true));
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
  const projects = useWorkbenchStore((s) => s.settings.chatProjects);
  const recent = useExistingRecentProjects();
  const allHistory = useWorkbenchStore((s) => s.allConversationHistory);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const folders = useMemo(
    () => recentFolderProjects(allHistory, scratchRoots, new Set((recent ?? []).map((p) => normalizeFolderKey(p.cwd))), RECENT_LIST_LIMIT),
    [allHistory, scratchRoots, recent],
  );
  return (
    <div data-recent-projects="true" className="@container flex w-[min(760px,92%)] flex-col gap-[16px]">
      {recent !== null && recent.length > 0 && <QuickCards folders={recent} currentCwd={currentCwd} onPick={onPick} />}
      <div className="grid grid-cols-1 gap-[16px] text-left @[560px]:grid-cols-2">
        <Column kind="projects" title={t('history.recentProjects.projects')} emptyHint={projects.length === 0 ? t('history.recentProjects.noProjects') : null}>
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
        <Column kind="folders" title={t('history.recentProjects.folders')} emptyHint={recent !== null && recent.length === 0 && folders.length === 0 ?t('history.recentProjects.noFolders') : null}>
          {(recent ?? []).map((folder) => (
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

// Acceso rápido encima de las columnas: las carpetas recientes que existen, en una rejilla de cuatro (dos filas como mucho).
function QuickCards({ folders, currentCwd, onPick }: {
  readonly folders: readonly RecentProject[];
  readonly currentCwd: string;
  readonly onPick: (cwd: string) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <section data-quick-cards="true" className="flex flex-col gap-[8px] text-left">
      <div data-quick-cards-title="true" className="text-ui-2xs font-medium text-mg-ter">{t('history.recentProjects.title')}</div>
      <div data-quick-cards-grid="true" className="grid grid-cols-4 gap-[8px]">
        {folders.map((folder) => (
          <EntryCard key={folder.cwd} attributes={{ 'data-quick-card': folder.cwd }} name={folder.name} detail={shortenPath(folder.cwd, 40)} title={folder.cwd} selected={folder.cwd === currentCwd} onClick={() => onPick(folder.cwd)} />
        ))}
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
