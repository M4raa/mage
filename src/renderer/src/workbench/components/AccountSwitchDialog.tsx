import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { MigrationEstimate, MigrationMode } from '@shared/conversations';
import { formatInteger } from '../../i18n/format';
import { useWorkbenchStore } from '../workbenchStore';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { MODAL_PANEL_VARIANTS, MODAL_SCRIM_VARIANTS } from '../motionPresets';
import type { AccountSwitchPrompt } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { displayTitle } from '../conversationTitle';
import { describeError } from '../describeError';
import { DialogButton } from './CloseMageDialog';
import { DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS, DIALOG_TITLE_CLASS } from './dialogSkin';

// «¿Migrar la conversación?» al pulsar otra cuenta con una conversación parada abierta. Sin «recordar mi
// elección»: se pregunta cada vez. `Esc` cancela: ni se cambia de cuenta.
export function AccountSwitchDialog(): React.JSX.Element {
  const prompt = useWorkbenchStore((s) => s.accountSwitchPrompt);
  return <AnimatePresence>{prompt !== null && <AccountSwitchBody key="account-switch" prompt={prompt} />}</AnimatePresence>;
}

function AccountSwitchBody({ prompt }: { readonly prompt: AccountSwitchPrompt }): React.JSX.Element {
  const close = useWorkbenchStore((s) => s.closeAccountSwitchPrompt);
  const setActiveAccount = useWorkbenchStore((s) => s.setActiveAccount);
  const continueInAccount = useWorkbenchStore((s) => s.continueInAccount);
  const createConversation = useWorkbenchStore((s) => s.createConversation);
  const continueWithHistoryIn = useWorkbenchStore((s) => s.continueWithHistoryIn);
  const copyLightIn = useWorkbenchStore((s) => s.copyLightIn);
  const estimate = useMigrationEstimate(prompt);
  const [mode, setMode] = useState<MigrationMode>('full');
  const dest = useWorkbenchStore((s) => s.accounts.find((a) => a.id === prompt.destAccountId));
  const t = useT();
  const tabTitle = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === prompt.tabId)?.title);
  const title = tabTitle === undefined ? t('accounts.switch.thisConversation') : displayTitle(tabTitle, t);
  // Entre cuentas de Claude la transcripción se mueve; con otro CLI cada uno guarda la suya, así que la
  // conversación sigue en la destino como una nueva que arranca con su historial como contexto.
  const crossProvider = useWorkbenchStore((s) => ![prompt.sourceAccountId, prompt.destAccountId].every((id) => s.accounts.find((a) => a.id === id)?.providerId === 'claude'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useDialogA11y({ onClose: close });
  const alias = dest?.alias ?? prompt.destAccountId;

  // La cuenta activa sigue a la pestaña enfocada, así que «solo cambiar de cuenta» se desharía al siguiente clic:
  // lo coherente es un chat nuevo en la cuenta destino.
  const newChatInDest = (): void => {
    close();
    setActiveAccount(prompt.destAccountId);
    void createConversation();
  };
  const run = (action: (tabId: string, destAccountId: string) => Promise<void>): void => {
    setBusy(true);
    setError(null);
    action(prompt.tabId, prompt.destAccountId)
      .then(close)
      .catch((err: unknown) => setError(err instanceof Error ? describeError(err) : String(err)))
      .finally(() => setBusy(false));
  };
  const handoff = (): void => run(continueWithHistoryIn);
  const migrate = (): void => run(mode === 'light' ? copyLightIn : continueInAccount);

  return (
    <motion.div
      variants={MODAL_SCRIM_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      className={`${DIALOG_SCRIM_CLASS} z-50 flex items-center justify-center`}
      onClick={close}
    >
      <motion.div
        variants={MODAL_PANEL_VARIANTS}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-switch-title"
        data-account-switch-dialog="true"
        onClick={(e) => e.stopPropagation()}
        className={`flex w-[420px] flex-col gap-[12px] p-[18px] ${DIALOG_PANEL_CLASS}`}
      >
        <div id="account-switch-title" className={DIALOG_TITLE_CLASS}>
          {t('accounts.switch.title', { alias })}
        </div>
        <p className="leading-[1.5] text-mg-body2">
          {t('accounts.switch.question.start', { title })}{' '}<strong>{alias}</strong>{' '}{t('accounts.switch.question.end')}
        </p>
        <fieldset className="flex flex-col gap-[8px]" disabled={busy}>
          <legend className="sr-only">{t('accounts.switch.mode.legend')}</legend>
          <ModeOption mode="full" selected={mode} onSelect={setMode} label={t('accounts.switch.mode.full')} tokens={estimate.status === 'ready' ? estimate.value.fullTokens : estimate.status}>
            {/* Migrar no es lo mismo según dónde viva la conversación. */}
            <span data-account-switch-note={crossProvider ? 'history' : 'move'}>
              {crossProvider
                ? t('accounts.switch.note.crossProvider', { alias, toolsAsText: dest?.providerId === 'agy' ? 'yes' : 'no' })
                : t('accounts.switch.note.sameProvider', { alias })}
            </span>
          </ModeOption>
          <ModeOption mode="light" selected={mode} onSelect={setMode} label={t('accounts.switch.mode.light')} tokens={estimate.status === 'ready' ? estimate.value.lightTokens : estimate.status}>
            {t('accounts.switch.mode.lightNote', { alias })}
          </ModeOption>
          <span className="text-ui-sm text-mg-muted">{t('accounts.switch.mode.estimateNote')}</span>
        </fieldset>
        {error !== null && (
          <div role="alert" className="text-ui-md text-mg-danger">
            {t('accounts.switch.error', { error })}
          </div>
        )}
        <div className="mt-[2px] flex flex-wrap justify-end gap-[8px]">
          <DialogButton onClick={newChatInDest} disabled={busy}>
            {t('accounts.switch.newChat', { alias })}
          </DialogButton>
          {crossProvider && (
            <DialogButton onClick={handoff} disabled={busy} dataAttrs={{ 'data-account-switch-handoff': 'true' }}>
              {t('accounts.switch.handoff')}
            </DialogButton>
          )}
          <DialogButton primary onClick={migrate} disabled={busy} dataAttrs={{ 'data-account-switch-confirm': mode }}>
            {busy ? t('accounts.switch.migrating') : t(mode === 'light' ? 'accounts.switch.copy' : 'accounts.switch.migrate', { alias })}
          </DialogButton>
        </div>
      </motion.div>
    </motion.div>
  );
}

type EstimateState =
  | { readonly status: 'pending' }
  | { readonly status: 'failed' }
  | { readonly status: 'ready'; readonly value: MigrationEstimate };

// El coste de cada modo lo calcula main leyendo la conversación: mientras tanto se dice, y si no se puede, también (se
// puede migrar igual).
function useMigrationEstimate(prompt: AccountSwitchPrompt): EstimateState {
  const estimateMigration = useWorkbenchStore((s) => s.estimateMigration);
  const [state, setState] = useState<EstimateState>({ status: 'pending' });
  useEffect(() => {
    let live = true;
    estimateMigration(prompt.tabId, prompt.destAccountId)
      .then((value) => { if (live) setState({ status: 'ready', value }); })
      .catch((err: unknown) => {
        console.warn('No se pudo estimar el coste de migrar:', describeError(err));
        if (live) setState({ status: 'failed' });
      });
    return () => { live = false; };
  }, [estimateMigration, prompt.tabId, prompt.destAccountId]);
  return state;
}

function ModeOption({ mode, selected, onSelect, label, tokens, children }: {
  readonly mode: MigrationMode;
  readonly selected: MigrationMode;
  readonly onSelect: (mode: MigrationMode) => void;
  readonly label: string;
  readonly tokens: number | 'pending' | 'failed';
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const t = useT();
  const checked = mode === selected;
  return (
    <label className={`flex cursor-pointer gap-[8px] rounded-mg-ctl border p-[8px_10px] ${checked ? 'border-mg-border-emph bg-mg-sel' : 'border-mg-border-subtle hover:bg-mg-hover'}`}>
      <input type="radio" name="migration-mode" data-migration-mode={mode} checked={checked} onChange={() => onSelect(mode)} className="mt-[3px] flex-none" />
      <span className="flex min-w-0 flex-col gap-[2px]">
        <span className="flex flex-wrap items-baseline gap-x-[8px]">
          <span className="font-semibold text-mg-body2">{label}</span>
          <span data-migration-cost={mode} {...(typeof tokens === 'number' ? { 'data-migration-tokens': String(tokens) } : {})} className="text-ui-md text-mg-muted">
            {costText(tokens, t)}
          </span>
        </span>
        <span className="text-ui-md leading-[1.5] text-mg-muted">{children}</span>
      </span>
    </label>
  );
}

function costText(tokens: number | 'pending' | 'failed', t: ReturnType<typeof useT>): string {
  if (tokens === 'pending') return t('accounts.switch.mode.costPending');
  if (tokens === 'failed') return t('accounts.switch.mode.costUnknown');
  return t('accounts.switch.mode.cost', { tokens: formatInteger(tokens) });
}
