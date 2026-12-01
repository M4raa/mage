import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPLIT_SIZE_PX,
  DEFAULT_ZONE_SIZE_PX,
  MIN_ZONE_SIZE_PX,
  PANEL_LAYOUT_VERSION,
  isStackedZone,
  reconcileLayoutWithRegistry,
  resolveResize,
  snapToMagnets,
  type Anchor,
  type PanelLayoutState,
  type PanelPlacement,
  type ZoneKey,
  type ZoneState,
} from './panelLayout';

// Fixtures minimas de test: paneles de mentira, ajenos al catalogo real (§4.1) para que estos tests
// de logica pura no se acoplen a como evolucione el catalogo de producto. Solo se necesitan los tres
// campos que reconcileLayoutWithRegistry realmente mira (id/defaultAnchor/defaultZone) — el registro
// real del renderer (PanelDefinition, con title/icon/render) es un superset estructural de esto.
function panel(id: string, defaultAnchor: Anchor, defaultZone: ZoneKey): PanelPlacement {
  return { id, defaultAnchor, defaultZone };
}
function emptyZone(anchor: Anchor): ZoneState {
  return { panelIds: [], activePanelId: null, sizePx: DEFAULT_ZONE_SIZE_PX[anchor] };
}

describe('reconcileLayoutWithRegistry', () => {
  it('reconcileLayoutWithRegistry_loadedNull_construyeLayoutDesdeDefaultsDelRegistro', () => {
    const registry = [panel('p1', 'left', 'a'), panel('p2', 'right', 'a'), panel('p3', 'right', 'a'), panel('p4', 'bottom', 'b')];

    const result = reconcileLayoutWithRegistry(null, registry);

    expect(result.version).toBe(PANEL_LAYOUT_VERSION);
    expect(result.stripes.left.a).toEqual({ panelIds: ['p1'], activePanelId: 'p1', sizePx: DEFAULT_ZONE_SIZE_PX.left });
    expect(result.stripes.left.b).toEqual(emptyZone('left'));
    expect(result.stripes.right.a).toEqual({ panelIds: ['p2', 'p3'], activePanelId: 'p2', sizePx: DEFAULT_ZONE_SIZE_PX.right });
    expect(result.stripes.right.b).toEqual(emptyZone('right'));
    expect(result.stripes.bottom.a).toEqual(emptyZone('bottom'));
    expect(result.stripes.bottom.b).toEqual({ panelIds: ['p4'], activePanelId: 'p4', sizePx: DEFAULT_ZONE_SIZE_PX.bottom });
  });

  it('reconcileLayoutWithRegistry_registroVacio_devuelveTresStripesSinNada', () => {
    const result = reconcileLayoutWithRegistry(null, []);

    expect(result.stripes).toEqual({
      left: { a: emptyZone('left'), b: emptyZone('left'), splitPx: DEFAULT_SPLIT_SIZE_PX.left },
      right: { a: emptyZone('right'), b: emptyZone('right'), splitPx: DEFAULT_SPLIT_SIZE_PX.right },
      bottom: { a: emptyZone('bottom'), b: emptyZone('bottom'), splitPx: DEFAULT_SPLIT_SIZE_PX.bottom },
    });
  });

  it('reconcileLayoutWithRegistry_ficheroVacio_seComportaIgualQueLoadedNull', () => {
    const registry = [panel('p1', 'left', 'a')];
    const desdeNull = reconcileLayoutWithRegistry(null, registry);

    const desdeVacio = reconcileLayoutWithRegistry({} as unknown as PanelLayoutState, registry);

    expect(desdeVacio).toEqual(desdeNull);
  });

  it('reconcileLayoutWithRegistry_stripeConUnaSolaZona_laZonaAusenteSeReconstruyeDesdeRegistro', () => {
    const registry = [panel('p1', 'left', 'a'), panel('p2', 'left', 'b')];
    // `stripes.left` solo trae la zona 'a'; falta 'b' por completo (y right/bottom, la stripe entera).
    const loaded = {
      version: 1,
      stripes: { left: { a: { panelIds: ['p1'], activePanelId: 'p1', sizePx: 300 } } },
    } as unknown as PanelLayoutState;

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a).toEqual({ panelIds: ['p1'], activePanelId: 'p1', sizePx: 300 });
    expect(result.stripes.left.b).toEqual({ panelIds: ['p2'], activePanelId: 'p2', sizePx: DEFAULT_ZONE_SIZE_PX.left });
    expect(result.stripes.right).toEqual({ a: emptyZone('right'), b: emptyZone('right'), splitPx: DEFAULT_SPLIT_SIZE_PX.right });
  });

  it('reconcileLayoutWithRegistry_sizePxNegativo_seClampeaAlMinimo', () => {
    const registry = [panel('p1', 'left', 'a')];
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1'], activePanelId: 'p1', sizePx: -50 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a.sizePx).toBe(MIN_ZONE_SIZE_PX);
  });

  it('reconcileLayoutWithRegistry_sizePxCero_seClampeaAlMinimo', () => {
    const registry = [panel('p1', 'left', 'a')];
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1'], activePanelId: 'p1', sizePx: 0 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a.sizePx).toBe(MIN_ZONE_SIZE_PX);
  });

  it('reconcileLayoutWithRegistry_activePanelIdFueraDePanelIds_caeAlPrimero', () => {
    const registry = [panel('p1', 'left', 'a'), panel('p2', 'left', 'a')];
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1', 'p2'], activePanelId: 'inexistente', sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a.activePanelId).toBe('p1');
  });

  it('reconcileLayoutWithRegistry_activePanelIdNullConPanelesExistentes_laZonaSigueCerrada', () => {
    const registry = [panel('p1', 'left', 'a')];
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1'], activePanelId: null, sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    // null es un estado legitimo (zona cerrada a proposito): reconciliar no la reabre por su cuenta.
    expect(result.stripes.left.a.activePanelId).toBeNull();
  });

  it('reconcileLayoutWithRegistry_panelNuevoEnZonaConContenidoAbierta_seAñadeSinRobarLaActivacion', () => {
    const registry = [panel('p1', 'left', 'a'), panel('p2', 'left', 'a')]; // p2 es nuevo, no esta en loaded
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1'], activePanelId: 'p1', sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a).toEqual({ panelIds: ['p1', 'p2'], activePanelId: 'p1', sizePx: 200 });
  });

  it('reconcileLayoutWithRegistry_panelNuevoEnZonaConContenidoCerrada_seAñadeYSigueCerrada', () => {
    const registry = [panel('p1', 'left', 'a'), panel('p2', 'left', 'a')];
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1'], activePanelId: null, sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a).toEqual({ panelIds: ['p1', 'p2'], activePanelId: null, sizePx: 200 });
  });

  it('reconcileLayoutWithRegistry_panelNuevoEnZonaVacia_seAñadeYSeAbre', () => {
    const registry = [panel('p1', 'left', 'a')]; // p1 es nuevo; la zona en loaded esta vacia
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: [], activePanelId: null, sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a).toEqual({ panelIds: ['p1'], activePanelId: 'p1', sizePx: 200 });
  });

  it('reconcileLayoutWithRegistry_panelEliminadoDelRegistro_seDescartaSinLanzarYActivaElPrimeroValido', () => {
    const registry = [panel('p1', 'left', 'a')]; // p2 ya no existe en esta version del registro
    const loaded = buildLoaded(registry, 'left', 'a', { panelIds: ['p1', 'p2'], activePanelId: 'p2', sizePx: 200 });

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.a).toEqual({ panelIds: ['p1'], activePanelId: 'p1', sizePx: 200 });
  });

  it('reconcileLayoutWithRegistry_splitPxValido_seConserva', () => {
    const registry = [panel('p1', 'left', 'a')];
    const base = reconcileLayoutWithRegistry(null, registry);
    const loaded = { ...base, stripes: { ...base.stripes, left: { ...base.stripes.left, splitPx: 350 } } };

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.splitPx).toBe(350);
  });

  it('reconcileLayoutWithRegistry_splitPxNegativo_seClampeaAlMinimo', () => {
    const registry = [panel('p1', 'left', 'a')];
    const base = reconcileLayoutWithRegistry(null, registry);
    const loaded = { ...base, stripes: { ...base.stripes, left: { ...base.stripes.left, splitPx: -20 } } };

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.splitPx).toBe(MIN_ZONE_SIZE_PX);
  });

  it('reconcileLayoutWithRegistry_splitPxAusente_caeAlDefaultDelBorde', () => {
    const registry = [panel('p1', 'left', 'a')];
    const loaded = {
      version: 1,
      stripes: { left: { a: { panelIds: ['p1'], activePanelId: 'p1', sizePx: 200 } } },
    } as unknown as PanelLayoutState;

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.splitPx).toBe(DEFAULT_SPLIT_SIZE_PX.left);
  });
});

describe('reconcileLayoutWithRegistry — paneles escondidos por defecto', () => {
  const hiddenPanel = (id: string): PanelPlacement => ({ id, defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true });
  const registry = [panel('visible1', 'right', 'a'), hiddenPanel('oculto'), panel('visible2', 'right', 'a')];

  it('reconcile_sinFichero_escondidosPorDefectoEnHidden', () => {
    const result = reconcileLayoutWithRegistry(null, registry);

    expect(result.hiddenPanelIds).toEqual(['oculto']);
  });

  it('reconcile_sinFichero_zonaDerechaSoloConLosVisibles', () => {
    const result = reconcileLayoutWithRegistry(null, registry);

    expect(result.stripes.right.a.panelIds).toEqual(['visible1', 'visible2']);
    expect(result.stripes.right.a.activePanelId).toBe('visible1');
  });

  it('reconcile_panelNuevoEscondidoPorDefecto_noEntraEnZona', () => {
    const guardado = buildLoaded([panel('visible1', 'right', 'a')], 'right', 'a', {
      panelIds: ['visible1'],
      activePanelId: 'visible1',
      sizePx: 300,
    });

    const result = reconcileLayoutWithRegistry(guardado, registry);

    expect(result.stripes.right.a.panelIds).not.toContain('oculto');
    expect(result.hiddenPanelIds).not.toContain('oculto');
  });
});

describe('reconcileLayoutWithRegistry — migración de la versión 1', () => {
  const registry: readonly PanelPlacement[] = [
    panel('visible1', 'right', 'a'),
    { id: 'oculto1', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true },
    { id: 'oculto2', defaultAnchor: 'right', defaultZone: 'a', defaultHidden: true },
  ];

  // Un perfil guardado con la zona right/a como se indica y la versión dada.
  const saved = (version: number, panelIds: readonly string[], activePanelId: string | null): PanelLayoutState => {
    const base = reconcileLayoutWithRegistry(null, []);
    const right = { ...base.stripes.right, a: { panelIds, activePanelId, sizePx: 300 } };
    return { ...base, version, stripes: { ...base.stripes, right } };
  };

  it('reconcile_version1ConEscondidosEnLaBarra_losEsconde', () => {
    const loaded = saved(1, ['visible1', 'oculto1', 'oculto2'], 'visible1');

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.right.a.panelIds).toEqual(['visible1']);
    expect(result.hiddenPanelIds).toEqual(['oculto1', 'oculto2']);
  });

  it('reconcile_version1ConActivoEscondido_activaElPrimeroQueQueda', () => {
    const loaded = saved(1, ['oculto1', 'visible1'], 'oculto1');

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.right.a.activePanelId).toBe('visible1');
  });

  it('reconcile_version1SoloConEscondidos_zonaCerrada', () => {
    const loaded = saved(1, ['oculto1', 'oculto2'], 'oculto1');

    const result = reconcileLayoutWithRegistry(loaded, registry.filter((p) => p.defaultHidden === true));

    expect(result.stripes.right.a.panelIds).toEqual([]);
    expect(result.stripes.right.a.activePanelId).toBeNull();
  });

  it('reconcile_version2ConEscondidoPorDefectoEnLaBarra_loRespeta', () => {
    const loaded = saved(2, ['visible1', 'oculto1'], 'oculto1');

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.right.a.panelIds).toEqual(['visible1', 'oculto1']);
    expect(result.stripes.right.a.activePanelId).toBe('oculto1');
    expect(result.hiddenPanelIds).toEqual([]);
  });

  it('reconcile_version1_devuelveLaVersionActual', () => {
    const result = reconcileLayoutWithRegistry(saved(1, ['visible1'], 'visible1'), registry);

    expect(result.version).toBe(PANEL_LAYOUT_VERSION);
  });
});

describe('reconcileLayoutWithRegistry — Tareas y Artifacts bajo Conversaciones (versión 3)', () => {
  // Como el registro real: Conversaciones arriba a la izquierda, Tareas y Artifacts en la zona de abajo, visibles.
  const registry: readonly PanelPlacement[] = [
    panel('conversations', 'left', 'a'),
    { id: 'usage', defaultAnchor: 'left', defaultZone: 'b', defaultHidden: true },
    panel('tasks', 'left', 'b'),
    panel('artifacts', 'left', 'b'),
    panel('context', 'right', 'a'),
  ];

  // Un perfil de la versión 2 como lo dejó la 0.1.7: sin Tareas y con Artifacts escondido (era `defaultHidden`).
  const savedV2 = (over: { readonly hidden?: readonly string[]; readonly rightIds?: readonly string[] } = {}): PanelLayoutState => {
    const base = reconcileLayoutWithRegistry(null, []);
    const left = { ...base.stripes.left, a: { panelIds: ['conversations'], activePanelId: 'conversations', sizePx: 252 } };
    const right = { ...base.stripes.right, a: { panelIds: over.rightIds ?? ['context'], activePanelId: 'context', sizePx: 294 } };
    return { ...base, version: 2, stripes: { ...base.stripes, left, right }, hiddenPanelIds: over.hidden ?? ['artifacts', 'usage'] };
  };

  it('reconcile_versionAnterior_tareasYArtifactsVisiblesBajoConversaciones', () => {
    const result = reconcileLayoutWithRegistry(savedV2(), registry);

    expect(result.stripes.left.a.panelIds).toEqual(['conversations']);
    expect(result.stripes.left.b.panelIds).toEqual(['tasks', 'artifacts']);
    expect(result.stripes.left.b.activePanelId).toBe('tasks');
    expect(result.hiddenPanelIds).toEqual(['usage']);
  });

  it('reconcile_versionAnteriorConArtifactsEnLaDerecha_loTraeBajoConversaciones', () => {
    const result = reconcileLayoutWithRegistry(savedV2({ hidden: ['usage'], rightIds: ['context', 'artifacts'] }), registry);

    expect(result.stripes.right.a.panelIds).toEqual(['context']);
    expect(result.stripes.left.b.panelIds).toEqual(['tasks', 'artifacts']);
  });

  it('reconcile_versionAnterior_usageSigueComoEstaba', () => {
    const result = reconcileLayoutWithRegistry(savedV2(), registry);

    expect(result.stripes.left.b.panelIds).not.toContain('usage');
    expect(result.hiddenPanelIds).toContain('usage');
  });

  it('reconcile_versionNueva_tareasEscondidoPorElUsuario_seRespeta', () => {
    const loaded = { ...savedV2({ hidden: ['tasks', 'usage'] }), version: PANEL_LAYOUT_VERSION };

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.b.panelIds).toEqual(['artifacts']);
    expect(result.hiddenPanelIds).toEqual(['tasks', 'usage']);
  });

  it('reconcile_versionNueva_artifactsMovidoALaDerecha_seRespeta', () => {
    const base = savedV2({ hidden: ['usage'], rightIds: ['context', 'artifacts'] });
    const loaded = { ...base, version: PANEL_LAYOUT_VERSION };

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.right.a.panelIds).toEqual(['context', 'artifacts']);
    expect(result.stripes.left.b.panelIds).toEqual(['tasks']);
  });

  it('reconcile_perfilNuevo_losDosVisiblesBajoConversaciones', () => {
    const result = reconcileLayoutWithRegistry(null, registry);

    expect(result.stripes.left.b.panelIds).toEqual(['tasks', 'artifacts']);
    expect(result.stripes.left.b.activePanelId).toBe('tasks');
    expect(result.hiddenPanelIds).toEqual(['usage']);
  });

  it('reconcile_versionAnteriorYaConLosDosEnLaZona_noLosDuplica', () => {
    const base = savedV2({ hidden: ['usage'] });
    const left = { ...base.stripes.left, b: { panelIds: ['artifacts', 'tasks'], activePanelId: 'artifacts', sizePx: 252 } };
    const loaded = { ...base, stripes: { ...base.stripes, left } };

    const result = reconcileLayoutWithRegistry(loaded, registry);

    expect(result.stripes.left.b.panelIds).toEqual(['artifacts', 'tasks']);
    expect(result.stripes.left.b.activePanelId).toBe('artifacts');
  });

  it('reconcile_registroSinTareasNiArtifacts_laMigracionNoHaceNada', () => {
    const result = reconcileLayoutWithRegistry(savedV2({ hidden: [] }), [panel('conversations', 'left', 'a'), panel('context', 'right', 'a')]);

    expect(result.stripes.left.b.panelIds).toEqual([]);
  });
});

describe('isStackedZone', () => {
  it('isStackedZone_izquierdaB_apilaSusPaneles', () => {
    expect(isStackedZone('left', 'b')).toBe(true);
  });

  it('isStackedZone_cualquierOtraZona_conservaElTablist', () => {
    expect(isStackedZone('left', 'a')).toBe(false);
    expect(isStackedZone('right', 'a')).toBe(false);
    expect(isStackedZone('right', 'b')).toBe(false);
    expect(isStackedZone('bottom', 'a')).toBe(false);
    expect(isStackedZone('bottom', 'b')).toBe(false);
  });
});

// Construye un `loaded` completo (las tres stripes, las dos zonas de cada una) con una sola zona
// sobrescrita — evita repetir en cada test la forma entera de PanelLayoutState.
function buildLoaded(registry: readonly PanelPlacement[], anchor: Anchor, zoneKey: ZoneKey, zone: ZoneState): PanelLayoutState {
  const base = reconcileLayoutWithRegistry(null, registry);
  return { ...base, stripes: { ...base.stripes, [anchor]: { ...base.stripes[anchor], [zoneKey]: zone } } };
}

describe('resolveResize', () => {
  it('resolveResize_arrowRight_incrementaPorStep', () => {
    expect(resolveResize(200, 'ArrowRight', 100, 400, 24)).toBe(224);
  });

  it('resolveResize_arrowDown_incrementaPorStep', () => {
    expect(resolveResize(200, 'ArrowDown', 100, 400, 24)).toBe(224);
  });

  it('resolveResize_arrowLeft_decrementaPorStep', () => {
    expect(resolveResize(200, 'ArrowLeft', 100, 400, 24)).toBe(176);
  });

  it('resolveResize_arrowUp_decrementaPorStep', () => {
    expect(resolveResize(200, 'ArrowUp', 100, 400, 24)).toBe(176);
  });

  it('resolveResize_arrowRightEnElMaximo_seQuedaEnElMaximo', () => {
    expect(resolveResize(390, 'ArrowRight', 100, 400, 24)).toBe(400);
  });

  it('resolveResize_arrowLeftEnElMinimo_seQuedaEnElMinimo', () => {
    expect(resolveResize(110, 'ArrowLeft', 100, 400, 24)).toBe(100);
  });

  it('resolveResize_home_saltaAlMinimo', () => {
    expect(resolveResize(250, 'Home', 100, 400, 24)).toBe(100);
  });

  it('resolveResize_end_saltaAlMaximo', () => {
    expect(resolveResize(250, 'End', 100, 400, 24)).toBe(400);
  });

  it('resolveResize_teclaDesconocida_noCambiaElTamaño', () => {
    expect(resolveResize(250, 'PageDown', 100, 400, 24)).toBe(250);
  });

  it('resolveResize_minMayorQueMax_lanzaError', () => {
    expect(() => resolveResize(250, 'ArrowRight', 400, 100, 24)).toThrow(/min.*400.*max.*100/);
  });
});

// Un icono de panel solo puede estar en UN sitio. Lo reporto el usuario ("se pueden duplicar iconos de
// herramientas, eso esta mal, solo puede haber uno") y la causa estaba justo aqui: la reconciliacion
// deduplicaba POR ZONA, asi que un panel movido a otro borde seguia estando en el registro con su
// `defaultZone` original y esa zona lo "reponia".
describe('reconcileLayoutWithRegistry — un icono, un sitio', () => {
  const registry = [
    { id: 'alfa', defaultAnchor: 'right', defaultZone: 'a' },
    { id: 'beta', defaultAnchor: 'right', defaultZone: 'a' },
  ] as const;

  const idsOf = (layout: ReturnType<typeof reconcileLayoutWithRegistry>): readonly string[] =>
    (['left', 'right', 'bottom'] as const).flatMap((anchor) =>
      (['a', 'b'] as const).flatMap((zone) => layout.stripes[anchor][zone].panelIds),
    );

  it('reconcile_panelMovidoAOtroBorde_noSeRepone', () => {
    // El caso exacto del reporte: `alfa` vive en el registro con defaultZone right/a, pero el usuario
    // lo movio a left/a. Antes salia en los dos.
    const guardado = buildLayout({ left: { a: ['alfa'] } });

    const ids = idsOf(reconcileLayoutWithRegistry(guardado, registry));

    expect(ids.filter((id) => id === 'alfa')).toHaveLength(1);
    expect(ids).toContain('beta');
  });

  it('reconcile_ficheroQueYaTraeElDuplicado_loSanea', () => {
    // Curacion hacia atras: quien ya tenga el layout duplicado por el bug no se queda asi para siempre.
    const guardado = buildLayout({ left: { a: ['alfa'] }, right: { a: ['alfa', 'beta'] } });

    const ids = idsOf(reconcileLayoutWithRegistry(guardado, registry));

    expect(ids.filter((id) => id === 'alfa')).toHaveLength(1);
    expect(ids.filter((id) => id === 'beta')).toHaveLength(1);
  });

  it('reconcile_duplicadoDentroDeLaMismaZona_seColapsa', () => {
    const guardado = buildLayout({ right: { a: ['alfa', 'alfa', 'beta'] } });

    expect(idsOf(reconcileLayoutWithRegistry(guardado, registry)).filter((id) => id === 'alfa')).toHaveLength(1);
  });

  it('reconcile_ganaSiempreLaMismaAparicion_yElResultadoEsEstable', () => {
    // Sin un orden fijo, dos arranques con el mismo fichero podrian dejar el icono en sitios distintos.
    const guardado = buildLayout({ left: { a: ['alfa'] }, right: { a: ['alfa'] } });

    const primera = reconcileLayoutWithRegistry(guardado, registry);
    const segunda = reconcileLayoutWithRegistry(guardado, registry);

    expect(primera.stripes.left.a.panelIds).toEqual(['alfa']);
    expect(primera.stripes.right.a.panelIds).toEqual(['beta']);
    expect(segunda).toEqual(primera);
  });

  it('reconcile_panelSinRastroYSinEscondido_seAñadeComoNuevo', () => {
    // `beta` no esta en el guardado NI en `hiddenPanelIds`: es un panel nuevo de una version posterior.
    const guardado = buildLayout({ right: { a: [] } });

    expect(idsOf(reconcileLayoutWithRegistry(guardado, registry))).toContain('beta');
  });

  it('reconcile_panelEscondido_noVuelve', () => {
    const guardado = buildLayout({ right: { a: ['alfa'] } }, ['beta']);

    const result = reconcileLayoutWithRegistry(guardado, registry);

    expect(idsOf(result)).not.toContain('beta');
    expect(result.hiddenPanelIds).toEqual(['beta']);
  });

  it('reconcile_panelMovidoAZonaPosterior_noSeRepone', () => {
    // Bug 1 del punto 29: `alfa` (right/a por defecto) movido a bottom/b, una zona POSTERIOR en el
    // recorrido. Con una sola pasada, right/a lo reponia antes de que bottom/b lo reclamara.
    const guardado = buildLayout({ bottom: { b: ['alfa'] } });

    const result = reconcileLayoutWithRegistry(guardado, registry);

    expect(result.stripes.bottom.b.panelIds).toEqual(['alfa']);
    expect(idsOf(result).filter((id) => id === 'alfa')).toHaveLength(1);
  });

  it('reconcile_escondidoQueTambienEstaEnUnaZona_ganaLaZona', () => {
    const guardado = buildLayout({ right: { a: ['alfa'] } }, ['alfa']);

    const result = reconcileLayoutWithRegistry(guardado, registry);

    expect(result.stripes.right.a.panelIds).toContain('alfa');
    expect(result.hiddenPanelIds).toEqual([]);
  });

  it('reconcile_escondidoQueYaNoExiste_sePurga', () => {
    const guardado = buildLayout({}, ['fantasma', 'beta', 'beta']);

    expect(reconcileLayoutWithRegistry(guardado, registry).hiddenPanelIds).toEqual(['beta']);
  });

  it('reconcile_ficheroSinHiddenPanelIds_loTrataComoVacio', () => {
    expect(reconcileLayoutWithRegistry(buildLayout({}), registry).hiddenPanelIds).toEqual([]);
  });
});

// Layout persistido minimo: solo las zonas que se nombran traen paneles, el resto van vacias.
function buildLayout(zones: Partial<Record<'left' | 'right' | 'bottom', Partial<Record<'a' | 'b', readonly string[]>>>>, hidden?: readonly string[]): never {
  const stripe = (anchor: 'left' | 'right' | 'bottom') => ({
    a: { panelIds: zones[anchor]?.a ?? [], activePanelId: null, sizePx: 300 },
    b: { panelIds: zones[anchor]?.b ?? [], activePanelId: null, sizePx: 300 },
    splitPx: 200,
  });
  return { version: 1, stripes: { left: stripe('left'), right: stripe('right'), bottom: stripe('bottom') }, hiddenPanelIds: hidden } as never;
}

describe('snapToMagnets', () => {
  it('snapToMagnets_cercaDelCincuenta_pegaAlCincuenta', () => {
    expect(snapToMagnets(503, 1000)).toBe(500);
  });

  it('snapToMagnets_enElLimiteDeTolerancia_pega', () => {
    expect(snapToMagnets(508, 1000)).toBe(500);
  });

  it('snapToMagnets_justoFueraDeTolerancia_noPega', () => {
    expect(snapToMagnets(509, 1000)).toBe(509);
  });

  it.each([[250, 250], [330, 333], [670, 667], [745, 750]])('snapToMagnets_cadaIman_%i_pegaA%i', (size, expected) => {
    expect(snapToMagnets(size, 1000)).toBe(expected);
  });

  it('snapToMagnets_dosImanesEnTolerancia_ganaElMasCercano', () => {
    expect(snapToMagnets(12, 40)).toBe(13);
  });

  it('snapToMagnets_imanPorDebajoDelMinimo_noEngancha', () => {
    expect(snapToMagnets(290, 859, { minPx: 320, maxPx: 539 })).toBe(290);
  });

  it('snapToMagnets_imanPorEncimaDelMaximo_noEngancha', () => {
    expect(snapToMagnets(570, 859, { minPx: 320, maxPx: 539 })).toBe(570);
  });

  it('snapToMagnets_imanDentroDeLosLimites_engancha', () => {
    expect(snapToMagnets(503, 1000, { minPx: 320, maxPx: 680 })).toBe(500);
  });

  it('snapToMagnets_cero_noPega', () => {
    expect(snapToMagnets(0, 1000)).toBe(0);
  });

  it('snapToMagnets_extremo_noPega', () => {
    expect(snapToMagnets(1000, 1000)).toBe(1000);
  });

  it('snapToMagnets_totalCero_devuelveIgual', () => {
    expect(snapToMagnets(5, 0)).toBe(5);
  });

  it('snapToMagnets_totalNegativo_devuelveIgual', () => {
    expect(snapToMagnets(5, -100)).toBe(5);
  });

  it('snapToMagnets_noFinito_lanzaConLosValores', () => {
    expect(() => snapToMagnets(Number.NaN, 1000)).toThrow(/sizePx=NaN/);
    expect(() => snapToMagnets(10, Number.POSITIVE_INFINITY)).toThrow(/totalPx=Infinity/);
  });
});
