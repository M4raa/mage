import { useEffect, useMemo, useState } from 'react';
import { useT } from '../../../i18n/uiLanguage';
import type { PlainKey } from './SettingsKit';
import { flashSetting } from './settingsFlash';
import { SEARCH_ENTRIES, searchSettings, type SearchHit } from './settingsSearch';
import type { SectionKey } from './settingsSections';

// Un salto pedido: el contador hace que elegir dos veces el mismo ajuste lo repita.
interface Jump {
  readonly labelKey: PlainKey;
  readonly seq: number;
}

export interface SettingsSearch {
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly hits: readonly SearchHit[];
  // Abre la sección del resultado, vacía la búsqueda y, si es un ajuste concreto, lo trae a la vista y lo resalta.
  readonly pick: (hit: SearchHit) => void;
}

interface SearchDeps {
  // El panel que contiene la sección abierta: donde se busca el ajuste.
  readonly panel: React.RefObject<HTMLElement | null>;
  readonly onSection: (section: SectionKey) => void;
}

export function useSettingsSearch({ panel, onSection }: SearchDeps): SettingsSearch {
  const t = useT();
  const [query, setQuery] = useState('');
  const [jump, setJump] = useState<Jump | null>(null);
  const hits = useMemo(() => searchSettings(SEARCH_ENTRIES, query, t), [query, t]);

  useEffect(() => {
    const root = panel.current;
    if (jump === null || root === null) return undefined;
    return flashSetting(root, jump.labelKey);
  }, [jump, panel]);

  const pick = (hit: SearchHit): void => {
    onSection(hit.section);
    setQuery('');
    const { labelKey } = hit;
    setJump((previous) => (labelKey === null ? null : { labelKey, seq: (previous?.seq ?? 0) + 1 }));
  };
  return { query, setQuery, hits, pick };
}
