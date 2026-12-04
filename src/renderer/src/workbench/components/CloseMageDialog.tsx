import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { CloseAnswer } from '@shared/ipc';
import { useWorkbenchStore } from '../workbenchStore';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { MODAL_PANEL_VARIANTS, MODAL_SCRIM_VARIANTS } from '../motionPresets';
import { countWorkingConversations } from '../backgroundWork';
import { useT } from '../../i18n/uiLanguage';
import { DIALOG_BUTTON_BASE_CLASS, DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS, DIALOG_TITLE_CLASS } from './dialogSkin';

// «¿Cerrar Mage?» (grupo B). Lo pide main al pulsar la X de la ultima ventana con «Preguntar» en
// Configuración › Almacenamiento; main sigue decidiendo (ocultar, salir, recordar) con lo que se
// conteste aqui. Lo que aporta frente al nativo: la estetica de Mage y decir CUANTAS conversaciones
// trabajan, que solo sabe el renderer. `Esc` o clic fuera = Cancelar (la unica respuesta sin efecto).
export function CloseMageDialog(): React.JSX.Element {
  const open = useWorkbenchStore((s) => s.closePromptOpen);
  return <AnimatePresence>{open && <CloseMageBody key="close-mage" />}</AnimatePresence>;
}

function CloseMageBody(): React.JSX.Element {
  const t = useT();
  const answerClosePrompt = useWorkbenchStore((s) => s.answerClosePrompt);
  const working = useWorkbenchStore((s) =>
    countWorkingConversations(
      s.tabs.map((tab) => s.statusByChat[tab.id]),
      Object.values(s.backgroundSessions),
    ),
  );
  const [remember, setRemember] = useState(false);
  const answer = (action: CloseAnswer['action']): void => answerClosePrompt({ action, remember });
  const cancel = (): void => answer('cancel');
  const dialogRef = useDialogA11y({ onClose: cancel });
  // La opcion que no corta nada lleva el foco inicial (y el Enter distraido). Va DESPUES del efecto del
  // hook, que ya guardo a quien devolverle el foco al cerrar y enfoco lo primero (la casilla).
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => primaryRef.current?.focus(), []);

  return (
    <motion.div
      variants={MODAL_SCRIM_VARIANTS}
      initial="initial"
      animate="animate"
      exit="exit"
      // Por encima de Configuración (z-50) y del asistente de primer arranque (z-[60]): la X se puede
      // pulsar con cualquiera de los dos abierto.
      className={`${DIALOG_SCRIM_CLASS} z-[70] flex items-center justify-center`}
      onClick={cancel}
    >
      <motion.div
        variants={MODAL_PANEL_VARIANTS}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-mage-title"
        aria-describedby="close-mage-body"
        data-close-mage-dialog="true"
        onClick={(e) => e.stopPropagation()}
        className={`flex w-[440px] flex-col gap-[12px] p-[18px] ${DIALOG_PANEL_CLASS}`}
      >
        <div id="close-mage-title" className={DIALOG_TITLE_CLASS}>
          {t('dialogs.closeMage.title')}
        </div>
        <div id="close-mage-body" className="flex flex-col gap-[6px] leading-[1.55] text-mg-body2">
          <WorkingNotice working={working} />
          <p>{t('dialogs.closeMage.backgroundNote')}</p>
          <p className="text-ui-md text-mg-muted">{t('dialogs.closeMage.changeLaterNote')}</p>
        </div>
        <label className="inline-flex items-center gap-[7px] text-mg-body2">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t('dialogs.closeMage.remember')}
        </label>
        <div className="mt-[2px] flex justify-end gap-[8px]">
          <DialogButton onClick={cancel}>{t('dialogs.closeMage.cancel')}</DialogButton>
          <DialogButton onClick={() => answer('quit')}>{t('dialogs.closeMage.quit')}</DialogButton>
          <DialogButton primary buttonRef={primaryRef} onClick={() => answer('hide')}>
            {t('dialogs.closeMage.keepInBackground')}
          </DialogButton>
        </div>
      </motion.div>
    </motion.div>
  );
}

// Con cero no se advierte de nada: cerrar no corta ningun trabajo.
function WorkingNotice({ working }: { readonly working: number }): React.JSX.Element | null {
  const t = useT();
  if (working === 0) return null;
  return (
    <p data-close-working={working} className="rounded-mg-ctl border border-mg-border-ctrl bg-mg-window p-[8px_10px] text-mg-body">
      <strong>{t('dialogs.closeMage.workingHeadline', { count: working })}</strong>{' '}
      {t('dialogs.closeMage.workingConsequence', { count: working })}
    </p>
  );
}

export function DialogButton({
  primary = false,
  buttonRef,
  closeTabAction,
  dialogAction,
  disabled = false,
  dataAttrs,
  onClick,
  children,
}: {
  readonly primary?: boolean;
  readonly buttonRef?: React.Ref<HTMLButtonElement>;
  // Marca para medir el diálogo de cerrar una pestaña que trabaja (`data-close-tab-action`).
  readonly closeTabAction?: string;
  // Marca genérica para medir un botón de diálogo (`data-dialog-action`).
  readonly dialogAction?: string;
  readonly disabled?: boolean;
  // Marcas `data-*` propias del diálogo que las mide (p. ej. `data-rewind-confirm`).
  readonly dataAttrs?: Readonly<Record<`data-${string}`, string>>;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const tone = primary
    ? 'bg-mg-primary font-semibold text-mg-primary-ink hover:brightness-[1.06]'
    : 'border border-mg-border-emph text-mg-body hover:bg-mg-hover';
  return (
    <button
      ref={buttonRef}
      type="button"
      data-close-tab-action={closeTabAction}
      data-dialog-action={dialogAction}
      {...dataAttrs}
      disabled={disabled}
      onClick={onClick}
      className={`${DIALOG_BUTTON_BASE_CLASS} ${tone} disabled:opacity-50`}
    >
      {children}
    </button>
  );
}
