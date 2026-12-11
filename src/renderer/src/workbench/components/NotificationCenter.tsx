import { useLocalPopover } from '../localPopovers';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AnimatedIcon } from './AnimatedIcon';
import { Icon } from './Icon';
import { NotificationContent } from './NotificationToasts';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { menuVariantsFor } from '../motionPresets';
import { useT } from '../../i18n/uiLanguage';
import { unreadBadgeText, unreadCount } from '../notifications';
import { clearNotificationHistory, markNotificationsRead, useNotificationStore } from '../notificationStore';
import { formatClockTime } from '../../i18n/format';

// Campana de la cabecera con el centro de notificaciones: las ultimas de esta ventana (en
// memoria, no se persisten), marcar como leidas y limpiar. Descartar un toast no lo quita de aqui.
export function NotificationBell(): React.JSX.Element {
  const t = useT();
  const [open, setOpen] = useState(false);
  useLocalPopover(open);
  const unread = useNotificationStore(unreadCount);
  const ring = useRingCount(unread);
  const label = unread === 0 ? t('notifications.center.bellLabel') : t('notifications.center.bellLabelUnread', { count: unread });
  return (
    <div className="relative flex items-center" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-tip={t('notifications.center.bellTip')}
        data-notification-bell="true"
        className="flex cursor-pointer items-center gap-[3px] rounded-[5px] px-[4px] py-[1px] hover:bg-mg-hover hover:text-mg-body"
      >
        <AnimatedIcon name="bell" size={12} animation="swing" trigger={ring} />
        {unread > 0 && (
          <span className="rounded-full bg-mg-warn px-[4px] font-mono text-ui-3xs leading-[13px] text-mg-warn-ink" data-notification-unread="true">
            {unreadBadgeText(unread)}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-[9998]" onClick={() => setOpen(false)} />
            <CenterPanel onClose={() => setOpen(false)} />
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

function CenterPanel({ onClose }: { readonly onClose: () => void }): React.JSX.Element {
  const t = useT();
  // Con Tab atrapado, como un modal: el velo de detras ya cierra al pulsar fuera, y asi Escape sigue
  // valiendo cuando «Limpiar» se deshabilita bajo el foco (Chromium lo manda a <body>).
  const panelRef = useDialogA11y({ onClose });
  const history = useNotificationStore((s) => s.history);
  const anyUnread = history.some((n) => !n.read);
  return (
    <motion.div
      ref={panelRef}
      variants={menuVariantsFor('down')}
      initial="initial"
      animate="animate"
      exit="exit"
      role="dialog"
      aria-label={t('notifications.center.panelLabel')}
      data-notification-center="true"
      style={{ zIndex: 9999 }}
      className="absolute top-[calc(100%_+_10px)] right-0 flex max-h-[min(420px,70vh)] w-[340px] flex-col rounded-mg-card border border-mg-border-pop bg-mg-popover text-ui-md text-mg-body mg-shadow-pop"
    >
      <div className="flex items-center gap-[6px] border-b border-mg-border-subtle p-[8px_10px]">
        <span className="flex-1 text-ui-2xs font-medium text-mg-ter">{t('notifications.center.heading')}</span>
        <button onClick={markNotificationsRead} disabled={!anyUnread} className="cursor-pointer rounded-[5px] px-[6px] py-[1px] text-mg-sec hover:bg-mg-hover disabled:cursor-default disabled:opacity-40">
          {t('notifications.center.markRead')}
        </button>
        <button onClick={clearNotificationHistory} disabled={history.length === 0} className="cursor-pointer rounded-[5px] px-[6px] py-[1px] text-mg-sec hover:bg-mg-hover disabled:cursor-default disabled:opacity-40">
          {t('notifications.center.clear')}
        </button>
      </div>
      {history.length === 0 ? (
        <p className="p-[16px] text-center text-ui-lg text-mg-ter">{t('notifications.center.empty')}</p>
      ) : (
        <ul className="flex flex-col overflow-y-auto">
          {history.map((n) => (
            <li key={n.id} data-notification-entry={n.id} data-read={n.read} className="flex flex-col gap-[2px] border-b border-mg-border-subtle p-[8px_10px] last:border-b-0">
              <NotificationContent notification={n} titleId={`notification-entry-${n.id}`} />
              <span className="pl-[22px] text-ui-2xs text-mg-muted">
                {!n.read && <span className="mr-[5px] inline-block h-[5px] w-[5px] rounded-full bg-mg-activity" aria-label={t('notifications.center.unreadMark')} />}
                {formatClockTime(n.createdAtMs)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </motion.div>
  );
}

// Cuenta las veces que SUBE el nº de no leídas (bajar o montar no cuentan): lo que relanza el balanceo.
function useRingCount(unread: number): number {
  const [ring, setRing] = useState(0);
  const previous = useRef(unread);
  useEffect(() => {
    if (unread > previous.current) setRing((n) => n + 1);
    previous.current = unread;
  }, [unread]);
  return ring;
}
