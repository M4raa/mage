import { useLocalPopover } from '../localPopovers';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { menuVariantsFor } from '../motionPresets';
import { MENU_ITEM_CLASS, MENU_ITEM_DISABLED_CLASS, MENU_PANEL_CLASS } from './menuSkin';
import type { SendNowAvailability } from '../sendNow';
import { renderLocalized } from '@shared/i18n/localizedText';
import { Icon } from './Icon';
import { AnimatedGlyph } from './AnimatedIcon';
import { useT } from '../../i18n/uiLanguage';

// Controles de envío de la barra: sin turno, el ⏎ de siempre; con turno, «Parar» y el botón
// dividido «A la cola ▾ Enviar ahora». La decisión de a dónde va el mensaje es de main: aquí solo se elige el modo.
export interface SendControlsProps {
  readonly running: boolean;
  readonly canSend: boolean;
  readonly sendNow: SendNowAvailability;
  // Atajos efectivos para los textos (null si el usuario dejó la acción sin atajo).
  readonly queueKeys: string | null;
  readonly sendNowKeys: string | null;
  readonly onSend: () => void;
  readonly onSendNow: () => void;
  readonly onInterrupt: () => void;
}

export function SendControls(props: SendControlsProps): React.JSX.Element {
  if (!props.running) return <SendButton canSend={props.canSend} onSend={props.onSend} />;
  // Miden ≈20 px: van centrados en la ranura de 28 px de la última línea, como los botones cuadrados de la caja.
  return (
    <div className="flex h-[28px] shrink-0 items-center gap-[8px] self-end">
      <StopButton onInterrupt={props.onInterrupt} />
      <SplitSend {...props} />
    </div>
  );
}

// Parar la acción en curso: el chat vuelve a reposo al instante y la interrupción sale a la vez (o en cuanto el agente
// pueda aceptarla).
function StopButton({ onInterrupt }: { readonly onInterrupt: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <button
      onClick={onInterrupt}
      data-tip={t('prompt.stop.tip')}
      aria-label={t('prompt.stop.ariaLabel')}
      className="shrink-0 cursor-pointer rounded-full border border-mg-danger-border bg-mg-danger-bg px-[9px] py-[2px] text-ui-sm font-semibold text-mg-danger hover:opacity-90"
    >
      <Icon name="stop" size={11} /> {t('prompt.stop.button')}
    </button>
  );
}

// Envía con la misma acción que Enter (sendFromButton).
function SendButton({ canSend, onSend }: { readonly canSend: boolean; readonly onSend: () => void }): React.JSX.Element {
  const t = useT();
  // Sube el contador en cada envío: relanza el «salto» del glifo.
  const [sent, setSent] = useState(0);
  return (
    <button
      onClick={() => {
        setSent((n) => n + 1);
        onSend();
      }}
      disabled={!canSend}
      aria-label={t('prompt.send.ariaLabel')}
      data-tip={t('prompt.send.tip')}
      className="flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center rounded-mg-ctl bg-mg-primary text-mg-primary-ink transition-opacity duration-90 ease-out hover:opacity-90 disabled:cursor-default disabled:bg-mg-hover disabled:text-mg-muted"
    >
      <AnimatedGlyph animation="lift" trigger={sent}><Icon name="enter" size={15} /></AnimatedGlyph>
    </button>
  );
}

// Mismas clases que el ⏎; cada mitad pone sus esquinas y su relleno.
const SPLIT_BUTTON_CLASS =
  'cursor-pointer border border-mg-border-ctrl py-[1px] text-ui-sm text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover disabled:cursor-default disabled:text-mg-muted disabled:opacity-60 disabled:hover:bg-transparent';

function SplitSend(props: SendControlsProps): React.JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  useLocalPopover(open);
  const sendNow = (): void => {
    setOpen(false);
    props.onSendNow();
  };
  const closeOnEscape = (e: React.KeyboardEvent): void => {
    if (e.key !== 'Escape' || !open) return;
    // El Escape que cierra el menú es SUYO: sin esto llega al atajo global (window) e interrumpe el turno.
    e.stopPropagation();
    e.preventDefault();
    setOpen(false);
  };
  const menuTip = t('prompt.sendMenu.ariaLabel');
  return (
    <div className="relative flex shrink-0" data-send-split="true" onKeyDown={closeOnEscape}>
      <button
        data-send-queue="true"
        onClick={props.onSend}
        disabled={!props.canSend}
        aria-label={t('prompt.queueSend.button')}
        data-tip={t('prompt.queueSend.tip', { keys: props.queueKeys ?? '' })}
        className={`${SPLIT_BUTTON_CLASS} rounded-l-full px-[9px]`}
      >
        {t('prompt.queueSend.button')}
      </button>
      <button
        data-send-menu="true"
        onClick={() => setOpen((v) => !v)}
        aria-label={menuTip}
        data-tip={menuTip}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`${SPLIT_BUTTON_CLASS} rounded-r-full border-l-0 px-[5px]`}
      >
        <Icon name="chevron" size={9} className="rotate-90" />
      </button>
      <AnimatePresence>{open && <SendNowMenu {...props} onClose={() => setOpen(false)} onPick={sendNow} />}</AnimatePresence>
    </div>
  );
}

// Menú hacia ARRIBA (la barra está abajo), con el mismo cierre al pulsar fuera que el menú «⋯».
function SendNowMenu(props: SendControlsProps & { readonly onClose: () => void; readonly onPick: () => void }): React.JSX.Element {
  const t = useT();
  const enabled = props.canSend && props.sendNow.enabled;
  const tip = props.sendNow.enabled ? t('prompt.sendNow.tip', { keys: props.sendNowKeys ?? '' }) : renderLocalized(t, props.sendNow.reason);
  return (
    <>
      <div className="fixed inset-0 z-10" onClick={props.onClose} />
      <motion.div
        variants={menuVariantsFor('up')}
        initial="initial"
        animate="animate"
        exit="exit"
        role="menu"
        className={`absolute bottom-full right-0 z-20 mb-[6px] w-[190px] overflow-hidden ${MENU_PANEL_CLASS}`}
      >
        <button
          role="menuitem"
          data-send-now="true"
          onClick={props.onPick}
          disabled={!enabled}
          data-tip={tip}
          className={`${MENU_ITEM_CLASS} ${MENU_ITEM_DISABLED_CLASS}`}
        >
          {t('prompt.sendNow.label')}
          {props.sendNowKeys !== null && <span className="ml-auto text-ui-xs text-mg-muted">{props.sendNowKeys}</span>}
        </button>
      </motion.div>
    </>
  );
}
