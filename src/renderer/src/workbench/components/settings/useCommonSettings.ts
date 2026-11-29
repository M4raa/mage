import { useEffect, useMemo } from 'react';
import { t } from '../../../i18n/uiLanguage';
import { useSharedConfigStore } from '../../sharedConfigStore';
import { parseCommonSettings, serializeCommonSettings, type CommonSettingsParse, type HookDraft, type PermissionDraft } from './sharedConfigModel';

// `settings-common.json` visto desde Ajustes: lo que dice el fichero (reglas y hooks de Mage) y la forma de reescribirlo.
// El fichero es lo único que se escribe desde «Permisos y hooks»; los demás orígenes son del CLI o del proyecto.

export interface CommonSettingsView {
  // null mientras no se ha leído.
  readonly parsed: CommonSettingsParse | null;
  // Por qué no se pudo leer el fichero (ilegible o sin acceso), o null.
  readonly error: string | null;
  readonly reload: () => void;
}

export function useCommonSettings(): CommonSettingsView {
  const snapshot = useSharedConfigStore((s) => s.snapshot);
  const loadError = useSharedConfigStore((s) => s.loadError);
  const load = useSharedConfigStore((s) => s.load);
  const text = snapshot?.settingsCommonText;
  // Se relee al abrir: el usuario puede haber tocado el fichero por fuera.
  useEffect(() => {
    void load();
  }, [load]);
  const parsed = useMemo(() => (text === undefined ? null : parseCommonSettings(text)), [text]);
  return { parsed, error: loadError ?? parsed?.error ?? null, reload: () => void load() };
}

export interface CommonSettingsEdit {
  readonly hooks: readonly HookDraft[];
  readonly permissions: readonly PermissionDraft[];
}

// Reescribe el fichero con el cambio que calcula `mutate` sobre lo que hay ahora, conservando el resto de sus claves. Si el
// fichero no se puede interpretar, o cambió por fuera desde que se leyó, lanza con el motivo: no se pisa nada.
export async function writeCommonSettings(mutate: (current: CommonSettingsParse) => CommonSettingsEdit): Promise<void> {
  const store = useSharedConfigStore.getState();
  const snapshot = store.snapshot;
  if (snapshot === null) throw new Error(t('settings.permissions.notLoaded'));
  const current = parseCommonSettings(snapshot.settingsCommonText);
  if (current.error !== null) throw new Error(current.error);
  const next = mutate(current);
  const text = serializeCommonSettings(snapshot.settingsCommonText, next.hooks, next.permissions);
  const saved = await store.save('settings-common', text, snapshot.settingsCommonBaseline);
  if (saved) return;
  throw new Error(useSharedConfigStore.getState().saveErrorByFile['settings-common'] ?? t('settings.permissions.saveFailed'));
}
