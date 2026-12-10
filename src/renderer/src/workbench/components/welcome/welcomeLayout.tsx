// Piezas comunes a los pasos de la bienvenida: el cuerpo con su título y la barra de acciones fija abajo.

export const PRIMARY_BUTTON_CLASS =
  'rounded-mg-ctl bg-mg-primary px-[16px] py-[6px] text-ui-lg font-semibold text-mg-primary-ink hover:opacity-90 aria-disabled:cursor-not-allowed aria-disabled:opacity-40';
export const SECONDARY_BUTTON_CLASS = 'rounded-mg-ctl border border-mg-border-ctrl px-[10px] py-[4px] text-ui-md text-mg-body hover:bg-mg-hover disabled:opacity-50';
export const QUIET_BUTTON_CLASS = 'rounded-mg-ctl px-[8px] py-[5px] text-ui-lg text-mg-body2 hover:bg-mg-hover';

export function StepBody({ eyebrow, title, children }: { readonly eyebrow?: string; readonly title: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-[12px] overflow-y-auto px-[30px] pb-[16px] pt-[8px]">
      {eyebrow !== undefined && <span className="text-ui-sm font-semibold text-mg-accent-text">{eyebrow}</span>}
      <h1 id="welcome-title" className="text-ui-hero font-semibold leading-[1.2] text-mg-text">
        {title}
      </h1>
      {children}
    </div>
  );
}

export function ActionBar({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return <div className="flex flex-none items-center gap-[10px] border-t border-mg-border px-[30px] py-[12px]">{children}</div>;
}
