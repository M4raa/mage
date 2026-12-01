import { Children } from 'react';
import type { RowFold } from './SidebarRowItem';

interface RowBranchProps {
  // Pinta la fila con su chevron de plegado.
  readonly head: (fold: RowFold) => React.ReactNode;
  // Las subsesiones ya pintadas (cada una puede ser otra rama).
  readonly kids: readonly React.ReactNode[];
  // Si las hijas se ven. El estado del plegado es de fuera (ajustes guardados): aquí solo se pinta.
  readonly open: boolean;
  readonly onToggle: () => void;
}

// Una conversación con subsesiones: su fila y, debajo, las hijas con una línea recta y un codo en «L» hacia cada una
// (clase `mg-tree-kid`), a cualquier profundidad.
export function RowBranch({ head, kids, open, onToggle }: RowBranchProps): React.JSX.Element {
  return (
    <div data-row-branch="true" className="flex flex-col gap-px">
      {head({ open, onToggle })}
      {open && (
        <div data-row-children="true" className="ml-[13px] flex flex-col gap-px">
          {Children.map(kids, (kid) => (
            <div data-row-child="true" className="mg-tree-kid">{kid}</div>
          ))}
        </div>
      )}
    </div>
  );
}
