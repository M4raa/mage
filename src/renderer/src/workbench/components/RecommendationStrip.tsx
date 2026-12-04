import { useMemo, type CSSProperties } from 'react';
import type { AccountRow } from '../accountRows';
import { accountNameOf, candidateOf } from '../accountsUsageView';
import { recommendNextAccount, type Recommendation } from '../usageAccountModel';
import type { Account } from '../types';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { formatClockTime } from '../../i18n/format';
import { Icon } from './Icon';
import { BUTTON_CLASS } from './settings/SettingsKit';

// La franja de «Todas»: qué cuenta usar para lo próximo, con «Usar X» para cambiar. Sin datos de ninguna cuenta no se pinta.

const NAME_MARK = '\u0001';

export function RecommendationStrip({ rows, activeAccountId }: { readonly rows: readonly AccountRow[]; readonly activeAccountId: string }): React.JSX.Element | null {
  const recommendation = useMemo(
    () => recommendNextAccount(rows.map((row) => candidateOf(row.account, row.reading, row.hidden, row.cap)), activeAccountId),
    [rows, activeAccountId],
  );
  if (recommendation.kind === 'hidden') return null;
  if (recommendation.kind === 'none') return <NoMarginStrip rows={rows} activeAccountId={activeAccountId} activeResetsAt={recommendation.activeResetsAt} />;
  const target = rows.find((row) => row.account.id === recommendation.accountId)?.account;
  if (target === undefined) throw new Error(`Recomendación para una cuenta que no existe: ${recommendation.accountId}`);
  return <PickStrip recommendation={recommendation} target={target} />;
}

type PickRecommendation = Extract<Recommendation, { kind: 'switch' | 'stay' }>;

function PickStrip({ recommendation, target }: { readonly recommendation: PickRecommendation; readonly target: Account }): React.JSX.Element {
  const t = useT();
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const name = accountNameOf(target);
  const key = recommendation.kind === 'switch' ? 'accountsUsage.reco.switch' : 'accountsUsage.reco.stay';
  const [before = '', after = ''] = t(key, { name: NAME_MARK, fiveHour: recommendation.fiveHourLeftPct, weekly: recommendation.weeklyLeftPct }).split(NAME_MARK);
  return (
    <div
      data-recommendation={recommendation.kind} data-recommended-account={target.id} style={{ '--acct': target.accent.base } as CSSProperties}
      className="flex items-center gap-[12px] rounded-mg-card bg-[color-mix(in_srgb,var(--acct)_9%,var(--color-mg-block))] p-[9px_10px_9px_14px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--acct)_32%,var(--color-mg-border-subtle))]"
    >
      <span aria-hidden="true" className="grid h-[20px] w-[20px] flex-none place-items-center rounded-mg-ctl text-ui-xs font-bold text-mg-window" style={{ background: target.accent.base }}>{target.monogram}</span>
      <span className="min-w-0 flex-1 text-ui-lg text-mg-body2">{before}<b className="font-semibold text-mg-text">{name}</b>{after}</span>
      {recommendation.kind === 'switch' && (
        <button type="button" data-recommendation-use={target.id} onClick={() => requestAccountSwitch(target.id)} className={BUTTON_CLASS}>
          {t('accountsUsage.reco.useButton', { name })}
        </button>
      )}
    </div>
  );
}

// Ninguna suscripción tiene margen: dice cuándo vuelve la cuenta en uso (si se sabe).
function NoMarginStrip({ rows, activeAccountId, activeResetsAt }: { readonly rows: readonly AccountRow[]; readonly activeAccountId: string; readonly activeResetsAt: number | null }): React.JSX.Element {
  const t = useT();
  const active = rows.find((row) => row.account.id === activeAccountId)?.account;
  const back = active === undefined || activeResetsAt === null ? null : t('accountsUsage.reco.noneBack', { name: accountNameOf(active), time: formatClockTime(activeResetsAt) });
  return (
    <div data-recommendation="none" className="flex items-center gap-[10px] rounded-mg-card bg-mg-danger-bg p-[9px_14px] shadow-[inset_0_0_0_1px_var(--color-mg-danger-border)]">
      <Icon name="error" size={13} className="text-mg-danger" />
      <span className="min-w-0 flex-1 text-ui-lg text-mg-body2"><b className="font-semibold text-mg-text">{t('accountsUsage.reco.none')}</b>{back === null ? '' : ` ${back}`}</span>
    </div>
  );
}
