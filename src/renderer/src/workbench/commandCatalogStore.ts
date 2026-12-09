import { useEffect, useState } from 'react';
import type { SlashCommandInfo } from '@shared/events';
import { useWorkbenchStore } from './workbenchStore';

// Catálogo «/» CACHEADO de la cuenta activa. Existe porque `ensureSession` es perezoso: en una conversación recién
// abierta no hay sesión viva de la que sacar los comandos del usuario, y sin esto el popover ofrece solo los curados.
//
// Es RESPALDO, nunca fuente: en cuanto la sesión reporta su catálogo (`commands_available`), el PromptBar usa ese. La
// caché la ESCRIBE main al ver ese mismo evento, con el config dir EFECTIVO.
//
// Un hook y no un store de zustand: es un dato de solo lectura, por cuenta, que se pide al cambiar de cuenta, cuando
// main avisa de que se añadió o quitó una skill en ella y al volver el foco a la ventana (main pone la caché al día con
// las skills copiadas a mano en la carpeta de la cuenta al leerla). Un store sería estado duplicado.
const EMPTY: readonly SlashCommandInfo[] = [];

// Cuenta las veces que la ventana recupera el foco: cambia la dependencia del efecto que relee la caché.
function useWindowFocusCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const onFocus = (): void => setCount((previous) => previous + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  return count;
}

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
  const focusCount = useWindowFocusCount();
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
  }, [accountDir, skillChanges, focusCount]);

  return catalog;
}
