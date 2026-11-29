import { useState } from 'react';
import type { PanelId } from '@shared/panelLayout';
import { useT } from '../../../i18n/uiLanguage';
import type { PanelDefinition } from '../../panels/panelRegistry';
import { Icon } from '../Icon';
import { PANEL_ICON_PX } from './Stripe';
import { InStackedZoneContext } from './stackedContext';

// Contenido de la zona apilada del borde izquierdo (bajo Conversaciones): TODOS sus paneles a la vez, cada uno en una sección
// plegable con su cabecera. Sustituye al panel activo único del resto de zonas. El plegado es solo de esta sesión de la ventana.
export function StackedPanels({ panels }: { readonly panels: readonly PanelDefinition[] }): React.JSX.Element {
  const [collapsed, setCollapsed] = useState<ReadonlySet<PanelId>>(new Set());
  const toggle = (id: PanelId): void => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };
  return (
    <div data-panel-stack="true" className="flex h-full min-h-0 flex-col overflow-y-auto">
      {panels.map((panel) => (
        <StackedSection key={panel.id} panel={panel} open={!collapsed.has(panel.id)} onToggle={() => toggle(panel.id)} />
      ))}
    </div>
  );
}

function StackedSection({ panel, open, onToggle }: { readonly panel: PanelDefinition; readonly open: boolean; readonly onToggle: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <section data-stacked-panel={panel.id} data-open={String(open)} className="flex shrink-0 flex-col border-b border-mg-border-subtle last:border-b-0">
      <button
        data-stacked-toggle={panel.id}
        aria-expanded={open}
        aria-label={t('panelStack.toggle', { name: panel.title })}
        onClick={onToggle}
        className="flex shrink-0 items-center gap-[6px] px-[10px] py-[7px] text-left text-[10.5px] font-bold tracking-[.03em] text-mg-ter hover:bg-mg-hover"
      >
        <span aria-hidden="true" className={`inline-flex transition-transform ${open ? 'rotate-90' : ''}`}>
          <Icon name="chevron" size={PANEL_ICON_PX} />
        </span>
        {panel.title.toUpperCase()}
      </button>
      {open && (
        <InStackedZoneContext.Provider value>
          <div data-stacked-body={panel.id}>{panel.render()}</div>
        </InStackedZoneContext.Provider>
      )}
    </section>
  );
}
