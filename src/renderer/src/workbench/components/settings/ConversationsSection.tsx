import { useEffect, useState } from 'react';
import type { KeepAliveStats } from '@shared/ipc';
import {
  IDLE_CLOSE_LIMITS,
  IMPORTED_CONTEXT_LIMITS,
  KEEP_ALIVE_MAX_PAUSE_MAX,
  KEEP_ALIVE_MAX_PAUSE_MIN,
  KEEP_ALIVE_MIN_CONTEXT_MAX,
  KEEP_ALIVE_MIN_CONTEXT_MIN,
  type NewConversationFolder,
  type RunningTabCloseBehavior,
  type ScratchRetention,
} from '@shared/settings';
import { formatMicroUsd } from '@shared/usage';
import { useT } from '../../../i18n/uiLanguage';
import { activeFormatLocale, formatInteger } from '../../../i18n/format';
import { formatTokensShort } from '../../contextView';
import { useWorkbenchStore } from '../../workbenchStore';
import {
  NumberField,
  RangeField,
  SegmentedField,
  SettingsField,
  SettingsGroup,
  SettingsPage,
  SwitchField,
  toSegmentedOptions,
  type OptionDef,
} from './SettingsKit';

const IMPORTED_CONTEXT_STEP = 1_000;

const NEW_FOLDER_OPTIONS = [
  { value: 'scratch', label: 'settings.storage.newFolder.scratch', hint: 'settings.storage.newFolder.scratchHint' },
  { value: 'lastProject', label: 'settings.storage.newFolder.lastProject', hint: 'settings.storage.newFolder.lastProjectHint' },
] as const satisfies readonly OptionDef<NewConversationFolder>[];

const SCRATCH_RETENTION_OPTIONS = [
  { value: 'never', label: 'settings.storage.retention.never', hint: 'settings.storage.retention.neverHint' },
  { value: 'session', label: 'settings.storage.retention.session', hint: 'settings.storage.retention.sessionHint' },
  { value: '7d', label: 'settings.storage.retention.week', hint: 'settings.storage.retention.weekHint' },
  { value: '30d', label: 'settings.storage.retention.month', hint: 'settings.storage.retention.monthHint' },
] as const satisfies readonly OptionDef<ScratchRetention>[];

const RUNNING_TAB_CLOSE_OPTIONS = [
  { value: 'ask', label: 'settings.storage.runningTabClose.ask', hint: 'settings.storage.runningTabClose.askHint' },
  { value: 'background', label: 'settings.storage.runningTabClose.background', hint: 'settings.storage.runningTabClose.backgroundHint' },
  { value: 'stop', label: 'settings.storage.runningTabClose.stop', hint: 'settings.storage.runningTabClose.stopHint' },
] as const satisfies readonly OptionDef<RunningTabCloseBehavior>[];

// Dónde trabaja un chat nuevo, cuánto viven sus carpetas temporales y cómo se cierran los agentes. Todo se aplica
// al momento: no hay Guardar.
export function ConversationsSection(): React.JSX.Element {
  return (
    <SettingsPage>
      <StartGroup />
      <WorkingGroup />
      <KeepAliveGroup />
      <PullRequestsGroup />
    </SettingsPage>
  );
}

function StartGroup(): React.JSX.Element {
  const t = useT();
  const folder = useWorkbenchStore((s) => s.settings.newConversationFolder);
  const setFolder = useWorkbenchStore((s) => s.setNewConversationFolder);
  const retention = useWorkbenchStore((s) => s.settings.scratchRetention);
  const setRetention = useWorkbenchStore((s) => s.setScratchRetention);
  const chars = useWorkbenchStore((s) => s.settings.importedContextMaxChars);
  const setChars = useWorkbenchStore((s) => s.setImportedContextMaxChars);
  return (
    <SettingsGroup title={t('settings.conversations.group.start')}>
      <SettingsField labelKey="settings.storage.newFolder.label" setting="new-conversation-folder">
        <SegmentedField
          value={folder}
          options={toSegmentedOptions(NEW_FOLDER_OPTIONS, t)}
          onChange={setFolder}
          ariaLabel={t('settings.storage.newFolder.label')}
        />
      </SettingsField>
      <SettingsField labelKey="settings.storage.retention.label" hint={t('settings.storage.retention.cliHint')}>
        <SegmentedField
          value={retention}
          options={toSegmentedOptions(SCRATCH_RETENTION_OPTIONS, t)}
          onChange={setRetention}
          ariaLabel={t('settings.storage.retention.label')}
        />
      </SettingsField>
      <SettingsField
        labelKey="settings.storage.importedContext.label"
        setting="imported-context"
        hint={t('settings.storage.importedContext.hint', {
          min: formatInteger(IMPORTED_CONTEXT_LIMITS.min),
          max: formatInteger(IMPORTED_CONTEXT_LIMITS.max),
        })}
      >
        <RangeField
          value={chars}
          min={IMPORTED_CONTEXT_LIMITS.min}
          max={IMPORTED_CONTEXT_LIMITS.max}
          step={IMPORTED_CONTEXT_STEP}
          format={(value) => `${formatInteger(value)} ${t('settings.storage.importedContext.unit')}`}
          onChange={setChars}
          ariaLabel={t('settings.storage.importedContext.aria')}
        />
      </SettingsField>
    </SettingsGroup>
  );
}

function WorkingGroup(): React.JSX.Element {
  const t = useT();
  const behavior = useWorkbenchStore((s) => s.settings.runningTabClose);
  const setBehavior = useWorkbenchStore((s) => s.setRunningTabClose);
  const idleMinutes = useWorkbenchStore((s) => s.settings.idleCloseMinutes);
  const setIdleMinutes = useWorkbenchStore((s) => s.setIdleCloseMinutes);
  return (
    <SettingsGroup title={t('settings.conversations.group.working')}>
      <SettingsField labelKey="settings.storage.runningTabClose.label" setting="running-tab-close">
        <SegmentedField
          value={behavior}
          options={toSegmentedOptions(RUNNING_TAB_CLOSE_OPTIONS, t)}
          onChange={setBehavior}
          ariaLabel={t('settings.storage.runningTabClose.label')}
        />
      </SettingsField>
      <SettingsField labelKey="settings.idleClose.label" setting="idle-close" hint={t('settings.idleClose.hint')}>
        <NumberField
          value={idleMinutes}
          limits={IDLE_CLOSE_LIMITS}
          unit={t('settings.idleClose.unit')}
          onCommit={setIdleMinutes}
          ariaLabel={t('settings.idleClose.label')}
        />
      </SettingsField>
    </SettingsGroup>
  );
}

// Mantener caliente la caché de Claude en conversaciones grandes abiertas. Los dos números no tienen sentido con los
// dos interruptores apagados, y se apagan con ellos. Apagado por defecto en cuentas por clave de API: cada
// mantenimiento se factura como un turno.
function KeepAliveGroup(): React.JSX.Element {
  const t = useT();
  const keepAlive = useWorkbenchStore((s) => s.settings.keepAlive);
  const setKeepAlive = useWorkbenchStore((s) => s.setKeepAlive);
  const allOff = !keepAlive.subscriptionEnabled && !keepAlive.apiKeyEnabled;
  return (
    <SettingsGroup title={t('settings.keepAlive.label')} setting="keep-alive" footer={<KeepAliveLog />}>
      <SettingsField labelKey="settings.keepAlive.subscription" hint={t('settings.keepAlive.subscriptionHint')}>
        <SwitchField
          checked={keepAlive.subscriptionEnabled}
          onChange={(checked) => setKeepAlive({ subscriptionEnabled: checked })}
          ariaLabel={t('settings.keepAlive.subscription')}
        />
      </SettingsField>
      <SettingsField labelKey="settings.keepAlive.apiKey" hint={t('settings.keepAlive.apiKeyHint')}>
        <SwitchField
          checked={keepAlive.apiKeyEnabled}
          onChange={(checked) => setKeepAlive({ apiKeyEnabled: checked })}
          ariaLabel={t('settings.keepAlive.apiKey')}
        />
      </SettingsField>
      <SettingsField labelKey="settings.keepAlive.minContext" hint={t('settings.keepAlive.minContextHint')} disabled={allOff}>
        <NumberField
          value={keepAlive.minContextTokens}
          limits={{ min: KEEP_ALIVE_MIN_CONTEXT_MIN, max: KEEP_ALIVE_MIN_CONTEXT_MAX }}
          unit={t('settings.keepAlive.unitTokens')}
          onCommit={(minContextTokens) => setKeepAlive({ minContextTokens })}
          ariaLabel={t('settings.keepAlive.minContext')}
          disabled={allOff}
        />
      </SettingsField>
      <SettingsField labelKey="settings.keepAlive.maxPause" hint={t('settings.keepAlive.maxPauseHint')} disabled={allOff}>
        <NumberField
          value={keepAlive.maxPauseHours}
          limits={{ min: KEEP_ALIVE_MAX_PAUSE_MIN, max: KEEP_ALIVE_MAX_PAUSE_MAX }}
          unit={t('settings.keepAlive.unitHours')}
          onCommit={(maxPauseHours) => setKeepAlive({ maxPauseHours })}
          ariaLabel={t('settings.keepAlive.maxPause')}
          disabled={allOff}
        />
      </SettingsField>
    </SettingsGroup>
  );
}

type StatsState = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'ready'; readonly stats: KeepAliveStats };

// Línea de estadística al pie del grupo: lo que se lleva gastado en mantenimientos. Se lee una vez al montar.
function KeepAliveLog(): React.JSX.Element | null {
  const t = useT();
  const [state, setState] = useState<StatsState>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    window.mage
      .keepAliveStats()
      .then((stats) => alive && setState({ kind: 'ready', stats }))
      .catch((error: unknown) => {
        console.warn('Keep-alive: no se pudo leer el registro', error);
        if (alive) setState({ kind: 'failed' });
      });
    return () => {
      alive = false;
    };
  }, []);

  if (state.kind === 'loading') return null;
  if (state.kind === 'failed') return <span>{t('settings.keepAlive.statsUnavailable')}</span>;
  const { stats } = state;
  if (stats.count === 0) return <span>{t('settings.keepAlive.statsNone')}</span>;
  return (
    <span>
      {t('settings.keepAlive.stats', {
        count: stats.count,
        read: formatTokensShort(stats.cacheReadTokens),
        written: formatTokensShort(stats.cacheCreationTokens),
        cost: formatMicroUsd(stats.costMicroUsd, activeFormatLocale()),
      })}
    </span>
  );
}

function PullRequestsGroup(): React.JSX.Element {
  const t = useT();
  const ghNoticeDismissed = useWorkbenchStore((s) => s.settings.ghNoticeDismissed);
  const setGhNoticeDismissed = useWorkbenchStore((s) => s.setGhNoticeDismissed);
  const autoArchive = useWorkbenchStore((s) => s.settings.autoArchiveOnPrClose);
  const setAutoArchive = useWorkbenchStore((s) => s.setAutoArchiveOnPrClose);
  const linksOutside = useWorkbenchStore((s) => s.settings.linksOpenExternally);
  const setLinksOutside = useWorkbenchStore((s) => s.setLinksOpenExternally);
  return (
    <SettingsGroup title={t('settings.storage.pullRequests.label')}>
      <SettingsField labelKey="settings.storage.pullRequests.ghNotice" setting="gh-notice" hint={t('settings.storage.pullRequests.ghNoticeHint')}>
        <SwitchField checked={!ghNoticeDismissed} onChange={(checked) => setGhNoticeDismissed(!checked)} ariaLabel={t('settings.storage.pullRequests.ghNotice')} />
      </SettingsField>
      <SettingsField labelKey="settings.storage.pullRequests.autoArchive" hint={t('settings.storage.pullRequests.autoArchiveHint')}>
        <SwitchField checked={autoArchive} onChange={setAutoArchive} ariaLabel={t('settings.storage.pullRequests.autoArchive')} />
      </SettingsField>
      <SettingsField labelKey="settings.storage.links.toggle" setting="links-open-externally" hint={t('settings.storage.links.hint')}>
        <SwitchField checked={linksOutside} onChange={setLinksOutside} ariaLabel={t('settings.storage.links.toggle')} />
      </SettingsField>
    </SettingsGroup>
  );
}
