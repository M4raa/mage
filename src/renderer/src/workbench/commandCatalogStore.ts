import { useEffect, useState } from 'react';
import type { SlashCommandInfo } from '@shared/events';
import { useWorkbenchStore } from './workbenchStore';

// Catalogo "/" CACHEADO de la cuenta activa (2.2). Existe porque `ensureSession` es perezoso: en una
// conversacion recien abierta no hay sesion viva de la que sacar los ~159 comandos del usuario, y sin
// esto el popover ofrece los 12 curados — que es el sintoma que motivo el punto.
//
// Es RESPALDO, nunca fuente: en cuanto la sesion reporta su catalogo (`commands_available`), el
// PromptBar usa ese. La cache la ESCRIBE main al ver ese mismo evento, con el config dir EFECTIVO.
//
// Un hook y no un store de zustand: es un dato de solo lectura, por cuenta, que se pide al cambiar de
// cuenta y cuando main avisa de que se añadió o quitó una skill en ella. Un store mas seria estado duplicado.
const EMPTY: readonly SlashCommandInfo[] = [];

// El config dir de la pestaña activa: es la clave con la que main escribio la cache.
export function useActiveAccountDir(): string {
  return useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab === undefined ? s.activeAccountId : (tab.resolvedConfigDir ?? tab.accountId);
  });
}

export function useCachedCommandCatalog(): readonly SlashCommandInfo[] {
  const accountDir = useActiveAccountDir();
  const skillChanges = useWorkbenchStore((s) => s.skillChangesByAccount[accountDir]);
  const [catalog, setCatalog] = useState<readonly SlashCommandInfo[]>(EMPTY);

  useEffect(() => {
    if (accountDir.length === 0) {
      setCatalog(EMPTY);
      return;
    }
    let cancelled = false;
    void window.mage
      .loadCommandCatalog(accountDir)
      .then((commands) => {
        if (!cancelled) setCatalog(commands);
      })
      // Sin cache se cae a los comandos curados, que es el comportamiento de siempre: un fallo aqui no
      // puede romper el prompt, pero tampoco se traga en silencio.
      .catch((err: unknown) => console.warn('No se pudo leer el catalogo de comandos cacheado:', err));
    return () => {
      cancelled = true;
    };
  }, [accountDir, skillChanges]);

  return catalog;
}
