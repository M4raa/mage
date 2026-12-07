import type { RowComponentProps } from 'react-window';
import type { TranscriptEntry } from '@shared/transcripts';

export interface TranscriptRowProps {
  readonly entries: readonly TranscriptEntry[];
  readonly selectedIndex: number | null;
  readonly onSelect: (index: number) => void;
}

// Fila individual de la lista virtualizada (react-window exige un componente funcion plano como
// `rowComponent`; envolverlo en React.memo cambia el tipo de retorno a ReactNode y no encaja con la
// firma que react-window espera).
//
// La fila selecciona; no despliega. El detalle se pinta debajo de la lista, en su propia sección (ver
// TranscriptLogPanel): las filas de react-window son hermanas absolutas de altura fija y un overlay dentro de la
// fila N se mezcla con el texto de las filas siguientes en vez de taparlas, y no se arregla con un `z-index`.
export function TranscriptRow({
  index,
  style,
  entries,
  selectedIndex,
  onSelect,
}: RowComponentProps<TranscriptRowProps>): React.JSX.Element {
  const entry = entries[index];
  if (entry === undefined) return <div style={style} />;

  const selected = selectedIndex === index;
  return (
    <div style={style} className="border-b border-mg-border-subtle px-[10px] font-mono text-ui-sm">
      <button
        onClick={() => onSelect(index)}
        aria-pressed={selected}
        className={`flex h-full w-full items-center gap-[8px] truncate text-left ${
          selected ? 'text-mg-text' : 'text-mg-body2 hover:text-mg-text'
        }`}
      >
        <span className="shrink-0 text-mg-ter">{entry.index + 1}</span>
        <span className={`shrink-0 rounded-[4px] px-[5px] py-[1px] text-ui-3xs ${categoryBadgeClass(entry.category)}`}>
          {entry.kind}
        </span>
        <span className="truncate">{entry.summary}</span>
      </button>
    </div>
  );
}

function categoryBadgeClass(category: TranscriptEntry['category']): string {
  if (category === 'turn') return 'bg-mg-sel text-mg-sel-ink';
  if (category === 'metadata') return 'bg-mg-hover text-mg-ter';
  return 'bg-mg-danger-bg text-mg-danger'; // unknown: destaca tipos no catalogados
}
