import { useEffect, useMemo, useState } from 'react';
import { EXTERNAL_ACTION_ASK_RULES } from '@shared/externalActionAsk';
import type { EffectiveSettings } from '@shared/ipc';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import type { Tab } from '../../types';
import { useWorkbenchStore } from '../../workbenchStore';
import { HostClientsTab, useHostClients } from './HostClientsList';
import { hookListSpec } from './PermissionHooksList';
import { ruleListSpec } from './PermissionRulesList';
import { buildHookRecords, buildRuleRecords, conversationChoices, ruleItems } from './permissionsView';
import { RecordList, type RecordListState } from './RecordList';
import { Note, SettingsPage, SwitchField } from './SettingsKit';
import { useCommonSettings, type CommonSettingsView } from './useCommonSettings';

// Seccion «Permisos y hooks» (2.9.b). Reglas y hooks salen del MISMO fichero y por eso comparten pantalla:
// `settings-common.json` esta restringido por forma a exactamente `hooks` y `permissions.allow/deny`.
//
// Lo que se enseña es la UNION de las cuatro fuentes, cada regla ETIQUETADA con su origen. Es un dato medido: el CLI
// CONCATENA hooks y `permissions.allow` entre fuentes, no los pisa — fingir una precedencia seria mentir sobre lo que va
// a pasar. Solo se EDITA la parte de Mage; los otros tres ficheros son del usuario y del proyecto.
//
// Tres pestañas: Reglas, Hooks y Programas emparejados (la terminal). La conversación elegida decide de dónde se leen
// las tres fuentes del CLI; lo de Mage sale siempre del fichero común, haya o no conversación.

// La etiqueta es la CLAVE del catalogo: se traduce al pintar.
const TABS = [
  { id: 'rules', label: 'settings.permissions.tab.rules' },
  { id: 'hooks', label: 'settings.permissions.tab.hooks' },
  { id: 'clients', label: 'settings.permissions.tab.clients' },
] as const;
type PermissionsTab = (typeof TABS)[number]['id'];
const SELECT_CLASS = 'min-w-0 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[7px] py-[5px] text-[11.5px] text-mg-body';

interface EffectiveState {
  readonly settings: EffectiveSettings | null;
  readonly error: string | null;
}

const NO_EFFECTIVE: EffectiveState = { settings: null, error: null };

// Lo efectivo de UNA conversación de Claude (hoy el CLI no tiene lectura para los demás proveedores). Al cambiar de
// conversación se vacía antes de leer, para no enseñar lo de la anterior como si fuera de la nueva.
function useEffectiveSettings(conversation: Tab | undefined): EffectiveState {
  const [state, setState] = useState<EffectiveState>(NO_EFFECTIVE);
  const cwd = conversation?.cwd;
  const accountDir = conversation === undefined ? undefined : (conversation.resolvedConfigDir ?? conversation.accountId);
  const provider = conversation?.provider;
  useEffect(() => {
    setState(NO_EFFECTIVE);
    if (cwd === undefined || accountDir === undefined || provider !== 'claude') return undefined;
    let cancelled = false;
    window.mage
      .readEffectiveSettings({ cwd, accountDir })
      .then((settings) => {
        if (!cancelled) setState({ settings, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ settings: null, error: describeError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, accountDir, provider]);
  return state;
}

function commonListState(t: Translate, common: CommonSettingsView): RecordListState {
  if (common.error !== null) return { error: t('settings.permissions.fileError', { error: common.error }) };
  return common.parsed === null ? 'loading' : 'ready';
}

function ConversationPicker({ options, selectedId, onChange }: { readonly options: readonly { readonly id: string; readonly label: string }[]; readonly selectedId: string | null; readonly onChange: (id: string) => void }): React.JSX.Element | null {
  const t = useT();
  if (options.length === 0) return null;
  return (
    <label className="flex items-center gap-[8px] text-[11.5px] text-mg-ter">
      {t('settings.permissions.conversation.label')}
      <select data-permissions-conversation="true" aria-label={t('settings.permissions.conversation.aria')} value={selectedId ?? ''} onChange={(e) => onChange(e.target.value)} className={SELECT_CLASS}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

// Lo que no se pudo leer de la conversación elegida: ninguna abierta, otro proveedor o un fallo del CLI.
function EffectiveNotes({ conversation, effective }: { readonly conversation: Tab | undefined; readonly effective: EffectiveState }): React.JSX.Element | null {
  const t = useT();
  if (conversation === undefined) return <Note kind="info">{t('settings.hooks.noTab')}</Note>;
  if (conversation.provider !== 'claude') return <Note kind="info">{t('settings.hooks.otherProvider', { provider: conversation.provider })}</Note>;
  if (effective.error !== null) return <Note kind="err">{effective.error}</Note>;
  if (effective.settings === null) return <p role="status" className="text-[11px] text-mg-ter">{t('settings.permissions.effectiveLoading')}</p>;
  return null;
}

function GroupToggle({ grouped, onChange }: { readonly grouped: boolean; readonly onChange: (on: boolean) => void }): React.JSX.Element {
  const t = useT();
  return (
    <span className="flex items-center gap-[6px] text-[11.5px] text-mg-ter">
      <SwitchField checked={grouped} onChange={onChange} ariaLabel={t('settings.permissions.rules.group')} data={{ 'data-permissions-group': 'true' }} />
      {t('settings.permissions.rules.group')}
    </span>
  );
}

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

// Flechas izquierda/derecha entre pestañas (tablist con roving tabindex). Se para el evento: el tablist de Ajustes, que
// envuelve a este, también escucha flechas.
function moveTab(e: React.KeyboardEvent<HTMLDivElement>, current: PermissionsTab, setTab: (id: PermissionsTab) => void): void {
  const step = ARROW_STEPS[e.key];
  if (step === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  const index = (TABS.findIndex((item) => item.id === current) + step + TABS.length) % TABS.length;
  const next = TABS[index]?.id ?? current;
  setTab(next);
  e.currentTarget.querySelector<HTMLElement>(`[data-permissions-tab="${next}"]`)?.focus();
}

function PermissionTabs({ tab, onTab, counts }: { readonly tab: PermissionsTab; readonly onTab: (tab: PermissionsTab) => void; readonly counts: Readonly<Record<PermissionsTab, number | null>> }): React.JSX.Element {
  const t = useT();
  return (
    <div role="tablist" aria-label={t('settings.permissions.tabsAria')} onKeyDown={(e) => moveTab(e, tab, onTab)} className="flex gap-[4px] border-b border-mg-border-subtle">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          tabIndex={tab === item.id ? 0 : -1}
          data-permissions-tab={item.id}
          data-setting-label={item.label}
          onClick={() => onTab(item.id)}
          className={`-mb-px border-b-2 px-[10px] py-[5px] text-[11.5px] ${tab === item.id ? 'border-mg-focus font-semibold text-mg-body' : 'border-transparent text-mg-sec hover:text-mg-body'}`}
        >
          {t(item.label)} {counts[item.id] !== null && <span className="font-mono text-[10.5px] text-mg-muted">{counts[item.id]}</span>}
        </button>
      ))}
    </div>
  );
}

export function HooksPermissionsSection(): React.JSX.Element {
  const t = useT();
  const tabs = useWorkbenchStore((s) => s.tabs);
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  const [tab, setTab] = useState<PermissionsTab>('rules');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [grouped, setGrouped] = useState(true);
  const choices = conversationChoices(tabs, activeTabId, chosenId);
  const conversation = tabs.find((candidate) => candidate.id === choices.selectedId);
  const effective = useEffectiveSettings(conversation);
  const common = useCommonSettings();
  const clients = useHostClients();
  const ruleRecords = useMemo(
    () => buildRuleRecords({ effective: effective.settings?.rules ?? [], common: common.parsed?.permissions ?? [], fixed: EXTERNAL_ACTION_ASK_RULES }),
    [effective.settings, common.parsed],
  );
  const hookRecords = useMemo(() => buildHookRecords({ effective: effective.settings?.hooks ?? [], common: common.parsed?.hooks ?? [] }), [effective.settings, common.parsed]);
  const state = commonListState(t, common);
  const counts = { rules: ruleRecords.length, hooks: hookRecords.length, clients: clients.loaded ? clients.clients.length : null };
  const rulesSpec = ruleListSpec({ t, items: ruleItems(ruleRecords, grouped), state, head: <GroupToggle grouped={grouped} onChange={setGrouped} />, onRetry: common.reload });
  const hooksSpec = hookListSpec({ t, hooks: hookRecords, state, onRetry: common.reload });
  return (
    <SettingsPage wide>
      <div data-permissions-page="true" className="flex flex-col gap-[10px]">
        {tab !== 'clients' && <ConversationPicker options={choices.options} selectedId={choices.selectedId} onChange={setChosenId} />}
        <PermissionTabs tab={tab} onTab={setTab} counts={counts} />
        <div role="tabpanel" className="flex flex-col gap-[10px]">
          {tab !== 'clients' && <EffectiveNotes conversation={conversation} effective={effective} />}
          {tab === 'rules' && <RecordList spec={rulesSpec} />}
          {tab === 'hooks' && <RecordList spec={hooksSpec} />}
          {tab === 'clients' && <HostClientsTab data={clients} />}
        </div>
      </div>
    </SettingsPage>
  );
}
