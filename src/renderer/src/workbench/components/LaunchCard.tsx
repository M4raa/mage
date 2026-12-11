import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Dropdown } from './Dropdown';
import { Icon } from './Icon';
import { providerLabel } from '../accountView';
import { useWorkbenchStore } from '../workbenchStore';
import { DEFAULT_CHOICE, effortAfterModelChange, effortOptionsOf, launchCardPhase, modelOptionsOf, openableConversationOf } from '../launchCards';
import type { LaunchCardPhase, LaunchCardState } from '../launchCards';
import { EASE_ENTER, MOTION_S } from '../motionPresets';
import { useT } from '../../i18n/uiLanguage';

const CARD = 'flex max-w-[380px] min-w-0 flex-col gap-[8px] rounded-mg-card border bg-mg-block px-[11px] py-[9px] text-ui-base transition-[border-color] duration-[var(--mg-dur-slow)] ease-[var(--mg-ease-enter)] motion-reduce:transition-none';
const BORDER_FORM = 'border-mg-border-subtle';
const BORDER_LAUNCHED = 'border-[color-mix(in_srgb,var(--color-mg-ok)_40%,var(--color-mg-border-subtle))]';
// Lanzada, la tarjeta se queda pero apagada: todo menos el tick.
const DIMMABLE = 'transition-opacity duration-[var(--mg-dur-slow)] motion-reduce:transition-none';
const DIMMED = 'opacity-55';
const OPEN_LINK = 'flex-none text-ui-md text-mg-accent-text underline-offset-2 hover:underline';
const BUTTON = 'rounded-mg-ctl border border-mg-border-emph px-[11px] py-[4px] text-ui-md text-mg-body2 hover:bg-mg-hover disabled:opacity-50';
const PRIMARY = 'rounded-mg-ctl bg-mg-primary px-[12px] py-[4px] text-ui-md font-semibold text-mg-primary-ink disabled:opacity-50';
const STATUS_SLOT_PX = 14;
const TICK_FROM_SCALE = 0.6;

// Tarjeta «Lanzar» en la conversación que pidió la sesión: lo heredado ya puesto, y «Lanzar» o «Cancelar». Al lanzar se
// queda (cargando y luego un tick, apagada); descartada, queda en una línea.
export function LaunchCard({ card }: { readonly card: LaunchCardState }): React.JSX.Element {
  const t = useT();
  const phase = launchCardPhase(card);
  if (phase === 'cancelled') return <LaunchCardLine card={card} />;
  return <LaunchCardForm card={card} phase={phase} defaultLabel={t('chat.launchCard.default')} />;
}

interface FormProps {
  readonly card: LaunchCardState;
  readonly phase: Exclude<LaunchCardPhase, 'cancelled'>;
  readonly defaultLabel: string;
}

function LaunchCardForm({ card, phase, defaultLabel }: FormProps): React.JSX.Element {
  const t = useT();
  const launch = useWorkbenchStore((s) => s.launchDelegated);
  const cancel = useWorkbenchStore((s) => s.cancelDelegatedLaunch);
  const account = useWorkbenchStore((s) => s.accounts.find((candidate) => candidate.id === card.accountId)?.alias ?? card.accountId);
  const [model, setModel] = useState(card.model ?? DEFAULT_CHOICE);
  const [effort, setEffort] = useState(card.effort ?? DEFAULT_CHOICE);
  const changeModel = (next: string): void => {
    setModel(next);
    setEffort(effortAfterModelChange(card, next, effort));
  };
  const answering = phase !== 'form' || card.requested !== null;
  const dim = phase === 'launched' ? DIMMED : '';
  return (
    <div className="flex justify-start">
      <div
        data-launch-card={card.childId}
        data-launch-phase={phase}
        data-launch-outcome={phase === 'launched' ? 'launched' : undefined}
        aria-busy={phase === 'launching'}
        className={`${CARD} ${phase === 'launched' ? BORDER_LAUNCHED : BORDER_FORM}`}
      >
        <div className="flex min-w-0 items-start gap-[7px]">
          <LaunchStatusMark phase={phase} />
          <div className={`min-w-0 flex-1 ${DIMMABLE} ${dim}`}>
            <div className="truncate font-semibold text-mg-body" title={card.title}>{card.title}</div>
            <div className="truncate text-ui-md text-mg-muted">{providerLabel(card.provider)} · {account}</div>
            <LaunchHeading card={card} phase={phase} defaultLabel={defaultLabel} />
          </div>
          <OpenConversationLink card={card} />
        </div>
        <div inert={phase !== 'form'} data-launch-controls className={`flex flex-col gap-[8px] ${DIMMABLE} ${dim}`}>
          <div className="flex flex-wrap items-center gap-[8px]">
            <Dropdown value={model} options={modelOptionsOf(card, defaultLabel)} onChange={changeModel} ariaLabel={t('chat.launchCard.model')} triggerData={{ 'data-launch-model': model }} />
            <Dropdown value={effort} options={effortOptionsOf(card, model, defaultLabel)} onChange={setEffort} ariaLabel={t('chat.launchCard.effort')} triggerData={{ 'data-launch-effort': effort }} />
          </div>
          {card.error !== null && <div role="alert" className="text-ui-md text-mg-danger">{card.error}</div>}
          <div className="flex justify-end gap-[6px]">
            <button type="button" data-launch-cancel disabled={answering} onClick={() => void cancel(card.childId)} className={BUTTON}>{t('chat.launchCard.cancel')}</button>
            <button type="button" data-launch-go disabled={answering} onClick={() => void launch(card.childId, { model, effort })} className={PRIMARY}>{t('chat.launchCard.launch')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Las tres cabeceras ocupan la misma celda y solo se ve la de la fase: la tarjeta mide lo que la más larga y no cambia de
// ancho al pulsar.
function LaunchHeading({ card, phase, defaultLabel }: FormProps): React.JSX.Element {
  const t = useT();
  const outcome = card.outcome !== null && card.outcome.launched ? card.outcome : null;
  const modelLabel = card.models.find((entry) => entry.id === outcome?.model)?.label ?? outcome?.model ?? defaultLabel;
  const headings: readonly (readonly [FormProps['phase'], string])[] = [
    ['form', t('chat.launchCard.heading')],
    ['launching', t('chat.launchCard.launching')],
    ['launched', t('chat.launchCard.launched', { model: modelLabel, effort: outcome?.effort ?? defaultLabel })],
  ];
  return (
    <div role="status" className="grid text-ui-md text-mg-muted">
      {headings.map(([key, text]) => (
        <div key={key} data-launch-status={key === phase ? '' : undefined} className={`[grid-area:1/1] ${key === phase ? '' : 'invisible'}`}>{text}</div>
      ))}
    </div>
  );
}

// Hueco fijo arriba a la izquierda, reservado también en el formulario para que nada se mueva: el spinner mientras se
// lanza y el tick cuando ya está. Con la tarjeta ya lanzada al montar (al recargar), el tick sale sin animación.
function LaunchStatusMark({ phase }: { readonly phase: FormProps['phase'] }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="mt-[3px] flex flex-none items-center justify-center" style={{ width: STATUS_SLOT_PX, height: STATUS_SLOT_PX }}>
      {phase !== 'form' && <AnimatePresence mode="wait" initial={false}>
        {phase === 'launching' ? (
          <motion.span key="spinner" data-launch-spinner exit={{ opacity: 0, transition: { duration: MOTION_S.fast } }} className="flex">
            <span className="inline-block h-[12px] w-[12px] animate-spin rounded-full border-2 border-mg-ter border-t-transparent" />
          </motion.span>
        ) : (
          <motion.span
            key="tick"
            data-launch-tick
            initial={{ opacity: 0, scale: TICK_FROM_SCALE }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: MOTION_S.slow, ease: EASE_ENTER }}
            className="flex text-mg-ok"
          >
            <Icon name="check" size={STATUS_SLOT_PX} />
          </motion.span>
        )}
      </AnimatePresence>}
    </span>
  );
}

// Una independiente lanzada enlaza a su conversación, a opacidad plena (lo único vivo de la tarjeta apagada).
function OpenConversationLink({ card }: { readonly card: LaunchCardState }): React.JSX.Element | null {
  const t = useT();
  const open = useWorkbenchStore((s) => s.openLaunchedConversation);
  const conversationId = openableConversationOf(card);
  if (conversationId === null) return null;
  return (
    <button type="button" data-launch-open={conversationId} onClick={() => void open(conversationId)} className={OPEN_LINK}>
      {t('chat.launchCard.open')}
    </button>
  );
}

function LaunchCardLine({ card }: { readonly card: LaunchCardState }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex justify-start">
      <div data-launch-card={card.childId} data-launch-phase="cancelled" data-launch-outcome="cancelled" className="truncate text-ui-lg text-mg-muted" title={card.title}>
        {card.title} · {t('chat.launchCard.notLaunched')}
      </div>
    </div>
  );
}
