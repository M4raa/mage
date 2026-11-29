import { useLayoutEffect, useRef, useState } from 'react';

// Lo usa el panel de Actividad (el chat sigue el final con `watchChatBottom`, sobre Virtuoso).

// Margen (px) por debajo del cual se considera que el usuario esta "pegado" al final: con scroll
// dentro de ese margen, los pasos nuevos siguen bajando solos; si ha subido a leer, no.
const STICK_TO_BOTTOM_PX = 80;

// Mantiene el contenedor pegado al final cuando llega contenido nuevo, SALVO que el usuario haya subido a
// leer (entonces no se le mueve el scroll bajo los pies). useLayoutEffect: mide y ajusta antes del
// pintado, asi no se ve el salto. Devuelve la ref del contenedor scrollable y, para el boton de «ir al
// ultimo», si el usuario esta alejado del final y como volver (vuelve a pegar).
// `resetKey`: al cambiar, se vuelve a pegar al fondo (salto instantaneo) aunque el usuario hubiera
// subido: volver a una pestana o enviar un mensaje aterriza siempre abajo (puntos 13 y 25).
export function useStickToBottom(deps: readonly unknown[], resetKey?: string): {
  readonly ref: React.RefObject<HTMLDivElement | null>;
  readonly onScroll: () => void;
  readonly away: boolean;
  readonly jumpToEnd: () => void;
} {
  const ref = useRef<HTMLDivElement>(null);
  const stuckRef = useRef(true);
  const lastResetKey = useRef(resetKey);
  const [away, setAway] = useState(false);

  // Cada scroll manual actualiza si seguimos "pegados" al final. Va como PROP de React y no como
  // `addEventListener` dentro de un `useEffect([])`: al arrancar en frio, el chat vacio devuelve
  // `<EmptyConversation/>` antes de pintar el div, asi que el efecto salia por `ref.current === null` y
  // con deps vacias no volvia a correr JAMAS — `stuckRef` se quedaba en `true` de por vida y cada delta
  // devolvia al usuario al fondo aunque hubiera subido a leer.
  const onScroll = (): void => {
    const element = ref.current;
    if (element === null) return;
    stuckRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_TO_BOTTOM_PX;
    setAway(!stuckRef.current);
  };

  // Vuelve al final y a seguirlo: lo que hace el boton de «ir al ultimo».
  const jumpToEnd = (): void => {
    const element = ref.current;
    if (element === null) return;
    stuckRef.current = true;
    element.scrollTop = element.scrollHeight;
    setAway(false);
  };

  useLayoutEffect(() => {
    if (lastResetKey.current !== resetKey) {
      lastResetKey.current = resetKey;
      stuckRef.current = true;
    }
    const element = ref.current;
    if (element === null || !stuckRef.current) return;
    element.scrollTop = element.scrollHeight;
    setAway(false);
  }, [...deps, resetKey]);

  // #59: el dock de preguntas encoge el contenedor sin añadir filas, asi que ningun dep cambia. Si el
  // usuario seguia el final, se le mantiene ahi. Se reengancha con los deps porque el div puede no
  // existir aun (chat vacio) en el primer render.
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      if (stuckRef.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [...deps, resetKey]);

  return { ref, onScroll, away, jumpToEnd };
}
