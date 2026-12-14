import { useEffect, useRef, useState } from 'react';
import type { LocalServer } from '@shared/ipc';
import { useWorkbenchStore } from '../../workbenchStore';
import { agentRows, hasUsableAgent, type CliAgentRow, type LocalAgentRow } from '../../onboarding';
import type { CliAgentId } from '../../agentInstall';
import { CLAUDE_CLI_SOURCE_KEYS } from '../../claudeCliNotice';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { CopyButton } from '../CopyButton';
import { Icon } from '../Icon';
import { ActionBar, PRIMARY_BUTTON_CLASS, QUIET_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, StepBody } from './welcomeLayout';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';

// «Tus IAs»: una fila por IA con lo que midió main y, si falta, el comando oficial para copiarlo. Mage nunca ejecuta el
// instalador. Sin ninguna IA utilizable, «Siguiente» no lleva a ningún sitio y la lista se recomprueba sola al volver
// el foco a la ventana (el usuario ha ido a la terminal a instalar).

// Entre dos recomprobaciones por foco: alternar ventanas no lanza una medida en cada cambio.
const FOCUS_RECHECK_MIN_INTERVAL_MS = 2000;

// Iniciales de producto, no se traducen.
const MONOGRAMS: Readonly<Record<CliAgentId, string>> = { claude: 'C', agy: 'G', codex: 'X' };

type BadgeTone = 'ok' | 'off';

const BADGE_CLASS: Readonly<Record<BadgeTone, string>> = {
  ok: 'border-mg-ok text-mg-ok',
  off: 'border-mg-border-ctrl text-mg-ter',
};

const CLI_STATE_LABELS = {
  ok: 'welcome.agents.ready',
  missing: 'welcome.agents.missing',
  broken: 'welcome.agents.broken',
} as const satisfies Readonly<Record<CliAgentRow['state'], MessageKey>>;

export interface AgentsStepProps {
  readonly position: { readonly current: number; readonly total: number };
  readonly onBack: (() => void) | null; // null = solo este paso (la compuerta), sin «Atrás»
  readonly onNext: () => void;
}

export function AgentsStep({ position, onBack, onNext }: AgentsStepProps): React.JSX.Element {
  const t = useT();
  const detection = useWorkbenchStore((s) => s.agentDetection);
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const recheckAgents = useWorkbenchStore((s) => s.recheckAgents);
  const checking = useWorkbenchStore((s) => s.agentsChecking);
  const usable = hasUsableAgent(detection, customProviders);
  // Sin ninguna IA, el primer comando ya se ve abierto; «Cómo instalar» abre el de otra.
  const [opened, setOpened] = useState<CliAgentId | null>(null);
  useRecheckOnFocus(!usable, recheckAgents);

  const rows = detection === null ? null : agentRows(detection, customProviders, navigator.platform);
  const firstMissing = rows?.find((row): row is CliAgentRow => row.kind === 'cli' && row.state !== 'ok')?.id ?? null;
  const expanded = opened ?? (usable ? null : firstMissing);
  const eyebrow = position.total > 1 ? t('welcome.stepOf', { current: position.current, total: position.total }) : undefined;

  return (
    <>
      <StepBody eyebrow={eyebrow} title={usable || detection === null ? t('welcome.agents.title') : t('welcome.agents.titleNone')}>
        {detection !== null && !usable && (
          <div role="alert" className="flex gap-[8px] rounded-mg-card border border-mg-warn-border bg-mg-warn-bg p-[8px_12px] text-ui-lg leading-[1.45] text-mg-warn-text">
            <Icon name="warning" size={13} className="mt-[3px] flex-none" />
            <span>
              <b>{t('welcome.agents.noneEmphasis')}</b> {t('welcome.agents.noneText')}
            </span>
          </div>
        )}
        {rows === null ? (
          <p role="status" className="text-ui-lg text-mg-ter">
            {t('welcome.agents.checking')}
          </p>
        ) : (
          <div className="flex flex-col gap-[8px]">
            {rows.map((row) =>
              row.kind === 'cli' ? (
                <CliRow key={row.id} row={row} expanded={expanded === row.id} onExpand={() => setOpened(row.id)} />
              ) : (
                <LocalRow key="local" row={row} />
              ),
            )}
          </div>
        )}
      </StepBody>
      <ActionBar>
        {onBack !== null && (
          <button type="button" onClick={onBack} className={QUIET_BUTTON_CLASS}>
            {t('welcome.back')}
          </button>
        )}
        {usable ? <span className="text-ui-md text-mg-ter">{t('welcome.agents.enough')}</span> : <RecheckControls checking={checking} onRecheck={() => void recheckAgents()} />}
        <button
          type="button"
          data-welcome-action="next"
          aria-disabled={!usable}
          onClick={usable ? onNext : undefined}
          className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}
        >
          {t('welcome.next')}
        </button>
      </ActionBar>
    </>
  );
}

function RecheckControls({ checking, onRecheck }: { readonly checking: boolean; readonly onRecheck: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <>
      <button type="button" data-welcome-action="recheck" disabled={checking} onClick={onRecheck} className={SECONDARY_BUTTON_CLASS}>
        {checking ? t('welcome.agents.checking') : t('welcome.agents.recheck')}
      </button>
      <span className="flex items-center gap-[6px] text-ui-md text-mg-ter">
        <span aria-hidden="true" className="size-[7px] rounded-full bg-mg-primary" />
        {t('welcome.agents.autoCheck')}
      </span>
    </>
  );
}

// El usuario instala en su terminal y vuelve: al recuperar la ventana el foco, se mide otra vez.
function useRecheckOnFocus(enabled: boolean, recheck: () => Promise<void>): void {
  const lastRun = useRef(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const onFocus = (): void => {
      const now = Date.now();
      if (now - lastRun.current < FOCUS_RECHECK_MIN_INTERVAL_MS) return;
      lastRun.current = now;
      void recheck();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled, recheck]);
}

function Badge({ tone, text }: { readonly tone: BadgeTone; readonly text: string }): React.JSX.Element {
  return <span className={`flex-none rounded-full border px-[9px] py-[1px] text-ui-md ${BADGE_CLASS[tone]}`}>{text}</span>;
}

function Monogram({ text }: { readonly text: React.ReactNode }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="flex size-[28px] flex-none items-center justify-center rounded-mg-ctl border border-mg-border-ctrl font-mono text-ui-md font-semibold text-mg-body">
      {text}
    </span>
  );
}

function RowFrame({ agent, state, children }: { readonly agent: string; readonly state: string; readonly children: React.ReactNode }): React.JSX.Element {
  const border = state === 'ok' ? 'border-mg-ok/40' : 'border-mg-border-subtle';
  return (
    <div data-welcome-agent={agent} data-welcome-state={state} className={`flex flex-col gap-[8px] rounded-mg-card border bg-mg-block p-[9px_12px] ${border}`}>
      {children}
    </div>
  );
}

function CliRow({ row, expanded, onExpand }: { readonly row: CliAgentRow; readonly expanded: boolean; readonly onExpand: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <RowFrame agent={row.id} state={row.state}>
      <div className="flex items-center gap-[10px]">
        <Monogram text={MONOGRAMS[row.id]} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-ui-lg font-semibold text-mg-text">{row.name}</span>
          <span className="truncate font-mono text-ui-sm text-mg-ter">{cliSubtitle(row, t)}</span>
        </div>
        {row.state !== 'ok' && !expanded && (
          <button type="button" onClick={onExpand} className={SECONDARY_BUTTON_CLASS}>
            {t('welcome.agents.howToInstall')}
          </button>
        )}
        <Badge tone={row.state === 'ok' ? 'ok' : 'off'} text={t(CLI_STATE_LABELS[row.state])} />
      </div>
      {row.state !== 'ok' && expanded && <InstallCommand command={row.command} guide={row.guide} />}
    </RowFrame>
  );
}

function cliSubtitle(row: CliAgentRow, t: ReturnType<typeof useT>): string {
  if (row.state === 'missing') return t('welcome.agents.notOnThisComputer', { command: row.id });
  if (row.state === 'broken') return row.detail ?? '';
  const source = row.source === null ? [] : [t(CLAUDE_CLI_SOURCE_KEYS[row.source])];
  return [row.version, ...source, row.path].join(' · ');
}

function InstallCommand({ command, guide }: { readonly command: string; readonly guide: string }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex items-center gap-[8px] pl-[38px]">
      <code data-welcome-command="" className="min-w-0 flex-1 select-all truncate rounded-mg-ctl border border-mg-border-subtle bg-mg-code px-[8px] py-[4px] font-mono text-ui-sm text-mg-body">
        {command}
      </code>
      <CopyButton text={command} label={t('welcome.agents.copyCommand')} />
      <ExternalLink url={guide} text={t('welcome.agents.guide')} />
    </div>
  );
}

function ExternalLink({ url, text }: { readonly url: string; readonly text: string }): React.JSX.Element {
  const open = (): void => {
    window.mage.openExternal(url).catch((err: unknown) => console.warn('No se pudo abrir la guía:', describeError(err)));
  };
  return (
    <button type="button" onClick={open} className="flex flex-none items-center gap-[3px] text-ui-md text-mg-accent-text underline underline-offset-2 hover:opacity-80">
      {text}
      <Icon name="external" size={11} />
    </button>
  );
}

function LocalRow({ row }: { readonly row: LocalAgentRow }): React.JSX.Element {
  const t = useT();
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  const registered = row.providers.length > 0;
  const servers = row.servers ?? [];
  const state = localRowState(registered, servers.length);
  return (
    <RowFrame agent="local" state={state}>
      <div className="flex items-center gap-[10px]">
        <Monogram text={<Icon name="plug" size={13} />} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-ui-lg font-semibold text-mg-text">{t('welcome.agents.localTitle')}</span>
          <span className="truncate font-mono text-ui-sm text-mg-ter">{registered ? row.providers.join(' · ') : t('welcome.agents.localHint')}</span>
        </div>
        {!registered && servers.length === 0 && (
          <button type="button" data-welcome-action="use-server" onClick={() => openSettings('providers')} className={SECONDARY_BUTTON_CLASS}>
            {t('welcome.agents.useServer')}
          </button>
        )}
        <LocalBadge registered={registered} servers={row.servers} />
      </div>
      {!registered && servers.map((server) => <LocalServerRow key={server.baseUrl} server={server} />)}
      {!registered && servers.length === 0 && (
        <div className="flex flex-wrap gap-[12px] pl-[38px]">
          {row.guides.map((guide) => (
            <ExternalLink key={guide.label} url={guide.url} text={guide.label} />
          ))}
        </div>
      )}
    </RowFrame>
  );
}

function localRowState(registered: boolean, serverCount: number): 'ok' | 'found' | 'missing' {
  if (registered) return 'ok';
  return serverCount > 0 ? 'found' : 'missing';
}

// Sin sondear (ya hay otra IA) no se afirma nada; sondeado y sin respuesta, «Ninguna responde».
function LocalBadge({ registered, servers }: { readonly registered: boolean; readonly servers: readonly LocalServer[] | null }): React.JSX.Element | null {
  const t = useT();
  if (registered) return <Badge tone="ok" text={t('welcome.agents.localRegistered')} />;
  if (servers === null) return null;
  return servers.length > 0 ? <Badge tone="ok" text={t('welcome.agents.localResponds')} /> : <Badge tone="off" text={t('welcome.agents.localNone')} />;
}

function LocalServerRow({ server }: { readonly server: LocalServer }): React.JSX.Element {
  const t = useT();
  const registerLocalServer = useWorkbenchStore((s) => s.registerLocalServer);
  const [error, setError] = useState<string | null>(null);
  const register = (): void => {
    setError(null);
    // La capa va por encima de los avisos: el fallo se dice aquí.
    registerLocalServer(server).catch((err: unknown) => setError(t('welcome.agents.registerFailed', { error: describeError(err) })));
  };
  return (
    <div data-welcome-server={server.baseUrl} className="flex flex-col gap-[4px] pl-[38px]">
      <div className="flex items-center gap-[8px]">
        <span className="min-w-0 flex-1 truncate font-mono text-ui-sm text-mg-body2">
          {server.label} · {server.baseUrl} · {server.models.join(', ')}
        </span>
        <button type="button" data-welcome-action="register-server" onClick={register} className={PRIMARY_BUTTON_CLASS}>
          {t('welcome.agents.register')}
        </button>
      </div>
      {error !== null && (
        <span role="alert" className="text-ui-md text-mg-danger">
          {error}
        </span>
      )}
    </div>
  );
}
