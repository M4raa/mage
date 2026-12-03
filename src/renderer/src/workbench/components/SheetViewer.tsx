import { memo } from 'react';
import { MAX_SHEET_COLS, MAX_SHEET_ROWS } from '@shared/sheetLimits';
import { useT } from '../../i18n/uiLanguage';
import { columnLabel, isNumericCell } from '../filesPanelView';

// Tabla de solo lectura de un CSV o de una hoja de XLSX: fila de cabecera fija (A, B, C…), columna con el número de
// fila fija y los números alineados a la derecha. Nada se calcula ni se interpreta: cada celda es el texto que llegó.

export interface SheetTabsProps {
  readonly sheets: readonly string[];
  readonly sheetIndex: number;
  readonly onSelect: (index: number) => void;
}

export interface SheetViewerProps {
  readonly rows: readonly (readonly string[])[];
  readonly truncatedRows: boolean;
  readonly truncatedCols: boolean;
  readonly tabs?: SheetTabsProps;
}

const HEADER_CELL = 'sticky top-0 z-[1] border-b border-r border-mg-border-subtle bg-mg-block px-[8px] py-[3px] text-center text-[10px] font-normal text-mg-ter';
const ROW_NUMBER_CELL = 'sticky left-0 border-b border-r border-mg-border-subtle bg-mg-block px-[8px] py-[2px] text-right text-[10px] font-normal text-mg-ter';
const DATA_CELL = 'max-w-[320px] truncate border-b border-r border-mg-border-subtle px-[8px] py-[2px] text-[11.5px] text-mg-body';

function widthOf(rows: readonly (readonly string[])[]): number {
  return rows.reduce((width, row) => Math.max(width, row.length), 0);
}

const SheetTable = memo(function SheetTable({ rows }: { readonly rows: readonly (readonly string[])[] }): React.JSX.Element {
  const width = widthOf(rows);
  const columns = Array.from({ length: width }, (_, index) => columnLabel(index));
  return (
    <table data-sheet-table="true" className="border-separate border-spacing-0 font-mono">
      <thead>
        <tr>
          <th className={`${HEADER_CELL} left-0 z-[2]`} />
          {columns.map((label) => (
            <th key={label} scope="col" className={HEADER_CELL}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            <th scope="row" className={ROW_NUMBER_CELL}>
              {rowIndex + 1}
            </th>
            {columns.map((label, columnIndex) => {
              const cell = row[columnIndex] ?? '';
              return (
                <td key={label} data-sheet-cell="true" title={cell} className={`${DATA_CELL} ${isNumericCell(cell) ? 'text-right' : 'text-left'}`}>
                  {cell}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

function SheetTabs({ sheets, sheetIndex, onSelect }: SheetTabsProps): React.JSX.Element {
  const t = useT();
  return (
    <div role="tablist" aria-label={t('chat.files.sheets')} className="flex shrink-0 gap-[2px] overflow-x-auto border-t border-mg-border-subtle px-[6px] py-[4px]">
      {sheets.map((name, index) => (
        <button
          key={`${index}:${name}`}
          role="tab"
          aria-selected={index === sheetIndex}
          data-sheet-tab={index}
          onClick={() => onSelect(index)}
          className={`shrink-0 rounded-[5px] px-[10px] py-[3px] text-[10.5px] ${index === sheetIndex ? 'bg-mg-sel text-mg-sel-ink' : 'text-mg-muted hover:bg-mg-hover'}`}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function SheetViewer({ rows, truncatedRows, truncatedCols, tabs }: SheetViewerProps): React.JSX.Element {
  const t = useT();
  return (
    <div data-sheet-viewer="true" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto">
        <SheetTable rows={rows} />
      </div>
      {(truncatedRows || truncatedCols) && (
        <div role="status" data-sheet-truncated="true" className="shrink-0 border-t border-mg-border-subtle px-[10px] py-[4px] text-[10.5px] text-mg-muted">
          {[truncatedRows ? t('chat.files.sheetTruncated', { rows: MAX_SHEET_ROWS }) : null, truncatedCols ? t('chat.files.sheetTruncatedCols', { cols: MAX_SHEET_COLS }) : null].filter((line) => line !== null).join(' · ')}
        </div>
      )}
      {tabs !== undefined && tabs.sheets.length > 0 && <SheetTabs {...tabs} />}
    </div>
  );
}
