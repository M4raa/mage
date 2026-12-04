import type { Transition, Variants } from 'motion/react';

// Valores compartidos por TODO lo que entra/sale con motion (modales, popovers, menus): un solo sitio
// para los numeros (Gate 2 de pro-designer, registro "admin/data-dense" — fade/slide 120-200ms, sin
// bounce) evita que cada dialogo tenga su propia duracion "a ojo". La transicion vive DENTRO de cada
// variante (mas rapida al salir que al entrar, tabla de decisions.md) para que baste con
// `variants={...} initial="initial" animate="animate" exit="exit"` en el componente.

// Tokens de duracion y curvas (041 §5). Los MISMOS valores viven en index.css como `--mg-dur-*` y
// `--mg-ease-*` para lo que se anima con CSS: si cambia uno, cambia el otro.
export const MOTION_S = { fast: 0.09, base: 0.14, slow: 0.2 } as const;
// La salida dura la entrada por este factor: lo que se va no debe hacer esperar.
export const EXIT_FACTOR = 0.65;
export const EASE_ENTER = [0.22, 0.61, 0.36, 1] as const;
export const EASE_EXIT = [0.4, 0, 1, 1] as const;

const enter = (duration: number) => ({ duration, ease: EASE_ENTER });
const exit = (duration: number) => ({ duration: duration * EXIT_FACTOR, ease: EASE_EXIT });

// Modales grandes (NewTabDialog, el aviso de cierre…): velo + panel.
export const MODAL_SCRIM_VARIANTS: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: enter(MOTION_S.slow) },
  exit: { opacity: 0, transition: exit(MOTION_S.slow) },
};

export const MODAL_PANEL_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 8 },
  animate: { opacity: 1, scale: 1, y: 0, transition: enter(MOTION_S.slow) },
  exit: { opacity: 0, scale: 0.97, y: 4, transition: exit(MOTION_S.slow) },
};

// Menus y popovers que se despliegan desde un origen (clic derecho, boton): CRECEN desde el borde por el
// que nacen, en vertical, con una opacidad mas corta que el movimiento. `down` = se abre hacia abajo
// (su borde superior es el origen), `up` = hacia arriba (el origen es su borde inferior). Quien abre el
// menu da la direccion segun su colocacion real. Con movimiento reducido `MotionConfig
// reducedMotion="user"` quita la escala y deja solo el fundido.
export type MenuDirection = 'down' | 'up';
export const MENU_GROW_FROM_SCALE = 0.92;
const MENU_ORIGIN: Record<MenuDirection, string> = { down: 'top', up: 'bottom' };

function menuVariantsOf(direction: MenuDirection): Variants {
  const transformOrigin = MENU_ORIGIN[direction];
  const hidden = { opacity: 0, scaleY: MENU_GROW_FROM_SCALE, transformOrigin };
  return {
    initial: hidden,
    animate: { opacity: 1, scaleY: 1, transformOrigin, transition: { ...enter(MOTION_S.base), opacity: enter(MOTION_S.fast) } },
    exit: { ...hidden, transition: { ...exit(MOTION_S.base), opacity: exit(MOTION_S.fast) } },
  };
}

// Una variante por direccion, creada una sola vez: un objeto nuevo en cada render haria que motion lo
// tratase como un cambio de variantes.
const MENU_VARIANTS: Record<MenuDirection, Variants> = { down: menuVariantsOf('down'), up: menuVariantsOf('up') };

export function menuVariantsFor(direction: MenuDirection): Variants {
  return MENU_VARIANTS[direction];
}

// Direccion de un menu colocado junto a un punto: si el clamp contra la ventana lo subio por encima de donde
// se pidio (no cabia debajo), crece hacia arriba desde ese punto; si no, hacia abajo.
export function menuDirectionFor(requestedTop: number, placedTop: number): MenuDirection {
  return placedTop < requestedTop ? 'up' : 'down';
}

// Indicador compartido de pestaña activa (TabBar, layoutId + FLIP): mismo registro 120-200ms.
export const TAB_INDICATOR_TRANSITION: Transition = enter(MOTION_S.slow);

// Muestras de color del menu contextual de pestañas: realimentacion de hover, mas corta todavia
// (Type "feedback" de decisions.md — no debe competir con la entrada del propio menu).
export const TAB_COLOR_SWATCH_TRANSITION: Transition = enter(MOTION_S.fast);

// Contenido de una zona de dock (ZonePane): fundido al abrir la zona o al cambiar de panel activo.
export const PANEL_CONTENT_VARIANTS: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: enter(MOTION_S.base) },
  // `pointerEvents` no se anima: el panel que sale no debe recibir clics mientras se desvanece.
  exit: { opacity: 0, pointerEvents: 'none', transition: exit(MOTION_S.base) },
};

// Despliegue EN SU SITIO (hoy lo usan ActivityPanel, BlockChat, ComposerChips, RateLimitBanner, anchorReveal y los docks de preguntas, peticiones de datos y cola). A
// diferencia de un popover, esto no flota encima de nada: EMPUJA a lo que tiene debajo, asi que hay
// que animar la ALTURA ademas de la opacidad — sin eso, el resto de la lista salta de golpe y el
// movimiento no explica de donde sale el contenido. `height: 'auto'` lo mide motion solo.
//
// Quien lo use tiene que llevar `overflow: hidden`, o el contenido asoma fuera de la caja mientras
// esta encogida. Mismo registro que el resto (120-200 ms, sin bounce).
export const DISCLOSURE_VARIANTS: Variants = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1, transition: enter(MOTION_S.base) },
  exit: { height: 0, opacity: 0, transition: exit(MOTION_S.base) },
};

// Toasts de notificacion (abajo a la derecha): entran desde su borde, sin bounce. Con movimiento
// reducido `MotionConfig reducedMotion="user"` quita el desplazamiento y deja el fundido.
export const TOAST_VARIANTS: Variants = {
  initial: { opacity: 0, x: 16 },
  animate: { opacity: 1, x: 0, transition: enter(MOTION_S.slow) },
  exit: { opacity: 0, x: 16, transition: exit(MOTION_S.slow) },
};

// Tooltip (TooltipLayer): fundido con un desplazamiento minimo de 3 px.
export const TOOLTIP_VARIANTS: Variants = {
  initial: { opacity: 0, y: 3 },
  animate: { opacity: 1, y: 0, transition: enter(MOTION_S.base) },
  exit: { opacity: 0, transition: exit(MOTION_S.base) },
};
