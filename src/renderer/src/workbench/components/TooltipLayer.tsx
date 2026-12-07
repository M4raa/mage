import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { TOOLTIP_VARIANTS } from '../motionPresets';

// Capa única de tooltips: sustituye los tooltips nativos del SO por una burbuja tematizada. Funciona por delegación
// de eventos sobre cualquier elemento con `data-tip` (no hay que envolver cada control) y se posiciona con
// `position: fixed` (portal a body), así no la recortan los contenedores con overflow. Se muestra al pasar el ratón
// o al enfocar por teclado, con un pequeño retardo; se oculta al salir, hacer scroll, hacer clic o con Escape.

const SHOW_DELAY_MS = 350;
const GAP = 8; // separacion vertical entre el control y la burbuja
const MARGIN = 6; // margen minimo con CUALQUIER borde de la ventana al clampar

interface TipState {
  readonly text: string;
  readonly x: number; // centro horizontal del control (posicion IDEAL, se clampa tras medir la burbuja)
  readonly top: number; // borde superior del control
  readonly bottom: number; // borde inferior del control
}

export function TooltipLayer(): React.JSX.Element | null {
  const [tip, setTip] = useState<TipState | null>(null);
  // Posicion FINAL, calculada tras medir el ancho/alto real de la burbuja ya renderizada (ver el
  // useLayoutEffect de abajo). null mientras no se ha medido todavia = burbuja invisible ese primer
  // frame, para no hacer parpadear una posicion provisional incorrecta.
  const [rect, setRect] = useState<{ readonly left: number; readonly top: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = (): void => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    // Mientras la burbuja esta abierta sigue el `data-tip` de su control: si el texto cambia (un boton que pasa de «Dictar» a
    // «Terminar») la burbuja lo refleja en vez de quedarse con el que tenia al entrar el raton.
    let watcher: MutationObserver | null = null;
    const unwatch = (): void => {
      watcher?.disconnect();
      watcher = null;
    };
    const hide = (): void => {
      clear();
      unwatch();
      setTip(null);
    };
    const follow = (el: HTMLElement): void => {
      unwatch();
      watcher = new MutationObserver(() => {
        const next = el.dataset.tip ?? '';
        if (next.trim().length === 0) {
          hide();
          return;
        }
        setTip((current) => (current === null || current.text === next ? current : { ...current, text: next }));
      });
      watcher.observe(el, { attributes: true, attributeFilter: ['data-tip'] });
    };
    // Programa mostrar la burbuja para el control con data-tip mas cercano al target.
    const schedule = (target: EventTarget | null): void => {
      const el = target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null;
      const text = el?.dataset.tip ?? '';
      if (el === null || text.trim().length === 0) return;
      clear();
      timer = setTimeout(() => {
        const elRect = el.getBoundingClientRect();
        setTip({ text, x: elRect.left + elRect.width / 2, top: elRect.top, bottom: elRect.bottom });
        follow(el);
      }, SHOW_DELAY_MS);
    };

    const onOver = (e: PointerEvent): void => schedule(e.target);
    const onFocus = (e: FocusEvent): void => schedule(e.target);
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hide();
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', hide);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKey);
    // En captura: cualquier scroll interno tambien oculta (la burbuja quedaria descolocada).
    window.addEventListener('scroll', hide, true);
    window.addEventListener('wheel', hide, { passive: true });
    window.addEventListener('blur', hide);

    return () => {
      clear();
      unwatch();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', hide);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('wheel', hide);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Se mide el ancho y alto reales de la burbuja ya renderizada y se acotan los cuatro bordes de la caja: acotar
  // solo el centro deja media burbuja fuera de la ventana si el control está pegado a un borde y el texto es largo.
  useLayoutEffect(() => {
    if (tip === null) {
      setRect(null);
      return;
    }
    const node = tipRef.current;
    if (node === null) return;
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const above = tip.top - GAP - height >= MARGIN;
    const idealLeft = tip.x - width / 2;
    const maxLeft = Math.max(MARGIN, window.innerWidth - MARGIN - width);
    const left = clamp(idealLeft, MARGIN, maxLeft);
    const top = above ? tip.top - GAP - height : Math.min(tip.bottom + GAP, window.innerHeight - MARGIN - height);
    setRect({ left, top });
  }, [tip]);

  // Mientras no hay burbuja, el portal sigue montado para que AnimatePresence pueda animar la salida.
  const style: React.CSSProperties = {
    position: 'fixed',
    left: rect?.left ?? tip?.x,
    top: rect?.top ?? tip?.top,
    // Sin medir todavia: oculta (no `opacity`, que es de motion) para no parpadear en una posicion provisional.
    visibility: rect === null ? 'hidden' : 'visible',
    pointerEvents: 'none',
    zIndex: 9999,
  };
  return createPortal(
    <AnimatePresence>
      {tip !== null && (
        <motion.div
          ref={tipRef}
          style={style}
          role="tooltip"
          variants={TOOLTIP_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          className="mg-tip max-w-[280px] rounded-mg-ctl border border-mg-border-pop bg-mg-tooltip px-[8px] py-[4px] text-ui-md leading-[1.4] text-mg-tooltip-ink mg-shadow-pop"
        >
          {tip.text}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
