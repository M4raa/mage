// Chips de la línea de información bajo el prompt: sin borde, de 24 px, que al pasar el ratón toman el tono de selección.
// Los que solo informan (sin acción) llevan `CHIP_CLASS`; los que se pulsan, `CHIP_ACTION_CLASS`.
export const CHIP_CLASS = 'inline-flex h-[24px] max-w-[280px] items-center gap-[5px] rounded-mg-ctl px-[7px]';
export const CHIP_ACTION_CLASS = `${CHIP_CLASS} transition-colors duration-90 ease-out hover:bg-mg-sel hover:text-mg-text`;
