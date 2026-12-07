import { useMemo } from 'react';
import { buildLiveAccountRows, type AccountRow } from './accountRows';
import { useWorkbenchStore } from './workbenchStore';

// Las filas de las cuentas con lo que hay leído ahora (ventanas, tope, resumen de una línea), sin el historial del periodo. Las
// leen el panel Uso, el emergente de la barra de estado y el menú del avatar.
export function useLiveAccountRows(): readonly AccountRow[] {
  const accounts = useWorkbenchStore((s) => s.accounts);
  const usageByAccount = useWorkbenchStore((s) => s.usageByAccount);
  const agyUsageByAccount = useWorkbenchStore((s) => s.agyUsageByAccount);
  const hiddenIds = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const weeklyWarnByAccount = useWorkbenchStore((s) => s.settings.weeklyWarnPctByAccount);
  return useMemo(
    () => buildLiveAccountRows({ accounts, usageByAccount, agyUsageByAccount, hiddenIds, weeklyWarnByAccount }),
    [accounts, usageByAccount, agyUsageByAccount, hiddenIds, weeklyWarnByAccount],
  );
}
