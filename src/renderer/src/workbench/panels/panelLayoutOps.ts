// Mutaciones PURAS del layout de paneles en vivo: a diferencia de reconcileLayoutWithRegistry (shared/panelLayout.ts,
// arranque y migración), estas funciones operan sobre un `PanelLayoutState` YA reconciliado, en respuesta a una
// interacción del usuario (abrir o cerrar una zona, mover un panel a otra zona, confirmar un redimensionado). Sin
// FS, sin DOM, sin React: el store (panelLayoutStore.ts) es el único llamador y quien persiste el resultado por IPC.

import {
  ANCHORS,
  DEFAULT_ZONE_SIZE_PX,
  MIN_ZONE_SIZE_PX,
  ZONE_KEYS,
  type Anchor,
  type PanelId,
  type PanelLayoutState,
  type ZoneKey,
  type ZoneState,
} from '@shared/panelLayout';
import { t } from '../../i18n/uiLanguage';

export interface ZoneLocation {
  readonly anchor: Anchor;
  readonly zone: ZoneKey;
}

// Reemplaza UNA zona del layout, preservando el resto (inmutable, sin mutar `layout`).
function withZone(layout: PanelLayoutState, anchor: Anchor, zone: ZoneKey, next: ZoneState): PanelLayoutState {
  return { ...layout, stripes: { ...layout.stripes, [anchor]: { ...layout.stripes[anchor], [zone]: next } } };
}

// Dónde vive HOY un panel dentro del layout (a diferencia de su defaultAnchor/defaultZone del registro, que solo
// importa para reconciliar en frío). `undefined` si el id no aparece en ninguna zona: no debería pasar tras
// reconciliar, pero la función no lo asume (nunca lanza).
export function locatePanel(layout: PanelLayoutState, panelId: PanelId): ZoneLocation | undefined {
  for (const anchor of ANCHORS) {
    for (const zone of ZONE_KEYS) {
      if (layout.stripes[anchor][zone].panelIds.includes(panelId)) return { anchor, zone };
    }
  }
  return undefined;
}

// Todos los paneles asignados a ALGUNA zona, mirando el layout COMPLETO: si cada dock calculara el suyo con solo las
// zonas de SU lado, el menú «Añadir panel» del borde derecho ofrecería un panel ya abierto en el izquierdo y
// pulsarlo lo haría desaparecer de donde estaba. Mismo recorrido anchors × zonas que `locatePanel`.
export function allAssignedPanelIds(layout: PanelLayoutState): ReadonlySet<PanelId> {
  const assigned = new Set<PanelId>();
  for (const anchor of ANCHORS) {
    for (const zone of ZONE_KEYS) {
      for (const panelId of layout.stripes[anchor][zone].panelIds) assigned.add(panelId);
    }
  }
  return assigned;
}

// Alterna la visibilidad de `panelId` dentro de SU zona (Enter o Espacio sobre su icono): si ya es el activo, la
// cierra (null); si no lo es (incluida una zona cerrada o mostrando otro panel de la misma zona), lo abre y activa.
// `panelId` DEBE pertenecer a esa zona: lanza con el id recibido si no.
export function toggleZonePanel(layout: PanelLayoutState, anchor: Anchor, zone: ZoneKey, panelId: PanelId): PanelLayoutState {
  const current = layout.stripes[anchor][zone];
  if (!current.panelIds.includes(panelId)) {
    throw new Error(`toggleZonePanel: el panel "${panelId}" no pertenece a la zona ${anchor}/${zone}`);
  }
  const activePanelId = current.activePanelId === panelId ? null : panelId;
  return withZone(layout, anchor, zone, { ...current, activePanelId });
}

// ¿La transicion `before` -> `after` de UNA zona representa "abrirla" (estaba cerrada, ahora tiene un
// panel activo)? Decision PURA que el store usa para decidir si debe robar el foco (§6: solo una
// apertura EXPLICITA lo hace — nunca un simple cambio de pestaña dentro de una zona ya abierta, ni un
// cierre). Separada de toggleZonePanel para poder testear el criterio de foco sin IPC/DOM: el store
// (panelLayoutStore.ts) que la consume toca `window.mage` y, como el resto de stores de Zustand del
// proyecto que hacen lo mismo (workbenchStore.ts), no se testea de forma directa.
export function didZoneJustOpen(before: ZoneState, after: ZoneState): boolean {
  return before.activePanelId === null && after.activePanelId !== null;
}

// Mueve `panelId` de su zona actual a {toAnchor, toZone} (§6, menu "Mover a..."): sale de
// `panelIds` de origen (con fallback de activePanelId al primero que quede, o null si no queda
// ninguno) y entra al FINAL de `panelIds` del destino, activo alli (mover implica ver el panel en su
// nuevo sitio). Si el destino estaba vacio, hereda el tamaño por defecto de su borde; si ya tenia
// contenido, conserva el sizePx existente de esa zona (no saltar de tamaño por la llegada de un panel).
export function movePanelToZone(
  layout: PanelLayoutState,
  panelId: PanelId,
  toAnchor: Anchor,
  toZone: ZoneKey,
  beforeId: PanelId | null = null,
): PanelLayoutState {
  const from = locatePanel(layout, panelId);
  if (from === undefined) {
    throw new Error(`movePanelToZone: el panel "${panelId}" no esta en ninguna zona del layout actual`);
  }
  if (from.anchor === toAnchor && from.zone === toZone) {
    throw new Error(`movePanelToZone: el panel "${panelId}" ya esta en ${toAnchor}/${toZone}`);
  }

  const fromZone = layout.stripes[from.anchor][from.zone];
  const remainingIds = fromZone.panelIds.filter((id) => id !== panelId);
  const fromActive = fromZone.activePanelId === panelId ? (remainingIds[0] ?? null) : fromZone.activePanelId;
  const afterLeaving = withZone(layout, from.anchor, from.zone, { ...fromZone, panelIds: remainingIds, activePanelId: fromActive });

  const toZoneState = afterLeaving.stripes[toAnchor][toZone];
  const toSizePx = toZoneState.panelIds.length === 0 ? DEFAULT_ZONE_SIZE_PX[toAnchor] : toZoneState.sizePx;
  const panelIds = insertBefore(toZoneState.panelIds, panelId, beforeId);
  return withZone(afterLeaving, toAnchor, toZone, { panelIds, activePanelId: panelId, sizePx: toSizePx });
}

// Inserta `panelId` justo antes de `beforeId`; al final si `beforeId` es null o no esta en la lista.
function insertBefore(ids: readonly PanelId[], panelId: PanelId, beforeId: PanelId | null): readonly PanelId[] {
  const at = beforeId === null ? -1 : ids.indexOf(beforeId);
  if (at === -1) return [...ids, panelId];
  return [...ids.slice(0, at), panelId, ...ids.slice(at)];
}

// A que icono se suelta: `beforeId` para `movePanelToZone`/`reorderPanelInZone` dado el icono sobre el que
// esta el puntero (`targetId`) y si cae en su mitad de arriba (`placeBefore`). null = al final (mitad de
// abajo del ultimo, o `targetId` que no esta en la lista). La misma regla vale para las claves de la barra de cuentas.
export function resolveDropBeforeId<T extends string>(ids: readonly T[], targetId: T, placeBefore: boolean): T | null {
  const at = ids.indexOf(targetId);
  if (at === -1) return null;
  return placeBefore ? targetId : (ids[at + 1] ?? null);
}

// Cambia el ORDEN de `panelId` dentro de su misma zona, justo antes de `beforeId` (al final si es null).
// No abre nada ni cambia el panel activo ni los tamaños: es solo reordenar iconos. Si el panel no está en
// {anchor, zone} lanza con los valores recibidos; soltarlo donde ya está no hace nada.
export function reorderPanelInZone(
  layout: PanelLayoutState,
  panelId: PanelId,
  target: ZoneLocation,
  beforeId: PanelId | null,
): PanelLayoutState {
  const zone = layout.stripes[target.anchor][target.zone];
  if (!zone.panelIds.includes(panelId)) {
    throw new Error(`reorderPanelInZone: el panel "${panelId}" no esta en la zona ${target.anchor}/${target.zone}`);
  }
  if (beforeId === panelId) return layout;
  const without = zone.panelIds.filter((id) => id !== panelId);
  const panelIds = insertBefore(without, panelId, beforeId);
  const unchanged = panelIds.every((id, i) => id === zone.panelIds[i]);
  return unchanged ? layout : withZone(layout, target.anchor, target.zone, { ...zone, panelIds });
}

// Sube (-1) o baja (+1) un panel una posicion dentro de su zona (teclado: «Subir/Bajar» del menu de mover).
// En el borde de la lista es un no-op.
export function stepPanelInZone(layout: PanelLayoutState, panelId: PanelId, direction: -1 | 1): PanelLayoutState {
  const at = locatePanel(layout, panelId);
  if (at === undefined) throw new Error(`stepPanelInZone: el panel "${panelId}" no esta en ninguna zona del layout actual`);
  const ids = layout.stripes[at.anchor][at.zone].panelIds;
  const from = ids.indexOf(panelId);
  const to = from + direction;
  if (to < 0 || to >= ids.length) return layout;
  // Subir = colocarse antes del vecino anterior; bajar = antes del que esta dos puestos mas alla.
  const beforeId = direction === -1 ? (ids[to] ?? null) : (ids[to + 1] ?? null);
  return reorderPanelInZone(layout, panelId, at, beforeId);
}

// Coloca en {toAnchor, toZone} un panel que HOY no está en ninguna zona: la mitad «entrar» de `movePanelToZone` y el
// caso del menú «Añadir panel», que solo ofrece paneles escondidos (justo los que `movePanelToZone` rechaza).
//
// Es función aparte y no una guarda dentro de `movePanelToZone` a propósito: allí un panel sin zona ES un error
// (el layout y el registro no casan) y tragárselo escondería el fallo; aquí es la precondición normal.
export function placePanelInZone(layout: PanelLayoutState, panelId: PanelId, toAnchor: Anchor, toZone: ZoneKey): PanelLayoutState {
  if (locatePanel(layout, panelId) !== undefined) {
    throw new Error(`placePanelInZone: el panel "${panelId}" ya esta en una zona; usa movePanelToZone`);
  }
  const zone = layout.stripes[toAnchor][toZone];
  const sizePx = zone.panelIds.length === 0 ? DEFAULT_ZONE_SIZE_PX[toAnchor] : zone.sizePx;
  const shown = withZone(layout, toAnchor, toZone, { panelIds: [...zone.panelIds, panelId], activePanelId: panelId, sizePx });
  return { ...shown, hiddenPanelIds: shown.hiddenPanelIds.filter((id) => id !== panelId) };
}

// Quita `panelId` de su zona SIN ponerlo en ninguna otra («Esconder icono»): la mitad «salir» de `movePanelToZone`.
// El panel no se pierde: vuelve a estar disponible en el menú «Añadir panel» de cualquier borde, porque
// `allAssignedPanelIds` deja de contarlo. Idempotente: un panel que ya no está en ninguna zona devuelve el layout
// tal cual, no lanza.
export function removePanelFromLayout(layout: PanelLayoutState, panelId: PanelId): PanelLayoutState {
  const from = locatePanel(layout, panelId);
  if (from === undefined) return layout;

  const fromZone = layout.stripes[from.anchor][from.zone];
  const remainingIds = fromZone.panelIds.filter((id) => id !== panelId);
  const activePanelId = fromZone.activePanelId === panelId ? (remainingIds[0] ?? null) : fromZone.activePanelId;
  const removed = withZone(layout, from.anchor, from.zone, { ...fromZone, panelIds: remainingIds, activePanelId });
  return { ...removed, hiddenPanelIds: [...removed.hiddenPanelIds, panelId] };
}

// Fija el tamaño de una zona (confirmado por el caller: al soltar el raton, o al momento en teclado —
// §6). Clamp defensivo al minimo (nunca deja una zona ilegible), igual que sanitizeSizePx en la
// reconciliacion; el maximo lo decide el caller (depende del viewport, ajeno a este modulo puro).
export function resizeZone(layout: PanelLayoutState, anchor: Anchor, zone: ZoneKey, sizePx: number): PanelLayoutState {
  const current = layout.stripes[anchor][zone];
  return withZone(layout, anchor, zone, { ...current, sizePx: Math.max(sizePx, MIN_ZONE_SIZE_PX) });
}

// Fija el reparto entre 'a' y 'b' de UNA tira cuando ambas están abiertas. Mismo acotado al mínimo que `resizeZone`;
// el divisor solo la llama con ambas zonas abiertas, pero la función no lo asume: fijar el reparto con una sola
// zona abierta no rompe nada, simplemente no se ve hasta que se abra la segunda.
export function resizeSplit(layout: PanelLayoutState, anchor: Anchor, splitPx: number): PanelLayoutState {
  return { ...layout, stripes: { ...layout.stripes, [anchor]: { ...layout.stripes[anchor], splitPx: Math.max(splitPx, MIN_ZONE_SIZE_PX) } } };
}

type DestinationLabelKey = 'menu.panelZone.leftTop' | 'menu.panelZone.leftMiddle' | 'menu.panelZone.rightTop' | 'menu.panelZone.rightMiddle' | 'menu.panelZone.bottomLeft' | 'menu.panelZone.bottomRight';

export interface MoveDestination {
  readonly anchor: Anchor;
  readonly zone: ZoneKey;
  readonly label: string;
}

// Las 6 zonas posibles con su etiqueta exacta (2026-08-06: 'b' de izquierda/derecha renombrada de
// "abajo" a "medio" para no confundirla con la zona compartida de abajo, que es un anchor distinto).
const ALL_DESTINATIONS: readonly { readonly anchor: Anchor; readonly zone: ZoneKey; readonly labelKey: DestinationLabelKey }[] = [
  { anchor: 'left', zone: 'a', labelKey: 'menu.panelZone.leftTop' },
  { anchor: 'left', zone: 'b', labelKey: 'menu.panelZone.leftMiddle' },
  { anchor: 'right', zone: 'a', labelKey: 'menu.panelZone.rightTop' },
  { anchor: 'right', zone: 'b', labelKey: 'menu.panelZone.rightMiddle' },
  { anchor: 'bottom', zone: 'a', labelKey: 'menu.panelZone.bottomLeft' },
  { anchor: 'bottom', zone: 'b', labelKey: 'menu.panelZone.bottomRight' },
];

// Destinos del menu "Mover a..." (§6): las 6 zonas EXCLUYENDO la actual.
export function moveDestinations(current: ZoneLocation): readonly MoveDestination[] {
  return ALL_DESTINATIONS.filter((d) => !(d.anchor === current.anchor && d.zone === current.zone)).map((d) => ({
    anchor: d.anchor,
    zone: d.zone,
    label: t(d.labelKey),
  }));
}
