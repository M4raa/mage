import { useState } from 'react';
import { Icon } from '../Icon';
import type { ProjectGroup } from '../../sidebarModel';
import { useT } from '../../../i18n/uiLanguage';
import { SectionLabel } from './SidebarGroups';

export interface QuickProjectsProps {
  readonly quick: readonly ProjectGroup[];
  readonly all: readonly ProjectGroup[];
  readonly counts: ReadonlyMap<string, number>;
  readonly pinnedIds: readonly string[];
  readonly focusedKey: string | null;
  // Pulsar un acceso enfoca su proyecto (la lista enseña solo sus conversaciones); pulsarlo otra vez lo suelta.
  readonly onToggleFocus: (key: string) => void;
}

const ENTRY_CLASS = 'flex h-[26px] flex-none items-center gap-[6px] rounded-mg-ctl px-[8px] text-left text-mg-body2 hover:bg-mg-hover aria-pressed:bg-mg-sel aria-pressed:text-mg-sel-ink';

// Accesos rápidos a los proyectos, fijos sobre la lista: los fijados y después los más recientes (hasta cinco), y «Ver
// todos» para la lista completa. Sin proyectos no se enseña.
export function QuickProjects({ quick, all, counts, pinnedIds, focusedKey, onToggleFocus }: QuickProjectsProps): React.JSX.Element | null {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  if (all.length === 0) return null;
  const shown = expanded ? all : quick;
  return (
    <section data-quick-projects="true" aria-label={t('sidebar.quickProjects.aria')} className="flex flex-none flex-col gap-px border-b border-mg-border-subtle p-[0_6px_6px] text-ui-base">
      <SectionLabel text={t('sidebar.projects.title')} hint={`${all.length}`} />
      <div className={`flex flex-col gap-px${expanded ? ' max-h-[40vh] overflow-y-auto' : ''}`}>
        {shown.map((group) => (
          <button
            key={group.key}
            type="button"
            data-quick-project={group.key}
            aria-pressed={focusedKey === group.key}
            aria-label={t('sidebar.quickProjects.focusAria', { name: group.project.name })}
            onClick={() => onToggleFocus(group.key)}
            className={ENTRY_CLASS}
          >
            <span className="flex-none text-mg-icon"><Icon name="folder" size={12} /></span>
            <span className="min-w-0 flex-1 truncate" title={group.project.name}>{group.project.name}</span>
            {pinnedIds.includes(group.project.id) && <span className="flex-none text-mg-sec"><Icon name="pin" size={11} /></span>}
            <span className="flex-none text-ui-sm text-mg-muted">{counts.get(group.key) ?? 0}</span>
          </button>
        ))}
      </div>
      {all.length > quick.length && (
        <button type="button" data-quick-projects-toggle={expanded ? 'all' : 'quick'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex-none self-start rounded-mg-ctl px-[8px] py-[3px] text-ui-md text-mg-icon hover:bg-mg-hover hover:text-mg-body">
          {expanded ? t('sidebar.quickProjects.seeLess') : t('sidebar.quickProjects.seeAll')}
        </button>
      )}
    </section>
  );
}
