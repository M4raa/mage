import { createContext } from 'react';

// `true` dentro de una sección de la zona apilada del borde izquierdo (bajo Conversaciones): un panel lo lee para enseñar su
// versión compacta. Es un contexto y no una consulta al store del layout porque el registro de paneles importa los paneles y
// el store importa el registro: un panel que importara el store cerraría un ciclo.
export const InStackedZoneContext = createContext(false);
