import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { MODAL_PANEL_VARIANTS, MODAL_SCRIM_VARIANTS } from '../motionPresets';
import type { AccountSwitchPrompt } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { displayTitle } from '../conversationTitle';
import { describeError } from '../describeError';
import { DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS, DIALOG_TITLE_CLASS } from './dialogSkin';

// «¿Migrar la conversacion?» al pulsar otra cuenta con una conversacion PARADA abierta (P-026 2.7, D5).
// Sin «recordar mi eleccion» (D6): se pregunta cada vez. `Esc` cancela: ni se cambia de cuenta.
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

  // Antes era «Solo cambiar de cuenta», pero desde que la cuenta activa sigue a la pestaña enfocada
  // (P-028, 26) ese cambio se deshacia al siguiente clic. Lo coherente es un chat nuevo en la destino.
  const newChatInDest = (): void => {
    close();
    setActiveAccount(prompt.destAccountId);
    void createConversation();
  };
  const handoff = (): void => {
    setBusy(true);
    setError(null);
    continueWithHistoryIn(prompt.tabId, prompt.destAccountId)
      .then(close)
      .catch((err: unknown) => setError(err instanceof Error ? describeError(err) : String(err)))
      .finally(() => setBusy(false));
  };
  const migrate = (): void => {
    setBusy(true);
    setError(null);
    continueInAccount(prompt.tabId, prompt.destAccountId)
      .then(close)
      .catch((err: unknown) => setError(err instanceof Error ? describeError(err) : String(err)))
      .finally(() => setBusy(false));
  };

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
        {/* P-028, 27: migrar no es lo mismo segun donde viva la conversacion. */}
        <p className="text-ui-md leading-[1.5] text-mg-muted" data-account-switch-note={crossProvider ? 'history' : 'move'}>
          {crossProvider
            ? t('accounts.switch.note.crossProvider', { alias, toolsAsText: dest?.providerId === 'agy' ? 'yes' : 'no' })
            : t('accounts.switch.note.sameProvider', { alias })}
        </p>
        {error !== null && (
          <div role="alert" className="text-ui-md text-mg-danger">
            {t('accounts.switch.error', { error })}
          </div>
        )}
        <div className="mt-[2px] flex flex-wrap justify-end gap-[8px]">
          <button
            onClick={newChatInDest}
            disabled={busy}
            className="rounded-mg-ctl border border-mg-border-emph px-[12px] py-[6px] text-mg-body2 hover:bg-mg-hover disabled:opacity-50"
          >
            {t('accounts.switch.newChat', { alias })}
          </button>
          {crossProvider && (
            <button
              onClick={handoff}
              disabled={busy}
              data-account-switch-handoff="true"
              className="rounded-mg-ctl border border-mg-border-emph px-[12px] py-[6px] text-mg-body2 hover:bg-mg-hover disabled:opacity-50"
            >
              {t('accounts.switch.handoff')}
            </button>
          )}
          <button
            onClick={migrate}
            disabled={busy}
            className="rounded-mg-ctl bg-mg-primary px-[12px] py-[6px] font-semibold text-mg-primary-ink disabled:opacity-50"
          >
            {busy ? t('accounts.switch.migrating') : t('accounts.switch.migrate', { alias })}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
