import { useState } from 'react';
import { useLocalPopover } from '../../localPopovers';
import { Icon } from '../Icon';
import { MCP_BUTTON_CLASS } from './mcpStyles';

// Piezas pequeñas que comparten «MCP y conectores» y Capacidades: la etiqueta de una línea de detalle y el «⋯» con las
// acciones secundarias de una fila.

// Etiqueta de la línea de detalle: todas del mismo tamaño y neutras; `warn` solo para avisar (p. ej. «Solo Claude»).
export function MetaChip({ children, warn = false }: { readonly children: React.ReactNode; readonly warn?: boolean }): React.JSX.Element {
  const skin = warn ? 'border-mg-warn-border text-mg-warn-text' : 'border-mg-border-subtle text-mg-sec';
  return <span className={`rounded-[4px] border px-[5px] text-[10px] leading-[15px] ${skin}`}>{children}</span>;
}

export interface RowMenuItem {
  readonly label: string;
  readonly ariaLabel?: string;
  readonly onSelect: () => void;
  readonly danger?: boolean;
}

// «⋯» con las acciones secundarias de una fila. Los elementos conservan el nombre accesible que tenían como botones.
// Con `buttonLabel` el botón es un «Añadir ▾» con rótulo; sin él, el «⋯» de siempre.
export function RowMenu({ label, items, buttonLabel }: { readonly label: string; readonly items: readonly RowMenuItem[]; readonly buttonLabel?: string }): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  useLocalPopover(open);
  if (items.length === 0) return null;
  return (
    <span className="relative" onKeyDown={(e) => e.key === 'Escape' && open && (e.stopPropagation(), setOpen(false))}>
      <button onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} aria-label={label} data-mcp-row-menu="true" className={buttonLabel === undefined ? 'grid h-[22px] w-[22px] place-items-center rounded-[5px] text-mg-muted hover:bg-mg-hover hover:text-mg-body' : MCP_BUTTON_CLASS}>
        {buttonLabel === undefined ? <Icon name="ellipsis" size={14} /> : <><Icon name="plus" />{buttonLabel}<Icon name="chevron" size={10} className="rotate-90" /></>}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[40]" onClick={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 top-[24px] z-[41] min-w-[170px] overflow-hidden rounded-[8px] border border-mg-border-pop bg-mg-popover py-[4px] text-[11px] text-mg-body mg-shadow-pop">
            {items.map((item) => (
              <button
                key={item.label}
                role="menuitem"
                aria-label={item.ariaLabel ?? item.label}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={`block w-full px-[10px] py-[5px] text-left ${item.danger === true ? 'text-mg-danger hover:bg-mg-danger-bg' : 'hover:bg-mg-hover'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </span>
  );
}
