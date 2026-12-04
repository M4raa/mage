import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { DISCLOSURE_VARIANTS } from '../motionPresets';
import { Icon } from './Icon';
import { useWorkbenchStore } from '../workbenchStore';
import { usePaneTabId } from '../paneContext';
import { autoContinueBlockedReason, effectiveResetMs, rateLimitLineText } from '../rateLimit';
import { useT } from '../../i18n/uiLanguage';
import { reportActionError } from '../notificationStore';

// Salida cuando se agota el uso: continuar el chat en otra cuenta. Va entre el hilo y el prompt, y no dentro del
// hilo, a propósito: el hilo es el relato (ahí ya está la línea «⏳ Límite de uso alcanzado» que pone `cliNotices`)
// y esto es una acción sobre el estado de ahora; como bloque se iría hacia arriba con el scroll justo cuando hace falta.
export function RateLimitBanner(): React.JSX.Element {
  const tabId = usePaneTabId();
  const visible = useWorkbenchStore((s) => s.rateLimitByChat[tabId] !== undefined && s.tabs.some((t) => t.id === tabId));
  // `initial={false}`: al hidratar o cambiar de pestaña con el aviso ya activo no hay entrada.
  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.div variants={DISCLOSURE_VARIANTS} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
          <RateLimitBannerBody />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function RateLimitBannerBody(): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const notice = useWorkbenchStore((s) => s.rateLimitByChat[tabId]);
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const accounts = useWorkbenchStore((s) => s.accounts);
  const continueInAccount = useWorkbenchStore((s) => s.continueInAccount);
  const setAutoContinue = useWorkbenchStore((s) => s.setRateLimitAutoContinue);
  const usage = useWorkbenchStore((s) => s.usageByAccount[s.tabs.find((t) => t.id === tabId)?.accountId ?? '']);
  const [moving, setMoving] = useState(false);
  const t = useT();

  if (notice === undefined || tab === undefined) return null;
  const resetsAtMs = effectiveResetMs(notice, usage);
  const autoBlockedReason = autoContinueBlockedReason(resetsAtMs, Date.now());
  // Solo cuentas CON login: mudarse a una desconectada cambia "no puedes escribir" por "no puedes
  // escribir, y ademas ahora estas en otro sitio".
  const targets = accounts.filter((a) => a.id !== tab.accountId && a.loginStatus === 'logged_in');

  return (
    <div
      role="status"
      className="mx-[10px] mb-[6px] flex flex-wrap items-center gap-[8px] rounded-mg-card border border-mg-warn-border bg-mg-warn-bg p-[8px_11px] text-ui-lg text-mg-body"
    >
      {/* El mismo texto de Mage que la linea del hilo; el del CLI, en inglés, en el tooltip. */}
      <span className="min-w-0 flex-1" {...(notice.summary.length === 0 ? {} : { 'data-tip': notice.summary })}>
        <Icon name="hourglass" size={12} /> {rateLimitLineText(resetsAtMs)}
      </span>
      <label
        className={`inline-flex items-center gap-[5px] text-mg-body2 ${autoBlockedReason === null ? '' : 'opacity-50'}`}
        {...(autoBlockedReason === null ? {} : { 'data-tip': autoBlockedReason })}
      >
        <input
          type="checkbox"
          checked={notice.autoContinue === true}
          disabled={autoBlockedReason !== null}
          onChange={(e) => setAutoContinue(tabId, e.target.checked)}
        />
        {t('chat.rateLimit.autoContinue')}
      </label>
      {targets.length === 0 ? (
        // Sin destino no se ofrece un boton muerto: se dice por que no lo hay.
        <span className="text-mg-muted">{t('chat.rateLimit.noOtherAccount')}</span>
      ) : (
        <>
          <span className="text-mg-muted">{t('chat.rateLimit.continueIn')}</span>
          {targets.map((account) => (
            <button
              key={account.id}
              data-rate-limit-target={account.id}
              disabled={moving}
              onClick={() => {
                setMoving(true);
                // El fallo se le dice al usuario: en la consola nada más, el botón parecía no hacer nada.
                continueInAccount(tabId, account.id)
                  .catch((err: unknown) => reportActionError(t('chat.rateLimit.continueFailed'), err, 'chat'))
                  .finally(() => setMoving(false));
              }}
              className="inline-flex items-center gap-[6px] rounded-mg-ctl border border-mg-border-emph px-[8px] py-[3px] text-mg-body transition-colors duration-90 ease-out hover:bg-mg-hover disabled:opacity-50"
            >
              <span className="h-[7px] w-[7px] flex-none rounded-[2px]" style={{ background: account.accent.base }} />
              <span className="truncate">{account.alias}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
