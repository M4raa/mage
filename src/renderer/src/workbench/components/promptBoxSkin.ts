// Piel de la caja del input, compartida con las pestañas que van encima de ella para que se lean como una sola pieza.
// Con el panel enfocado el borde se mezcla con el color de la cuenta de la pestaña (`--acct`, que pone ChatPane) y
// suma un halo de 3 px; sin foco queda el borde de control.
export const PROMPT_BOX_BORDER_CLASS =
  'border border-mg-border-ctrl group-data-[pane-focused=true]/pane:border-[color-mix(in_srgb,var(--acct)_55%,var(--color-mg-border-ctrl))]';

export const PROMPT_BOX_BACKGROUND_CLASS = 'bg-mg-popover';

export const PROMPT_BOX_HALO_CLASS = 'group-data-[pane-focused=true]/pane:shadow-[0_0_0_3px_color-mix(in_srgb,var(--acct)_12%,transparent)]';

export const PROMPT_BOX_TRANSITION_CLASS = 'transition-[border-color,box-shadow,background-color,color] duration-90 ease-out';
