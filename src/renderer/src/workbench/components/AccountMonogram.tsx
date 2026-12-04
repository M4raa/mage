import type { Account } from '../types';

// El monograma macizo de una cuenta: su letra sobre el color de la cuenta. Lo usan la cabecera, el menú del avatar, el panel
// Uso y el emergente; cada sitio elige su tamaño.

const SIZE_CLASS = {
  xs: 'h-[16px] w-[16px] rounded-[5px] text-ui-3xs',
  sm: 'h-[26px] w-[26px] rounded-mg-ctl text-ui-md',
  lg: 'h-[36px] w-[36px] rounded-mg-ctl text-ui-xl',
} as const;

export type MonogramSize = keyof typeof SIZE_CLASS;

export function AccountMonogram({ account, size }: { readonly account: Pick<Account, 'monogram' | 'accent'>; readonly size: MonogramSize }): React.JSX.Element {
  return (
    <span aria-hidden="true" className={`grid flex-none place-items-center font-bold text-mg-monogram-ink ${SIZE_CLASS[size]}`} style={{ background: account.accent.solid }}>
      {account.monogram}
    </span>
  );
}
