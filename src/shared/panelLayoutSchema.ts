import { z } from 'zod';

// ÚNICA declaración de la forma con la que se ESCRIBE el layout de paneles (panels-layout.json). Los tipos
// (`ZoneState`, `StripeState`, `PanelLayoutState` en `panelLayout.ts`) se DERIVAN de aquí.
//
// Módulo aparte por el mismo motivo que `stateSchema.ts`: `panelLayout.ts` exporta funciones y constantes que
// el renderer usa en ejecución, así que declarar el esquema allí metería Zod en su bundle. Aquí el import de
// `panelLayout.ts` es de SOLO TIPO.
//
// Esquema ESTRICTO a proposito (a diferencia del envelope LAXO de lectura, que vive en
// `main/state/panelLayoutStore.ts`): lo que llega a `save()` ya paso por
// `reconcileLayoutWithRegistry`, asi que una forma incompleta es un error de programacion y debe
// lanzar con el detalle. `splitPx` faltaba aqui —solo aqui, la lectura si lo respetaba— y por eso el
// reparto entre las dos zonas de un lado se perdia en CADA guardado.
export const ZONE_STATE_SCHEMA = z.object({
  panelIds: z.array(z.string()), // orden = orden de pestañas dentro del grupo
  activePanelId: z.string().nullable(), // cual de panelIds se ve; null = zona cerrada
  sizePx: z.number(), // ancho (left/right) o alto (bottom) de ESTA zona, abierta o no
});

export const STRIPE_STATE_SCHEMA = z.object({
  a: ZONE_STATE_SCHEMA,
  b: ZONE_STATE_SCHEMA,
  // Reparto entre 'a' y 'b' cuando AMBAS estan abiertas: tamaño de 'a' en el eje de apilado.
  splitPx: z.number(),
});

export const PANEL_LAYOUT_SCHEMA = z.object({
  version: z.number(),
  stripes: z.object({ left: STRIPE_STATE_SCHEMA, right: STRIPE_STATE_SCHEMA, bottom: STRIPE_STATE_SCHEMA }),
  // Paneles que el usuario escondio a proposito: sin esta lista, la reconciliacion los tomaba por
  // "panel nuevo" y los reponia en su zona por defecto. `.default([])` para leer ficheros anteriores.
  hiddenPanelIds: z.array(z.string()).default([]),
});
