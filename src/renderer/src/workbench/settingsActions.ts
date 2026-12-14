import type { MageApi } from '@shared/ipc';
import {
  clampUiScale,
  DEFAULT_PERMISSION_MODES,
  IDLE_CLOSE_LIMITS,
  KEEP_ALIVE_MAX_PAUSE_MAX,
  KEEP_ALIVE_MAX_PAUSE_MIN,
  KEEP_ALIVE_MIN_CONTEXT_MAX,
  KEEP_ALIVE_MIN_CONTEXT_MIN,
  ONBOARDING_VERSION,
  PROVIDER_FILTERS,
  RUNTIME_SHELLS,
  type KeepAliveSettings,
} from '@shared/settings';
import { setAgyCommandVerdict } from '@shared/agyRules';
import { setAccountRuleVerdict } from '@shared/alwaysRules';
import { applyAccentOverrides, applyAccountOverrides } from './accountView';
import { ACCOUNT_ALIAS_MAX, PLAN_PRICE_MAX_MICRO_USD, WEEKLY_WARN_MAX_PCT, WEEKLY_WARN_MIN_PCT } from '@shared/settings';
import { effortSettingKey, nextCustomProviderId } from './models';
import { BUILT_IN_PROVIDERS } from '@shared/providers';
import { applyBackgroundOpacity, applyThemeFromSettings, systemPrefersDark } from './theme';
import type { WorkbenchState } from './workbenchStore';
import { describeError } from './describeError';
import { localized, UserFacingError } from '@shared/i18n/localizedText';

// Ajustes de la app: las acciones que solo cambian `settings` (y su reflejo inmediato en el DOM, la ventana o los
// colores de las cuentas) y lo persisten. Viven fuera de `workbenchStore.ts`, que las mezcla tal cual. Este módulo es
// el ÚNICO que escribe `settings` tras la carga inicial (que hace `init`).

export type SettingsActionName =
  | 'saveNotificationRules'
  | 'setTheme'
  | 'setAccountAvatarsPlacement'
  | 'setSeparatorContrast'
  | 'setDockDefaultsVersion'
  | 'setUiScale'
  | 'setUiLanguage'
  | 'setAccountAccent'
  | 'setClaudeAiConnectorsEnabled'
  | 'setMageMcpEnabled'
  | 'setScheduledTasksKeepAwake'
  | 'renameAccount'
  | 'setPlanPrice'
  | 'setWeeklyWarnPct'
  | 'setAdminMode'
  | 'setAccountHidden'
  | 'setAccountLayout'
  | 'setAgyCommandVerdict'
  | 'setCodexAlwaysVerdict'
  | 'setDefaultProvider'
  | 'setHostPermissionAnswers'
  | 'setLinksOpenExternally'
  | 'setKeepAlive'
  | 'setIdleCloseMinutes'
  | 'setDefaultPermissionMode'
  | 'setRuntimeToolAccess'
  | 'setRuntimeShell'
  | 'setSettingsProviderFilter'
  | 'setOnboardingCompleted'
  | 'setScratchRetention'
  | 'setCloseBehavior'
  | 'setRunningTabClose'
  | 'setNewConversationFolder'
  | 'setBackgroundOpacity'
  | 'applyImportedTheme'
  | 'replaceImportedTheme'
  | 'removeImportedTheme'
  | 'selectImportedTheme'
  | 'setWidgetEnabled'
  | 'setDefaultModelForProvider'
  | 'setKeybindingOverride'
  | 'resetKeybinding'
  | 'resetAllKeybindings'
  | 'saveCustomProvider'
  | 'registerLocalServer'
  | 'removeCustomProvider';

export type SettingsActions = Pick<WorkbenchState, SettingsActionName>;

export interface SettingsDeps {
  readonly mage: MageApi;
  readonly get: () => WorkbenchState;
  readonly set: (fn: (s: WorkbenchState) => Partial<WorkbenchState>) => void;
  // Guardado con debounce, inmediato (lo que main lee al lanzar un CLI) y confirmado por main.
  readonly persistSettings: () => void;
  readonly persistSettingsNow: () => void;
  readonly saveSettingsConfirmed: () => Promise<void>;
  readonly pushWidgetSnapshot: () => void;
  // Si las novedades no se abren en esta ejecucion (dev sin la variable del harness).
  readonly isReleaseNotesDevRun: () => boolean;
}

// Precondicion de `setKeepAlive`: cada campo que venga es del tipo y del rango que acepta main.
function assertKeepAlivePatch(patch: Partial<KeepAliveSettings>): void {
  assertIntInRange('minContextTokens', patch.minContextTokens, KEEP_ALIVE_MIN_CONTEXT_MIN, KEEP_ALIVE_MIN_CONTEXT_MAX);
  assertIntInRange('maxPauseHours', patch.maxPauseHours, KEEP_ALIVE_MAX_PAUSE_MIN, KEEP_ALIVE_MAX_PAUSE_MAX);
  for (const field of ['subscriptionEnabled', 'apiKeyEnabled'] as const) {
    const value = patch[field];
    if (value !== undefined && typeof value !== 'boolean') throw new Error(`Keep-alive: ${field} debe ser booleano, recibido ${JSON.stringify(value)}`);
  }
}

function assertIntInRange(field: string, value: number | undefined, min: number, max: number): void {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Keep-alive: ${field} debe ser un entero entre ${min} y ${max}, recibido ${JSON.stringify(value)}`);
  }
}

export function createSettingsActions(deps: SettingsDeps): SettingsActions {
  const { mage, get, set } = deps;
  // URLs que ya se avisó que no ofrecen chat: volver a guardar con la misma es insistir, y se guarda.
  const insistedNotChat = new Set<string>();
  // Un proveedor nuevo, o uno guardado al que se le cambia la URL, se guarda solo si ofrece chat o no se puede saber.
  const requireChat = async (provider: { readonly id: string; readonly baseUrl: string }): Promise<void> => {
    const saved = get().settings.customProviders.find((p) => p.id === provider.id);
    if (saved?.baseUrl === provider.baseUrl || insistedNotChat.has(provider.baseUrl)) return;
    const probe = await mage.probeRuntime({ providerId: saved === undefined ? null : provider.id, baseUrl: provider.baseUrl, chatOnly: true });
    if (probe.offersChat !== false) return;
    insistedNotChat.add(provider.baseUrl);
    throw new UserFacingError(localized('settings.providers.runtimeProbeNotChatInsist'));
  };
  return {
    // Sustituye las reglas de notificacion (edicion completa desde SettingsView) y persiste.
    saveNotificationRules: (rules) => {
      set((s) => ({ settings: { ...s.settings, notificationRules: rules } }));
      deps.persistSettings();
    },

    // Cambia la preferencia de tema base. Elegir claro/oscuro/sistema DESACTIVA cualquier tema importado
    // (activeThemeId -> null). Aplica al DOM ya (feedback inmediato) y persiste con debounce.
    setTheme: (pref) => {
      set((s) => ({ settings: { ...s.settings, theme: pref, activeThemeId: null } }));
      applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Dónde van los avatares de cuenta. Solo cambia el DOM de la cabecera y el raíl: basta persistir con debounce.
    setAccountAvatarsPlacement: (placement) => {
      set((s) => ({ settings: { ...s.settings, accountAvatarsPlacement: placement } }));
      deps.persistSettings();
    },

    // Contraste de separaciones: se guarda y se reaplica el tema, que es quien fija (o quita) las tres propiedades.
    setSeparatorContrast: (level) => {
      set((s) => ({ settings: { ...s.settings, separatorContrast: level } }));
      applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Marca que los defaults del dock ya se aplicaron a este perfil. Se guarda YA: es una decisión de una sola vez.
    setDockDefaultsVersion: (version) => {
      set((s) => ({ settings: { ...s.settings, dockDefaultsVersion: version } }));
      deps.persistSettingsNow();
    },

    setUiScale: (percent) => {
      // Se acota en el store y no solo en el deslizador: esta accion es el contrato, y un valor de
      // fuera (un ajuste a mano, una version futura) no puede dejar la app ilegible.
      const clamped = clampUiScale(percent);
      set((s) => ({ settings: { ...s.settings, uiScale: clamped } }));
      mage.setUiScale(clamped);
      deps.persistSettings();
    },

    // Idioma de la interfaz. Se guarda YA, sin debounce: main resuelve el idioma al guardar y avisa a todas
    // las ventanas, que se repintan sin reiniciar. Elegir «Sistema» se guarda explícito (deja de heredar nada).
    setUiLanguage: (preference) => {
      set((s) => ({ settings: { ...s.settings, uiLanguage: preference } }));
      deps.persistSettingsNow();
    },

    // Color de una cuenta. `undefined` vuelve al de su posición.
    setAccountAccent: (accountId, colorIndex) => {
      set((s) => {
        const { [accountId]: _previo, ...rest } = s.settings.accentByAccount;
        const accentByAccount = colorIndex === undefined ? rest : { ...rest, [accountId]: colorIndex };
        return { settings: { ...s.settings, accentByAccount }, accounts: applyAccentOverrides(s.accounts, accentByAccount) };
      });
      deps.persistSettings();
    },

    setClaudeAiConnectorsEnabled: (accountId, enabled) => {
      set((s) => {
        const rest = s.settings.claudeAiConnectorsOff.filter((id) => id !== accountId);
        return { settings: { ...s.settings, claudeAiConnectorsOff: enabled ? rest : [...rest, accountId] } };
      });
      deps.persistSettings();
    },

    // Se guarda YA: main lee el ajuste en cada lanzamiento, y la siguiente conversación ya debe tenerlo.
    setMageMcpEnabled: (enabled) => {
      set((s) => ({ settings: { ...s.settings, mageMcpEnabled: enabled } }));
      deps.persistSettingsNow();
    },

    // Se guarda YA: main lo lee en cada vuelta del planificador y al guardar los ajustes.
    setScheduledTasksKeepAwake: (enabled) => {
      set((s) => ({ settings: { ...s.settings, scheduledTasksKeepAwake: enabled } }));
      deps.persistSettingsNow();
    },

    renameAccount: (accountId, alias) => {
      const name = alias?.trim() ?? '';
      if (name.length > ACCOUNT_ALIAS_MAX) throw new Error(`Alias demasiado largo (${name.length} > ${ACCOUNT_ALIAS_MAX}): ${JSON.stringify(name)}`);
      set((s) => {
        const { [accountId]: _previo, ...rest } = s.settings.aliasByAccount;
        const aliasByAccount = name.length === 0 ? rest : { ...rest, [accountId]: name };
        const settings = { ...s.settings, aliasByAccount };
        return { settings, accounts: applyAccountOverrides(s.accounts, settings) };
      });
      deps.persistSettings();
    },

    // Precio mensual del plan de una cuenta, en micro-USD; null lo quita.
    setPlanPrice: (accountId, microUsd) => {
      if (microUsd !== null && (!Number.isInteger(microUsd) || microUsd < 0 || microUsd > PLAN_PRICE_MAX_MICRO_USD)) {
        throw new Error(`Precio del plan no valido para ${accountId}: ${microUsd}`);
      }
      set((s) => {
        const { [accountId]: _previo, ...rest } = s.settings.planPriceMicroUsdByAccount;
        return { settings: { ...s.settings, planPriceMicroUsdByAccount: microUsd === null ? rest : { ...rest, [accountId]: microUsd } } };
      });
      deps.persistSettings();
    },

    // Tope de aviso de la ventana semanal de una cuenta, en %; null lo quita y vuelve al de por defecto.
    setWeeklyWarnPct: (accountId, pct) => {
      if (pct !== null && (!Number.isInteger(pct) || pct < WEEKLY_WARN_MIN_PCT || pct > WEEKLY_WARN_MAX_PCT)) {
        throw new Error(`Tope semanal no valido para ${accountId}: ${pct}`);
      }
      set((s) => {
        const { [accountId]: _previo, ...rest } = s.settings.weeklyWarnPctByAccount;
        return { settings: { ...s.settings, weeklyWarnPctByAccount: pct === null ? rest : { ...rest, [accountId]: pct } } };
      });
      deps.persistSettings();
    },

    // Modo admin: se guarda ya, para que sobreviva a un cierre inmediato.
    setAdminMode: (enabled) => {
      set((s) => ({ settings: { ...s.settings, adminMode: enabled } }));
      deps.persistSettingsNow();
    },

    setAccountHidden: (accountId, hidden) => {
      set((s) => {
        const rest = s.settings.hiddenAccounts.filter((id) => id !== accountId);
        return { settings: { ...s.settings, hiddenAccounts: hidden ? [...rest, accountId] : rest } };
      });
      deps.persistSettings();
    },

    setAccountLayout: (layout) => {
      set((s) => ({ settings: { ...s.settings, accountLayout: layout } }));
      deps.persistSettings();
    },

    setAgyCommandVerdict: (command, verdict) => {
      set((s) => ({ settings: { ...s.settings, agyCommandRules: setAgyCommandVerdict(s.settings.agyCommandRules, command, verdict) } }));
      deps.persistSettingsNow();
    },

    setCodexAlwaysVerdict: (accountDir, rule, verdict) => {
      set((s) => ({ settings: { ...s.settings, codexAlwaysRules: setAccountRuleVerdict(s.settings.codexAlwaysRules, accountDir, rule, verdict) } }));
      deps.persistSettingsNow();
    },

    setDefaultProvider: (providerId) => {
      set((s) => ({ settings: { ...s.settings, defaultProvider: providerId } }));
      deps.persistSettings();
    },

    setHostPermissionAnswers: (enabled) => {
      set((s) => ({ settings: { ...s.settings, hostPermissionAnswers: enabled } }));
      deps.persistSettings();
    },

    setLinksOpenExternally: (enabled) => {
      set((s) => ({ settings: { ...s.settings, linksOpenExternally: enabled } }));
      deps.persistSettings();
    },

    setKeepAlive: (patch) => {
      assertKeepAlivePatch(patch);
      set((s) => ({ settings: { ...s.settings, keepAlive: { ...s.settings.keepAlive, ...patch } } }));
      deps.persistSettings();
    },

    setIdleCloseMinutes: (minutes) => {
      if (!Number.isInteger(minutes) || minutes < IDLE_CLOSE_LIMITS.min || minutes > IDLE_CLOSE_LIMITS.max) {
        throw new Error(`Minutos de inactividad inválidos: ${JSON.stringify(minutes)}`);
      }
      set((s) => ({ settings: { ...s.settings, idleCloseMinutes: minutes } }));
      deps.persistSettings();
    },

    setDefaultPermissionMode: (mode) => {
      if (!DEFAULT_PERMISSION_MODES.includes(mode)) throw new Error(`Modo de permiso por defecto invalido: ${JSON.stringify(mode)}`);
      set((s) => ({ settings: { ...s.settings, defaultPermissionMode: mode } }));
      deps.persistSettings();
    },

    setRuntimeToolAccess: (providerId, rules) => {
      set((s) => {
        const { [providerId]: _previous, ...rest } = s.settings.runtimeToolAccess;
        return { settings: { ...s.settings, runtimeToolAccess: rules.length === 0 ? rest : { ...rest, [providerId]: rules } } };
      });
      deps.persistSettings();
    },

    setRuntimeShell: (shell) => {
      if (!RUNTIME_SHELLS.includes(shell)) throw new Error(`Shell del runtime invalida: ${JSON.stringify(shell)}`);
      set((s) => ({ settings: { ...s.settings, runtimeShell: shell } }));
      deps.persistSettings();
    },

    // Se guarda YA: el filtro se recuerda entre arranques y no debe perderse si se cierra Mage justo después.
    setSettingsProviderFilter: (filter) => {
      if (!PROVIDER_FILTERS.includes(filter)) throw new Error(`Filtro por proveedor invalido: ${JSON.stringify(filter)}`);
      set((s) => ({ settings: { ...s.settings, settingsProviderFilter: filter } }));
      deps.persistSettingsNow();
    },

    setOnboardingCompleted: (completed) => {
      set((s) => ({ settings: { ...s.settings, onboardingCompletedVersion: completed ? ONBOARDING_VERSION : 0 } }));
      deps.persistSettings();
      // Una actualizacion que llego con el asistente a medias se enseña ahora, no debajo de el.
      if (!completed) return;
      void get()
        .showReleaseNotesIfUpdated(deps.isReleaseNotesDevRun())
        .catch((err: unknown) => console.warn('No se pudieron comprobar las novedades:', describeError(err)));
    },

    setScratchRetention: (retention) => {
      set((s) => ({ settings: { ...s.settings, scratchRetention: retention } }));
      deps.persistSettings();
    },

    setCloseBehavior: (behavior) => {
      set((s) => ({ settings: { ...s.settings, closeBehavior: behavior } }));
      deps.persistSettings();
    },

    setRunningTabClose: (behavior) => {
      set((s) => ({ settings: { ...s.settings, runningTabClose: behavior } }));
      deps.persistSettings();
    },

    setNewConversationFolder: (folder) => {
      set((s) => ({ settings: { ...s.settings, newConversationFolder: folder } }));
      deps.persistSettings();
    },

    setBackgroundOpacity: (percent) => {
      // Se acota AQUI y no solo en la UI: esta accion es parte del contrato del store y un slider no es
      // su unico llamante posible. Por debajo de 50 el texto deja de leerse sobre un escritorio
      // cualquiera, y un ajuste que permite romper la app no es un ajuste.
      const clamped = Math.min(100, Math.max(50, Math.round(percent)));
      set((s) => ({ settings: { ...s.settings, backgroundOpacity: clamped } }));
      applyBackgroundOpacity(clamped);
      void mage.setWindowOpacity(clamped).catch((err: unknown) => {
        // Sin material translucido el alfa mezcla contra el color de fondo en vez de contra el
        // escritorio: se ve distinto, pero la app no se rompe. Se traza y se sigue.
        console.warn('No se pudo ajustar el material de la ventana:', describeError(err));
      });
      deps.persistSettings();
    },

    // Añade (o reemplaza por id) y activa un tema ya mapeado; aplica al DOM y persiste. Sin red.
    applyImportedTheme: (imported) => {
      set((s) => ({
        settings: {
          ...s.settings,
          importedThemes: [...s.settings.importedThemes.filter((t) => t.id !== imported.id), imported],
          activeThemeId: imported.id,
        },
      }));
      applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Sustituye un tema importado conservando su id (volver a importar). No lo activa: si ya era el activo, se reaplica.
    replaceImportedTheme: (imported) => {
      set((s) => ({ settings: { ...s.settings, importedThemes: s.settings.importedThemes.map((t) => (t.id === imported.id ? imported : t)) } }));
      if (get().settings.activeThemeId === imported.id) applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Elimina un tema importado; si era el activo, vuelve al tema base.
    removeImportedTheme: (id) => {
      set((s) => ({
        settings: {
          ...s.settings,
          importedThemes: s.settings.importedThemes.filter((t) => t.id !== id),
          activeThemeId: s.settings.activeThemeId === id ? null : s.settings.activeThemeId,
        },
      }));
      applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Activa un tema importado (id) o vuelve al tema base (null).
    selectImportedTheme: (id) => {
      set((s) => ({ settings: { ...s.settings, activeThemeId: id } }));
      applyThemeFromSettings(get().settings, systemPrefersDark());
      deps.persistSettings();
    },

    // Activa/desactiva el widget: actualiza y persiste la preferencia, abre/cierra la ventana en main y,
    // al abrir, empuja un snapshot inmediato (evita widget en blanco hasta el proximo cambio de estado).
    setWidgetEnabled: (enabled) => {
      set((s) => ({ settings: { ...s.settings, widgetEnabled: enabled } }));
      deps.persistSettings();
      void mage.setWidgetEnabled(enabled).catch((err: unknown) =>
        console.warn('No se pudo cambiar el widget flotante:', describeError(err)),
      );
      if (enabled) deps.pushWidgetSnapshot();
    },

    // Fija (o borra) el modelo por defecto de un proveedor. Con modelo vacío se QUITA la clave en vez de guardar '':
    // una cadena vacía en el mapa sería un «configurado» que no configura nada y obligaría a todos los consumidores a
    // tratarla aparte.
    setDefaultModelForProvider: (providerId, model) => {
      const provider = providerId.trim();
      if (provider.length === 0) return;
      const value = model.trim();
      set((s) => {
        const next = { ...s.settings.defaultModelByProvider };
        if (value.length === 0) delete next[provider];
        else next[provider] = value;
        return { settings: { ...s.settings, defaultModelByProvider: next } };
      });
      deps.persistSettings();
    },

    // Una acción tiene como mucho un override: se sustituye el anterior en vez de acumular.
    setKeybindingOverride: (actionId, keys) => {
      set((s) => {
        const withoutExisting = s.settings.keybindingOverrides.filter((o) => o.actionId !== actionId);
        return { settings: { ...s.settings, keybindingOverrides: [...withoutExisting, { actionId, keys }] } };
      });
      deps.persistSettings();
    },

    resetKeybinding: (actionId) => {
      set((s) => ({ settings: { ...s.settings, keybindingOverrides: s.settings.keybindingOverrides.filter((o) => o.actionId !== actionId) } }));
      deps.persistSettings();
    },

    resetAllKeybindings: () => {
      set((s) => ({ settings: { ...s.settings, keybindingOverrides: [] } }));
      deps.persistSettings();
    },

    // Añade o actualiza un proveedor del usuario. Upsert por id EN SU SITIO (`map` en vez de filtrar y añadir) para
    // que editar uno no lo mande al final de la lista de Ajustes.
    saveCustomProvider: async (provider, apiKeyUpdate = { kind: 'keep' }) => {
      await requireChat(provider);
      if (apiKeyUpdate.kind === 'set') await mage.setProviderApiKey({ providerId: provider.id, apiKey: apiKeyUpdate.value });
      if (apiKeyUpdate.kind === 'delete') await mage.deleteProviderApiKey(provider.id);
      set((s) => {
        const known = s.settings.customProviders.some((p) => p.id === provider.id);
        const customProviders = known
          ? s.settings.customProviders.map((p) => (p.id === provider.id ? provider : p))
          : [...s.settings.customProviders, provider];
        return { settings: { ...s.settings, customProviders } };
      });
      await deps.saveSettingsConfirmed();
    },

    // El id, como el de un alta a mano: derivado de la etiqueta y sin chocar con uno de serie ni del usuario.
    registerLocalServer: async (server) => {
      const taken = [...BUILT_IN_PROVIDERS.map((provider) => provider.id), ...get().settings.customProviders.map((provider) => provider.id)];
      const provider = {
        id: nextCustomProviderId(server.label, taken),
        label: server.label,
        baseUrl: server.baseUrl,
        hasApiKey: false,
        models: server.models.map((id) => ({ id, label: id })),
      };
      await get().saveCustomProvider(provider);
    },
    // Elimina un proveedor y, con él, su modelo por defecto: dejar la clave huérfana en `defaultModelByProvider` haría
    // que volver a crear un proveedor con el mismo id heredara ese modelo.
    removeCustomProvider: (id) => {
      // Y su clave, de la boveda de main: un proveedor recreado con el mismo id no hereda la del viejo.
      if (get().settings.customProviders.find((p) => p.id === id)?.hasApiKey === true) {
        void mage.deleteProviderApiKey(id).catch((err: unknown) => console.error(`No se pudo borrar la clave de ${id}:`, describeError(err)));
      }
      set((s) => {
        const defaultModelByProvider = { ...s.settings.defaultModelByProvider };
        delete defaultModelByProvider[id];
        // Y su ESFUERZO por defecto, que vive en el mismo mapa bajo `<id>#effort`. Por el mismo motivo
        // que el modelo: recrear un proveedor con el mismo id no debe heredar los ajustes del viejo.
        delete defaultModelByProvider[effortSettingKey(id)];
        return {
          settings: {
            ...s.settings,
            customProviders: s.settings.customProviders.filter((p) => p.id !== id),
            defaultModelByProvider,
          },
        };
      });
      deps.persistSettings();
    },
  };
}
